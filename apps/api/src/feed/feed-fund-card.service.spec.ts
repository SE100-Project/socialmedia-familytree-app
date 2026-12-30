import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BadRequestException, ForbiddenException, Logger } from '@nestjs/common';
import {
  AccountStatus,
  ContentStatus,
  FundScope,
  MemberStatus,
  PostEmbedType,
  Prisma,
  RequestStatus,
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

interface MockContributionRow {
  id: string;
  campaignId: string;
  requesterId: string;
  amount: number;
  status: RequestStatus;
  honorConsent: boolean;
  reversed: boolean;
  createdAt: Date;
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

describe('FeedFundCardService — B3-17 Phần 2 (Thẻ đợt huy động quỹ, live hydration & FR-36)', () => {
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
  const techSupportAccountId = 'acc-tech-support';
  const lockedAccountId = 'acc-locked';

  const clanHeadUser: AuthUser = {
    id: clanHeadAccountId,
    profileId: 'prof-clan-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-clan-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  const formerClanHeadUser: AuthUser = {
    id: clanHeadAccountId,
    profileId: 'prof-clan-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-clan-head' }],
    roles: [],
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
    simulateUniqueRaceOnFirstCreate?: boolean;
    initialContributions?: MockContributionRow[];
  }) {
    const posts: MockPostRow[] = [];
    const contributions: MockContributionRow[] = [...(options?.initialContributions ?? [])];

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
        id: 'prof-clan-head',
        clanId,
        branchId: branchA,
        accountId: clanHeadAccountId,
        fullName: 'Trưởng Họ',
        status: MemberStatus.ALIVE,
      },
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

    const accounts: MockAccountRow[] = [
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
        id: donorAnonAccountId,
        status: AccountStatus.ACTIVE,
        profile: { id: 'prof-donor-anon', clanId, status: MemberStatus.ALIVE },
        accountProfileLinks: [],
        roles: [],
      },
      {
        id: donorPublicAccountId,
        status: AccountStatus.ACTIVE,
        profile: { id: 'prof-donor-public', clanId, status: MemberStatus.ALIVE },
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
        roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null, validTo: null }],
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

    const hydratePostRow = (p: MockPostRow) => ({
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
    });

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
        if (text.includes('ranked_honors')) {
          const ids = (values[0] as string[]) ?? [];
          const cap = Number(values[2] ?? 20);
          const byCampaign = new Map<string, Map<string, number>>();
          for (const c of contributions) {
            if (!ids.includes(c.campaignId)) continue;
            if (c.status !== RequestStatus.APPROVED || !c.honorConsent || c.reversed) continue;
            let donorMap = byCampaign.get(c.campaignId);
            if (!donorMap) {
              donorMap = new Map<string, number>();
              byCampaign.set(c.campaignId, donorMap);
            }
            const ts = c.createdAt.getTime();
            const prevTs = donorMap.get(c.requesterId) ?? -Infinity;
            if (ts > prevTs) donorMap.set(c.requesterId, ts);
          }
          const out: Array<{ campaignId: string; requesterId: string }> = [];
          for (const [campaignId, donorMap] of byCampaign.entries()) {
            const ranked = Array.from(donorMap.entries())
              .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
              .slice(0, cap);
            for (const [requesterId] of ranked) {
              out.push({ campaignId, requesterId });
            }
          }
          return out;
        }
        if (text.includes('ContributionRequest')) {
          const ids = (values[0] as string[]) ?? [];
          const buckets = new Map<string, { raised: number; count: number }>();
          for (const c of contributions) {
            if (!ids.includes(c.campaignId)) continue;
            if (c.status !== RequestStatus.APPROVED || c.reversed) continue;
            const cur = buckets.get(c.campaignId) ?? { raised: 0, count: 0 };
            cur.raised += c.amount;
            cur.count += 1;
            buckets.set(c.campaignId, cur);
          }
          return Array.from(buckets.entries()).map(([campaignId, v]) => ({
            campaignId,
            raisedAmount: new Prisma.Decimal(v.raised),
            contributionCount: v.count,
          }));
        }
        return [];
      }),
      accountProfileLink: {
        findMany: jest.fn(async () => []),
      },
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
              (!where?.accountId?.in || where.accountId.in.includes(p.accountId)),
          ),
        ),
      },
      contributionRequest: {
        findMany: jest.fn(async ({ where }: any) =>
          contributions
            .filter((c) => {
              if (where?.campaignId?.in && !where.campaignId.in.includes(c.campaignId)) {
                return false;
              }
              if (where?.status && c.status !== where.status) return false;
              if (where?.honorConsent !== undefined && c.honorConsent !== where.honorConsent) {
                return false;
              }
              if (where?.transaction?.is?.reversedBy?.is === null && c.reversed) return false;
              return true;
            })
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
            .map((c) => ({ campaignId: c.campaignId, requesterId: c.requesterId })),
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
      account: {
        findUnique: jest.fn(async ({ where }: any) => {
          const acc = accounts.find((a) => a.id === where.id);
          if (!acc) return null;
          return {
            id: acc.id,
            status: acc.status,
            profile: acc.profile,
            accountProfileLinks: acc.accountProfileLinks.filter((l) => l.clanId === clanId),
            roles: acc.roles.filter((r) => r.clanId === clanId && !r.validTo),
          };
        }),
      },
      roleAssignment: {
        findFirst: jest.fn(async ({ where }: any) => {
          const accWhere = where.account;
          const requireStatus = accWhere?.status as AccountStatus | undefined;
          const forbidTechSupport = accWhere?.roles?.none?.type === RoleType.TECH_SUPPORT;
          const requireValidProfile = Array.isArray(accWhere?.OR);
          const matching = accounts.find((a) => {
            if (requireStatus && a.status !== requireStatus) return false;
            if (
              forbidTechSupport &&
              a.roles.some(
                (r) => r.clanId === where.clanId && r.type === RoleType.TECH_SUPPORT && !r.validTo,
              )
            ) {
              return false;
            }
            if (requireValidProfile) {
              const directOk =
                a.profile &&
                a.profile.clanId === where.clanId &&
                a.profile.status !== MemberStatus.REMOVED;
              const linkOk = a.accountProfileLinks.some(
                (l) => l.clanId === where.clanId && l.profile.status !== MemberStatus.REMOVED,
              );
              if (!directOk && !linkOk) return false;
            }
            return a.roles.some(
              (r) =>
                r.clanId === where.clanId &&
                r.type === where.type &&
                (where.branchId === undefined || r.branchId === where.branchId) &&
                !r.validTo,
            );
          });
          return matching ? { accountId: matching.id } : null;
        }),
      },
      reaction: {
        groupBy: jest.fn(async () => []),
        findMany: jest.fn(async () => []),
      },
      post: {
        findUnique: jest.fn(async ({ where }: any) => {
          const p = posts.find((row) => row.id === where.id);
          return p ? hydratePostRow(p) : null;
        }),
        findFirst: jest.fn(async ({ where }: any) => {
          return posts.find((p) => matchesPostWhere(p, where)) ?? null;
        }),
        findMany: jest.fn(async ({ where }: any) =>
          posts.filter((p) => matchesPostWhere(p, where)).map(hydratePostRow),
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
          if ('category' in data) target.category = data.category;
          if ('status' in data) target.status = data.status;
          if ('pinned' in data) target.pinned = data.pinned;
          if ('embedPayload' in data) {
            target.embedPayload = data.embedPayload as Record<string, unknown>;
          }
          return hydratePostRow(target);
        }),
      },
    };
    prisma.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma));

    const fundBus = new FundDomainEventBus();
    const service = new FeedFundCardService(prisma as unknown as PrismaService, audit, fundBus);
    service.onModuleInit();

    const policy = new PolicyService();
    const feedService = new FeedService(prisma as unknown as PrismaService, policy, audit);

    return {
      service,
      fundBus,
      feedService,
      posts,
      campaigns,
      profiles,
      accounts,
      contributions,
      auditLogs,
      prisma,
    };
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

  it('tạo, cập nhật, đóng đợt huy động (state-based projection), nội dung gọn và không lưu snapshot contributionHonors', async () => {
    const { service, feedService, posts, campaigns, auditLogs } = makeHarness();

    const created = await service.handleFundEvent(buildCampaignEvent());
    expect(created).toEqual({
      action: 'CREATED',
      postId: 'post-1',
      campaignId: clanCampaignId,
    });
    expect(posts).toHaveLength(1);
    expect(posts[0].embedType).toBe(PostEmbedType.FUNDRAISING);
    expect(posts[0].branchId).toBeNull();
    expect(posts[0].content).toBe(
      'Đợt huy động quỹ dòng họ: Khuyến học mùa xuân 2027 (Quỹ Khuyến học Toàn họ) · Trao học bổng con cháu học giỏi',
    );
    expect(posts[0].embedPayload).not.toHaveProperty('contributionHonors');
    expect(posts[0].embedPayload).not.toHaveProperty('raisedAmount');
    expect(posts[0].embedPayload).not.toHaveProperty('contributionCount');

    // Replay eventId cũ -> SKIPPED
    const duplicate = await service.handleFundEvent(buildCampaignEvent());
    expect(duplicate.action).toBe('SKIPPED');
    expect(auditLogs).toHaveLength(1);

    // CAMPAIGN_UPDATED mới hơn -> cập nhật theo trạng thái thật trong DB
    campaigns[0].name = 'Khuyến học mùa xuân 2027 (Mở rộng)';
    campaigns[0].targetAmount = new Prisma.Decimal(60_000_000);
    const updated = await service.handleFundEvent(
      buildCampaignEvent({
        eventType: CAMPAIGN_UPDATED,
        eventId: 'evt-camp-2',
        occurredAt: '2027-01-02T10:00:00.000Z',
      }),
    );
    expect(updated.action).toBe('UPDATED');
    expect(posts[0].content).toContain('Khuyến học mùa xuân 2027 (Mở rộng)');

    // Event cũ hơn đến muộn -> SKIPPED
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

    // CAMPAIGN_CLOSED -> cập nhật trạng thái đã đóng trên thẻ hiện có
    const closedAt = '2027-03-31T16:59:59.000Z';
    campaigns[0].closedAt = new Date(closedAt);
    const closed = await service.handleFundEvent(
      buildCampaignEvent({
        eventType: CAMPAIGN_CLOSED,
        eventId: 'evt-camp-3',
        closedAt,
        occurredAt: closedAt,
      }),
    );
    expect(closed.action).toBe('UPDATED');
    expect(posts[0].content).toContain('[Đã đóng]');

    // Xóa targetAmount trên DB -> systemGenerated trả live null (không kẹt giá trị cũ)
    campaigns[0].targetAmount = null;
    const feed = await feedService.listPosts(memberA, {});
    expect(feed.items[0].embedPayload).toMatchObject({
      campaignId: clanCampaignId,
      systemGenerated: true,
      available: true,
      isClosed: true,
      closedAt,
      targetAmount: null,
      raisedAmount: 0,
      contributionCount: 0,
      honoredContributors: [],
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

  it('[P1] hydrate live FR-36 & BR-13: phản ánh ngay đảo bút toán (reversesId), xóa mềm REMOVED và không rò rỉ qua bài chia sẻ (SHARE)', async () => {
    const { service, feedService, posts, profiles, contributions } = makeHarness({
      initialContributions: [
        {
          id: contrib1Id,
          campaignId: clanCampaignId,
          requesterId: donorPublicAccountId,
          amount: 2_000_000,
          status: RequestStatus.APPROVED,
          honorConsent: true,
          reversed: false,
          createdAt: new Date('2027-01-05T09:00:00.000Z'),
        },
        {
          id: contrib2Id,
          campaignId: clanCampaignId,
          requesterId: donorAnonAccountId,
          amount: 1_500_000,
          status: RequestStatus.APPROVED,
          honorConsent: false,
          reversed: false,
          createdAt: new Date('2027-01-05T10:00:00.000Z'),
        },
      ],
    });

    await service.handleFundEvent(buildCampaignEvent());
    const sysPostId = '66666666-6666-4666-8666-666666666601';
    posts[0].id = sysPostId;

    // Bài thủ công nhúng cùng đợt + bài SHARE (targetType=POST) + bài SHARE (targetType=FUNDRAISING)
    posts.push(
      {
        id: 'manual-fund-post',
        clanId,
        branchId: null,
        authorId: memberA.id,
        category: 'KHUYEN_HOC_THANH_TICH',
        content: 'Cùng chung tay nhé!',
        embedType: PostEmbedType.FUNDRAISING,
        embedPayload: { campaignId: clanCampaignId },
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2027-01-06T00:00:00.000Z'),
      },
      {
        id: 'share-post',
        clanId,
        branchId: null,
        authorId: memberA.id,
        category: 'KHUYEN_HOC_THANH_TICH',
        content: 'Chia sẻ bài quỹ',
        embedType: PostEmbedType.SHARE,
        embedPayload: { targetType: 'POST', targetPostId: sysPostId },
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2027-01-07T00:00:00.000Z'),
      },
      {
        id: 'share-fund',
        clanId,
        branchId: null,
        authorId: memberA.id,
        category: 'KHUYEN_HOC_THANH_TICH',
        content: 'Chia sẻ đợt huy động',
        embedType: PostEmbedType.SHARE,
        embedPayload: { targetType: 'FUNDRAISING', targetCampaignId: clanCampaignId },
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2027-01-08T00:00:00.000Z'),
      },
    );

    // 1) Ban đầu: 3.500.000đ / 2 lượt, chỉ vinh danh Nguyễn Văn Công Khai (không lộ Trần Thị Ẩn Danh)
    const initial = await feedService.listPosts(memberA, {});
    const sysInitial = initial.items.find((i) => i.id === sysPostId)!;
    expect(sysInitial.content).not.toContain('Nguyễn Văn Công Khai');
    expect(sysInitial.embedPayload).toMatchObject({
      systemGenerated: true,
      raisedAmount: 3_500_000,
      contributionCount: 2,
      honoredContributors: ['Nguyễn Văn Công Khai'],
    });
    const manualInitial = initial.items.find((i) => i.id === 'manual-fund-post')!;
    expect(manualInitial.embedPayload).toMatchObject({
      systemGenerated: false,
      raisedAmount: 3_500_000,
      contributionCount: 2,
      honoredContributors: ['Nguyễn Văn Công Khai'],
    });
    const shareFundInitial = initial.items.find((i) => i.id === 'share-fund')!;
    expect(shareFundInitial.embedPayload).toMatchObject({
      targetType: 'FUNDRAISING',
      raisedAmount: 3_500_000,
      contributionCount: 2,
      honoredContributors: ['Nguyễn Văn Công Khai'],
    });

    // 2) Hồ sơ người góp công khai chuyển sang REMOVED sau khi duyệt -> biến mất ngay (BR-13)
    profiles.find((p) => p.accountId === donorPublicAccountId)!.status = MemberStatus.REMOVED;
    const afterRemove = await feedService.listPosts(memberA, {});
    expect(JSON.stringify(afterRemove)).not.toContain('Nguyễn Văn Công Khai');
    expect(afterRemove.items.find((i) => i.id === sysPostId)!.embedPayload).toMatchObject({
      raisedAmount: 3_500_000,
      contributionCount: 2,
      honoredContributors: [],
    });

    // 3) Khôi phục trạng thái rồi đảo cả 2 giao dịch đóng góp -> về 0đ / 0 lượt / []
    profiles.find((p) => p.accountId === donorPublicAccountId)!.status = MemberStatus.ALIVE;
    contributions[0].reversed = true;
    contributions[1].reversed = true;
    const afterReverse = await feedService.listPosts(memberA, {});
    expect(afterReverse.items.find((i) => i.id === sysPostId)!.embedPayload).toMatchObject({
      raisedAmount: 0,
      contributionCount: 0,
      honoredContributors: [],
    });
    expect(afterReverse.items.find((i) => i.id === 'share-fund')!.embedPayload).toMatchObject({
      raisedAmount: 0,
      contributionCount: 0,
      honoredContributors: [],
    });
  });

  it('[P1][P2] không tạo thẻ mới từ CONTRIBUTION_HONOR_CHANGED hoặc CAMPAIGN_CLOSED; siết resolveAuthorId và bảo vệ bài hệ thống', async () => {
    const { service, feedService, posts, campaigns, accounts } = makeHarness();

    // 1) Người góp ẩn danh tắt hiện tên trên đợt chưa có thẻ -> SKIPPED (không tạo thẻ, không lộ danh tính làm authorId)
    const honorOnly = await service.handleFundEvent(
      buildContributionEvent({
        eventType: CONTRIBUTION_HONOR_CHANGED,
        eventId: 'evt-honor-anon',
        contributorAccountId: donorAnonAccountId,
        honorConsent: false,
        actorId: donorAnonAccountId,
      }),
    );
    expect(honorOnly.action).toBe('SKIPPED');
    expect(posts).toHaveLength(0);

    // 2) Đóng đợt cũ chưa từng có thẻ -> SKIPPED (không đăng bài "[Đã đóng]" của đợt cũ)
    campaigns[0].closedAt = new Date('2025-03-01T00:00:00.000Z');
    const closeOld = await service.handleFundEvent(
      buildCampaignEvent({
        eventType: CAMPAIGN_CLOSED,
        eventId: 'evt-close-old',
        closedAt: '2025-03-01T00:00:00.000Z',
      }),
    );
    expect(closeOld.action).toBe('SKIPPED');
    expect(posts).toHaveLength(0);

    // 3) Duyệt đóng góp khi đợt còn mở nhưng actorId là thành viên thường / KTV / LOCKED -> fallback sang CLAN_HEAD ACTIVE
    campaigns[0].closedAt = null;
    const fromBadActor = await service.handleFundEvent(
      buildContributionEvent({
        eventType: CONTRIBUTION_APPROVED,
        eventId: 'evt-approve-bad-actor',
        actorId: techSupportAccountId,
      }),
    );
    expect(fromBadActor.action).toBe('CREATED');
    expect(posts[0].authorId).toBe(clanHeadAccountId);

    // Đợt chi A khi CLAN_HEAD bị LOCKED -> fallback sang BRANCH_HEAD ACTIVE
    accounts.find((a) => a.id === clanHeadAccountId)!.status = AccountStatus.LOCKED;
    await service.handleFundEvent(
      buildCampaignEvent({
        eventId: 'evt-branch-fallback',
        entityId: branchACampaignId,
        branchId: branchA,
        fundId: branchAFundId,
        actorId: lockedAccountId,
      }),
    );
    expect(posts[1].authorId).toBe(branchHeadAAccountId);

    // 4) Bài quỹ hệ thống không cho tự sửa content/category và chặn cựu quản lý xóa không lý do
    const sysId = posts[0].id;
    await expect(
      feedService.updatePost(clanHeadUser, sysId, { content: 'Sửa tay' }),
    ).rejects.toThrow(ForbiddenException);
    await expect(feedService.deletePost(formerClanHeadUser, sysId)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(feedService.deletePost(clanHeadUser, sysId)).rejects.toThrow(BadRequestException);
    await expect(
      feedService.deletePost(clanHeadUser, sysId, { reason: 'Gỡ bài quỹ trùng' }),
    ).resolves.toMatchObject({ status: ContentStatus.DELETED });

    // Thẻ đã DELETED -> event đóng góp về sau bỏ qua, không cập nhật ồn ào
    const afterDelete = await service.handleFundEvent(
      buildContributionEvent({
        eventType: CONTRIBUTION_APPROVED,
        eventId: 'evt-after-delete',
      }),
    );
    expect(afterDelete.action).toBe('SKIPPED');
  });

  it('cô lập chặt phạm vi chi (branchId === null -> TOAN_HO, khác null -> TRONG_CHI) và nhận sự kiện tự động qua FundDomainEventBus', async () => {
    const { service, fundBus, feedService, posts } = makeHarness();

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

    const feedA = await feedService.listPosts(memberA, {});
    const feedB = await feedService.listPosts(memberB, {});
    expect(feedA.items).toHaveLength(1);
    expect(feedA.items[0].scope).toBe('TRONG_CHI');
    expect(feedA.items[0].branchId).toBe(branchA);
    expect(feedB.items).toHaveLength(0);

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

  it('[P2] giới hạn tối đa 20 tên vinh danh (DISTINCT theo SQL CTE) và từ chối quản lý có hồ sơ REMOVED trong resolveAuthorId', async () => {
    const manyContributions: MockContributionRow[] = [];
    const extraProfiles: Array<{
      id: string;
      clanId: string;
      branchId: string;
      accountId: string;
      fullName: string;
      status: 'ALIVE';
    }> = [];

    for (let i = 1; i <= 25; i++) {
      const accountId = `acc-many-${i}`;
      extraProfiles.push({
        id: `prof-many-${i}`,
        clanId,
        branchId: branchA,
        accountId,
        fullName: `Người Góp ${String(i).padStart(2, '0')}`,
        status: MemberStatus.ALIVE,
      });
      // Người góp i có 2 lượt trùng nhau -> phải gộp DISTINCT thành 1 tên
      manyContributions.push({
        id: `c-many-${i}-a`,
        campaignId: clanCampaignId,
        requesterId: accountId,
        amount: 100_000,
        status: RequestStatus.APPROVED,
        honorConsent: true,
        reversed: false,
        createdAt: new Date(Date.UTC(2027, 0, i, 1, 0, 0)),
      });
      manyContributions.push({
        id: `c-many-${i}-b`,
        campaignId: clanCampaignId,
        requesterId: accountId,
        amount: 50_000,
        status: RequestStatus.APPROVED,
        honorConsent: true,
        reversed: false,
        createdAt: new Date(Date.UTC(2027, 0, i, 2, 0, 0)),
      });
    }

    const { service, feedService, profiles, accounts, posts, prisma } = makeHarness({
      initialContributions: manyContributions,
    });
    profiles.push(...extraProfiles);

    // Quản lý có hồ sơ REMOVED -> resolveAuthorId phải từ chối và fallback sang CLAN_HEAD ACTIVE hợp lệ
    const removedManagerId = 'acc-removed-manager';
    accounts.push({
      id: removedManagerId,
      status: AccountStatus.ACTIVE,
      profile: { id: 'prof-removed-mgr', clanId, status: MemberStatus.REMOVED },
      accountProfileLinks: [],
      roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchA, validTo: null }],
    });

    await service.handleFundEvent(buildCampaignEvent({ actorId: removedManagerId }));
    expect(posts[0].authorId).toBe(clanHeadAccountId);

    const feed = await feedService.listPosts(memberA, {});
    const honors = (feed.items[0].embedPayload as { honoredContributors: string[] })
      .honoredContributors;
    expect(honors).toHaveLength(20);
    // Mới nhất (25) đứng đầu, cũ nhất (01..05) bị cắt bớt
    expect(honors[0]).toBe('Người Góp 25');
    expect(honors[19]).toBe('Người Góp 06');

    const honorSqlCall = (prisma.$queryRaw as jest.Mock).mock.calls.find(([sql]) => {
      const text = Array.isArray(sql)
        ? sql.join('?')
        : ((sql as { strings?: readonly string[] })?.strings ?? []).join('?');
      return text.includes('ranked_honors');
    });
    expect(honorSqlCall).toBeDefined();
    const honorSqlText = ((honorSqlCall[0] as { strings?: readonly string[] }).strings ?? []).join(
      '?',
    );
    expect(honorSqlText).toContain('ROW_NUMBER() OVER');
    expect(honorSqlText).toContain('PARTITION BY "campaignId"');
    expect(honorSqlText).toContain('f."clanId" =');
    expect(honorSqlText).toContain('NOT EXISTS');
  });

  it('[P1][P2] sửa riêng startDate/endDate cập nhật thẻ, giữ 2 người trùng họ tên trong vinh danh, fallback resolveAuthorId bỏ qua REMOVED/TECH_SUPPORT, AuditLog.actorId khớp event và log cảnh báo khi $queryRaw lỗi', async () => {
    const sameNameAcc1 = 'acc-same-name-1';
    const sameNameAcc2 = 'acc-same-name-2';
    const { service, feedService, campaigns, profiles, accounts, posts, auditLogs, prisma } =
      makeHarness({
        initialContributions: [
          {
            id: 'c-same-1',
            campaignId: clanCampaignId,
            requesterId: sameNameAcc1,
            amount: 500_000,
            status: RequestStatus.APPROVED,
            honorConsent: true,
            reversed: false,
            createdAt: new Date('2027-01-05T10:00:00.000Z'),
          },
          {
            id: 'c-same-2',
            campaignId: clanCampaignId,
            requesterId: sameNameAcc2,
            amount: 700_000,
            status: RequestStatus.APPROVED,
            honorConsent: true,
            reversed: false,
            createdAt: new Date('2027-01-06T10:00:00.000Z'),
          },
        ],
      });
    profiles.push(
      {
        id: 'prof-same-1',
        clanId,
        branchId: branchA,
        accountId: sameNameAcc1,
        fullName: 'Nguyễn Văn Hùng',
        status: MemberStatus.ALIVE,
      },
      {
        id: 'prof-same-2',
        clanId,
        branchId: branchB,
        accountId: sameNameAcc2,
        fullName: 'Nguyễn Văn Hùng',
        status: MemberStatus.ALIVE,
      },
    );

    // 1) Tạo thẻ với actorId rỗng -> Post.authorId fallback CLAN_HEAD, nhưng AuditLog.actorId = null (đồng bộ PR #121)
    const created = await service.handleFundEvent(
      buildCampaignEvent({ eventId: 'evt-init-empty-actor', actorId: '' }),
    );
    expect(created.action).toBe('CREATED');
    expect(posts[0].authorId).toBe(clanHeadAccountId);
    expect(auditLogs[0].actorId).toBeNull();

    // 2) Chỉ gia hạn endDate (không đổi name/purpose/targetAmount) -> PHẢI UPDATED (không SKIPPED)
    campaigns[0].endAt = new Date('2027-05-31T23:59:59.999+07:00');
    const extendedEnd = await service.handleFundEvent(
      buildCampaignEvent({
        eventType: CAMPAIGN_UPDATED,
        eventId: 'evt-extend-end',
        endDate: '2027-05-31',
        actorId: '',
        occurredAt: '2027-01-02T08:00:00.000Z',
      }),
    );
    expect(extendedEnd.action).toBe('UPDATED');
    expect((posts[0].embedPayload as Record<string, unknown>).endDate).toBe('2027-05-31');
    expect(auditLogs[1].actorId).toBeNull();

    // Chỉ dời startDate -> PHẢI UPDATED
    campaigns[0].startAt = new Date('2027-01-15T00:00:00.000+07:00');
    const movedStart = await service.handleFundEvent(
      buildCampaignEvent({
        eventType: CAMPAIGN_UPDATED,
        eventId: 'evt-move-start',
        startDate: '2027-01-15',
        endDate: '2027-05-31',
        occurredAt: '2027-01-03T08:00:00.000Z',
      }),
    );
    expect(movedStart.action).toBe('UPDATED');
    expect((posts[0].embedPayload as Record<string, unknown>).startDate).toBe('2027-01-15');

    // 3) Hai người đóng góp khác nhau trùng họ tên đều phải xuất hiện trong honoredContributors (không gộp bằng Set theo tên)
    const feedOk = await feedService.listPosts(memberA, {});
    expect(feedOk.items[0].embedPayload).toMatchObject({
      raisedAmount: 1_200_000,
      contributionCount: 2,
      honoredContributors: ['Nguyễn Văn Hùng', 'Nguyễn Văn Hùng'],
    });

    // 4) Khi $queryRaw gặp lỗi DB ở loadLiveCampaignProgress & loadLiveCampaignHonors -> ghi Logger.warn và trả null (không giả 0đ / 0 lượt / [])
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const defaultQueryRaw = prisma.$queryRaw.getMockImplementation();
    try {
      prisma.$queryRaw.mockImplementation(async (sql: unknown, ...rest: unknown[]) => {
        const text = Array.isArray(sql)
          ? sql.join('?')
          : ((sql as { strings?: readonly string[] })?.strings ?? []).join('?');
        if (text.includes('ContributionRequest') || text.includes('ranked_honors')) {
          throw new Error('DB connection timeout');
        }
        return defaultQueryRaw(sql, ...rest);
      });
      const feedOnErr = await feedService.listPosts(memberA, {});
      expect(feedOnErr.items[0].embedPayload).toMatchObject({
        raisedAmount: null,
        contributionCount: null,
        honoredContributors: null,
      });
      expect(warnSpy).toHaveBeenCalledTimes(2);
    } finally {
      prisma.$queryRaw.mockImplementation(defaultQueryRaw);
      warnSpy.mockRestore();
    }

    // 5) Fallback resolveAuthorId: CLAN_HEAD có hồ sơ REMOVED và CLAN_HEAD kiêm TECH_SUPPORT đều bị bỏ qua -> chọn BRANCH_HEAD hợp lệ
    const clanHeadAcc = accounts.find((a) => a.id === clanHeadAccountId)!;
    clanHeadAcc.profile = { id: 'prof-clan-head', clanId, status: MemberStatus.REMOVED };
    accounts.push({
      id: 'acc-clan-head-tech',
      status: AccountStatus.ACTIVE,
      profile: { id: 'prof-ch-tech', clanId, status: MemberStatus.ALIVE },
      accountProfileLinks: [],
      roles: [
        { type: RoleType.CLAN_HEAD, clanId, branchId: null, validTo: null },
        { type: RoleType.TECH_SUPPORT, clanId, branchId: null, validTo: null },
      ],
    });

    const branchCreated = await service.handleFundEvent(
      buildCampaignEvent({
        eventId: 'evt-fallback-filter',
        entityId: branchACampaignId,
        branchId: branchA,
        fundId: branchAFundId,
        actorId: techSupportAccountId,
      }),
    );
    expect(branchCreated.action).toBe('CREATED');
    expect(posts.find((p) => p.id === branchCreated.postId)!.authorId).toBe(branchHeadAAccountId);
  });
});
