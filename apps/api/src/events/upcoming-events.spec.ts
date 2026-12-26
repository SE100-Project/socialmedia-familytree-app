import 'reflect-metadata';
import { BadRequestException, ForbiddenException, ValidationPipe } from '@nestjs/common';
import { CalendarType, Event, MemberStatus, RoleType, VisibilityScope } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { UpcomingEventsQueryDto } from './dto';
import { EventService } from './event.service';

interface MockProfileRow {
  id: string;
  clanId: string;
  branchId: string | null;
  accountId: string | null;
  fullName: string;
  birthDate: Date | null;
  status: MemberStatus;
  branch: { name: string } | null;
  privacy: { birthDateScope: VisibilityScope } | null;
}

describe('EventService.listUpcomingEvents — B3-11 (UC-37): Lịch giỗ & Sinh nhật tôn trọng cau_hinh_rieng_tu', () => {
  const CLAN_ID = '11111111-1111-4111-8111-111111111111';
  const BRANCH_A = '22222222-2222-4222-8222-222222222221';
  const BRANCH_B = '22222222-2222-4222-8222-222222222222';

  const clanHead: AuthUser = {
    id: 'acc-clan-head',
    profileId: 'prof-clan-head',
    clanId: CLAN_ID,
    profileLinks: [{ clanId: CLAN_ID, profileId: 'prof-clan-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId: CLAN_ID, branchId: null }],
  };

  const branchHeadA: AuthUser = {
    id: 'acc-head-a',
    profileId: 'prof-head-a',
    clanId: CLAN_ID,
    profileLinks: [{ clanId: CLAN_ID, profileId: 'prof-head-a' }],
    roles: [{ type: RoleType.BRANCH_HEAD, clanId: CLAN_ID, branchId: BRANCH_A }],
  };

  const memberA: AuthUser = {
    id: 'acc-member-a',
    profileId: 'prof-member-a',
    clanId: CLAN_ID,
    profileLinks: [{ clanId: CLAN_ID, profileId: 'prof-member-a' }],
    roles: [],
  };

  const privateOwnerA: AuthUser = {
    id: 'acc-private-a',
    profileId: 'prof-private-a',
    clanId: CLAN_ID,
    profileLinks: [{ clanId: CLAN_ID, profileId: 'prof-private-a' }],
    roles: [],
  };

  const memberB: AuthUser = {
    id: 'acc-member-b',
    profileId: 'prof-member-b',
    clanId: CLAN_ID,
    profileLinks: [{ clanId: CLAN_ID, profileId: 'prof-member-b' }],
    roles: [],
  };

  const techSupport: AuthUser = {
    id: 'acc-tech',
    profileId: null,
    clanId: CLAN_ID,
    profileLinks: [],
    roles: [{ type: RoleType.TECH_SUPPORT, clanId: CLAN_ID, branchId: null }],
  };

  function makeHarness(seed: { profiles: MockProfileRow[]; events: Event[] }) {
    const branches = new Map([
      [BRANCH_A, { id: BRANCH_A, clanId: CLAN_ID, name: 'Chi Trưởng' }],
      [BRANCH_B, { id: BRANCH_B, clanId: CLAN_ID, name: 'Chi Thứ' }],
    ]);

    const matchesEventWhere = (e: Event, where?: any): boolean => {
      if (!where) return true;
      if (where.AND && !where.AND.every((sub: any) => matchesEventWhere(e, sub))) return false;
      if (where.OR && !where.OR.some((sub: any) => matchesEventWhere(e, sub))) return false;
      if (where.clanId !== undefined && e.clanId !== where.clanId) return false;
      if (where.cancelled !== undefined && e.cancelled !== where.cancelled) return false;
      if (where.recurringYearly !== undefined && e.recurringYearly !== where.recurringYearly) {
        return false;
      }
      if (where.branchId !== undefined) {
        if (where.branchId === null && e.branchId !== null) return false;
        if (typeof where.branchId === 'string' && e.branchId !== where.branchId) return false;
        if (where.branchId?.in && !where.branchId.in.includes(e.branchId)) return false;
      }
      if (where.sourceProfileId !== undefined) {
        if (where.sourceProfileId === null && e.sourceProfileId !== null) return false;
        if (where.sourceProfileId?.not === null && e.sourceProfileId === null) return false;
      }
      if (where.solarDate !== undefined) {
        if (!e.solarDate) return false;
        const ms = e.solarDate.getTime();
        if (where.solarDate.gte && ms < where.solarDate.gte.getTime()) return false;
        if (where.solarDate.lte && ms > where.solarDate.lte.getTime()) return false;
      }
      return true;
    };

    const prisma: any = {
      memberProfile: {
        findUnique: jest.fn(
          async ({ where }: { where: { id: string } }) =>
            seed.profiles.find((p) => p.id === where.id) ?? null,
        ),
        findMany: jest.fn(async ({ where }: any) =>
          seed.profiles.filter((p) => {
            if (where?.id?.in && !where.id.in.includes(p.id)) return false;
            if (where?.clanId && p.clanId !== where.clanId) return false;
            if (where?.status && p.status !== where.status) return false;
            if (where?.branchId && p.branchId !== where.branchId) return false;
            if (where?.birthDate?.not === null && p.birthDate === null) return false;
            return true;
          }),
        ),
      },
      event: {
        findMany: jest.fn(async ({ where }: any) =>
          seed.events
            .filter((e) => matchesEventWhere(e, where))
            .map((e) => ({
              ...e,
              branch: e.branchId ? { name: branches.get(e.branchId)?.name ?? null } : null,
            })),
        ),
      },
    };

    const audit = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const service = new EventService(
      prisma as unknown as PrismaService,
      new PolicyService(),
      audit,
    );
    return { service };
  }

  function makeBaseData() {
    const profiles: MockProfileRow[] = [
      {
        id: 'prof-clan-head',
        clanId: CLAN_ID,
        branchId: BRANCH_A,
        accountId: clanHead.id,
        fullName: 'Trưởng Họ',
        birthDate: null,
        status: MemberStatus.ALIVE,
        branch: { name: 'Chi Trưởng' },
        privacy: null,
      },
      {
        id: 'prof-head-a',
        clanId: CLAN_ID,
        branchId: BRANCH_A,
        accountId: branchHeadA.id,
        fullName: 'Trưởng Chi A',
        birthDate: null,
        status: MemberStatus.ALIVE,
        branch: { name: 'Chi Trưởng' },
        privacy: null,
      },
      {
        id: 'prof-member-a',
        clanId: CLAN_ID,
        branchId: BRANCH_A,
        accountId: memberA.id,
        fullName: 'Thành Viên A',
        birthDate: null,
        status: MemberStatus.ALIVE,
        branch: { name: 'Chi Trưởng' },
        privacy: null,
      },
      {
        id: 'prof-member-b',
        clanId: CLAN_ID,
        branchId: BRANCH_B,
        accountId: memberB.id,
        fullName: 'Thành Viên B',
        birthDate: null,
        status: MemberStatus.ALIVE,
        branch: { name: 'Chi Thứ' },
        privacy: null,
      },
      // 1) Sinh nhật PRIVATE ở Chi A (1990-02-10)
      {
        id: 'prof-private-a',
        clanId: CLAN_ID,
        branchId: BRANCH_A,
        accountId: privateOwnerA.id,
        fullName: 'Nguyễn Riêng Tư',
        birthDate: new Date('1990-02-10T00:00:00.000Z'),
        status: MemberStatus.ALIVE,
        branch: { name: 'Chi Trưởng' },
        privacy: { birthDateScope: VisibilityScope.PRIVATE },
      },
      // 2) Sinh nhật BRANCH ở Chi A (1995-02-15)
      {
        id: 'prof-branch-a',
        clanId: CLAN_ID,
        branchId: BRANCH_A,
        accountId: 'acc-branch-only-a',
        fullName: 'Nguyễn Trong Chi A',
        birthDate: new Date('1995-02-15T00:00:00.000Z'),
        status: MemberStatus.ALIVE,
        branch: { name: 'Chi Trưởng' },
        privacy: { birthDateScope: VisibilityScope.BRANCH },
      },
      // 3) Sinh nhật CLAN ở Chi B (1996-02-29 — ngày nhuận!)
      {
        id: 'prof-clan-leap-b',
        clanId: CLAN_ID,
        branchId: BRANCH_B,
        accountId: 'acc-leap-b',
        fullName: 'Nguyễn Ngày Nhuận',
        birthDate: new Date('1996-02-29T00:00:00.000Z'),
        status: MemberStatus.ALIVE,
        branch: { name: 'Chi Thứ' },
        privacy: { birthDateScope: VisibilityScope.CLAN },
      },
      // 4) Hồ sơ DECEASED có birthDate -> KHÔNG bao giờ xuất hiện như SINH_NHAT
      {
        id: 'prof-deceased',
        clanId: CLAN_ID,
        branchId: BRANCH_A,
        accountId: null,
        fullName: 'Cụ Đã Mất',
        birthDate: new Date('1940-02-12T00:00:00.000Z'),
        status: MemberStatus.DECEASED,
        branch: { name: 'Chi Trưởng' },
        privacy: null,
      },
      // 5) Hồ sơ REMOVED có birthDate -> KHÔNG bao giờ xuất hiện như SINH_NHAT (BR-13)
      {
        id: 'prof-removed',
        clanId: CLAN_ID,
        branchId: BRANCH_A,
        accountId: null,
        fullName: 'Hồ Sơ Đã Xóa',
        birthDate: new Date('1988-02-14T00:00:00.000Z'),
        status: MemberStatus.REMOVED,
        branch: { name: 'Chi Trưởng' },
        privacy: null,
      },
    ];

    const events: Event[] = [
      {
        id: 'ev-memorial-1',
        clanId: CLAN_ID,
        branchId: null,
        title: 'Ngày giỗ Cụ Đã Mất',
        description: 'Lịch giỗ tự động',
        location: 'Nhà thờ Tổ',
        calendar: CalendarType.SOLAR,
        originalDate: '2010-02-12',
        solarDate: new Date('2026-02-12T00:00:00.000Z'),
        recurringYearly: true,
        sourceProfileId: 'prof-deceased',
        cancelled: false,
      },
      {
        id: 'ev-cancelled-1',
        clanId: CLAN_ID,
        branchId: null,
        title: 'Sự kiện đã hủy',
        description: null,
        location: null,
        calendar: CalendarType.SOLAR,
        originalDate: '2026-02-18',
        solarDate: new Date('2026-02-18T00:00:00.000Z'),
        recurringYearly: false,
        sourceProfileId: null,
        cancelled: true,
      },
    ];

    return { profiles, events };
  }

  it('gộp đúng lịch giỗ + sinh nhật theo thứ tự ngày và tôn trọng ma trận cau_hinh_rieng_tu (PRIVATE / BRANCH / CLAN)', async () => {
    const { service } = makeHarness(makeBaseData());

    // 1) Thành viên Chi A: thấy LICH_GIO + sinh nhật BRANCH của Chi A + sinh nhật CLAN (ngày nhuận -> 28/02/2026);
    //    KHÔNG thấy sinh nhật PRIVATE, DECEASED, REMOVED hay sự kiện đã hủy!
    const resMemberA = await service.listUpcomingEvents(memberA, {
      from: '2026-02-01',
      days: 30,
    });
    expect(
      resMemberA.items.map((i) => ({ kind: i.kind, date: i.solarDate, id: i.sourceProfileId })),
    ).toEqual([
      { kind: 'LICH_GIO', date: '2026-02-12', id: 'prof-deceased' },
      { kind: 'SINH_NHAT', date: '2026-02-15', id: 'prof-branch-a' },
      { kind: 'SINH_NHAT', date: '2026-02-28', id: 'prof-clan-leap-b' },
    ]);
    // Kiểm tra chiếu sinh nhật ngày nhuận 29/02 -> 28/02 năm không nhuận (2026) & tuổi tròn = 30
    const leapItem = resMemberA.items[2];
    expect(leapItem.fallbackRule).toBe('SOLAR_FEB29_TO_FEB28');
    expect(leapItem.turningAge).toBe(30);
    expect(JSON.stringify(resMemberA)).not.toContain('Nguyễn Riêng Tư');
    expect(JSON.stringify(resMemberA)).not.toContain('Hồ Sơ Đã Xóa');
    expect(JSON.stringify(resMemberA)).not.toContain('Sự kiện đã hủy');

    // 2) Thành viên Chi B: chỉ thấy LICH_GIO toàn họ + sinh nhật CLAN; KHÔNG thấy sinh nhật BRANCH của Chi A hay PRIVATE!
    const resMemberB = await service.listUpcomingEvents(memberB, {
      from: '2026-02-01',
      days: 30,
    });
    expect(resMemberB.items.map((i) => i.sourceProfileId)).toEqual([
      'prof-deceased',
      'prof-clan-leap-b',
    ]);
    expect(JSON.stringify(resMemberB)).not.toContain('Nguyễn Trong Chi A');
    expect(JSON.stringify(resMemberB)).not.toContain('Nguyễn Riêng Tư');

    // 3) Trưởng chi A: thấy BRANCH + CLAN, vẫn KHÔNG thấy PRIVATE của thành viên Chi A!
    const resBranchHeadA = await service.listUpcomingEvents(branchHeadA, {
      from: '2026-02-01',
      days: 30,
    });
    expect(resBranchHeadA.items.map((i) => i.sourceProfileId)).toEqual([
      'prof-deceased',
      'prof-branch-a',
      'prof-clan-leap-b',
    ]);

    // 4) Chủ hồ sơ PRIVATE: tự thấy sinh nhật PRIVATE của chính mình!
    const resOwner = await service.listUpcomingEvents(privateOwnerA, {
      from: '2026-02-01',
      days: 30,
      kind: 'SINH_NHAT',
    });
    expect(resOwner.items.map((i) => i.sourceProfileId)).toEqual([
      'prof-private-a',
      'prof-branch-a',
      'prof-clan-leap-b',
    ]);
    expect(resOwner.items[0].turningAge).toBe(36);

    // 5) Trưởng họ: thấy đầy đủ PRIVATE + BRANCH + CLAN + LICH_GIO (vẫn loại DECEASED/REMOVED khỏi SINH_NHAT)
    const resHead = await service.listUpcomingEvents(clanHead, {
      from: '2026-02-01',
      days: 30,
    });
    expect(resHead.items.map((i) => ({ kind: i.kind, id: i.sourceProfileId }))).toEqual([
      { kind: 'SINH_NHAT', id: 'prof-private-a' },
      { kind: 'LICH_GIO', id: 'prof-deceased' },
      { kind: 'SINH_NHAT', id: 'prof-branch-a' },
      { kind: 'SINH_NHAT', id: 'prof-clan-leap-b' },
    ]);
  });

  it('hỗ trợ lọc kind=LICH_GIO / SINH_NHAT, includeBirthdays=false, chặn branchId ngoài quyền (403) và KTV (403)', async () => {
    const { service } = makeHarness(makeBaseData());

    const memorialsOnly = await service.listUpcomingEvents(clanHead, {
      from: '2026-02-01',
      days: 30,
      kind: 'LICH_GIO',
    });
    expect(memorialsOnly.items.map((i) => i.kind)).toEqual(['LICH_GIO']);

    const withoutBirthdays = await service.listUpcomingEvents(clanHead, {
      from: '2026-02-01',
      days: 30,
      includeBirthdays: false,
    });
    expect(withoutBirthdays.items.every((i) => i.kind !== 'SINH_NHAT')).toBe(true);

    // Thành viên Chi A lọc branchId = Chi B -> 403
    await expect(
      service.listUpcomingEvents(memberA, { from: '2026-02-01', branchId: BRANCH_B }),
    ).rejects.toThrow(ForbiddenException);

    // KTV không có hồ sơ -> 403
    await expect(service.listUpcomingEvents(techSupport, { from: '2026-02-01' })).rejects.toThrow(
      ForbiddenException,
    );

    // ValidationPipe
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    const parsed = (await pipe.transform(
      { kind: 'SINH_NHAT', includeBirthdays: 'true', days: '45' },
      { type: 'query', metatype: UpcomingEventsQueryDto },
    )) as UpcomingEventsQueryDto;
    expect(parsed).toMatchObject({ kind: 'SINH_NHAT', includeBirthdays: true, days: 45 });

    await expect(
      pipe.transform({ kind: 'INVALID' }, { type: 'query', metatype: UpcomingEventsQueryDto }),
    ).rejects.toThrow(BadRequestException);
  });
});
