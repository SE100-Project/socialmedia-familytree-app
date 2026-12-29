import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CalendarType,
  ContentStatus,
  MemberStatus,
  PostEmbedType,
  Prisma,
  RoleType,
} from '@prisma/client';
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
        id: clanEventId,
        clanId,
        branchId: null,
        sourceProfileId: null,
        title: 'Đại hội Dòng họ 2026',
        description: 'Họp mặt toàn họ thường niên',
        location: 'Từ đường họ Nguyễn',
        calendar: CalendarType.SOLAR,
        originalDate: '2026-08-15',
        solarDate: new Date('2026-08-15T00:00:00.000Z'),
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
        originalDate: '2026-09-20',
        solarDate: new Date('2026-09-20T00:00:00.000Z'),
        recurringYearly: false,
        cancelled: false,
        branch: { name: 'Chi Trưởng' },
      },
    ];

    let seq = 1;
    let racePending = Boolean(options?.simulateUniqueRaceOnFirstCreate);

    const matchesPostWhere = (row: MockPostRow, where?: Record<string, any>): boolean => {
      if (!where) return true;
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
        findMany: jest.fn(async ({ where }: any) =>
          events.filter(
            (e) =>
              (!where?.clanId || e.clanId === where.clanId) &&
              (!where?.id?.in || where.id.in.includes(e.id)),
          ),
        ),
      },
      roleAssignment: {
        findFirst: jest.fn(async ({ where }: any) => {
          if (where.type === RoleType.CLAN_HEAD && where.clanId === clanId) {
            return { accountId: clanHeadAccountId };
          }
          if (
            where.type === RoleType.BRANCH_HEAD &&
            where.clanId === clanId &&
            where.branchId === branchA
          ) {
            return { accountId: branchHeadAAccountId };
          }
          return null;
        }),
      },
      reaction: {
        groupBy: jest.fn(async () => []),
        findMany: jest.fn(async () => []),
      },
      post: {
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
          if ('embedPayload' in data) {
            target.embedPayload = data.embedPayload as Record<string, unknown>;
          }
          return target;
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
      title: 'Đại hội Dòng họ 2026',
      description: 'Họp mặt toàn họ thường niên',
      location: 'Từ đường họ Nguyễn',
      calendar: CalendarType.SOLAR,
      originalDate: '2026-08-15',
      solarDate: '2026-08-15',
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
    const { service, posts, auditLogs } = makeHarness();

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

    // 4) Tạo mới thẻ sự kiện thường (EVENT) khi actorId = null -> fallback về CLAN_HEAD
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
    expect(posts[0].content).toContain('Đại hội Dòng họ 2026');
  });

  it('cập nhật lại đúng thẻ bài khi đổi ngày/địa điểm, thu hẹp phạm vi chi, hoặc hủy sự kiện; không tạo bài mới nếu sự kiện hủy chưa từng có thẻ', async () => {
    const { service, posts, events, auditLogs } = makeHarness();

    // Hủy sự kiện chưa từng có thẻ -> SKIPPED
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
    expect(posts[0].content).toContain('01/06/2026');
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
});
