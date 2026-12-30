import { randomUUID } from 'crypto';
import { ForbiddenException } from '@nestjs/common';
import {
  CalendarType,
  Event,
  Gender,
  MemberProfile,
  MemberStatus,
  RoleType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import {
  GENEALOGY_DEATH_DATE_UPDATED_EVENT,
  GENEALOGY_MEMBER_DECEASED_EVENT,
  GenealogyDomainEventBus,
  MemberDeceasedEvent,
} from '../genealogy/death-record.events';
import { PrismaService } from '../prisma/prisma.service';
import {
  ClanEventDomainEvent,
  EVENT_MEMORIAL_GENERATED,
  EVENT_MEMORIAL_UPDATED,
  EventDomainEventBus,
} from './event.events';
import { MemorialCalendarService } from './memorial-calendar.service';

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

function makeInMemoryPrisma() {
  const branches = new Map<string, { id: string; clanId: string; name: string }>([
    [BRANCH_A_ID, { id: BRANCH_A_ID, clanId: CLAN_ID, name: 'Chi Trưởng' }],
    [BRANCH_B_ID, { id: BRANCH_B_ID, clanId: CLAN_ID, name: 'Chi Thứ' }],
  ]);
  const events: Event[] = [];
  const profiles: MemberProfile[] = [];
  const auditLogs: Array<Record<string, unknown>> = [];

  const txClient: any = {
    branch: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => branches.get(where.id) ?? null),
    },
    memberProfile: {
      findMany: jest.fn(
        async ({
          where,
          cursor,
          skip = 0,
          take,
        }: {
          where: any;
          cursor?: { id: string };
          skip?: number;
          take?: number;
        }) => {
          const filtered = profiles
            .filter((p) => {
              if (where.clanId && p.clanId !== where.clanId) return false;
              if (where.status && p.status !== where.status) return false;
              if (where.branchId !== undefined && p.branchId !== where.branchId) return false;
              if (where.deathDate?.not === null && p.deathDate === null) return false;
              return true;
            })
            .sort((a, b) => a.id.localeCompare(b.id));
          let startIdx = 0;
          if (cursor?.id) {
            const cursorIdx = filtered.findIndex((p) => p.id === cursor.id);
            if (cursorIdx === -1) return [];
            startIdx = cursorIdx;
          }
          const from = startIdx + skip;
          return take !== undefined ? filtered.slice(from, from + take) : filtered.slice(from);
        },
      ),
    },
    event: {
      findFirst: jest.fn(async ({ where }: { where: any }) => {
        return (
          events.find(
            (e) =>
              (!where.clanId || e.clanId === where.clanId) &&
              (where.sourceProfileId === undefined || e.sourceProfileId === where.sourceProfileId),
          ) ?? null
        );
      }),
      findMany: jest.fn(async ({ where }: { where: any }) => {
        return events
          .filter((e) => {
            if (where?.clanId && e.clanId !== where.clanId) return false;
            if (where?.sourceProfileId !== undefined) {
              if (
                typeof where.sourceProfileId === 'object' &&
                where.sourceProfileId !== null &&
                'in' in where.sourceProfileId
              ) {
                if (!where.sourceProfileId.in.includes(e.sourceProfileId)) return false;
              } else if (e.sourceProfileId !== where.sourceProfileId) {
                return false;
              }
            }
            return true;
          })
          .sort((a, b) => a.id.localeCompare(b.id));
      }),
      create: jest.fn(async ({ data }: { data: any }) => {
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
        return { ...row };
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: any }) => {
        const idx = events.findIndex((e) => e.id === where.id);
        if (idx === -1) throw new Error('Event not found');
        events[idx] = { ...events[idx], ...data };
        return { ...events[idx] };
      }),
    },
    $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => {
      const backup = events.map((e) => ({ ...e }));
      try {
        return await cb(txClient);
      } catch (err) {
        events.length = 0;
        events.push(...backup);
        throw err;
      }
    }),
  };

  const auditService = {
    log: jest.fn(async (entry: Record<string, unknown>) => {
      auditLogs.push(entry);
    }),
  };

  return { prisma: txClient, events, profiles, auditLogs, auditService };
}

describe('MemorialCalendarService (B2-09 / UC-15)', () => {
  let state: ReturnType<typeof makeInMemoryPrisma>;
  let genealogyBus: GenealogyDomainEventBus;
  let eventBus: EventDomainEventBus;
  let service: MemorialCalendarService;

  beforeEach(() => {
    state = makeInMemoryPrisma();
    genealogyBus = new GenealogyDomainEventBus();
    eventBus = new EventDomainEventBus();
    service = new MemorialCalendarService(
      state.prisma as unknown as PrismaService,
      new PolicyService(),
      state.auditService as unknown as AuditService,
      genealogyBus,
      eventBus,
    );
    service.onModuleInit();
  });

  afterEach(() => {
    service.onModuleDestroy();
  });

  it('tự động sinh lịch giỗ từ sự kiện genealogy.member.deceased, chống tạo trùng và phát sự kiện cho B3-17', async () => {
    const publishedToFeed: ClanEventDomainEvent[] = [];
    const unsubFeed = eventBus.onEvent((ev) => {
      publishedToFeed.push(ev);
    });
    // Subscriber B3-17 bị lỗi vẫn không làm hỏng luồng sinh lịch giỗ
    const unsubBroken = eventBus.onEvent(() => {
      throw new Error('B3-17 feed listener temporarily unavailable');
    });

    try {
      const deathEvent: MemberDeceasedEvent = {
        eventType: GENEALOGY_MEMBER_DECEASED_EVENT,
        eventId: 'req-death-001',
        clanId: CLAN_ID,
        branchId: BRANCH_A_ID,
        profileId: 'prof-ancestor-1',
        fullName: 'Nguyễn Phúc Khang',
        deathDate: '1985-08-15',
        deathCalendar: CalendarType.LUNAR,
        burialPlace: 'Nghĩa trang Đặng Giang',
        previousDeathDate: null,
        previousDeathCalendar: null,
        requestId: 'req-death-001',
        approverId: 'acc-clan-head',
        approvedAt: new Date().toISOString(),
        lockedAccountId: null,
        revokedRoleIds: [],
      };

      const first = await service.handleMemberDeceasedEvent(deathEvent);
      expect(first.action).toBe('CREATED');
      expect(state.events).toHaveLength(1);
      expect(state.events[0]).toMatchObject({
        clanId: CLAN_ID,
        branchId: BRANCH_A_ID,
        title: 'Ngày giỗ Nguyễn Phúc Khang',
        location: 'Nghĩa trang Đặng Giang',
        calendar: CalendarType.LUNAR,
        originalDate: '1985-08-15',
        recurringYearly: true,
        sourceProfileId: 'prof-ancestor-1',
        cancelled: false,
      });
      expect(state.events[0].solarDate).toBeInstanceOf(Date);
      expect(state.auditLogs).toHaveLength(1);
      expect(state.auditLogs[0]).toMatchObject({
        action: 'GENERATE_MEMORIAL_EVENT',
        entityType: 'EVENT',
        entityId: first.event.id,
      });

      expect(publishedToFeed).toHaveLength(1);
      expect(publishedToFeed[0]).toMatchObject({
        eventType: EVENT_MEMORIAL_GENERATED,
        entityId: first.event.id,
        kind: 'LICH_GIO',
        scope: 'TRONG_CHI',
        location: 'Nghĩa trang Đặng Giang',
        sourceProfileId: 'prof-ancestor-1',
      });

      // Chống tạo trùng: nhận lại cùng sự kiện -> SKIPPED, vẫn đúng 1 bản ghi, không phát trùng event
      const second = await service.handleMemberDeceasedEvent(deathEvent);
      expect(second.action).toBe('SKIPPED');
      expect(state.events).toHaveLength(1);
      expect(publishedToFeed).toHaveLength(1);
    } finally {
      unsubFeed();
      unsubBroken();
    }
  });

  it('cập nhật lịch giỗ khi nhận genealogy.member.death_date_updated mà GIỮ NGUYÊN địa điểm cũ khi burialPlace không truyền', async () => {
    const published: ClanEventDomainEvent[] = [];
    const unsub = eventBus.onEvent((ev) => {
      published.push(ev);
    });

    try {
      await service.handleMemberDeceasedEvent({
        eventType: GENEALOGY_MEMBER_DECEASED_EVENT,
        eventId: 'req-death-002',
        clanId: CLAN_ID,
        branchId: BRANCH_A_ID,
        profileId: 'prof-ancestor-2',
        fullName: 'Nguyễn Phúc Thịnh',
        deathDate: '2010-04-05',
        deathCalendar: CalendarType.LUNAR,
        burialPlace: 'Nhà thờ Chi Trưởng',
        previousDeathDate: null,
        previousDeathCalendar: null,
        requestId: 'req-death-002',
        approverId: 'acc-clan-head',
        approvedAt: new Date().toISOString(),
        lockedAccountId: null,
        revokedRoleIds: [],
      });

      // Đính chính ngày mất: burialPlace không được truyền (undefined) theo hợp đồng PR #25
      const updated = await service.handleMemberDeceasedEvent({
        eventType: GENEALOGY_DEATH_DATE_UPDATED_EVENT,
        eventId: 'req-edit-death-002',
        clanId: CLAN_ID,
        branchId: BRANCH_A_ID,
        profileId: 'prof-ancestor-2',
        fullName: 'Nguyễn Phúc Thịnh',
        deathDate: '2010-04-06',
        deathCalendar: CalendarType.SOLAR,
        previousDeathDate: '2010-04-05',
        previousDeathCalendar: CalendarType.LUNAR,
        requestId: 'req-edit-death-002',
        approverId: 'acc-clan-head',
        approvedAt: new Date().toISOString(),
        lockedAccountId: null,
        revokedRoleIds: [],
      });

      expect(updated.action).toBe('UPDATED');
      expect(state.events).toHaveLength(1);
      expect(state.events[0]).toMatchObject({
        originalDate: '2010-04-06',
        calendar: CalendarType.SOLAR,
        location: 'Nhà thờ Chi Trưởng', // giữ nguyên địa điểm cũ!
      });
      expect(published).toHaveLength(2);
      expect(published[1]).toMatchObject({
        eventType: EVENT_MEMORIAL_UPDATED,
        originalDate: '2010-04-06',
        calendar: CalendarType.SOLAR,
        location: 'Nhà thờ Chi Trưởng',
        previous: expect.objectContaining({
          originalDate: '2010-04-05',
          calendar: CalendarType.LUNAR,
        }),
      });

      // Cập nhật tường minh burialPlace sang địa điểm mới & đổi tên hồ sơ -> đồng bộ cả location và title
      const renamedAndMoved = await service.upsertMemorialForProfile({
        clanId: CLAN_ID,
        branchId: BRANCH_A_ID,
        profileId: 'prof-ancestor-2',
        fullName: 'Cụ Nguyễn Phúc Thịnh (Đời 2)',
        deathDate: '2010-04-06',
        deathCalendar: CalendarType.SOLAR,
        burialPlace: 'Nghĩa trang Gia tộc Đặng Giang',
        actorId: 'acc-clan-head',
      });
      expect(renamedAndMoved.action).toBe('UPDATED');
      expect(state.events[0]).toMatchObject({
        title: 'Ngày giỗ Cụ Nguyễn Phúc Thịnh (Đời 2)',
        location: 'Nghĩa trang Gia tộc Đặng Giang',
      });

      // Cập nhật tường minh burialPlace = null -> xóa địa điểm cũ về null
      const clearedLocation = await service.upsertMemorialForProfile({
        clanId: CLAN_ID,
        branchId: BRANCH_A_ID,
        profileId: 'prof-ancestor-2',
        fullName: 'Cụ Nguyễn Phúc Thịnh (Đời 2)',
        deathDate: '2010-04-06',
        deathCalendar: CalendarType.SOLAR,
        burialPlace: null,
        actorId: 'acc-clan-head',
      });
      expect(clearedLocation.action).toBe('UPDATED');
      expect(state.events[0].location).toBeNull();
    } finally {
      unsub();
    }
  });

  it('tự động nối dây qua GenealogyDomainEventBus.publishMemberDeceased -> tự tạo lịch giỗ', async () => {
    genealogyBus.publishMemberDeceased({
      eventType: GENEALOGY_MEMBER_DECEASED_EVENT,
      eventId: 'req-auto-wire-1',
      clanId: CLAN_ID,
      branchId: null,
      profileId: 'prof-root-ancestor',
      fullName: 'Cụ Thủy Tổ',
      deathDate: '1985-08-15',
      deathCalendar: CalendarType.LUNAR,
      burialPlace: null,
      previousDeathDate: null,
      previousDeathCalendar: null,
      requestId: 'req-auto-wire-1',
      approverId: 'acc-clan-head',
      approvedAt: new Date().toISOString(),
      lockedAccountId: null,
      revokedRoleIds: [],
    });

    // Chờ microtask async listener hoàn tất
    await new Promise((resolve) => setImmediate(resolve));

    expect(state.events).toHaveLength(1);
    expect(state.events[0]).toMatchObject({
      branchId: null,
      title: 'Ngày giỗ Cụ Thủy Tổ',
      sourceProfileId: 'prof-root-ancestor',
    });
  });

  it('đồng bộ lịch giỗ backfill (syncMemorialEvents): đúng phân quyền, áp dụng quy tắc năm nhuận/tháng thiếu và idempotent', async () => {
    const now = new Date();
    state.profiles.push(
      {
        id: 'prof-feb29',
        clanId: CLAN_ID,
        branchId: BRANCH_A_ID,
        accountId: null,
        fullName: 'Cụ Mất 29/02',
        gender: Gender.MALE,
        bio: null,
        birthDate: new Date('1940-01-01'),
        deathDate: new Date('2024-02-29'),
        deathCalendar: CalendarType.SOLAR,
        status: MemberStatus.DECEASED,
        generation: 2,
        portraitMediaId: null,
        phone: null,
        email: null,
        address: null,
        hometown: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'prof-lunar30',
        clanId: CLAN_ID,
        branchId: BRANCH_B_ID,
        accountId: null,
        fullName: 'Cụ Mất 30 Chạp',
        gender: Gender.FEMALE,
        bio: null,
        birthDate: new Date('1942-01-01'),
        deathDate: new Date('2023-12-30'),
        deathCalendar: CalendarType.LUNAR,
        status: MemberStatus.DECEASED,
        generation: 2,
        portraitMediaId: null,
        phone: null,
        email: null,
        address: null,
        hometown: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
    );

    const member = makeUser({
      id: 'acc-member',
      profileId: 'prof-member',
      roles: [],
    });
    const branchHeadA = makeUser({
      id: 'acc-bh-a',
      profileId: 'prof-bh-a',
      roles: [{ type: RoleType.BRANCH_HEAD, clanId: CLAN_ID, branchId: BRANCH_A_ID }],
    });
    const clanHead = makeUser();

    // Thành viên thường bị chặn 403
    await expect(service.syncMemorialEvents(member, {})).rejects.toThrow(ForbiddenException);
    // Trưởng chi A không được sync Chi B -> 403
    await expect(service.syncMemorialEvents(branchHeadA, { branchId: BRANCH_B_ID })).rejects.toThrow(
      ForbiddenException,
    );

    // Trưởng chi A sync mặc định chi của mình cho năm 2026 (29/02 -> 28/02)
    const bulkPublished: ClanEventDomainEvent[] = [];
    const unsubBulk = eventBus.onEvent((ev) => {
      bulkPublished.push(ev);
    });
    try {
      const bhSync = await service.syncMemorialEvents(branchHeadA, { targetYear: 2026 });
      expect(bhSync.createdCount).toBe(1);
      expect(bhSync.events[0]).toMatchObject({
        sourceProfileId: 'prof-feb29',
        solarDate: '2026-02-28',
        fallbackRule: 'SOLAR_FEB29_TO_FEB28',
      });
      expect(bulkPublished[0]?.isBulkSync).toBe(true);
    } finally {
      unsubBulk();
    }

    // Trưởng họ sync toàn họ cho năm 2026: prof-feb29 được SKIPPED, prof-lunar30 tạo mới với 29/12 ÂL (2026-02-16)
    const clanSync = await service.syncMemorialEvents(clanHead, { targetYear: 2026 });
    expect(clanSync.skippedCount).toBe(1);
    expect(clanSync.createdCount).toBe(1);
    const lunar30Event = clanSync.events.find((e) => e.sourceProfileId === 'prof-lunar30');
    expect(lunar30Event).toMatchObject({
      solarDate: '2026-02-16',
      fallbackRule: 'LUNAR_DAY30_TO_DAY29',
    });
    expect(state.events).toHaveLength(2);

    // Chạy lại lần nữa -> 100% SKIPPED, không tạo trùng và KHÔNG mở transaction nhờ prefetch
    state.prisma.$transaction.mockClear();
    const rerun = await service.syncMemorialEvents(clanHead, { targetYear: 2026 });
    expect(rerun.createdCount).toBe(0);
    expect(rerun.updatedCount).toBe(0);
    expect(rerun.skippedCount).toBe(2);
    expect(state.events).toHaveLength(2);
    expect(state.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('giữ nguyên title tùy chỉnh và branchId khi đồng bộ lại lịch giỗ', async () => {
    const now = new Date();
    state.profiles.push({
      id: 'prof-custom',
      clanId: CLAN_ID,
      branchId: BRANCH_A_ID,
      accountId: null,
      fullName: 'Cụ Nguyễn Văn Cũ',
      gender: Gender.MALE,
      bio: null,
      birthDate: new Date('1930-01-01'),
      deathDate: new Date('2015-05-10'),
      deathCalendar: CalendarType.LUNAR,
      status: MemberStatus.DECEASED,
      generation: 1,
      portraitMediaId: null,
      phone: null,
      email: null,
      address: null,
      hometown: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });

    // Giả lập lịch giỗ đã được Trưởng họ đổi title tùy chỉnh & nâng lên Toàn họ (branchId = null)
    state.events.push({
      id: randomUUID(),
      clanId: CLAN_ID,
      branchId: null,
      title: 'Đại lễ giỗ Tổ Đời 1',
      description: 'Mô tả do quản lý viết',
      location: 'Từ đường lớn',
      calendar: CalendarType.LUNAR,
      originalDate: '2015-05-10',
      solarDate: new Date('2026-06-24T00:00:00.000Z'),
      recurringYearly: true,
      sourceProfileId: 'prof-custom',
      cancelled: false,
    });

    // Đổi tên hồ sơ và cập nhật ngày mất -> giữ nguyên title tùy chỉnh & branchId = null
    const updated = await service.upsertMemorialForProfile({
      clanId: CLAN_ID,
      branchId: BRANCH_A_ID,
      profileId: 'prof-custom',
      fullName: 'Cụ Nguyễn Văn Mới',
      deathDate: '2015-05-11',
      deathCalendar: CalendarType.LUNAR,
      actorId: 'acc-clan-head',
    });
    expect(updated.action).toBe('UPDATED');
    expect(state.events[0]).toMatchObject({
      title: 'Đại lễ giỗ Tổ Đời 1',
      branchId: null,
      originalDate: '2015-05-11',
    });
  });

  it('cập nhật thầm lặng khi lịch giỗ đã hủy nhận death_date_updated mà không phát EVENT_MEMORIAL_UPDATED', async () => {
    const published: ClanEventDomainEvent[] = [];
    const unsub = eventBus.onEvent((ev) => {
      published.push(ev);
    });

    try {
      await service.handleMemberDeceasedEvent({
        eventType: GENEALOGY_MEMBER_DECEASED_EVENT,
        eventId: 'req-death-cancelled',
        clanId: CLAN_ID,
        branchId: BRANCH_A_ID,
        profileId: 'prof-cancelled',
        fullName: 'Cụ Đã Hủy Lịch',
        deathDate: '2000-03-10',
        deathCalendar: CalendarType.SOLAR,
        burialPlace: 'Nhà thờ',
        previousDeathDate: null,
        previousDeathCalendar: null,
        requestId: 'req-death-cancelled',
        approverId: 'acc-clan-head',
        approvedAt: new Date().toISOString(),
        lockedAccountId: null,
        revokedRoleIds: [],
      });

      // Quản lý hủy lịch giỗ
      state.events[0].cancelled = true;
      published.length = 0;
      const auditCountBefore = state.auditLogs.length;

      const updated = await service.handleMemberDeceasedEvent({
        eventType: GENEALOGY_DEATH_DATE_UPDATED_EVENT,
        eventId: 'req-edit-cancelled',
        clanId: CLAN_ID,
        branchId: BRANCH_A_ID,
        profileId: 'prof-cancelled',
        fullName: 'Cụ Đã Hủy Lịch',
        deathDate: '2000-03-12',
        deathCalendar: CalendarType.SOLAR,
        previousDeathDate: '2000-03-10',
        previousDeathCalendar: CalendarType.SOLAR,
        requestId: 'req-edit-cancelled',
        approverId: 'acc-clan-head',
        approvedAt: new Date().toISOString(),
        lockedAccountId: null,
        revokedRoleIds: [],
      });

      expect(updated.action).toBe('UPDATED');
      expect(state.events[0]).toMatchObject({
        originalDate: '2000-03-12',
        cancelled: true,
      });
      expect(state.auditLogs.length).toBe(auditCountBefore + 1);
      expect(published).toHaveLength(0);
    } finally {
      unsub();
    }
  });
});
