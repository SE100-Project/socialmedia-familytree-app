import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { CalendarType, Event, MemberStatus, RoleType, VisibilityScope } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ClanEventDomainEvent,
  EVENT_CANCELLED,
  EVENT_CREATED,
  EVENT_UPDATED,
  EventDomainEventBus,
} from './event.events';
import { EventService, MAX_EVENT_QUERY_RANGE_DAYS } from './event.service';

const CLAN_ID = '11111111-1111-4111-8111-111111111111';
const BRANCH_A_ID = '22222222-2222-4222-8222-222222222221';
const BRANCH_B_ID = '22222222-2222-4222-8222-222222222222';

function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 'acc-clan-head',
    profileId: 'prof-clan-head',
    clanId: CLAN_ID,
    profileLinks: [{ clanId: CLAN_ID, profileId: 'prof-clan-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId: CLAN_ID, branchId: null }],
    ...overrides,
  };
}

function makeInMemoryEventPrisma() {
  const branches = new Map<string, { id: string; clanId: string; name: string }>([
    [BRANCH_A_ID, { id: BRANCH_A_ID, clanId: CLAN_ID, name: 'Chi Trưởng' }],
    [BRANCH_B_ID, { id: BRANCH_B_ID, clanId: CLAN_ID, name: 'Chi Thứ' }],
  ]);

  const profiles = new Map<
    string,
    { id: string; clanId: string; branchId: string | null; fullName: string; status: MemberStatus }
  >([
    [
      'prof-clan-head',
      { id: 'prof-clan-head', clanId: CLAN_ID, branchId: BRANCH_A_ID, fullName: 'Trưởng họ', status: MemberStatus.ALIVE },
    ],
    [
      'prof-bh-a',
      { id: 'prof-bh-a', clanId: CLAN_ID, branchId: BRANCH_A_ID, fullName: 'Trưởng chi A', status: MemberStatus.ALIVE },
    ],
    [
      'prof-member-a',
      { id: 'prof-member-a', clanId: CLAN_ID, branchId: BRANCH_A_ID, fullName: 'Thành viên A', status: MemberStatus.ALIVE },
    ],
    [
      'prof-member-b',
      { id: 'prof-member-b', clanId: CLAN_ID, branchId: BRANCH_B_ID, fullName: 'Thành viên B', status: MemberStatus.ALIVE },
    ],
    [
      'prof-ancestor',
      { id: 'prof-ancestor', clanId: CLAN_ID, branchId: BRANCH_A_ID, fullName: 'Cụ Nguyễn Phúc Khang', status: MemberStatus.DECEASED },
    ],
    [
      'prof-removed',
      { id: 'prof-removed', clanId: CLAN_ID, branchId: BRANCH_A_ID, fullName: 'Nguyễn Văn Ẩn', status: MemberStatus.REMOVED },
    ],
  ]);

  const events: Event[] = [];
  const auditLogs: Array<Record<string, unknown>> = [];

  const attachBranch = (e: Event, include?: any) => ({
    ...e,
    ...(include?.branch
      ? {
          branch: e.branchId
            ? { name: branches.get(e.branchId)?.name ?? 'Chi' }
            : null,
        }
      : {}),
  });

  const matchesWhere = (e: Event, where: any): boolean => {
    if (!where) return true;
    if (where.AND) {
      const list = Array.isArray(where.AND) ? where.AND : [where.AND];
      if (!list.every((cond: any) => matchesWhere(e, cond))) return false;
    }
    if (where.OR) {
      if (!where.OR.some((cond: any) => matchesWhere(e, cond))) return false;
    }
    if (where.id !== undefined && e.id !== where.id) return false;
    if (where.clanId !== undefined && e.clanId !== where.clanId) return false;
    if (where.cancelled !== undefined && e.cancelled !== where.cancelled) return false;
    if (where.calendar !== undefined && e.calendar !== where.calendar) return false;
    if (where.recurringYearly !== undefined && e.recurringYearly !== where.recurringYearly) return false;

    if (where.branchId !== undefined) {
      if (where.branchId === null) {
        if (e.branchId !== null) return false;
      } else if (typeof where.branchId === 'object') {
        if ('not' in where.branchId && e.branchId === where.branchId.not) return false;
        if ('in' in where.branchId && !where.branchId.in.includes(e.branchId)) return false;
      } else if (e.branchId !== where.branchId) {
        return false;
      }
    }

    if (where.sourceProfileId !== undefined) {
      if (where.sourceProfileId === null) {
        if (e.sourceProfileId !== null) return false;
      } else if (typeof where.sourceProfileId === 'object') {
        if ('not' in where.sourceProfileId && e.sourceProfileId === where.sourceProfileId.not) {
          return false;
        }
        if ('in' in where.sourceProfileId && !where.sourceProfileId.in.includes(e.sourceProfileId)) {
          return false;
        }
        if (
          'notIn' in where.sourceProfileId &&
          (e.sourceProfileId === null || where.sourceProfileId.notIn.includes(e.sourceProfileId))
        ) {
          return false;
        }
      } else if (e.sourceProfileId !== where.sourceProfileId) {
        return false;
      }
    }

    if (where.solarDate !== undefined) {
      if (!e.solarDate) return false;
      const ms = e.solarDate.getTime();
      if (where.solarDate.gte && ms < where.solarDate.gte.getTime()) return false;
      if (where.solarDate.lte && ms > where.solarDate.lte.getTime()) return false;
    }

    if (where.title?.contains) {
      if (!e.title.toLowerCase().includes(String(where.title.contains).toLowerCase())) return false;
    }
    if (where.description?.contains) {
      if (
        !e.description ||
        !e.description.toLowerCase().includes(String(where.description.contains).toLowerCase())
      ) {
        return false;
      }
    }
    if (where.location?.contains) {
      if (
        !e.location ||
        !e.location.toLowerCase().includes(String(where.location.contains).toLowerCase())
      ) {
        return false;
      }
    }

    return true;
  };

  let lockChain = Promise.resolve();

  const txClient: any = {
    branch: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => branches.get(where.id) ?? null),
    },
    memberProfile: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => profiles.get(where.id) ?? null),
      findMany: jest.fn(async ({ where }: { where: any }) =>
        Array.from(profiles.values()).filter((p) => {
          if (where?.id?.in && !where.id.in.includes(p.id)) return false;
          if (where?.clanId !== undefined && p.clanId !== where.clanId) return false;
          if (where?.status !== undefined && p.status !== where.status) return false;
          return true;
        }),
      ),
    },
    event: {
      create: jest.fn(async ({ data, include }: { data: any; include?: any }) => {
        const row: Event = {
          id: randomUUID(),
          clanId: data.clanId,
          branchId: data.branchId ?? null,
          title: data.title,
          description: data.description ?? null,
          location: data.location ?? null,
          calendar: data.calendar,
          originalDate: data.originalDate,
          solarDate: data.solarDate ?? null,
          recurringYearly: data.recurringYearly ?? false,
          sourceProfileId: data.sourceProfileId ?? null,
          cancelled: data.cancelled ?? false,
        };
        events.push(row);
        return attachBranch(row, include);
      }),
      findUnique: jest.fn(async ({ where, include }: { where: { id: string }; include?: any }) => {
        const found = events.find((e) => e.id === where.id);
        return found ? attachBranch(found, include) : null;
      }),
      findUniqueOrThrow: jest.fn(async ({ where, include }: { where: { id: string }; include?: any }) => {
        const found = events.find((e) => e.id === where.id);
        if (!found) throw new Error('Event not found');
        return attachBranch(found, include);
      }),
      findMany: jest.fn(async ({ where, include, take, cursor, skip }: any) => {
        let list = events
          .filter((e) => matchesWhere(e, where))
          .sort((a, b) => {
            const aTime = a.solarDate ? a.solarDate.getTime() : Number.MAX_SAFE_INTEGER;
            const bTime = b.solarDate ? b.solarDate.getTime() : Number.MAX_SAFE_INTEGER;
            if (aTime !== bTime) return aTime - bTime;
            return a.id.localeCompare(b.id);
          });
        if (cursor?.id) {
          const idx = list.findIndex((e) => e.id === cursor.id);
          list = idx >= 0 ? list.slice(idx + (skip ?? 0)) : [];
        }
        if (take !== undefined) {
          list = list.slice(0, take);
        }
        return list.map((e) => attachBranch(e, include));
      }),
      count: jest.fn(async ({ where }: any) => events.filter((e) => matchesWhere(e, where)).length),
      update: jest.fn(async ({ where, data, include }: any) => {
        const idx = events.findIndex((e) => e.id === where.id);
        if (idx === -1) throw new Error('Event not found');
        events[idx] = { ...events[idx], ...data };
        return attachBranch(events[idx], include);
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < events.length; i++) {
          if (matchesWhere(events[i], where)) {
            events[i] = { ...events[i], ...data };
            count++;
          }
        }
        return { count };
      }),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => {
      const run = async () => {
        const backup = events.map((e) => ({ ...e }));
        try {
          return await cb(txClient);
        } catch (err) {
          events.length = 0;
          events.push(...backup);
          throw err;
        }
      };
      const result = lockChain.then(run, run);
      lockChain = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    }),
  };

  const auditService = {
    log: jest.fn(async (entry: Record<string, unknown>) => {
      auditLogs.push(entry);
    }),
  };

  return { prisma: txClient, events, auditLogs, auditService };
}

describe('EventService (B2-10 / UC-25, UC-26 & Scheduler Contract B1-12)', () => {
  let state: ReturnType<typeof makeInMemoryEventPrisma>;
  let eventBus: EventDomainEventBus;
  let service: EventService;

  const clanHead = makeUser();
  const branchHeadA = makeUser({
    id: 'acc-bh-a',
    profileId: 'prof-bh-a',
    roles: [{ type: RoleType.BRANCH_HEAD, clanId: CLAN_ID, branchId: BRANCH_A_ID }],
  });
  const memberA = makeUser({
    id: 'acc-member-a',
    profileId: 'prof-member-a',
    roles: [],
  });
  const memberB = makeUser({
    id: 'acc-member-b',
    profileId: 'prof-member-b',
    roles: [],
  });
  const techSupport = makeUser({
    id: 'acc-tech',
    profileId: null,
    clanId: null,
    profileLinks: [],
    roles: [{ type: RoleType.TECH_SUPPORT, clanId: CLAN_ID, branchId: null }],
  });

  beforeEach(() => {
    state = makeInMemoryEventPrisma();
    eventBus = new EventDomainEventBus();
    service = new EventService(
      state.prisma as unknown as PrismaService,
      new PolicyService(),
      state.auditService as unknown as AuditService,
      eventBus,
    );
  });

  it('kiểm soát chặt phân quyền tạo/sửa/hủy theo phạm vi TOAN_HO và TRONG_CHI (NFR-01, UC-25)', async () => {
    // 1. Thành viên thường & KTV bị chặn 403 khi tạo sự kiện
    await expect(
      service.createEvent(memberA, {
        title: 'Họp mặt trái phép',
        calendar: CalendarType.SOLAR,
        originalDate: '2026-09-02',
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.createEvent(techSupport, {
        title: 'KTV tạo sự kiện',
        calendar: CalendarType.SOLAR,
        originalDate: '2026-09-02',
      }),
    ).rejects.toThrow(ForbiddenException);

    // 2. Trưởng chi A KHÔNG được tạo sự kiện Toàn họ hoặc Chi B -> 403
    await expect(
      service.createEvent(branchHeadA, {
        title: 'Sự kiện Toàn họ từ Trưởng chi',
        scope: 'TOAN_HO',
        calendar: CalendarType.SOLAR,
        originalDate: '2026-09-02',
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.createEvent(branchHeadA, {
        title: 'Sự kiện Chi B từ Trưởng chi A',
        scope: 'TRONG_CHI',
        branchId: BRANCH_B_ID,
        calendar: CalendarType.SOLAR,
        originalDate: '2026-09-02',
      }),
    ).rejects.toThrow(ForbiddenException);

    // 3. Trưởng chi A tạo được sự kiện Chi A (tự suy branchId nếu chỉ truyền scope=TRONG_CHI)
    const branchEvent = await service.createEvent(branchHeadA, {
      title: 'Họp mặt Chi Trưởng (10/03 ÂL)',
      scope: 'TRONG_CHI',
      calendar: CalendarType.LUNAR,
      originalDate: '2026-03-10',
      location: 'Nhà thờ Chi Trưởng',
    });
    expect(branchEvent).toMatchObject({
      branchId: BRANCH_A_ID,
      branchName: 'Chi Trưởng',
      scope: 'TRONG_CHI',
      kind: 'SU_KIEN_THUONG',
      solarDate: '2026-04-26', // 10/03/2026 ÂL = 26/04/2026 Dương lịch
      canManage: true,
    });

    // 4. Trưởng chi A KHÔNG được đẩy sự kiện Chi A lên Toàn họ hoặc chuyển sang Chi B -> 403
    await expect(
      service.updateEvent(branchHeadA, branchEvent.id, {
        scope: 'TOAN_HO',
        branchId: null,
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.updateEvent(branchHeadA, branchEvent.id, {
        scope: 'TRONG_CHI',
        branchId: BRANCH_B_ID,
      }),
    ).rejects.toThrow(ForbiddenException);

    // Trưởng họ có thể nâng phạm vi sự kiện chi lên TOAN_HO chỉ với { scope: 'TOAN_HO' }
    const promotedToClan = await service.updateEvent(clanHead, branchEvent.id, {
      scope: 'TOAN_HO',
    });
    expect(promotedToClan.scope).toBe('TOAN_HO');
    expect(promotedToClan.branchId).toBeNull();

    // 5. Trưởng họ tạo sự kiện Toàn họ thành công
    const clanEvent = await service.createEvent(clanHead, {
      title: 'Lễ Khuyến học Toàn họ',
      scope: 'TOAN_HO',
      calendar: CalendarType.SOLAR,
      originalDate: '2026-08-20',
      location: 'Từ đường Nguyễn Tộc',
    });
    expect(clanEvent.scope).toBe('TOAN_HO');
    expect(clanEvent.branchId).toBeNull();

    // Trưởng chi A không được sửa/hủy sự kiện Toàn họ -> 403
    await expect(
      service.updateEvent(branchHeadA, clanEvent.id, { title: 'Sửa trái phép' }),
    ).rejects.toThrow(ForbiddenException);
    await expect(service.cancelEvent(branchHeadA, clanEvent.id, {})).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('phạm vi xem sự kiện (UC-26): thành viên chỉ xem Toàn họ + chi mình, không thấy sự kiện chi khác', async () => {
    const clanEv = await service.createEvent(clanHead, {
      title: 'Đại lễ Toàn họ',
      scope: 'TOAN_HO',
      calendar: CalendarType.SOLAR,
      originalDate: '2026-10-10',
    });
    const branchAEv = await service.createEvent(branchHeadA, {
      title: 'Họp Chi A',
      branchId: BRANCH_A_ID,
      calendar: CalendarType.SOLAR,
      originalDate: '2026-10-12',
    });
    const branchBEv = await service.createEvent(clanHead, {
      title: 'Họp Chi B',
      branchId: BRANCH_B_ID,
      calendar: CalendarType.SOLAR,
      originalDate: '2026-10-15',
    });

    // KTV chưa có hồ sơ -> 403
    await expect(service.listEvents(techSupport, {})).rejects.toThrow(ForbiddenException);

    // Thành viên A chỉ thấy Đại lễ Toàn họ + Họp Chi A
    const listForA = await service.listEvents(memberA, {});
    expect(listForA.items.map((e) => e.id)).toEqual([clanEv.id, branchAEv.id]);
    expect(listForA.total).toBe(2);

    // Thành viên A xem chi tiết Họp Chi B hoặc lọc branchId=Chi B -> 403
    await expect(service.getEventById(memberA, branchBEv.id)).rejects.toThrow(ForbiddenException);
    await expect(service.listEvents(memberA, { branchId: BRANCH_B_ID })).rejects.toThrow(
      ForbiddenException,
    );

    // Thành viên B thấy Đại lễ Toàn họ + Họp Chi B
    const listForB = await service.listEvents(memberB, {});
    expect(listForB.items.map((e) => e.id)).toEqual([clanEv.id, branchBEv.id]);

    // Trưởng họ thấy đủ cả 3
    const listForHead = await service.listEvents(clanHead, {});
    expect(listForHead.items.map((e) => e.id)).toEqual([clanEv.id, branchAEv.id, branchBEv.id]);

    // Không tìm thấy sự kiện -> 404
    await expect(service.getEventById(clanHead, randomUUID())).rejects.toThrow(NotFoundException);
  });

  it('chặn sửa ngày/lịch trực tiếp của lịch giỗ tự động, cho phép sửa tên/địa điểm và chiếu lịch lặp hằng năm theo tháng/năm', async () => {
    const memorialId = randomUUID();
    state.events.push({
      id: memorialId,
      clanId: CLAN_ID,
      branchId: BRANCH_A_ID,
      title: 'Ngày giỗ Cụ Nguyễn Phúc Khang',
      description: 'Lịch giỗ tự động',
      location: 'Từ đường cũ',
      calendar: CalendarType.LUNAR,
      originalDate: '1985-08-15',
      solarDate: new Date('2026-09-25T00:00:00.000Z'),
      recurringYearly: true,
      sourceProfileId: 'prof-ancestor',
      cancelled: false,
    });

    // Chặn sửa trực tiếp ngày gốc / loại lịch / recurringYearly=false trên lịch giỗ tự động
    await expect(
      service.updateEvent(clanHead, memorialId, { originalDate: '1985-08-16' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.updateEvent(clanHead, memorialId, { calendar: CalendarType.SOLAR }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.updateEvent(clanHead, memorialId, { recurringYearly: false }),
    ).rejects.toThrow(BadRequestException);

    // Cho phép sửa địa điểm / mô tả tổ chức giỗ
    const updated = await service.updateEvent(branchHeadA, memorialId, {
      location: 'Nhà thờ Tổ mới xây',
      description: 'Con cháu tập trung từ 08:30',
    });
    expect(updated.location).toBe('Nhà thờ Tổ mới xây');
    expect(updated.sourceProfileName).toBe('Cụ Nguyễn Phúc Khang');

    // Chiếu động lịch giỗ sang tháng 9/2027 (15/08/2027 ÂL = 15/09/2027 Dương lịch)
    const sept2027 = await service.listEvents(memberA, {
      kind: 'LICH_GIO',
      year: 2027,
      month: 9,
    });
    expect(sept2027.items).toHaveLength(1);
    expect(sept2027.items[0].occurrenceDate).toBe('2027-09-15');
    expect(sept2027.items[0].lunarDate).toMatchObject({ day: 15, month: 8, year: 2027 });
  });

  it('hủy sự kiện nguyên tử chống race condition, phát sự kiện B3-17 post-commit và loại khỏi scheduler nhắc T-7 / T-1 (B1-12)', async () => {
    const published: ClanEventDomainEvent[] = [];
    const unsub = eventBus.onEvent((ev) => {
      published.push(ev);
    });

    try {
      // Tạo 2 sự kiện tại mốc T-7 (2026-09-25) và T-1 (2026-09-19) so với ngày mốc 2026-09-18
      const evT7 = await service.createEvent(clanHead, {
        title: 'Lễ Trung Thu Gia Tộc (T-7)',
        scope: 'TOAN_HO',
        calendar: CalendarType.LUNAR,
        originalDate: '2026-08-15', // 2026-09-25
      });
      const evT1 = await service.createEvent(branchHeadA, {
        title: 'Họp Chi Trưởng (T-1)',
        branchId: BRANCH_A_ID,
        calendar: CalendarType.SOLAR,
        originalDate: '2026-09-19',
      });
      // Sự kiện xa hơn (T-12) không thuộc mốc T-7 / T-1
      await service.createEvent(clanHead, {
        title: 'Sự kiện T-12',
        scope: 'TOAN_HO',
        calendar: CalendarType.SOLAR,
        originalDate: '2026-09-30',
      });

      expect(published.filter((e) => e.eventType === EVENT_CREATED)).toHaveLength(3);

      // Sửa sự kiện T-1 -> phát EVENT_UPDATED
      await service.updateEvent(branchHeadA, evT1.id, { location: 'Phòng họp Chi Trưởng' });
      expect(published.filter((e) => e.eventType === EVENT_UPDATED)).toHaveLength(1);

      // Trước khi hủy: scheduler lấy đủ 2 ứng viên T-7 và T-1 với occurrenceKey chống gửi trùng
      const beforeCancel = await service.getReminderCandidates('2026-09-18', [7, 1], CLAN_ID);
      expect(beforeCancel).toHaveLength(2);
      expect(beforeCancel).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            eventId: evT1.id,
            occurrenceKey: `${evT1.id}:2026-09-19`,
            daysUntil: 1,
            reminderWindow: 'T_MINUS_1',
            scope: 'TRONG_CHI',
            cancelled: false,
          }),
          expect.objectContaining({
            eventId: evT7.id,
            occurrenceKey: `${evT7.id}:2026-09-25`,
            daysUntil: 7,
            reminderWindow: 'T_MINUS_7',
            scope: 'TOAN_HO',
            cancelled: false,
          }),
        ]),
      );

      // 2 lượt hủy đồng thời trên evT1: đúng 1 thành công, 1 trả 409 Conflict, đúng 1 EVENT_CANCELLED
      const raceCancel = await Promise.allSettled([
        service.cancelEvent(branchHeadA, evT1.id, { reason: 'Hoãn do thời tiết' }),
        service.cancelEvent(clanHead, evT1.id, { reason: 'Hoãn do thời tiết' }),
      ]);
      expect(raceCancel.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(raceCancel.filter((r) => r.status === 'rejected')).toHaveLength(1);
      expect((raceCancel.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(
        ConflictException,
      );
      expect(published.filter((e) => e.eventType === EVENT_CANCELLED)).toHaveLength(1);
      expect(state.prisma.event.delete).not.toHaveBeenCalled();

      // Sự kiện đã hủy không được chỉnh sửa nữa -> 400
      await expect(
        service.updateEvent(clanHead, evT1.id, { title: 'Sửa sau hủy' }),
      ).rejects.toThrow(BadRequestException);

      // Sau khi hủy: evT1 BIẾN MẤT khỏi getReminderCandidates và listUpcomingEvents!
      const afterCancel = await service.getReminderCandidates('2026-09-18', [7, 1], CLAN_ID);
      expect(afterCancel.map((c) => c.eventId)).toEqual([evT7.id]);

      const upcoming = await service.listUpcomingEvents(memberA, { from: '2026-09-18', days: 15 });
      expect(upcoming.items.some((i) => i.eventId === evT1.id)).toBe(false);
      expect(upcoming.items.some((i) => i.eventId === evT7.id)).toBe(true);
    } finally {
      unsub();
    }
  });

  it('tiện ích convertCalendar quy đổi chuẩn tháng nhuận và trả fallbackRule cho năm không nhuận', () => {
    const converted = service.convertCalendar({
      calendar: CalendarType.LUNAR,
      date: '2025-06-15-L',
      targetYear: 2026,
    });
    expect(converted.solarDate).toBe('2025-08-08');
    expect(converted.lunarDate.isLeapMonth).toBe(true);
    expect(converted.targetYearOccurrence).toMatchObject({
      solarDate: '2026-07-28',
      fallbackRule: 'LUNAR_LEAP_MONTH_TO_REGULAR',
    });
  });

  it('giới hạn biên độ truy vấn [from, to] tối đa MAX_EVENT_QUERY_RANGE_DAYS (731 ngày)', async () => {
    await expect(
      service.listEvents(clanHead, { from: '1900-01-01', to: '2200-12-31' }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.getScheduledOccurrences({
        clanId: CLAN_ID,
        fromDate: '2026-01-01',
        toDate: '2028-01-03', // 732 ngày
      }),
    ).rejects.toThrow(BadRequestException);

    // Đúng 731 ngày (2026-01-01 -> 2028-01-02) vẫn được chấp nhận
    expect(MAX_EVENT_QUERY_RANGE_DAYS).toBe(731);
    const valid = await service.listEvents(clanHead, { from: '2026-01-01', to: '2028-01-02' });
    expect(valid.items).toEqual([]);
  });

  it('che tên thật và mô tả tự động khi hồ sơ nguồn đã bị xóa mềm (REMOVED / BR-13)', async () => {
    const memorialId = randomUUID();
    state.events.push({
      id: memorialId,
      clanId: CLAN_ID,
      branchId: BRANCH_A_ID,
      title: 'Ngày giỗ Nguyễn Văn Ẩn',
      description: 'Lịch giỗ tự động của Nguyễn Văn Ẩn (15/08 Âm lịch)',
      location: 'Nghĩa trang Gia tộc',
      calendar: CalendarType.LUNAR,
      originalDate: '1985-08-15',
      solarDate: new Date('2026-09-25T00:00:00.000Z'),
      recurringYearly: true,
      sourceProfileId: 'prof-removed',
      cancelled: false,
    });

    const listRes = await service.listEvents(memberA, { year: 2026, month: 9 });
    expect(listRes.items[0]).toMatchObject({
      title: 'Ngày giỗ (Khuyết danh)',
      description: null,
      sourceProfileName: 'Khuyết danh',
    });

    const detailRes = await service.getEventById(memberA, memorialId);
    expect(detailRes).toMatchObject({
      title: 'Ngày giỗ (Khuyết danh)',
      description: null,
      sourceProfileName: 'Khuyết danh',
    });

    const upcomingRes = await service.listUpcomingEvents(memberA, { from: '2026-09-20', days: 10 });
    expect(upcomingRes.items[0]).toMatchObject({
      title: 'Ngày giỗ (Khuyết danh)',
      description: null,
      sourceProfileName: 'Khuyết danh',
    });

    const scheduledRes = await service.getScheduledOccurrences({
      clanId: CLAN_ID,
      fromDate: '2026-09-20',
      toDate: '2026-09-30',
    });
    expect(scheduledRes[0]).toMatchObject({
      title: 'Ngày giỗ (Khuyết danh)',
      description: null,
      sourceProfileName: 'Khuyết danh',
    });
  });

  it('chuẩn hóa hậu tố tháng nhuận -l/-L khi sửa metadata lịch giỗ và bỏ mã nội bộ trong lỗi API', async () => {
    const memorialId = randomUUID();
    state.events.push({
      id: memorialId,
      clanId: CLAN_ID,
      branchId: BRANCH_A_ID,
      title: 'Ngày giỗ Cụ Nguyễn Phúc Khang',
      description: 'Lịch giỗ tự động',
      location: 'Từ đường cũ',
      calendar: CalendarType.LUNAR,
      originalDate: '1985-08-15-L',
      solarDate: new Date('2026-09-25T00:00:00.000Z'),
      recurringYearly: true,
      sourceProfileId: 'prof-ancestor',
      cancelled: false,
    });

    // Gửi lại đúng ngày gốc nhưng chữ thường -l -> vẫn cho phép cập nhật location
    const ok = await service.updateEvent(branchHeadA, memorialId, {
      originalDate: '1985-08-15-l',
      location: 'Từ đường mới',
    });
    expect(ok.location).toBe('Từ đường mới');
    expect(ok.originalDate).toBe('1985-08-15-L');

    // Gửi khác ngày -> 400 và không chứa mã (UC-12/13)
    const diffDateErr = await service
      .updateEvent(branchHeadA, memorialId, { originalDate: '1985-08-16-l' })
      .catch((err: unknown) => err);
    expect(diffDateErr).toBeInstanceOf(BadRequestException);
    expect((diffDateErr as BadRequestException).message).not.toContain('UC-12/13');

    // Xem chi khác -> 403 và không chứa mã (NFR-01)
    const branchBEv = await service.createEvent(clanHead, {
      title: 'Sự kiện Chi B',
      branchId: BRANCH_B_ID,
      calendar: CalendarType.SOLAR,
      originalDate: '2026-10-15',
    });
    const getOtherBranchErr = await service
      .getEventById(memberA, branchBEv.id)
      .catch((err: unknown) => err);
    expect(getOtherBranchErr).toBeInstanceOf(ForbiddenException);
    expect((getOtherBranchErr as ForbiddenException).message).not.toContain('NFR-01');

    const listOtherBranchErr = await service
      .listEvents(memberA, { branchId: BRANCH_B_ID })
      .catch((err: unknown) => err);
    expect(listOtherBranchErr).toBeInstanceOf(ForbiddenException);
    expect((listOtherBranchErr as ForbiddenException).message).not.toContain('NFR-01');
  });

  it('BR-13: listEvents với query.search không rò rỉ gián tiếp tên thật của hồ sơ REMOVED nhưng vẫn tìm được theo Khuyết danh hoặc location', async () => {
    const removedMemorialId = randomUUID();
    const activeMemorialId = randomUUID();
    state.events.push(
      {
        id: removedMemorialId,
        clanId: CLAN_ID,
        branchId: BRANCH_A_ID,
        title: 'Ngày giỗ Nguyễn Văn Ẩn',
        description: 'Lịch giỗ tự động của Nguyễn Văn Ẩn (mô tả nhạy cảm)',
        location: 'Nghĩa trang Đồi Thông',
        calendar: CalendarType.SOLAR,
        originalDate: '1980-05-10',
        solarDate: new Date('2026-05-10T00:00:00.000Z'),
        recurringYearly: true,
        sourceProfileId: 'prof-removed',
        cancelled: false,
      },
      {
        id: activeMemorialId,
        clanId: CLAN_ID,
        branchId: BRANCH_A_ID,
        title: 'Ngày giỗ Cụ Nguyễn Phúc Khang',
        description: 'Lịch giỗ tự động của Cụ Nguyễn Phúc Khang',
        location: 'Từ đường Chi Trưởng',
        calendar: CalendarType.SOLAR,
        originalDate: '1985-08-15',
        solarDate: new Date('2026-08-15T00:00:00.000Z'),
        recurringYearly: true,
        sourceProfileId: 'prof-ancestor',
        cancelled: false,
      },
    );

    // 1. Tìm đúng tên thật hoặc từ khóa trong description gốc của hồ sơ REMOVED -> KHÔNG trả về (cả khi không có và có dateRange)
    const leakByName = await service.listEvents(memberA, { search: 'Nguyễn Văn Ẩn' });
    expect(leakByName.items).toHaveLength(0);
    expect(leakByName.total).toBe(0);

    const leakByDesc = await service.listEvents(memberA, {
      search: 'mô tả nhạy cảm',
      from: '2026-01-01',
      to: '2026-12-31',
    });
    expect(leakByDesc.items).toHaveLength(0);
    expect(leakByDesc.total).toBe(0);

    // 2. Tìm theo "Khuyết danh" -> tìm thấy lịch giỗ đã ẩn danh
    const byAnonymous = await service.listEvents(memberA, { search: 'Khuyết danh' });
    expect(byAnonymous.items).toHaveLength(1);
    expect(byAnonymous.items[0].id).toBe(removedMemorialId);
    expect(byAnonymous.items[0].title).toBe('Ngày giỗ (Khuyết danh)');
    expect(byAnonymous.items[0].description).toBeNull();

    // 3. Tìm theo location của lịch giỗ REMOVED -> vẫn tìm thấy và vẫn che title/description
    const byLocation = await service.listEvents(memberA, { search: 'Đồi Thông' });
    expect(byLocation.items).toHaveLength(1);
    expect(byLocation.items[0].id).toBe(removedMemorialId);
    expect(byLocation.items[0].title).toBe('Ngày giỗ (Khuyết danh)');

    // 4. Tìm theo tên hồ sơ bình thường (DECEASED chưa REMOVED) -> vẫn hoạt động bình thường
    const byNormalName = await service.listEvents(memberA, { search: 'Phúc Khang' });
    expect(byNormalName.items).toHaveLength(1);
    expect(byNormalName.items[0].id).toBe(activeMemorialId);
  });

  it('GET /events không truyền lọc thời gian: tự tính kỳ kế tiếp cho sự kiện lặp hằng năm có solarDate đã qua và sắp xếp theo kỳ hiệu lực', async () => {
    const pastRecurringId = randomUUID();
    const nearOneTimeId = randomUUID();
    const todayKey = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const currentYear = Number(todayKey.slice(0, 4));
    // Tạo 1 ngày giỗ Dương lịch đã qua (01-05 của năm hiện tại nếu hôm nay > 01-05, ngược lại dùng năm trước)
    const staleDate = `${currentYear - 1}-01-05`;
    const upcomingOneTimeDate = `${currentYear}-12-30`;

    state.events.push(
      {
        id: pastRecurringId,
        clanId: CLAN_ID,
        branchId: null,
        title: 'Ngày giỗ Cụ Tổ (lặp hằng năm)',
        description: null,
        location: null,
        calendar: CalendarType.SOLAR,
        originalDate: '1980-01-05',
        solarDate: new Date(`${staleDate}T00:00:00.000Z`),
        recurringYearly: true,
        sourceProfileId: 'prof-ancestor',
        cancelled: false,
      },
      {
        id: nearOneTimeId,
        clanId: CLAN_ID,
        branchId: null,
        title: 'Họp mặt cuối năm',
        description: null,
        location: null,
        calendar: CalendarType.SOLAR,
        originalDate: upcomingOneTimeDate,
        solarDate: new Date(`${upcomingOneTimeDate}T00:00:00.000Z`),
        recurringYearly: false,
        sourceProfileId: null,
        cancelled: false,
      },
    );

    const res = await service.listEvents(memberA, {});
    const recurringItem = res.items.find((i) => i.id === pastRecurringId);
    const oneTimeItem = res.items.find((i) => i.id === nearOneTimeId);
    expect(recurringItem).toBeDefined();
    expect(oneTimeItem).toBeDefined();
    // Kỳ giỗ lặp hằng năm không trả ngày cũ trong quá khứ mà phải >= todayKey
    expect(recurringItem!.occurrenceDate! >= todayKey).toBe(true);
    expect(recurringItem!.occurrenceDate).toMatch(/^\d{4}-01-05$/);
    // Nếu hôm nay <= 30/12 của năm hiện tại, sự kiện 30/12 phải xếp trước kỳ giỗ 05/01 năm sau
    if (todayKey <= upcomingOneTimeDate && recurringItem!.occurrenceDate! > upcomingOneTimeDate) {
      const idxOneTime = res.items.findIndex((i) => i.id === nearOneTimeId);
      const idxRecurring = res.items.findIndex((i) => i.id === pastRecurringId);
      expect(idxOneTime).toBeLessThan(idxRecurring);
    }
  });

  describe('listUpcomingBirthdays (UC-37)', () => {
    const buildBirthdayService = (rows: Array<Record<string, unknown>>) => {
      const mockPrisma = {
        memberProfile: {
          findMany: jest.fn(async ({ where }: any) =>
            rows.filter((p) => {
              if (where.clanId && p.clanId !== where.clanId) return false;
              if (where.status && p.status !== where.status) return false;
              if (where.birthDate?.not === null && !p.birthDate) return false;
              if (where.branchId && p.branchId !== where.branchId) return false;
              return true;
            }),
          ),
          findUnique: jest.fn(async ({ where }: any) => {
            const hit = rows.find((p) => p.id === where.id);
            if (hit) return hit;
            if (where.id === 'prof-member-a') {
              return { id: 'prof-member-a', clanId: CLAN_ID, branchId: BRANCH_A_ID, status: MemberStatus.ALIVE };
            }
            if (where.id === 'prof-member-b') {
              return { id: 'prof-member-b', clanId: CLAN_ID, branchId: BRANCH_B_ID, status: MemberStatus.ALIVE };
            }
            return null;
          }),
        },
        roleAssignment: {
          findMany: jest.fn(async () => []),
        },
        accountProfileLink: {
          findMany: jest.fn(async () => []),
        },
      } as unknown as PrismaService;
      const mockPolicy = new PolicyService();
      return new EventService(mockPrisma, mockPolicy, state.auditService as unknown as AuditService);
    };

    const sampleProfiles = [
      {
        id: 'p-clan-public',
        clanId: CLAN_ID,
        accountId: null,
        fullName: 'Nguyễn An',
        generation: 3,
        branchId: BRANCH_A_ID,
        birthDate: new Date('1990-02-15T00:00:00.000Z'),
        status: MemberStatus.ALIVE,
        branch: { name: 'Chi Trưởng' },
        privacy: { birthDateScope: VisibilityScope.CLAN },
      },
      {
        id: 'p-same-day',
        clanId: CLAN_ID,
        accountId: null,
        fullName: 'Nguyễn Bình',
        generation: 3,
        branchId: BRANCH_A_ID,
        birthDate: new Date('1995-02-15T00:00:00.000Z'),
        status: MemberStatus.ALIVE,
        branch: { name: 'Chi Trưởng' },
        privacy: { birthDateScope: VisibilityScope.CLAN },
      },
      {
        id: 'p-branch-a-only',
        clanId: CLAN_ID,
        accountId: null,
        fullName: 'Nguyễn Chi A',
        generation: 4,
        branchId: BRANCH_A_ID,
        birthDate: new Date('2000-02-10T00:00:00.000Z'),
        status: MemberStatus.ALIVE,
        branch: { name: 'Chi Trưởng' },
        privacy: { birthDateScope: VisibilityScope.BRANCH },
      },
      {
        id: 'p-private-owner',
        clanId: CLAN_ID,
        accountId: 'acc-member-b',
        fullName: 'Nguyễn Riêng Tư',
        generation: 4,
        branchId: BRANCH_B_ID,
        birthDate: new Date('2001-02-20T00:00:00.000Z'),
        status: MemberStatus.ALIVE,
        branch: { name: 'Chi Thứ' },
        privacy: { birthDateScope: VisibilityScope.PRIVATE },
      },
      {
        id: 'p-leap-day',
        clanId: CLAN_ID,
        accountId: null,
        fullName: 'Nguyễn Nhuận',
        generation: 4,
        branchId: BRANCH_A_ID,
        birthDate: new Date('2000-02-29T00:00:00.000Z'),
        status: MemberStatus.ALIVE,
        branch: { name: 'Chi Trưởng' },
        privacy: { birthDateScope: VisibilityScope.CLAN },
      },
      {
        id: 'p-deceased',
        clanId: CLAN_ID,
        accountId: null,
        fullName: 'Cụ Đã Mất',
        generation: 1,
        branchId: BRANCH_A_ID,
        birthDate: new Date('1930-02-05T00:00:00.000Z'),
        status: MemberStatus.DECEASED,
        branch: { name: 'Chi Trưởng' },
        privacy: { birthDateScope: VisibilityScope.CLAN },
      },
      {
        id: 'p-removed',
        clanId: CLAN_ID,
        accountId: null,
        fullName: 'Hồ Sơ Đã Gỡ',
        generation: 2,
        branchId: BRANCH_A_ID,
        birthDate: new Date('1960-02-05T00:00:00.000Z'),
        status: MemberStatus.REMOVED,
        branch: { name: 'Chi Trưởng' },
        privacy: { birthDateScope: VisibilityScope.CLAN },
      },
      {
        id: 'p-no-birthdate',
        clanId: CLAN_ID,
        accountId: null,
        fullName: 'Thiếu Ngày Sinh',
        generation: 4,
        branchId: BRANCH_A_ID,
        birthDate: null,
        status: MemberStatus.ALIVE,
        branch: { name: 'Chi Trưởng' },
        privacy: { birthDateScope: VisibilityScope.CLAN },
      },
    ];

    it('chỉ lấy ALIVE có birthDate, giữ riêng người trùng ngày và quy đổi 29/02 năm thường/nhuận', async () => {
      const svc = buildBirthdayService(sampleProfiles);

      const nonLeap = await svc.listUpcomingBirthdays(clanHead, { month: 2, year: 2027 });
      const idsNonLeap = nonLeap.items.map((i) => i.profileId);
      expect(idsNonLeap).not.toContain('p-deceased');
      expect(idsNonLeap).not.toContain('p-removed');
      expect(idsNonLeap).not.toContain('p-no-birthdate');
      expect(idsNonLeap).toContain('p-clan-public');
      expect(idsNonLeap).toContain('p-same-day');
      expect(idsNonLeap).toContain('p-private-owner');

      const leapNonLeap = nonLeap.items.find((i) => i.profileId === 'p-leap-day')!;
      expect(leapNonLeap.occurrenceDate).toBe('2027-02-28');
      expect(leapNonLeap.leapDayAdjusted).toBe(true);

      const leapYear = await svc.listUpcomingBirthdays(clanHead, { month: 2, year: 2028 });
      const leapIn2028 = leapYear.items.find((i) => i.profileId === 'p-leap-day')!;
      expect(leapIn2028.occurrenceDate).toBe('2028-02-29');
      expect(leapIn2028.leapDayAdjusted).toBe(false);
    });

    it('tuân thủ quyền riêng tư birthDateScope (PRIVATE / BRANCH / CLAN)', async () => {
      const svc = buildBirthdayService(sampleProfiles);
      const memberB = makeUser({
        id: 'acc-member-b',
        profileId: 'prof-member-b',
        profileLinks: [{ clanId: CLAN_ID, profileId: 'prof-member-b' }],
        roles: [],
      });
      const memberAUser = makeUser({
        id: 'acc-member-a',
        profileId: 'prof-member-a',
        profileLinks: [{ clanId: CLAN_ID, profileId: 'prof-member-a' }],
        roles: [],
      });

      const asMemberB = await svc.listUpcomingBirthdays(memberB, { month: 2, year: 2027 });
      const bIds = asMemberB.items.map((i) => i.profileId);
      expect(bIds).toContain('p-clan-public');
      expect(bIds).toContain('p-private-owner'); // chính chủ xem được của mình
      expect(bIds).not.toContain('p-branch-a-only'); // khác chi

      const asMemberA = await svc.listUpcomingBirthdays(memberAUser, { month: 2, year: 2027 });
      const aIds = asMemberA.items.map((i) => i.profileId);
      expect(aIds).toContain('p-branch-a-only'); // cùng chi A
      expect(aIds).not.toContain('p-private-owner'); // PRIVATE của người khác
    });
  });
});
