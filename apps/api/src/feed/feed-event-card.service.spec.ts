import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AccountStatus,
  CalendarType,
  ContentStatus,
  MemberStatus,
  PostEmbedType,
  Prisma,
  RoleType,
} from '@prisma/client';
import { ForbiddenException, BadRequestException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { ANONYMOUS_MEMORIAL_TITLE } from '../events/event-display.helper';
import {
  ClanEventDomainEvent,
  EVENT_CANCELLED,
  EVENT_CREATED,
  EVENT_MEMORIAL_GENERATED,
  EVENT_MEMORIAL_UPDATED,
  EVENT_UPDATED,
  EventDomainEventBus,
} from '../events/event.events';
import { PrismaService } from '../prisma/prisma.service';
import { FeedContextService } from './feed-context.service';
import { FeedEmbedService } from './feed-embed.service';
import { FeedEventCardService } from './feed-event-card.service';
import { FeedService } from './feed.service';

interface MockPostRow {
  id: string;
  clanId: string;
  branchId: string | null;
  authorId: string;
  category: string;
  content: string;
  embedType: PostEmbedType;
  embedPayload: Record<string, unknown> | null;
  pinned: boolean;
  official: boolean;
  status: ContentStatus;
  createdAt: Date;
}

interface MockProfileRow {
  id: string;
  clanId: string;
  branchId: string | null;
  fullName: string;
  status: MemberStatus;
  generation: number | null;
  deathDate: Date | null;
  deathCalendar: CalendarType | null;
  branch: { name: string } | null;
}

interface MockEventRow {
  id: string;
  clanId: string;
  branchId: string | null;
  sourceProfileId: string | null;
  title: string;
  description: string | null;
  location: string | null;
  calendar: CalendarType;
  originalDate: string;
  solarDate: Date | null;
  recurringYearly: boolean;
  cancelled: boolean;
  branch: { name: string } | null;
}

interface MockAccountRow {
  id: string;
  status: AccountStatus;
  profile: { id: string; clanId: string; status: MemberStatus } | null;
  accountProfileLinks: Array<{
    clanId: string;
    profile: { id: string; clanId: string; status: MemberStatus };
  }>;
  roles: Array<{ type: RoleType; clanId: string; branchId: string | null; validTo: Date | null }>;
}

describe('FeedEventCardService — B3-17 Phần 1 (Thẻ bảng tin sự kiện & lịch giỗ tự động)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const branchA = '22222222-2222-4222-8222-222222222221';
  const branchB = '22222222-2222-4222-8222-222222222222';
  const memorialEventId = '33333333-3333-4333-8333-333333333301';
  const clanEventId = '33333333-3333-4333-8333-333333333302';
  const branchAEventId = '33333333-3333-4333-8333-333333333303';
  const profileDeceasedId = '44444444-4444-4444-8444-444444444401';
  const profileRemovedId = '44444444-4444-4444-8444-444444444402';

  const clanHeadAccountId = 'acc-clan-head';
  const branchHeadAAccountId = 'acc-branch-head-a';
  const techSupportAccountId = 'acc-tech-support';
  const lockedAccountId = 'acc-locked';
  const removedProfileAccountId = 'acc-removed-profile';

  const clanHeadUser: AuthUser = {
    id: clanHeadAccountId,
    profileId: 'prof-clan-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-clan-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  const formerManagerUser: AuthUser = {
    id: branchHeadAAccountId,
    profileId: 'prof-branch-head-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-branch-head-a' }],
    roles: [],
  };

  const activeBranchHeadAUser: AuthUser = {
    id: branchHeadAAccountId,
    profileId: 'prof-branch-head-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-branch-head-a' }],
    roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchA }],
  };

  const memberA: AuthUser = {
    id: 'acc-member-a',
    profileId: 'prof-member-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-member-a' }],
    roles: [],
  };

  const memberB: AuthUser = {
    id: 'acc-member-b',
    profileId: 'prof-member-b',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-member-b' }],
    roles: [],
  };

  function makeHarness(options?: {
    profiles?: MockProfileRow[];
    events?: MockEventRow[];
    accounts?: MockAccountRow[];
    initialPosts?: MockPostRow[];
    simulateUniqueRaceOnFirstCreate?: boolean;
  }) {
    const posts: MockPostRow[] = [...(options?.initialPosts ?? [])];
    const profiles: MockProfileRow[] = options?.profiles ?? [
      {
        id: profileDeceasedId,
        clanId,
        branchId: branchA,
        fullName: 'Nguyễn Văn Cụ Tổ',
        status: MemberStatus.DECEASED,
        generation: 3,
        deathDate: new Date('1990-05-15T00:00:00.000Z'),
        deathCalendar: CalendarType.LUNAR,
        branch: { name: 'Chi Trưởng' },
      },
      {
        id: profileRemovedId,
        clanId,
        branchId: null,
        fullName: 'Nguyễn Văn Đã Xóa',
        status: MemberStatus.REMOVED,
        generation: 4,
        deathDate: new Date('1995-03-10T00:00:00.000Z'),
        deathCalendar: CalendarType.SOLAR,
        branch: null,
      },
      {
        id: 'prof-clan-head',
        clanId,
        branchId: branchA,
        fullName: 'Trưởng Họ',
        status: MemberStatus.ALIVE,
        generation: 5,
        deathDate: null,
        deathCalendar: null,
        branch: { name: 'Chi Trưởng' },
      },
      {
        id: 'prof-branch-head-a',
        clanId,
        branchId: branchA,
        fullName: 'Trưởng Chi Trưởng',
        status: MemberStatus.ALIVE,
        generation: 5,
        deathDate: null,
        deathCalendar: null,
        branch: { name: 'Chi Trưởng' },
      },
      {
        id: 'prof-member-a',
        clanId,
        branchId: branchA,
        fullName: 'Thành Viên Chi A',
        status: MemberStatus.ALIVE,
        generation: 6,
        deathDate: null,
        deathCalendar: null,
        branch: { name: 'Chi Trưởng' },
      },
      {
        id: 'prof-member-b',
        clanId,
        branchId: branchB,
        fullName: 'Thành Viên Chi B',
        status: MemberStatus.ALIVE,
        generation: 6,
        deathDate: null,
        deathCalendar: null,
        branch: { name: 'Chi Thứ' },
      },
    ];
    const accounts: MockAccountRow[] = options?.accounts ?? [
      {
        id: clanHeadAccountId,
        status: AccountStatus.ACTIVE,
        profile: { id: 'prof-clan-head', clanId, status: MemberStatus.ALIVE },
        accountProfileLinks: [],
        roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null, validTo: null }],
      },
      {
        id: branchHeadAAccountId,
        status: AccountStatus.ACTIVE,
        profile: { id: 'prof-branch-head-a', clanId, status: MemberStatus.ALIVE },
        accountProfileLinks: [],
        roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchA, validTo: null }],
      },
      {
        id: memberA.id,
        status: AccountStatus.ACTIVE,
        profile: { id: 'prof-member-a', clanId, status: MemberStatus.ALIVE },
        accountProfileLinks: [],
        roles: [],
      },
      {
        id: techSupportAccountId,
        status: AccountStatus.ACTIVE,
        profile: { id: 'prof-tech', clanId, status: MemberStatus.ALIVE },
        accountProfileLinks: [],
        roles: [{ type: RoleType.TECH_SUPPORT, clanId, branchId: null, validTo: null }],
      },
      {
        id: lockedAccountId,
        status: AccountStatus.LOCKED,
        profile: { id: 'prof-locked', clanId, status: MemberStatus.ALIVE },
        accountProfileLinks: [],
        roles: [],
      },
      {
        id: removedProfileAccountId,
        status: AccountStatus.ACTIVE,
        profile: { id: profileRemovedId, clanId, status: MemberStatus.REMOVED },
        accountProfileLinks: [],
        roles: [],
      },
    ];
    const events: MockEventRow[] = options?.events ?? [
      {
        id: memorialEventId,
        clanId,
        branchId: branchA,
        sourceProfileId: profileDeceasedId,
        title: 'Ngày giỗ Nguyễn Văn Cụ Tổ',
        description: 'Lịch giỗ tự động của Nguyễn Văn Cụ Tổ',
        location: 'Nhà thờ Chi Trưởng',
        calendar: CalendarType.LUNAR,
        originalDate: '04-15',
        solarDate: new Date('2026-05-31T00:00:00.000Z'),
        recurringYearly: true,
        cancelled: false,
        branch: { name: 'Chi Trưởng' },
      },
      {
        id: '33333333-3333-4333-8333-333333333399',
        clanId,
        branchId: null,
        sourceProfileId: profileRemovedId,
        title: 'Ngày giỗ Nguyễn Văn Đã Xóa',
        description: 'Lịch giỗ tự động',
        location: 'Nghĩa trang riêng',
        calendar: CalendarType.LUNAR,
        originalDate: '04-15',
        solarDate: new Date('2026-05-31T00:00:00.000Z'),
        recurringYearly: true,
        cancelled: false,
        branch: null,
      },
      {
        id: clanEventId,
        clanId,
        branchId: null,
        sourceProfileId: null,
        title: 'Đại hội Dòng họ 2027',
        description: 'Họp mặt toàn họ thường niên',
        location: 'Từ đường họ Nguyễn',
        calendar: CalendarType.SOLAR,
        originalDate: '2027-08-15',
        solarDate: new Date('2027-08-15T00:00:00.000Z'),
        recurringYearly: false,
        cancelled: false,
        branch: null,
      },
      {
        id: branchAEventId,
        clanId,
        branchId: branchA,
        sourceProfileId: null,
        title: 'Họp mặt Chi Trưởng',
        description: 'Nội bộ Chi Trưởng',
        location: 'Nhà thờ Chi Trưởng',
        calendar: CalendarType.SOLAR,
        originalDate: '2027-09-20',
        solarDate: new Date('2027-09-20T00:00:00.000Z'),
        recurringYearly: false,
        cancelled: false,
        branch: { name: 'Chi Trưởng' },
      },
    ];

    let seq = 1;
    let racePending = Boolean(options?.simulateUniqueRaceOnFirstCreate);

    const matchesPostWhere = (row: MockPostRow, where?: Record<string, any>): boolean => {
      if (!where) return true;
      if (typeof where.id === 'string' && row.id !== where.id) return false;
      if (Array.isArray(where.id?.in) && !where.id.in.includes(row.id)) return false;
      if (where.clanId && row.clanId !== where.clanId) return false;
      if (where.embedType && row.embedType !== where.embedType) return false;
      if (where.status && row.status !== where.status) return false;
      if ('branchId' in where) {
        if (where.branchId === null && row.branchId !== null) return false;
        if (typeof where.branchId === 'string' && row.branchId !== where.branchId) return false;
        if (Array.isArray(where.branchId?.in)) {
          if (!row.branchId || !where.branchId.in.includes(row.branchId)) return false;
        }
      }
      if (where.embedPayload?.path) {
        const [key] = where.embedPayload.path as string[];
        if (!row.embedPayload || row.embedPayload[key] !== where.embedPayload.equals) return false;
      }
      if (Array.isArray(where.AND) && !where.AND.every((sub: any) => matchesPostWhere(row, sub))) {
        return false;
      }
      if (Array.isArray(where.OR) && !where.OR.some((sub: any) => matchesPostWhere(row, sub))) {
        return false;
      }
      return true;
    };

    const auditLogs: Array<Record<string, unknown>> = [];
    const audit = {
      log: jest.fn(async (entry: Record<string, unknown>) => {
        auditLogs.push(entry);
      }),
    } as unknown as AuditService;

    const prisma: any = {
      $executeRaw: jest.fn(async () => 1),
      $queryRaw: jest.fn(async () => []),
      memberProfile: {
        findFirst: jest.fn(
          async ({ where }: any) =>
            profiles.find(
              (p) => p.id === where.id && (!where.clanId || p.clanId === where.clanId),
            ) ?? null,
        ),
        findUnique: jest.fn(
          async ({ where }: any) => profiles.find((p) => p.id === where.id) ?? null,
        ),
        findMany: jest.fn(async ({ where }: any) =>
          profiles.filter(
            (p) =>
              (!where?.clanId || p.clanId === where.clanId) &&
              (!where?.id?.in || where.id.in.includes(p.id)),
          ),
        ),
      },
      event: {
        findUnique: jest.fn(async ({ where }: any) => {
          return events.find((e) => e.id === where.id) ?? null;
        }),
        findMany: jest.fn(async ({ where }: any) =>
          events.filter(
            (e) =>
              (!where?.clanId || e.clanId === where.clanId) &&
              (!where?.id?.in || where.id.in.includes(e.id)),
          ),
        ),
      },
      account: {
        findUnique: jest.fn(async ({ where }: any) => {
          const found = accounts.find((a) => a.id === where.id);
          if (!found) return null;
          return {
            id: found.id,
            status: found.status,
            profile: found.profile,
            accountProfileLinks: found.accountProfileLinks.filter((l) => l.clanId === clanId),
            roles: found.roles.filter((r) => r.clanId === clanId && !r.validTo),
          };
        }),
      },
      roleAssignment: {
        findFirst: jest.fn(async ({ where }: any) => {
          const requireStatus = where.account?.status as AccountStatus | undefined;
          const matchingAccount = accounts.find((a) => {
            if (requireStatus && a.status !== requireStatus) return false;
            return a.roles.some(
              (r) =>
                r.clanId === where.clanId &&
                r.type === where.type &&
                (where.branchId === undefined || r.branchId === where.branchId) &&
                !r.validTo,
            );
          });
          return matchingAccount ? { accountId: matchingAccount.id } : null;
        }),
      },
      reaction: {
        groupBy: jest.fn(async () => []),
        findMany: jest.fn(async () => []),
      },
      post: {
        findUnique: jest.fn(async ({ where }: any) => {
          const p = posts.find((row) => row.id === where.id);
          if (!p) return null;
          return {
            ...p,
            branch:
              p.branchId === branchA
                ? { name: 'Chi Trưởng' }
                : p.branchId === branchB
                  ? { name: 'Chi Thứ' }
                  : null,
            author: {
              id: p.authorId,
              displayName: 'Trưởng họ',
              avatarMedia: null,
              profile: null,
            },
            attachments: [],
            _count: { comments: 0 },
          };
        }),
        findFirst: jest.fn(async ({ where }: any) => {
          return posts.find((p) => matchesPostWhere(p, where)) ?? null;
        }),
        findMany: jest.fn(async ({ where }: any) =>
          posts
            .filter((p) => matchesPostWhere(p, where))
            .map((p) => ({
              ...p,
              branch:
                p.branchId === branchA
                  ? { name: 'Chi Trưởng' }
                  : p.branchId === branchB
                    ? { name: 'Chi Thứ' }
                    : null,
              author: {
                id: p.authorId,
                displayName: 'Trưởng họ',
                avatarMedia: null,
                profile: null,
              },
              attachments: [],
              _count: { comments: 0 },
            })),
        ),
        create: jest.fn(async ({ data }: any) => {
          if (racePending) {
            racePending = false;
            posts.push({
              id: 'post-winner-race',
              clanId: data.clanId,
              branchId: data.branchId ?? null,
              authorId: data.authorId,
              category: data.category,
              content: 'Bài tạo trước bởi luồng cạnh tranh',
              embedType: data.embedType,
              embedPayload: {
                ...(data.embedPayload as Record<string, unknown>),
                lastSourceEventId: 'race-winner',
              },
              pinned: false,
              official: false,
              status: ContentStatus.PUBLISHED,
              createdAt: new Date('2026-05-01T00:00:00.000Z'),
            });
            throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
              code: 'P2002',
              clientVersion: '6.19.3',
            });
          }
          const created: MockPostRow = {
            id: `post-${seq++}`,
            clanId: data.clanId,
            branchId: data.branchId ?? null,
            authorId: data.authorId,
            category: data.category,
            content: data.content,
            embedType: data.embedType,
            embedPayload: (data.embedPayload as Record<string, unknown>) ?? null,
            pinned: Boolean(data.pinned),
            official: Boolean(data.official),
            status: data.status ?? ContentStatus.PUBLISHED,
            createdAt: new Date(Date.UTC(2026, 4, seq)),
          };
          posts.push(created);
          return created;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const target = posts.find((p) => p.id === where.id);
          if (!target) throw new Error('Not found');
          if ('branchId' in data) target.branchId = data.branchId;
          if ('content' in data) target.content = data.content;
          if ('category' in data) target.category = data.category;
          if ('status' in data) target.status = data.status;
          if ('pinned' in data) target.pinned = data.pinned;
          if ('embedPayload' in data) {
            target.embedPayload = data.embedPayload as Record<string, unknown>;
          }
          return {
            ...target,
            branch:
              target.branchId === branchA
                ? { name: 'Chi Trưởng' }
                : target.branchId === branchB
                  ? { name: 'Chi Thứ' }
                  : null,
            author: {
              id: target.authorId,
              displayName: 'Trưởng họ',
              avatarMedia: null,
              profile: null,
            },
            attachments: [],
            _count: { comments: 0 },
          };
        }),
      },
    };
    prisma.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma));

    const eventBus = new EventDomainEventBus();
    const service = new FeedEventCardService(prisma as unknown as PrismaService, audit, eventBus);
    service.onModuleInit();

    const policy = new PolicyService();
    const feedService = new FeedService(prisma as unknown as PrismaService, policy, audit);
    const context = new FeedContextService(prisma as unknown as PrismaService, policy);
    const embedService = new FeedEmbedService(prisma as unknown as PrismaService, context);

    return {
      service,
      eventBus,
      feedService,
      context,
      embedService,
      posts,
      profiles,
      events,
      accounts,
      auditLogs,
      prisma,
    };
  }

  function buildMemorialEvent(overrides: Partial<ClanEventDomainEvent> = {}): ClanEventDomainEvent {
    return {
      eventType: EVENT_MEMORIAL_GENERATED,
      eventId: 'evt-mem-1',
      entityId: memorialEventId,
      clanId,
      branchId: branchA,
      scope: 'TRONG_CHI',
      kind: 'LICH_GIO',
      title: 'Ngày giỗ Nguyễn Văn Cụ Tổ',
      description: 'Lịch giỗ tự động của Nguyễn Văn Cụ Tổ',
      location: 'Nhà thờ Chi Trưởng',
      calendar: CalendarType.LUNAR,
      originalDate: '04-15',
      solarDate: '2026-05-31',
      lunarDate: null,
      recurringYearly: true,
      sourceProfileId: profileDeceasedId,
      cancelled: false,
      fallbackRule: null,
      actorId: branchHeadAAccountId,
      reason: 'Tự động sinh lịch giỗ (UC-15)',
      occurredAt: '2026-05-01T00:00:00.000Z',
      ...overrides,
    };
  }

  function buildClanEvent(overrides: Partial<ClanEventDomainEvent> = {}): ClanEventDomainEvent {
    return {
      eventType: EVENT_CREATED,
      eventId: 'evt-clan-1',
      entityId: clanEventId,
      clanId,
      branchId: null,
      scope: 'TOAN_HO',
      kind: 'SU_KIEN_THUONG',
      title: 'Đại hội Dòng họ 2027',
      description: 'Họp mặt toàn họ thường niên',
      location: 'Từ đường họ Nguyễn',
      calendar: CalendarType.SOLAR,
      originalDate: '2027-08-15',
      solarDate: '2027-08-15',
      lunarDate: null,
      recurringYearly: false,
      sourceProfileId: null,
      cancelled: false,
      fallbackRule: null,
      actorId: clanHeadAccountId,
      reason: null,
      occurredAt: '2026-05-01T00:00:00.000Z',
      ...overrides,
    };
  }

  it('tạo mới thẻ MEMORIAL / EVENT khi nhận event và idempotent tuyệt đối khi phát lại cùng event hoặc sync lại', async () => {
    const { service, posts, auditLogs, events } = makeHarness();

    // 1) Tạo mới thẻ lịch giỗ (MEMORIAL)
    const createdMem = await service.handleClanEvent(buildMemorialEvent());
    expect(createdMem).toEqual({
      action: 'CREATED',
      postId: 'post-1',
      embedType: PostEmbedType.MEMORIAL,
    });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      branchId: branchA,
      authorId: branchHeadAAccountId,
      category: 'GOC_HOAI_NIEM',
      embedType: PostEmbedType.MEMORIAL,
      embedPayload: {
        systemGenerated: true,
        eventId: memorialEventId,
        profileId: profileDeceasedId,
        cancelled: false,
        lastSourceEventId: 'evt-mem-1',
      },
    });
    expect(posts[0].content).toContain('Ngày giỗ Nguyễn Văn Cụ Tổ');

    // 2) Phát lại đúng event cũ -> SKIPPED, không tạo bài thứ 2
    const replaySame = await service.handleClanEvent(buildMemorialEvent());
    expect(replaySame).toEqual({
      action: 'SKIPPED',
      postId: 'post-1',
      embedType: PostEmbedType.MEMORIAL,
    });
    expect(posts).toHaveLength(1);
    expect(auditLogs).toHaveLength(1);

    // 3) Sync lại với eventId mới nhưng dữ liệu không đổi -> SKIPPED, không ghi thừa
    const resyncUnchanged = await service.handleClanEvent(
      buildMemorialEvent({ eventId: 'evt-mem-resync-2' }),
    );
    expect(resyncUnchanged).toEqual({
      action: 'SKIPPED',
      postId: 'post-1',
      embedType: PostEmbedType.MEMORIAL,
    });
    expect(posts).toHaveLength(1);

    // 4) Tạo mới thẻ sự kiện thường (EVENT) khi actorId = null -> tác giả fallback về CLAN_HEAD, AuditLog.actorId giữ null
    const createdClan = await service.handleClanEvent(buildClanEvent({ actorId: null }));
    expect(createdClan).toEqual({
      action: 'CREATED',
      postId: 'post-2',
      embedType: PostEmbedType.EVENT,
    });
    expect(posts[1]).toMatchObject({
      branchId: null,
      authorId: clanHeadAccountId,
      category: 'KY_NIEM_GIA_DINH',
      embedType: PostEmbedType.EVENT,
    });
    expect(auditLogs[auditLogs.length - 1].actorId).toBeNull();

    // 5) Đảm bảo bài thủ công của thành viên (không có systemGenerated=true) không bị ghi đè
    posts.push({
      id: 'post-manual-1',
      clanId,
      branchId: null,
      authorId: memberA.id,
      category: 'KY_NIEM_GIA_DINH',
      content: 'Mọi người nhớ tham gia nhé!',
      embedType: PostEmbedType.EVENT,
      embedPayload: { eventId: clanEventId },
      pinned: false,
      official: false,
      status: ContentStatus.PUBLISHED,
      createdAt: new Date('2026-05-02T00:00:00.000Z'),
    });
    const clanEventRow = events.find((e) => e.id === clanEventId)!;
    clanEventRow.location = 'Hội trường mới';
    const updatedClan = await service.handleClanEvent(
      buildClanEvent({
        eventType: EVENT_UPDATED,
        eventId: 'evt-clan-2',
        location: 'Hội trường mới',
      }),
    );
    expect(updatedClan).toEqual({
      action: 'UPDATED',
      postId: 'post-2',
      embedType: PostEmbedType.EVENT,
    });
    expect(posts.find((p) => p.id === 'post-manual-1')?.content).toBe(
      'Mọi người nhớ tham gia nhé!',
    );
  });

  it('xử lý an toàn race condition P2002 khi 2 tiến trình tạo đồng thời (retry transaction mới, không tạo bài trùng)', async () => {
    const { service, posts, prisma } = makeHarness({ simulateUniqueRaceOnFirstCreate: true });

    const res = await service.handleClanEvent(buildClanEvent());
    expect(res).toEqual({
      action: 'UPDATED',
      postId: 'post-winner-race',
      embedType: PostEmbedType.EVENT,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(posts).toHaveLength(1);
    expect(posts[0].id).toBe('post-winner-race');
    expect(posts[0].content).toContain('Đại hội Dòng họ 2027');
  });

  it('cập nhật lại đúng thẻ bài khi đổi ngày/địa điểm, thu hẹp phạm vi chi, hoặc hủy sự kiện; không tạo bài mới nếu sự kiện hủy chưa từng có thẻ', async () => {
    const { service, posts, events, auditLogs } = makeHarness();

    // Hủy sự kiện chưa từng có thẻ -> SKIPPED
    const clanEventRow = events.find((e) => e.id === clanEventId)!;
    clanEventRow.cancelled = true;
    const cancelMissing = await service.handleClanEvent(
      buildClanEvent({
        eventType: EVENT_CANCELLED,
        eventId: 'evt-cancel-none',
        cancelled: true,
        reason: 'Hủy sớm',
      }),
    );
    expect(cancelMissing.action).toBe('SKIPPED');
    expect(posts).toHaveLength(0);

    // Tạo thẻ lịch giỗ -> cập nhật ngày mới & địa điểm mới -> hủy lịch giỗ
    await service.handleClanEvent(buildMemorialEvent());
    expect(posts).toHaveLength(1);

    events[0].originalDate = '04-16';
    events[0].solarDate = new Date('2026-06-01T00:00:00.000Z');
    events[0].location = 'Từ đường mới';
    const updated = await service.handleClanEvent(
      buildMemorialEvent({
        eventType: EVENT_MEMORIAL_UPDATED,
        eventId: 'evt-mem-2',
        originalDate: '04-16',
        solarDate: '2026-06-01',
        location: 'Từ đường mới',
      }),
    );
    expect(updated).toEqual({
      action: 'UPDATED',
      postId: 'post-1',
      embedType: PostEmbedType.MEMORIAL,
    });
    expect(posts).toHaveLength(1);
    expect(posts[0].content).toContain('04-16');
    expect(posts[0].content).not.toContain('01/06/2026');
    expect(posts[0].content).toContain('Từ đường mới');

    // Hủy lịch giỗ -> cập nhật trạng thái đã hủy trên chính bài đó
    events[0].cancelled = true;
    const cancelled = await service.handleClanEvent(
      buildMemorialEvent({
        eventType: EVENT_CANCELLED,
        eventId: 'evt-mem-3',
        cancelled: true,
        reason: 'Hoãn sang tuần sau',
      }),
    );
    expect(cancelled).toEqual({
      action: 'UPDATED',
      postId: 'post-1',
      embedType: PostEmbedType.MEMORIAL,
    });
    expect(posts[0].content).toContain('[Đã hủy]');
    expect(posts[0].content).toContain('Hoãn sang tuần sau');
    expect(posts[0].embedPayload?.cancelled).toBe(true);
    expect(auditLogs[auditLogs.length - 1].action).toBe('SYSTEM_EVENT_CARD_CANCELLED');

    // Nếu quản lý đã ẩn bài, cập nhật sự kiện KHÔNG tự ý mở lại PUBLISHED
    posts[0].status = ContentStatus.HIDDEN;
    events[0].cancelled = false;
    events[0].solarDate = new Date('2026-06-02T00:00:00.000Z');
    await service.handleClanEvent(
      buildMemorialEvent({
        eventType: EVENT_MEMORIAL_UPDATED,
        eventId: 'evt-mem-4',
        cancelled: false,
        solarDate: '2026-06-02',
      }),
    );
    expect(posts[0].status).toBe(ContentStatus.HIDDEN);
  });

  it('cô lập chặt phạm vi chi (TOAN_HO / TRONG_CHI) và tuân thủ BR-13 (hồ sơ REMOVED hiển thị Khuyết danh)', async () => {
    const { service, feedService, posts, profiles, events } = makeHarness();

    // 1) Guard phòng thủ: sự kiện TRONG_CHI thiếu branchId -> tuyệt đối không mở rộng ra TOAN_HO
    const malformed = await service.handleClanEvent(
      buildClanEvent({
        entityId: branchAEventId,
        scope: 'TRONG_CHI',
        branchId: null,
      }),
    );
    expect(malformed.action).toBe('SKIPPED');
    expect(posts).toHaveLength(0);

    // 2) Tạo thẻ sự kiện nội bộ Chi A -> thành viên Chi A thấy, thành viên Chi B KHÔNG thấy
    await service.handleClanEvent(
      buildClanEvent({
        eventId: 'evt-branch-a-1',
        entityId: branchAEventId,
        scope: 'TRONG_CHI',
        branchId: branchA,
        title: 'Họp mặt Chi Trưởng',
      }),
    );
    const feedForA = await feedService.listPosts(memberA, {});
    const feedForB = await feedService.listPosts(memberB, {});
    expect(feedForA.items).toHaveLength(1);
    expect(feedForA.items[0].scope).toBe('TRONG_CHI');
    expect(feedForA.items[0].embedPayload).toMatchObject({
      eventId: branchAEventId,
      available: true,
      title: 'Họp mặt Chi Trưởng',
    });
    expect(feedForB.items).toHaveLength(0);

    // 3) Tạo thẻ lịch giỗ cho hồ sơ đã REMOVED ngay từ đầu -> content & embedPayload đều che tên
    await service.handleClanEvent(
      buildMemorialEvent({
        eventId: 'evt-removed-1',
        entityId: '33333333-3333-4333-8333-333333333399',
        branchId: null,
        scope: 'TOAN_HO',
        sourceProfileId: profileRemovedId,
        title: 'Ngày giỗ Nguyễn Văn Đã Xóa',
        location: 'Nghĩa trang riêng',
      }),
    );
    const removedCard = posts.find((p) => p.embedPayload?.profileId === profileRemovedId)!;
    expect(removedCard.content).toContain(ANONYMOUS_MEMORIAL_TITLE);
    expect(removedCard.content).not.toContain('Nguyễn Văn Đã Xóa');
    expect(removedCard.content).not.toContain('Nghĩa trang riêng');

    // 4) Hồ sơ ban đầu DECEASED -> tạo thẻ MEMORIAL -> sau đó bị xóa mềm sang REMOVED:
    // khi đọc bảng tin, cả embedPayload lẫn content đều che thành "Khuyết danh" (BR-13)
    await service.handleClanEvent(buildMemorialEvent());
    const beforeRemoveFeed = await feedService.listPosts(memberA, {});
    const memCardBefore = beforeRemoveFeed.items.find(
      (i) => i.embedType === PostEmbedType.MEMORIAL && i.branchId === branchA,
    )!;
    expect(memCardBefore.embedPayload).toMatchObject({
      profileId: profileDeceasedId,
      eventId: memorialEventId,
      available: true,
      cancelled: false,
      fullName: 'Nguyễn Văn Cụ Tổ',
    });

    // Chuyển hồ sơ sang REMOVED và đánh dấu sự kiện hủy
    profiles[0].status = MemberStatus.REMOVED;
    events[0].cancelled = true;
    const afterRemoveFeed = await feedService.listPosts(memberA, {});
    const memCardAfter = afterRemoveFeed.items.find(
      (i) => i.embedType === PostEmbedType.MEMORIAL && i.branchId === branchA,
    )!;
    expect(memCardAfter.content).toBe('[Đã hủy] Lịch giỗ: Ngày giỗ (Khuyết danh)');
    expect(memCardAfter.embedPayload).toMatchObject({
      profileId: null,
      eventId: memorialEventId,
      available: false,
      cancelled: true,
      isAnonymous: true,
      fullName: 'Khuyết danh',
    });
    expect(JSON.stringify(memCardAfter)).not.toContain('Nguyễn Văn Cụ Tổ');
  });

  it('nhận sự kiện tự động thông qua EventDomainEventBus và hủy đăng ký sạch khi onModuleDestroy', async () => {
    const { service, eventBus, posts } = makeHarness();

    eventBus.publishEvent(buildClanEvent());
    await new Promise((resolvePromise) => setImmediate(resolvePromise));
    expect(posts).toHaveLength(1);

    service.onModuleDestroy();
    eventBus.publishEvent(
      buildClanEvent({
        eventId: 'evt-after-destroy',
        entityId: branchAEventId,
        scope: 'TRONG_CHI',
        branchId: branchA,
      }),
    );
    await new Promise((resolvePromise) => setImmediate(resolvePromise));
    expect(posts).toHaveLength(1);
  });

  it('migration partial unique index B3-17 hợp lệ, idempotent và khớp ghi chú schema.prisma', () => {
    const migrationSql = readFileSync(
      resolve(
        __dirname,
        '../../prisma/migrations/20261229190000_add_post_system_event_unique_idx/migration.sql',
      ),
      'utf8',
    );
    const schemaPrisma = readFileSync(resolve(__dirname, '../../prisma/schema.prisma'), 'utf8');

    expect(migrationSql).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS "Post_clanId_system_embed_eventId_key"',
    );
    expect(migrationSql).toContain(`("embedPayload"->>'systemGenerated') = 'true'`);
    expect(migrationSql).toContain(`("embedPayload"->>'eventId') IS NOT NULL`);
    expect(schemaPrisma).toContain('Post_clanId_system_embed_eventId_key');
  });

  it('[P1] BR-13: che nội dung bài lịch giỗ hệ thống khi xem qua bài chia sẻ (SHARE)', async () => {
    const { service, feedService, posts, profiles, events } = makeHarness();

    const created = await service.handleClanEvent(buildMemorialEvent());
    expect(created.postId).toBeTruthy();

    // Sử dụng UUID hợp lệ cho bài gốc để FeedEmbedService chấp nhận targetPostId
    const sharedMemorialPostId = '55555555-5555-4555-8555-555555555501';
    posts[0].id = sharedMemorialPostId;

    posts.push({
      id: 'post-share-memorial',
      clanId,
      branchId: branchA,
      authorId: memberA.id,
      category: 'GOC_HOAI_NIEM',
      content: 'Mọi người cùng nhớ ngày giỗ nhé',
      embedType: PostEmbedType.SHARE,
      embedPayload: { targetType: 'POST', targetPostId: sharedMemorialPostId },
      pinned: false,
      official: false,
      status: ContentStatus.PUBLISHED,
      createdAt: new Date('2026-05-10T00:00:00.000Z'),
    });

    // Hồ sơ chuyển sang REMOVED -> bài chia sẻ KHÔNG được lộ tên thật hay nơi an táng/địa điểm
    profiles[0].status = MemberStatus.REMOVED;
    const feedActive = await feedService.listPosts(memberA, {});
    const shareActive = feedActive.items.find((i) => i.id === 'post-share-memorial')!;
    expect(shareActive.embedPayload).toMatchObject({
      targetType: 'POST',
      targetPostId: sharedMemorialPostId,
      available: true,
      content: 'Lịch giỗ: Ngày giỗ (Khuyết danh)',
    });
    expect(JSON.stringify(shareActive)).not.toContain('Nguyễn Văn Cụ Tổ');
    expect(JSON.stringify(shareActive)).not.toContain('Nhà thờ Chi Trưởng');

    // Sự kiện đồng thời bị hủy -> content trong bài chia sẻ gắn tiền tố [Đã hủy]
    events[0].cancelled = true;
    const feedCancelled = await feedService.listPosts(memberA, {});
    const shareCancelled = feedCancelled.items.find((i) => i.id === 'post-share-memorial')!;
    expect(shareCancelled.embedPayload).toMatchObject({
      targetType: 'POST',
      targetPostId: sharedMemorialPostId,
      available: true,
      content: '[Đã hủy] Lịch giỗ: Ngày giỗ (Khuyết danh)',
    });
    expect(JSON.stringify(shareCancelled)).not.toContain('Nguyễn Văn Cụ Tổ');
  });

  it('[P1] chống race condition out-of-order: luôn chiếu trạng thái Event mới nhất từ DB', async () => {
    const { service, events, posts } = makeHarness();

    // 1) EVENT_CANCELLED tới trước EVENT_CREATED khi DB đã cancelled=true -> cả 2 đều SKIPPED
    const clanEventRow = events.find((e) => e.id === clanEventId)!;
    clanEventRow.cancelled = true;

    const cancelledFirst = await service.handleClanEvent(
      buildClanEvent({
        eventType: EVENT_CANCELLED,
        eventId: 'evt-ooo-cancel-1',
        cancelled: true,
        reason: 'Hủy ngay sau khi tạo',
      }),
    );
    const createdLater = await service.handleClanEvent(
      buildClanEvent({
        eventType: EVENT_CREATED,
        eventId: 'evt-ooo-create-1',
        cancelled: false,
      }),
    );
    expect(cancelledFirst.action).toBe('SKIPPED');
    expect(createdLater.action).toBe('SKIPPED');
    expect(posts).toHaveLength(0);

    // 2) EVENT_UPDATED đã cập nhật DB trước, EVENT_CREATED tới muộn -> không ghi đè location/branchId mới
    const branchRow = events.find((e) => e.id === branchAEventId)!;
    branchRow.location = 'Hội trường Chi Mới';
    const updatedFirst = await service.handleClanEvent(
      buildClanEvent({
        eventType: EVENT_UPDATED,
        eventId: 'evt-ooo-upd-2',
        entityId: branchAEventId,
        scope: 'TRONG_CHI',
        branchId: branchA,
        location: 'Hội trường Chi Mới',
      }),
    );
    expect(updatedFirst.action).toBe('CREATED');
    expect(posts[0].content).toContain('Hội trường Chi Mới');

    const staleCreated = await service.handleClanEvent(
      buildClanEvent({
        eventType: EVENT_CREATED,
        eventId: 'evt-ooo-create-2',
        entityId: branchAEventId,
        scope: 'TOAN_HO',
        branchId: null,
        location: 'Địa điểm cũ',
      }),
    );
    expect(staleCreated.action).toBe('SKIPPED');
    expect(posts[0].branchId).toBe(branchA);
    expect(posts[0].content).toContain('Hội trường Chi Mới');
    expect(posts[0].content).not.toContain('Địa điểm cũ');

    // 3) EVENT_CANCELLED đã chạy trước, EVENT_UPDATED tới muộn -> giữ nguyên nội dung & lý do hủy
    branchRow.cancelled = true;
    await service.handleClanEvent(
      buildClanEvent({
        eventType: EVENT_CANCELLED,
        eventId: 'evt-ooo-cancel-3',
        entityId: branchAEventId,
        scope: 'TRONG_CHI',
        branchId: branchA,
        cancelled: true,
        reason: 'Lý do hủy cần giữ',
      }),
    );
    const staleUpdate = await service.handleClanEvent(
      buildClanEvent({
        eventType: EVENT_UPDATED,
        eventId: 'evt-ooo-upd-3',
        entityId: branchAEventId,
        scope: 'TRONG_CHI',
        branchId: branchA,
        cancelled: false,
      }),
    );
    expect(staleUpdate.action).toBe('SKIPPED');
    expect(posts[0].embedPayload?.cancelled).toBe(true);
    expect(posts[0].content).toContain('Lý do hủy cần giữ');
  });

  it('[P2] resolveAuthorId chặn KTV, tài khoản LOCKED và hồ sơ REMOVED; fallback sang quản lý ACTIVE', async () => {
    const { service, posts, accounts } = makeHarness();

    // KTV thuần túy (vd: SuccessionService chuyển Trưởng họ) -> fallback sang CLAN_HEAD ACTIVE
    await service.handleClanEvent(
      buildMemorialEvent({
        eventId: 'evt-author-ktv',
        actorId: techSupportAccountId,
      }),
    );
    expect(posts[0].authorId).toBe(clanHeadAccountId);

    // Tài khoản LOCKED -> fallback sang CLAN_HEAD ACTIVE
    await service.handleClanEvent(
      buildClanEvent({
        eventId: 'evt-author-locked',
        actorId: lockedAccountId,
      }),
    );
    expect(posts[1].authorId).toBe(clanHeadAccountId);

    // Hồ sơ REMOVED + CLAN_HEAD bị LOCKED -> fallback sang BRANCH_HEAD ACTIVE của chi
    accounts.find((a) => a.id === clanHeadAccountId)!.status = AccountStatus.LOCKED;
    await service.handleClanEvent(
      buildClanEvent({
        eventId: 'evt-author-removed',
        entityId: branchAEventId,
        scope: 'TRONG_CHI',
        branchId: branchA,
        actorId: removedProfileAccountId,
      }),
    );
    expect(posts[2].authorId).toBe(branchHeadAAccountId);
  });

  it('[P2] bảo vệ bài systemGenerated khỏi tự sửa nội dung/chuyên mục và tự xóa khi không còn quyền quản lý', async () => {
    const { service, feedService, posts } = makeHarness();

    const created = await service.handleClanEvent(buildMemorialEvent());
    const postId = created.postId!;

    // 1) Ngay cả tác giả / quản lý cũng không được sửa content hoặc category bài hệ thống
    await expect(
      feedService.updatePost(activeBranchHeadAUser, postId, { content: 'Sửa nội dung thủ công' }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      feedService.updatePost(activeBranchHeadAUser, postId, { category: 'BAO_HY' }),
    ).rejects.toThrow(ForbiddenException);

    // 2) Cựu Trưởng chi (vẫn trùng authorId) không được ẩn/xóa bài hệ thống qua updatePost hoặc deletePost
    await expect(
      feedService.updatePost(formerManagerUser, postId, { status: ContentStatus.DELETED }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      feedService.updatePost(formerManagerUser, postId, { status: ContentStatus.HIDDEN }),
    ).rejects.toThrow(ForbiddenException);
    await expect(feedService.deletePost(formerManagerUser, postId)).rejects.toThrow(
      ForbiddenException,
    );

    // 3) Quản lý đương nhiệm (dù trùng authorId) bắt buộc nhập lý do kiểm duyệt khi ẩn/xóa bài hệ thống
    await expect(
      feedService.updatePost(activeBranchHeadAUser, postId, { status: ContentStatus.HIDDEN }),
    ).rejects.toThrow(BadRequestException);
    await expect(feedService.deletePost(activeBranchHeadAUser, postId)).rejects.toThrow(
      BadRequestException,
    );

    // Có lý do hợp lệ -> ẩn rồi xóa thành công
    const hidden = await feedService.updatePost(activeBranchHeadAUser, postId, {
      status: ContentStatus.HIDDEN,
      reason: 'Tạm ẩn để rà soát thông tin',
    });
    expect(hidden.status).toBe(ContentStatus.HIDDEN);

    const deleted = await feedService.deletePost(activeBranchHeadAUser, postId, {
      reason: 'Gỡ bỏ bài giỗ trùng lặp',
    });
    expect(deleted.status).toBe(ContentStatus.DELETED);
    expect(posts[0].status).toBe(ContentStatus.DELETED);

    // Kiểm tra thêm quyền CLAN_HEAD cho bài toàn họ
    const clanCard = await service.handleClanEvent(buildClanEvent());
    await expect(
      feedService.deletePost(clanHeadUser, clanCard.postId!, { reason: 'Dọn dẹp sự kiện cũ' }),
    ).resolves.toMatchObject({ status: ContentStatus.DELETED });
  });

  it('[P2] không khớp nhầm theo profileId vào bài lịch giỗ cũ đã bị DELETED khi sinh lịch giỗ mới', async () => {
    const { service, events, posts } = makeHarness();

    // Tạo thẻ cho lịch giỗ cũ và quản lý xóa mềm
    const first = await service.handleClanEvent(buildMemorialEvent());
    posts[0].status = ContentStatus.DELETED;

    // Sinh lịch giỗ mới (eventId khác) cho cùng sourceProfileId
    const newMemorialEventId = '33333333-3333-4333-8333-333333333355';
    events.push({
      id: newMemorialEventId,
      clanId,
      branchId: branchA,
      sourceProfileId: profileDeceasedId,
      title: 'Ngày giỗ Nguyễn Văn Cụ Tổ (mới)',
      description: 'Lịch giỗ tái lập',
      location: 'Từ đường Chi Trưởng',
      calendar: CalendarType.LUNAR,
      originalDate: '04-15',
      solarDate: new Date('2027-05-20T00:00:00.000Z'),
      recurringYearly: true,
      cancelled: false,
      branch: { name: 'Chi Trưởng' },
    });

    const second = await service.handleClanEvent(
      buildMemorialEvent({
        eventId: 'evt-mem-new-1',
        entityId: newMemorialEventId,
        title: 'Ngày giỗ Nguyễn Văn Cụ Tổ (mới)',
        solarDate: '2027-05-20',
      }),
    );

    expect(second.action).toBe('CREATED');
    expect(second.postId).not.toBe(first.postId);
    expect(posts).toHaveLength(2);
    expect(posts[0].status).toBe(ContentStatus.DELETED);
    expect(posts[1]).toMatchObject({
      status: ContentStatus.PUBLISHED,
      embedPayload: {
        systemGenerated: true,
        eventId: newMemorialEventId,
        profileId: profileDeceasedId,
      },
    });
  });

  it('[P1][P2][P3] chặn ngập bảng tin khi syncMemorials, cập nhật lần sửa tên thứ 2 cùng eventId, bỏ qua sự kiện một lần đã qua ngày và bài DELETED, đồng bộ hợp đồng FE-1', async () => {
    const { service, feedService, posts, events, auditLogs } = makeHarness();

    // 1) [P1] Đồng bộ hàng loạt (isBulkSync = true) khi chưa có thẻ -> SKIPPED (không ngập bảng tin)
    const bulkSkip = await service.handleClanEvent(
      buildMemorialEvent({
        eventId: 'memorial:gen:bulk-1',
        isBulkSync: true,
      }),
    );
    expect(bulkSkip.action).toBe('SKIPPED');
    expect(posts).toHaveLength(0);

    // 2) [P2] Tạo sự kiện thường một lần đã qua ngày (chưa có thẻ) -> SKIPPED
    const pastEventId = '33333333-3333-4333-8333-333333333377';
    events.push({
      id: pastEventId,
      clanId,
      branchId: null,
      sourceProfileId: null,
      title: 'Sự kiện cũ 2025',
      description: 'Đã kết thúc',
      location: 'Từ đường',
      calendar: CalendarType.SOLAR,
      originalDate: '2025-01-15',
      solarDate: new Date('2025-01-15T00:00:00.000Z'),
      recurringYearly: false,
      cancelled: false,
      branch: null,
    });
    const pastSkip = await service.handleClanEvent(
      buildClanEvent({
        eventType: EVENT_UPDATED,
        eventId: 'evt-past-update',
        entityId: pastEventId,
        title: 'Sự kiện cũ 2025',
        originalDate: '2025-01-15',
        solarDate: '2025-01-15',
      }),
    );
    expect(pastSkip.action).toBe('SKIPPED');
    expect(posts).toHaveLength(0);

    // 3) [P2] Lịch giỗ lặp hằng năm không ghi cứng năm Dương lịch vào Post.content
    await service.handleClanEvent(buildMemorialEvent());
    expect(posts[0].content).not.toContain('31/05/2026');
    expect(posts[0].content).not.toContain('Dương lịch:');

    // 4) [P2] Sửa tên lần thứ 1 và lần thứ 2 trong cùng năm dùng CÙNG eventId cố định -> vẫn cập nhật đúng
    const sharedUpdateEventId = `memorial:upd:${memorialEventId}:2027-05-20`;
    events[0].title = 'Ngày giỗ Cụ Tổ (Sửa lần 1)';
    const firstEdit = await service.handleClanEvent(
      buildMemorialEvent({
        eventType: EVENT_MEMORIAL_UPDATED,
        eventId: sharedUpdateEventId,
        title: 'Ngày giỗ Cụ Tổ (Sửa lần 1)',
      }),
    );
    expect(firstEdit.action).toBe('UPDATED');
    expect(posts[0].content).toContain('Ngày giỗ Cụ Tổ (Sửa lần 1)');

    events[0].title = 'Ngày giỗ Cụ Tổ (Sửa lần 2)';
    const secondEdit = await service.handleClanEvent(
      buildMemorialEvent({
        eventType: EVENT_MEMORIAL_UPDATED,
        eventId: sharedUpdateEventId,
        title: 'Ngày giỗ Cụ Tổ (Sửa lần 2)',
      }),
    );
    expect(secondEdit.action).toBe('UPDATED');
    expect(posts[0].content).toContain('Ngày giỗ Cụ Tổ (Sửa lần 2)');

    // 5) [P2] Đồng bộ hàng loạt VẪN cập nhật thẻ đang tồn tại nếu dữ liệu khác
    events[0].title = 'Ngày giỗ Cụ Tổ (Từ bulk sync)';
    const bulkUpdate = await service.handleClanEvent(
      buildMemorialEvent({
        eventType: EVENT_MEMORIAL_UPDATED,
        eventId: 'memorial:upd:bulk-2',
        isBulkSync: true,
      }),
    );
    expect(bulkUpdate.action).toBe('UPDATED');
    expect(posts[0].content).toContain('Ngày giỗ Cụ Tổ (Từ bulk sync)');

    // 6) [P2] Hợp đồng FE-1: MEMORIAL & EVENT đều trả systemGenerated, lunarDate, fallbackRule, và title
    await service.handleClanEvent(
      buildClanEvent({
        eventId: 'evt-branch-a-contract',
        entityId: branchAEventId,
        scope: 'TRONG_CHI',
        branchId: branchA,
      }),
    );
    const feed = await feedService.listPosts(memberA, {});
    const memItem = feed.items.find((i) => i.embedType === PostEmbedType.MEMORIAL)!;
    const evtItem = feed.items.find((i) => i.embedType === PostEmbedType.EVENT)!;
    expect(memItem.embedPayload).toMatchObject({
      systemGenerated: true,
      eventId: memorialEventId,
      title: 'Ngày giỗ Cụ Tổ (Từ bulk sync)',
      fallbackRule: null,
    });
    expect(memItem.embedPayload).toHaveProperty('lunarDate');
    expect(evtItem.embedPayload).toMatchObject({
      systemGenerated: true,
      eventId: branchAEventId,
      fallbackRule: null,
    });
    expect(evtItem.embedPayload).toHaveProperty('lunarDate');

    // 7) [P2] Thẻ đã DELETED -> bỏ qua cập nhật và không ghi thêm AuditLog
    posts[0].status = ContentStatus.DELETED;
    const auditCountBefore = auditLogs.length;
    events[0].title = 'Ngày giỗ sau khi đã xóa thẻ';
    const afterDelete = await service.handleClanEvent(
      buildMemorialEvent({
        eventType: EVENT_MEMORIAL_UPDATED,
        eventId: 'evt-after-soft-delete',
      }),
    );
    expect(afterDelete.action).toBe('SKIPPED');
    expect(auditLogs).toHaveLength(auditCountBefore);
  });

  it('tự động bỏ ghim (pinned: false) và ghi audit khi thẻ hệ thống đổi phạm vi chi, giữ nguyên pinned khi cùng chi', async () => {
    const { service, events, posts, auditLogs } = makeHarness();
    const scopedEventId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    events.push({
      id: scopedEventId,
      clanId,
      branchId: branchA,
      title: 'Họp mặt Chi Trưởng',
      description: 'Nội dung ban đầu',
      location: 'Nhà thờ chi',
      calendar: CalendarType.SOLAR,
      originalDate: '2027-10-15',
      solarDate: new Date('2027-10-15T00:00:00.000Z'),
      recurringYearly: false,
      sourceProfileId: null,
      cancelled: false,
      branch: { name: 'Chi Trưởng' },
    });

    const created = await service.handleClanEvent(
      buildClanEvent({
        eventId: 'evt-pin-create',
        entityId: scopedEventId,
        scope: 'TRONG_CHI',
        branchId: branchA,
        title: 'Họp mặt Chi Trưởng',
      }),
    );
    expect(created.action).toBe('CREATED');
    const card = posts.find((p) => p.id === created.postId)!;
    const targetEvent = events.find((e) => e.id === scopedEventId)!;
    card.pinned = true;

    // Cập nhật nội dung trong CÙNG chi -> giữ nguyên pinned = true, không ghi đè pinned
    targetEvent.title = 'Họp mặt Chi Trưởng (cập nhật)';
    const sameBranchUpdate = await service.handleClanEvent(
      buildClanEvent({
        eventType: EVENT_UPDATED,
        eventId: 'evt-pin-same-branch',
        entityId: scopedEventId,
        scope: 'TRONG_CHI',
        branchId: branchA,
        title: 'Họp mặt Chi Trưởng (cập nhật)',
      }),
    );
    expect(sameBranchUpdate.action).toBe('UPDATED');
    expect(card.pinned).toBe(true);
    const sameBranchAudit = auditLogs[auditLogs.length - 1]!;
    expect(sameBranchAudit.after).not.toHaveProperty('pinned');

    // Chuyển sự kiện từ Chi Trưởng sang TOAN_HO -> bắt buộc bỏ ghim pinned: false và ghi audit
    targetEvent.branchId = null;
    targetEvent.branch = null;
    const moveScopeUpdate = await service.handleClanEvent(
      buildClanEvent({
        eventType: EVENT_UPDATED,
        eventId: 'evt-pin-move-scope',
        entityId: scopedEventId,
        scope: 'TOAN_HO',
        branchId: null,
        title: 'Họp mặt Chi Trưởng (cập nhật)',
      }),
    );
    expect(moveScopeUpdate.action).toBe('UPDATED');
    expect(card.branchId).toBeNull();
    expect(card.pinned).toBe(false);
    const moveScopeAudit = auditLogs[auditLogs.length - 1]!;
    expect(moveScopeAudit.before).toMatchObject({ branchId: branchA, pinned: true });
    expect(moveScopeAudit.after).toMatchObject({ branchId: null, pinned: false });
  });
});
