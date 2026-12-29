import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ContentStatus,
  FundScope,
  MemberStatus,
  PostEmbedType,
  Prisma,
  RoleType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import {
  CAMPAIGN_CLOSED,
  CAMPAIGN_CREATED,
  CAMPAIGN_UPDATED,
  CampaignDomainEvent,
  CONTRIBUTION_APPROVED,
  CONTRIBUTION_HONOR_CHANGED,
  ContributionDomainEvent,
  FundDomainEventBus,
} from '../funds/fund.events';
import { PrismaService } from '../prisma/prisma.service';
import { FeedFundCardService } from './feed-fund-card.service';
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

interface MockCampaignRow {
  id: string;
  fundId: string;
  name: string;
  purpose: string | null;
  targetAmount: Prisma.Decimal | null;
  startAt: Date | null;
  endAt: Date | null;
  closedAt: Date | null;
  fund: {
    id: string;
    clanId: string;
    branchId: string | null;
    scope: FundScope;
    name: string;
    branch: { name: string } | null;
  };
}

describe('FeedFundCardService — B3-17 Phần 2 (Thẻ đợt huy động quỹ & FR-36)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const branchA = '22222222-2222-4222-8222-222222222221';
  const branchB = '22222222-2222-4222-8222-222222222222';
  const clanFundId = '33333333-3333-4333-8333-333333333301';
  const branchAFundId = '33333333-3333-4333-8333-333333333302';
  const clanCampaignId = '44444444-4444-4444-8444-444444444401';
  const branchACampaignId = '44444444-4444-4444-8444-444444444402';
  const contrib1Id = '55555555-5555-4555-8555-555555555501';
  const contrib2Id = '55555555-5555-4555-8555-555555555502';
  const contrib3Id = '55555555-5555-4555-8555-555555555503';

  const clanHeadAccountId = 'acc-clan-head';
  const branchHeadAAccountId = 'acc-branch-head-a';
  const donorPublicAccountId = 'acc-donor-public';
  const donorAnonAccountId = 'acc-donor-anon';
  const donorRemovedAccountId = 'acc-donor-removed';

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
    simulateUniqueRaceOnFirstCreate?: boolean;
    progressByCampaignId?: Record<string, { raisedAmount: number; contributionCount: number }>;
  }) {
    const posts: MockPostRow[] = [];
    const progressMap = options?.progressByCampaignId ?? {
      [clanCampaignId]: { raisedAmount: 3_500_000, contributionCount: 2 },
      [branchACampaignId]: { raisedAmount: 1_000_000, contributionCount: 1 },
    };

    const campaigns: MockCampaignRow[] = [
      {
        id: clanCampaignId,
        fundId: clanFundId,
        name: 'Khuyến học mùa xuân 2027',
        purpose: 'Trao học bổng con cháu học giỏi',
        targetAmount: new Prisma.Decimal(50_000_000),
        startAt: new Date('2027-01-01T00:00:00.000+07:00'),
        endAt: new Date('2027-03-31T23:59:59.999+07:00'),
        closedAt: null,
        fund: {
          id: clanFundId,
          clanId,
          branchId: null,
          scope: FundScope.CLAN,
          name: 'Quỹ Khuyến học Toàn họ',
          branch: null,
        },
      },
      {
        id: branchACampaignId,
        fundId: branchAFundId,
        name: 'Tu sửa từ đường Chi Trưởng',
        purpose: 'Lợp lại mái ngói nhà thờ Chi Trưởng',
        targetAmount: new Prisma.Decimal(20_000_000),
        startAt: new Date('2027-01-10T00:00:00.000+07:00'),
        endAt: new Date('2027-04-30T23:59:59.999+07:00'),
        closedAt: null,
        fund: {
          id: branchAFundId,
          clanId,
          branchId: branchA,
          scope: FundScope.BRANCH,
          name: 'Quỹ Chi Trưởng',
          branch: { name: 'Chi Trưởng' },
        },
      },
    ];

    const profiles = [
      {
        id: 'prof-member-a',
        clanId,
        branchId: branchA,
        accountId: memberA.id,
        fullName: 'Thành Viên Chi A',
        status: MemberStatus.ALIVE,
      },
      {
        id: 'prof-member-b',
        clanId,
        branchId: branchB,
        accountId: memberB.id,
        fullName: 'Thành Viên Chi B',
        status: MemberStatus.ALIVE,
      },
      {
        id: 'prof-donor-public',
        clanId,
        branchId: branchA,
        accountId: donorPublicAccountId,
        fullName: 'Nguyễn Văn Công Khai',
        status: MemberStatus.ALIVE,
      },
      {
        id: 'prof-donor-anon',
        clanId,
        branchId: branchA,
        accountId: donorAnonAccountId,
        fullName: 'Trần Thị Ẩn Danh',
        status: MemberStatus.ALIVE,
      },
      {
        id: 'prof-donor-removed',
        clanId,
        branchId: branchA,
        accountId: donorRemovedAccountId,
        fullName: 'Lê Văn Đã Xóa Mềm',
        status: MemberStatus.REMOVED,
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
      $queryRaw: jest.fn(async (sql: unknown, ...rest: unknown[]) => {
        const text = Array.isArray(sql)
          ? sql.join('?')
          : ((sql as { strings?: readonly string[] })?.strings ?? []).join('?');
        const values = Array.isArray(sql)
          ? rest
          : ((sql as { values?: readonly unknown[] })?.values ?? []);
        if (text.includes('ContributionRequest')) {
          const ids = (values[0] as string[]) ?? [];
          return ids
            .filter((id) => progressMap[id])
            .map((id) => ({
              campaignId: id,
              raisedAmount: new Prisma.Decimal(progressMap[id].raisedAmount),
              contributionCount: progressMap[id].contributionCount,
            }));
        }
        return [];
      }),
      accountProfileLink: {
        findMany: jest.fn(async () => []),
      },
      memberProfile: {
        findUnique: jest.fn(
          async ({ where }: any) => profiles.find((p) => p.id === where.id) ?? null,
        ),
        findMany: jest.fn(async ({ where }: any) =>
          profiles.filter(
            (p) =>
              (!where?.clanId || p.clanId === where.clanId) &&
              (!where?.accountId?.in || where.accountId.in.includes(p.accountId)),
          ),
        ),
      },
      campaign: {
        findUnique: jest.fn(
          async ({ where }: { where: { id: string } }) =>
            campaigns.find((c) => c.id === where.id) ?? null,
        ),
        findMany: jest.fn(async ({ where }: any) =>
          campaigns.filter(
            (c) =>
              (!where?.id?.in || where.id.in.includes(c.id)) &&
              (!where?.fund?.clanId || c.fund.clanId === where.fund.clanId),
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
              id: 'post-race-winner',
              clanId: data.clanId,
              branchId: data.branchId ?? null,
              authorId: data.authorId,
              category: data.category,
              content: 'Thẻ tạo trước bởi luồng cạnh tranh',
              embedType: data.embedType,
              embedPayload: {
                ...(data.embedPayload as Record<string, unknown>),
                lastCampaignOccurredAt: '2027-01-01T00:00:00.000Z',
                processedEventIds: ['race-winner-event'],
              },
              pinned: false,
              official: false,
              status: ContentStatus.PUBLISHED,
              createdAt: new Date('2027-01-01T00:00:00.000Z'),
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
            createdAt: new Date(Date.UTC(2027, 0, seq)),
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

    const fundBus = new FundDomainEventBus();
    const service = new FeedFundCardService(prisma as unknown as PrismaService, audit, fundBus);
    service.onModuleInit();

    const policy = new PolicyService();
    const feedService = new FeedService(prisma as unknown as PrismaService, policy, audit);

    return { service, fundBus, feedService, posts, campaigns, auditLogs, prisma };
  }

  function buildCampaignEvent(overrides: Partial<CampaignDomainEvent> = {}): CampaignDomainEvent {
    return {
      eventType: CAMPAIGN_CREATED,
      eventId: 'evt-camp-1',
      entityId: clanCampaignId,
      clanId,
      branchId: null,
      fundId: clanFundId,
      fundName: 'Quỹ Khuyến học Toàn họ',
      name: 'Khuyến học mùa xuân 2027',
      purpose: 'Trao học bổng con cháu học giỏi',
      targetAmount: 50_000_000,
      startDate: '2027-01-01',
      endDate: '2027-03-31',
      closedAt: null,
      actorId: clanHeadAccountId,
      occurredAt: '2027-01-01T08:00:00.000Z',
      ...overrides,
    };
  }

  function buildContributionEvent(
    overrides: Partial<ContributionDomainEvent> = {},
  ): ContributionDomainEvent {
    return {
      eventType: CONTRIBUTION_APPROVED,
      eventId: 'evt-contrib-1',
      entityId: contrib1Id,
      campaignId: clanCampaignId,
      fundId: clanFundId,
      clanId,
      branchId: null,
      contributorAccountId: donorPublicAccountId,
      honorConsent: true,
      actorId: clanHeadAccountId,
      occurredAt: '2027-01-05T09:00:00.000Z',
      ...overrides,
    };
  }

  it('tạo, cập nhật, đóng đợt huy động (mỗi đợt 1 thẻ) và chống trùng theo eventId + ngược thứ tự occurredAt', async () => {
    const { service, feedService, posts, campaigns, auditLogs } = makeHarness();

    // 1) CAMPAIGN_CREATED -> tạo 1 thẻ FUNDRAISING
    const created = await service.handleFundEvent(buildCampaignEvent());
    expect(created).toEqual({
      action: 'CREATED',
      postId: 'post-1',
      campaignId: clanCampaignId,
    });
    expect(posts).toHaveLength(1);
    expect(posts[0].embedType).toBe(PostEmbedType.FUNDRAISING);
    expect(posts[0].branchId).toBeNull();
    expect(posts[0].content).toContain('Khuyến học mùa xuân 2027');

    // 2) Phát lại đúng eventId cũ -> SKIPPED, không tạo bài thứ 2 và không ghi thêm AuditLog
    const duplicate = await service.handleFundEvent(buildCampaignEvent());
    expect(duplicate).toEqual({
      action: 'SKIPPED',
      postId: 'post-1',
      campaignId: clanCampaignId,
    });
    expect(posts).toHaveLength(1);
    expect(auditLogs).toHaveLength(1);

    // 3) CAMPAIGN_UPDATED mới hơn -> cập nhật trên cùng 1 bài
    const updated = await service.handleFundEvent(
      buildCampaignEvent({
        eventType: CAMPAIGN_UPDATED,
        eventId: 'evt-camp-2',
        name: 'Khuyến học mùa xuân 2027 (Mở rộng)',
        targetAmount: 60_000_000,
        occurredAt: '2027-01-02T10:00:00.000Z',
      }),
    );
    expect(updated).toEqual({
      action: 'UPDATED',
      postId: 'post-1',
      campaignId: clanCampaignId,
    });
    expect(posts).toHaveLength(1);
    expect(posts[0].content).toContain('Khuyến học mùa xuân 2027 (Mở rộng)');

    // 4) CAMPAIGN_UPDATED có occurredAt CŨ HƠN đến muộn -> SKIPPED, không ghi đè dữ liệu mới
    const staleUpdate = await service.handleFundEvent(
      buildCampaignEvent({
        eventType: CAMPAIGN_UPDATED,
        eventId: 'evt-camp-stale',
        name: 'Tên cũ đến muộn',
        occurredAt: '2027-01-02T09:00:00.000Z',
      }),
    );
    expect(staleUpdate.action).toBe('SKIPPED');
    expect(posts[0].content).not.toContain('Tên cũ đến muộn');

    // 5) CAMPAIGN_CLOSED -> cập nhật trạng thái đã đóng trên thẻ
    const closedAt = '2027-03-31T16:59:59.000Z';
    campaigns[0].closedAt = new Date(closedAt);
    const closed = await service.handleFundEvent(
      buildCampaignEvent({
        eventType: CAMPAIGN_CLOSED,
        eventId: 'evt-camp-3',
        name: 'Khuyến học mùa xuân 2027 (Mở rộng)',
        closedAt,
        occurredAt: closedAt,
      }),
    );
    expect(closed).toEqual({
      action: 'UPDATED',
      postId: 'post-1',
      campaignId: clanCampaignId,
    });
    expect(posts[0].content).toContain('[Đã đóng]');
    expect(posts[0].embedPayload?.isClosed).toBe(true);
    expect(posts[0].embedPayload?.closedAt).toBe(closedAt);

    // Khi đọc qua FeedService -> hydrate isClosed = true
    const feed = await feedService.listPosts(memberA, {});
    expect(feed.items[0].embedPayload).toMatchObject({
      campaignId: clanCampaignId,
      available: true,
      isClosed: true,
      closedAt,
    });
  });

  it('xử lý an toàn race condition P2002 (retry transaction mới, không tạo 2 thẻ)', async () => {
    const { service, posts, prisma } = makeHarness({ simulateUniqueRaceOnFirstCreate: true });

    const res = await service.handleFundEvent(
      buildCampaignEvent({ occurredAt: '2027-01-01T09:00:00.000Z' }),
    );
    expect(res).toEqual({
      action: 'UPDATED',
      postId: 'post-race-winner',
      campaignId: clanCampaignId,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(posts).toHaveLength(1);
  });

  it('tuân thủ chặt FR-36 & BR-13: chỉ vinh danh khi honorConsent=true, gỡ tên ngay khi honor-changed=false, chặn event cũ đến sau, không lộ tên ẩn danh/REMOVED', async () => {
    const { service, feedService, posts } = makeHarness();

    await service.handleFundEvent(buildCampaignEvent());

    // 1) Đóng góp 1 có honorConsent = true -> hiện tên "Nguyễn Văn Công Khai", KHÔNG lộ số tiền đóng góp cá nhân
    const approvedPublic = await service.handleFundEvent(
      buildContributionEvent({
        eventId: 'evt-c1-approve',
        entityId: contrib1Id,
        contributorAccountId: donorPublicAccountId,
        honorConsent: true,
        occurredAt: '2027-01-05T09:00:00.000Z',
      }),
    );
    expect(approvedPublic.action).toBe('UPDATED');
    expect(posts[0].content).toContain('Nguyễn Văn Công Khai');

    // 2) Đóng góp 2 có honorConsent = false (ẩn danh) -> TUYỆT ĐỐI không hiện "Trần Thị Ẩn Danh"
    await service.handleFundEvent(
      buildContributionEvent({
        eventId: 'evt-c2-approve-anon',
        entityId: contrib2Id,
        contributorAccountId: donorAnonAccountId,
        honorConsent: false,
        occurredAt: '2027-01-05T10:00:00.000Z',
      }),
    );
    expect(posts[0].content).not.toContain('Trần Thị Ẩn Danh');
    expect(JSON.stringify(posts[0].embedPayload)).not.toContain('Trần Thị Ẩn Danh');

    // 3) Đóng góp 3 từ hồ sơ REMOVED dù honorConsent = true -> che theo BR-13, không hiện tên thật
    await service.handleFundEvent(
      buildContributionEvent({
        eventId: 'evt-c3-removed',
        entityId: contrib3Id,
        contributorAccountId: donorRemovedAccountId,
        honorConsent: true,
        occurredAt: '2027-01-05T11:00:00.000Z',
      }),
    );
    expect(posts[0].content).not.toContain('Lê Văn Đã Xóa Mềm');
    expect(JSON.stringify(posts[0].embedPayload)).not.toContain('Lê Văn Đã Xóa Mềm');

    // 4) Người đóng góp 1 đổi ý -> CONTRIBUTION_HONOR_CHANGED (honorConsent = false) -> GỠ NGAY TÊN!
    const revoked = await service.handleFundEvent(
      buildContributionEvent({
        eventType: CONTRIBUTION_HONOR_CHANGED,
        eventId: 'evt-c1-revoke',
        entityId: contrib1Id,
        contributorAccountId: donorPublicAccountId,
        honorConsent: false,
        occurredAt: '2027-01-06T08:00:00.000Z',
      }),
    );
    expect(revoked.action).toBe('UPDATED');
    expect(posts[0].content).not.toContain('Nguyễn Văn Công Khai');
    expect(JSON.stringify(posts[0].embedPayload)).not.toContain('Nguyễn Văn Công Khai');

    // 5) Event CONTRIBUTION_APPROVED (honorConsent = true) cũ hơn (T1 < T2) đến muộn -> SKIPPED, không hiện lại tên!
    const lateOldApprove = await service.handleFundEvent(
      buildContributionEvent({
        eventType: CONTRIBUTION_APPROVED,
        eventId: 'evt-c1-late-replay-new-id',
        entityId: contrib1Id,
        contributorAccountId: donorPublicAccountId,
        honorConsent: true,
        occurredAt: '2027-01-05T09:30:00.000Z',
      }),
    );
    expect(lateOldApprove.action).toBe('SKIPPED');
    expect(posts[0].content).not.toContain('Nguyễn Văn Công Khai');

    // 6) Người đóng góp 2 đổi ý từ ẩn danh sang đồng ý -> hiện tên "Trần Thị Ẩn Danh" trên cả content & hydrated payload
    await service.handleFundEvent(
      buildContributionEvent({
        eventType: CONTRIBUTION_HONOR_CHANGED,
        eventId: 'evt-c2-opt-in',
        entityId: contrib2Id,
        contributorAccountId: donorAnonAccountId,
        honorConsent: true,
        occurredAt: '2027-01-07T08:00:00.000Z',
      }),
    );
    const feed = await feedService.listPosts(memberA, {});
    expect(feed.items[0].content).toContain('Trần Thị Ẩn Danh');
    expect(feed.items[0].content).not.toContain('Nguyễn Văn Công Khai');
    expect(feed.items[0].embedPayload).toMatchObject({
      campaignId: clanCampaignId,
      available: true,
      raisedAmount: 3_500_000,
      contributionCount: 2,
      honoredContributors: ['Trần Thị Ẩn Danh'],
    });
  });

  it('cô lập chặt phạm vi chi (branchId === null -> TOAN_HO, khác null -> TRONG_CHI) và nhận sự kiện tự động qua FundDomainEventBus', async () => {
    const { service, fundBus, feedService, posts } = makeHarness();

    // Đợt quỹ Chi A phát qua FundDomainEventBus
    fundBus.publishEvent(
      buildCampaignEvent({
        eventId: 'evt-branch-a-create',
        entityId: branchACampaignId,
        branchId: branchA,
        fundId: branchAFundId,
        fundName: 'Quỹ Chi Trưởng',
        name: 'Tu sửa từ đường Chi Trưởng',
        actorId: branchHeadAAccountId,
      }),
    );
    await new Promise((resolvePromise) => setImmediate(resolvePromise));

    expect(posts).toHaveLength(1);
    expect(posts[0].branchId).toBe(branchA);

    // Thành viên Chi A xem được; thành viên Chi B KHÔNG thấy thẻ quỹ Chi A
    const feedA = await feedService.listPosts(memberA, {});
    const feedB = await feedService.listPosts(memberB, {});
    expect(feedA.items).toHaveLength(1);
    expect(feedA.items[0].scope).toBe('TRONG_CHI');
    expect(feedA.items[0].branchId).toBe(branchA);
    expect(feedB.items).toHaveLength(0);

    // Hủy đăng ký bus khi destroy module
    service.onModuleDestroy();
    fundBus.publishEvent(buildCampaignEvent({ eventId: 'evt-after-destroy' }));
    await new Promise((resolvePromise) => setImmediate(resolvePromise));
    expect(posts).toHaveLength(1);
  });

  it('migration partial unique index B3-17b hợp lệ, idempotent và khớp ghi chú schema.prisma', () => {
    const migrationSql = readFileSync(
      resolve(
        __dirname,
        '../../prisma/migrations/20261229193000_add_post_system_campaign_unique_idx/migration.sql',
      ),
      'utf8',
    );
    const schemaPrisma = readFileSync(resolve(__dirname, '../../prisma/schema.prisma'), 'utf8');

    expect(migrationSql).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS "Post_clanId_system_embed_campaignId_key"',
    );
    expect(migrationSql).toContain(`("embedPayload"->>'systemGenerated') = 'true'`);
    expect(migrationSql).toContain(`("embedPayload"->>'campaignId') IS NOT NULL`);
    expect(schemaPrisma).toContain('Post_clanId_system_embed_campaignId_key');
  });
});
