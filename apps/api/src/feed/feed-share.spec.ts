import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import {
  AccountStatus,
  CalendarType,
  ContentStatus,
  FundScope,
  MemberStatus,
  PostEmbedType,
  RoleType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { NotificationService } from '../notifications/notification.service';
import { NOTIFICATION_REF_TYPES, NOTIFICATION_TYPES } from '../notifications/notification.types';
import { PrismaService } from '../prisma/prisma.service';
import { ShareTargetDto } from './dto';
import { FeedController } from './feed.controller';
import { FeedService } from './feed.service';

interface StatefulPost {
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
  branch: { name: string } | null;
  author: {
    id: string;
    displayName: string | null;
    avatarMedia: null;
    profile: {
      id: string;
      accountId: string;
      fullName: string;
      status: MemberStatus;
      branchId: string | null;
      generation: number | null;
      portraitMedia: null;
      privacy: null;
    } | null;
  };
  attachments: [];
}

describe('FeedService — Chia sẻ bài viết & đối tượng có kiểm soát phạm vi (B3-15)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const otherClanId = '99999999-9999-4999-8999-999999999999';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const branchB = '33333333-3333-4333-8333-333333333333';

  const postPublicId = 'aaaa1111-1111-4111-8111-111111111111';
  const postBranchAId = 'aaaa2222-2222-4222-8222-222222222222';
  const postBranchBId = 'aaaa3333-3333-4333-8333-333333333333';
  const postHiddenId = 'aaaa4444-4444-4444-8444-444444444444';

  const profileAliveId = 'bbbb1111-1111-4111-8111-111111111111';
  const profileRemovedId = 'bbbb2222-2222-4222-8222-222222222222';
  const profileBranchBId = 'bbbb3333-3333-4333-8333-333333333333';
  const profileClanRootId = 'bbbb4444-4444-4444-8444-444444444444';

  const eventPublicId = 'cccc1111-1111-4111-8111-111111111111';
  const eventBranchAId = 'cccc2222-2222-4222-8222-222222222222';
  const eventBranchBId = 'cccc3333-3333-4333-8333-333333333333';
  const eventCancelledId = 'cccc4444-4444-4444-8444-444444444444';

  const campaignPublicId = 'dddd1111-1111-4111-8111-111111111111';
  const campaignBranchAId = 'dddd2222-2222-4222-8222-222222222222';
  const campaignBranchBId = 'dddd3333-3333-4333-8333-333333333333';
  const campaignClosedId = 'dddd4444-4444-4444-8444-444444444444';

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

  const clanHead: AuthUser = {
    id: 'acc-clan-head',
    profileId: 'prof-clan-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-clan-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  const techSupport: AuthUser = {
    id: 'acc-tech',
    profileId: null,
    clanId,
    profileLinks: [],
    roles: [{ type: RoleType.TECH_SUPPORT, clanId, branchId: null }],
  };

  function makeAuthor(accountId: string, fullName: string, branchId: string | null) {
    return {
      id: accountId,
      displayName: fullName,
      avatarMedia: null,
      profile: {
        id: `prof-${accountId}`,
        accountId,
        fullName,
        status: MemberStatus.ALIVE,
        branchId,
        generation: 3,
        portraitMedia: null,
        privacy: null,
      },
    };
  }

  function makeHarness(opts?: { notifyImpl?: jest.Mock }) {
    let seq = 1;
    const nextUuid = () => `eeee0000-0000-4000-8000-${String(seq++).padStart(12, '0')}`;

    const posts: StatefulPost[] = [
      {
        id: postPublicId,
        clanId,
        branchId: null,
        authorId: clanHead.id,
        category: 'BAO_HY',
        content: 'Thông báo mừng thọ toàn dòng họ',
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: false,
        official: true,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T08:00:00.000Z'),
        branch: null,
        author: makeAuthor(clanHead.id, 'Trưởng Họ', branchA),
        attachments: [],
      },
      {
        id: postBranchAId,
        clanId,
        branchId: branchA,
        authorId: memberA.id,
        category: 'KY_NIEM_GIA_DINH',
        content: 'Kỷ niệm nội bộ Chi Trưởng',
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T08:05:00.000Z'),
        branch: { name: 'Chi Trưởng' },
        author: makeAuthor(memberA.id, 'Nguyễn Văn A', branchA),
        attachments: [],
      },
      {
        id: postBranchBId,
        clanId,
        branchId: branchB,
        authorId: memberB.id,
        category: 'GOC_HOAI_NIEM',
        content: 'Chuyện nội bộ Chi Thứ',
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T08:10:00.000Z'),
        branch: { name: 'Chi Thứ' },
        author: makeAuthor(memberB.id, 'Nguyễn Văn B', branchB),
        attachments: [],
      },
      {
        id: postHiddenId,
        clanId,
        branchId: null,
        authorId: memberA.id,
        category: 'TIN_BUON',
        content: 'Bài viết đã bị ẩn',
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: false,
        official: false,
        status: ContentStatus.HIDDEN,
        createdAt: new Date('2026-12-20T08:15:00.000Z'),
        branch: null,
        author: makeAuthor(memberA.id, 'Nguyễn Văn A', branchA),
        attachments: [],
      },
    ];

    const profiles: Record<string, any> = {
      'prof-member-a': {
        id: 'prof-member-a',
        clanId,
        branchId: branchA,
        status: MemberStatus.ALIVE,
        fullName: 'Nguyễn Văn A',
        generation: 3,
        branch: { name: 'Chi Trưởng' },
      },
      'prof-member-b': {
        id: 'prof-member-b',
        clanId,
        branchId: branchB,
        status: MemberStatus.ALIVE,
        fullName: 'Nguyễn Văn B',
        generation: 3,
        branch: { name: 'Chi Thứ' },
      },
      'prof-clan-head': {
        id: 'prof-clan-head',
        clanId,
        branchId: branchA,
        status: MemberStatus.ALIVE,
        fullName: 'Trưởng Họ',
        generation: 2,
        branch: { name: 'Chi Trưởng' },
      },
      [profileAliveId]: {
        id: profileAliveId,
        clanId,
        branchId: branchA,
        status: MemberStatus.ALIVE,
        fullName: 'Nguyễn Văn Dũng',
        generation: 4,
        branch: { name: 'Chi Trưởng' },
        accountId: 'acc-dung',
        account: {
          id: 'acc-dung',
          status: AccountStatus.ACTIVE,
          displayName: 'Nguyễn Văn Dũng',
          avatarMedia: null,
          roles: [],
        },
        accountProfileLink: null,
      },
      [profileRemovedId]: {
        id: profileRemovedId,
        clanId,
        branchId: branchA,
        status: MemberStatus.REMOVED,
        fullName: 'Tên Đã Xóa Mềm',
        generation: 3,
        branch: { name: 'Chi Trưởng' },
      },
      [profileBranchBId]: {
        id: profileBranchBId,
        clanId,
        branchId: branchB,
        status: MemberStatus.ALIVE,
        fullName: 'Nguyễn Văn Chi Thứ',
        generation: 4,
        branch: { name: 'Chi Thứ' },
      },
      [profileClanRootId]: {
        id: profileClanRootId,
        clanId,
        branchId: null,
        status: MemberStatus.ALIVE,
        fullName: 'Cụ Thủy Tổ',
        generation: 1,
        branch: null,
      },
    };

    const events: Record<string, any> = {
      [eventPublicId]: {
        id: eventPublicId,
        clanId,
        branchId: null,
        sourceProfileId: null,
        title: 'Giỗ Tổ dòng họ 2026',
        description: 'Tập trung tại Nhà thờ Tổ',
        location: 'Nhà thờ Tổ',
        calendar: CalendarType.LUNAR,
        originalDate: '10/03',
        solarDate: new Date('2026-04-26T00:00:00.000Z'),
        recurringYearly: true,
        cancelled: false,
        branch: null,
      },
      [eventBranchAId]: {
        id: eventBranchAId,
        clanId,
        branchId: branchA,
        sourceProfileId: null,
        title: 'Họp mặt Chi Trưởng',
        description: 'Nội bộ Chi Trưởng',
        location: 'Nhà thờ Chi Trưởng',
        calendar: CalendarType.SOLAR,
        originalDate: '2026-05-01',
        solarDate: new Date('2026-05-01T00:00:00.000Z'),
        recurringYearly: false,
        cancelled: false,
        branch: { name: 'Chi Trưởng' },
      },
      [eventBranchBId]: {
        id: eventBranchBId,
        clanId,
        branchId: branchB,
        sourceProfileId: null,
        title: 'Họp mặt Chi Thứ',
        description: null,
        location: null,
        calendar: CalendarType.SOLAR,
        originalDate: '2026-05-02',
        solarDate: new Date('2026-05-02T00:00:00.000Z'),
        recurringYearly: false,
        cancelled: false,
        branch: { name: 'Chi Thứ' },
      },
      [eventCancelledId]: {
        id: eventCancelledId,
        clanId,
        branchId: null,
        sourceProfileId: null,
        title: 'Sự kiện đã hủy',
        description: null,
        location: null,
        calendar: CalendarType.SOLAR,
        originalDate: '2026-05-03',
        solarDate: new Date('2026-05-03T00:00:00.000Z'),
        recurringYearly: false,
        cancelled: true,
        branch: null,
      },
    };

    const campaigns: Record<string, any> = {
      [campaignPublicId]: {
        id: campaignPublicId,
        name: 'Quỹ Khuyến học 2026',
        purpose: 'Trao thưởng học sinh giỏi',
        targetAmount: BigInt(50_000_000),
        startAt: new Date('2026-01-01T00:00:00.000Z'),
        endAt: new Date('2026-06-30T00:00:00.000Z'),
        closedAt: null,
        fund: {
          id: 'f1111111-1111-4111-8111-111111111111',
          clanId,
          branchId: null,
          scope: FundScope.CLAN,
          name: 'Quỹ Dòng Họ',
          branch: null,
        },
      },
      [campaignBranchAId]: {
        id: campaignBranchAId,
        name: 'Tu sửa nhà thờ Chi Trưởng',
        purpose: 'Đóng góp nội bộ Chi Trưởng',
        targetAmount: BigInt(20_000_000),
        startAt: null,
        endAt: null,
        closedAt: null,
        fund: {
          id: 'f2222222-2222-4222-8222-222222222222',
          clanId,
          branchId: branchA,
          scope: FundScope.BRANCH,
          name: 'Quỹ Chi Trưởng',
          branch: { name: 'Chi Trưởng' },
        },
      },
      [campaignBranchBId]: {
        id: campaignBranchBId,
        name: 'Quỹ Chi Thứ',
        purpose: null,
        targetAmount: null,
        startAt: null,
        endAt: null,
        closedAt: null,
        fund: {
          id: 'f3333333-3333-4333-8333-333333333333',
          clanId,
          branchId: branchB,
          scope: FundScope.BRANCH,
          name: 'Quỹ Chi Thứ',
          branch: { name: 'Chi Thứ' },
        },
      },
      [campaignClosedId]: {
        id: campaignClosedId,
        name: 'Đợt vận động đã đóng 2025',
        purpose: 'Đã hoàn tất tổng kết',
        targetAmount: BigInt(10_000_000),
        startAt: new Date('2025-01-01T00:00:00.000Z'),
        endAt: new Date('2025-12-31T00:00:00.000Z'),
        closedAt: new Date('2025-12-31T23:59:59.000Z'),
        fund: {
          id: 'f1111111-1111-4111-8111-111111111111',
          clanId,
          branchId: null,
          scope: FundScope.CLAN,
          name: 'Quỹ Dòng Họ',
          branch: null,
        },
      },
    };

    const matchesPostWhere = (post: StatefulPost, where?: Record<string, unknown>): boolean => {
      if (!where) return true;
      if (typeof where.clanId === 'string' && post.clanId !== where.clanId) return false;
      if (where.status && post.status !== where.status) return false;
      if (where.embedType && post.embedType !== where.embedType) return false;
      if (typeof where.category === 'string' && post.category !== where.category) return false;
      if (where.id && typeof where.id === 'object' && Array.isArray((where.id as any).in)) {
        if (!(where.id as any).in.includes(post.id)) return false;
      }
      if ('branchId' in where) {
        const bf = where.branchId;
        if (bf === null && post.branchId !== null) return false;
        if (typeof bf === 'string' && post.branchId !== bf) return false;
        if (bf && typeof bf === 'object') {
          const obj = bf as { not?: null; in?: string[] };
          if (obj.not === null && post.branchId === null) return false;
          if (Array.isArray(obj.in) && (!post.branchId || !obj.in.includes(post.branchId))) {
            return false;
          }
        }
      }
      if (where.embedPayload && typeof where.embedPayload === 'object') {
        const filter = where.embedPayload as { path?: string[]; equals?: unknown };
        if (Array.isArray(filter.path) && filter.path.length === 1) {
          const key = filter.path[0];
          const val = post.embedPayload?.[key];
          if (val !== filter.equals) return false;
        }
      }
      if (Array.isArray(where.OR)) {
        if (!(where.OR as Record<string, unknown>[]).some((sub) => matchesPostWhere(post, sub))) {
          return false;
        }
      }
      if (Array.isArray(where.AND)) {
        if (!(where.AND as Record<string, unknown>[]).every((sub) => matchesPostWhere(post, sub))) {
          return false;
        }
      }
      return true;
    };

    const accountsById: Record<string, any> = {
      [clanHead.id]: {
        id: clanHead.id,
        status: AccountStatus.ACTIVE,
        profile: { id: 'prof-clan-head', clanId, branchId: branchA },
        accountProfileLinks: [
          { clanId, profile: { id: 'prof-clan-head', clanId, branchId: branchA } },
        ],
        roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
      },
      [memberA.id]: {
        id: memberA.id,
        status: AccountStatus.ACTIVE,
        profile: { id: 'prof-member-a', clanId, branchId: branchA },
        accountProfileLinks: [
          { clanId, profile: { id: 'prof-member-a', clanId, branchId: branchA } },
        ],
        roles: [],
      },
      [memberB.id]: {
        id: memberB.id,
        status: AccountStatus.ACTIVE,
        profile: { id: 'prof-member-b', clanId, branchId: branchB },
        accountProfileLinks: [
          { clanId, profile: { id: 'prof-member-b', clanId, branchId: branchB } },
        ],
        roles: [],
      },
    };

    const prisma: any = {
      $queryRaw: jest.fn(
        async (sql: { strings?: readonly string[]; values?: readonly unknown[] }) => {
          const text = (sql?.strings ?? []).join('?');
          const values = sql?.values ?? [];
          if (text.includes('pg_advisory_xact_lock')) {
            return [];
          }
          if (text.includes('COUNT(DISTINCT "authorId")')) {
            const [qClanId, qStatus, qEmbedType, targetPostId, excludeAuthorId] = values as [
              string,
              ContentStatus,
              PostEmbedType,
              string,
              string,
            ];
            const distinctAuthors = new Set(
              posts
                .filter(
                  (p) =>
                    p.clanId === qClanId &&
                    p.status === qStatus &&
                    p.embedType === qEmbedType &&
                    p.embedPayload?.targetPostId === targetPostId &&
                    p.authorId !== excludeAuthorId,
                )
                .map((p) => p.authorId),
            );
            return [{ count: distinctAuthors.size }];
          }
          if (text.includes('GROUP BY ("embedPayload"->>\'targetPostId\')')) {
            const [qClanId, qStatus, qEmbedType, targetPostIds, allowedBranches] = values as [
              string,
              ContentStatus,
              PostEmbedType,
              string[],
              string[] | undefined,
            ];
            const onlyClanWide =
              allowedBranches === undefined &&
              text.includes('"branchId" IS NULL') &&
              !text.includes('ANY(');
            const countMap = new Map<string, number>();
            for (const p of posts) {
              if (p.clanId !== qClanId || p.status !== qStatus || p.embedType !== qEmbedType) {
                continue;
              }
              const targetId = p.embedPayload?.targetPostId;
              if (typeof targetId !== 'string' || !targetPostIds.includes(targetId)) continue;
              if (allowedBranches !== undefined) {
                if (p.branchId !== null && !allowedBranches.includes(p.branchId)) continue;
              } else if (onlyClanWide && p.branchId !== null) {
                continue;
              }
              countMap.set(targetId, (countMap.get(targetId) ?? 0) + 1);
            }
            return Array.from(countMap.entries()).map(([targetPostId, count]) => ({
              targetPostId,
              count,
            }));
          }
          return [];
        },
      ),
      account: {
        findMany: jest.fn(async ({ where }: any) => {
          const ids: string[] = where?.id?.in ?? Object.keys(accountsById);
          return ids
            .map((id) => accountsById[id])
            .filter((acc) => acc && (!where?.status || acc.status === where.status));
        }),
      },
      memberProfile: {
        findUnique: jest.fn(
          async ({ where }: { where: { id: string } }) => profiles[where.id] ?? null,
        ),
        findMany: jest.fn(async ({ where }: any) => {
          const ids: string[] = where?.id?.in ?? Object.keys(profiles);
          return ids
            .map((id) => profiles[id])
            .filter((p) => p && (!where?.clanId || p.clanId === where.clanId));
        }),
      },
      event: {
        findUnique: jest.fn(
          async ({ where }: { where: { id: string } }) => events[where.id] ?? null,
        ),
        findMany: jest.fn(async ({ where }: any) => {
          const ids: string[] = where?.id?.in ?? Object.keys(events);
          return ids
            .map((id) => events[id])
            .filter((e) => e && (!where?.clanId || e.clanId === where.clanId));
        }),
      },
      campaign: {
        findUnique: jest.fn(
          async ({ where }: { where: { id: string } }) => campaigns[where.id] ?? null,
        ),
        findMany: jest.fn(async ({ where }: any) => {
          const ids: string[] = where?.id?.in ?? Object.keys(campaigns);
          return ids
            .map((id) => campaigns[id])
            .filter((c) => c && (!where?.fund?.clanId || c.fund?.clanId === where.fund.clanId));
        }),
      },
      branch: {
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
          where.id === branchA || where.id === branchB ? { id: where.id, clanId } : null,
        ),
      },
      reaction: {
        groupBy: jest.fn().mockResolvedValue([]),
        findMany: jest.fn().mockResolvedValue([]),
      },
      post: {
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
          const found = posts.find((p) => p.id === where.id);
          return found ? { ...found, _count: { comments: 0 } } : null;
        }),
        findMany: jest.fn(async (args: any) => {
          let rows = posts.filter((p) => matchesPostWhere(p, args?.where));
          rows = [...rows].sort((a, b) => {
            if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
            const td = b.createdAt.getTime() - a.createdAt.getTime();
            if (td !== 0) return td;
            return b.id.localeCompare(a.id);
          });
          if (args?.cursor?.id) {
            const idx = rows.findIndex((r) => r.id === args.cursor.id);
            rows = idx >= 0 ? rows.slice(idx + (args.skip ?? 0)) : [];
          }
          if (args?.take !== undefined) {
            rows = rows.slice(0, args.take);
          }
          return rows.map((r) => ({ ...r, _count: { comments: 0 } }));
        }),
        create: jest.fn(async ({ data }: any) => {
          const created: StatefulPost = {
            id: nextUuid(),
            clanId: data.clanId,
            branchId: data.branchId ?? null,
            authorId: data.authorId,
            category: data.category,
            content: data.content,
            embedType: data.embedType ?? PostEmbedType.NORMAL,
            embedPayload:
              data.embedPayload && typeof data.embedPayload === 'object' ? data.embedPayload : null,
            pinned: false,
            official: false,
            status: data.status ?? ContentStatus.PUBLISHED,
            createdAt: new Date(Date.UTC(2026, 11, 20, 10, seq, 0)),
            branch: data.branchId
              ? { name: data.branchId === branchA ? 'Chi Trưởng' : 'Chi Thứ' }
              : null,
            author: makeAuthor(data.authorId, 'Người chia sẻ', data.branchId ?? branchA),
            attachments: [],
          };
          posts.push(created);
          return { ...created, _count: { comments: 0 } };
        }),
      },
    };
    prisma.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma));

    const audit = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const notifications = {
      notifyGroupedInTx:
        opts?.notifyImpl ?? jest.fn().mockResolvedValue({ action: 'created', id: 'notif-share-1' }),
    } as unknown as NotificationService;
    const service = new FeedService(
      prisma as unknown as PrismaService,
      new PolicyService(),
      audit,
      undefined,
      notifications,
    );
    const controller = new FeedController(service);

    return {
      service,
      controller,
      prisma,
      audit,
      notifications,
      posts,
      profiles,
      events,
      campaigns,
    };
  }

  it('chia sẻ thành công POST, PROFILE, EVENT, FUNDRAISING kèm lời nhắn, đếm đúng shareCount và ghi AuditLog', async () => {
    const { controller, audit } = makeHarness();

    // 1) Chia sẻ bài viết Toàn họ (cả qua POST /posts/:id/share và POST /posts/share)
    const share1 = await controller.sharePost(memberA, postPublicId, {
      message: 'Mọi người đọc thông báo mừng thọ nhé!',
      scope: 'TOAN_HO',
    });
    expect(share1.embedType).toBe(PostEmbedType.SHARE);
    expect(share1.content).toBe('Mọi người đọc thông báo mừng thọ nhé!');
    expect(share1.embedPayload).toMatchObject({
      targetType: 'POST',
      targetPostId: postPublicId,
      available: true,
      content: 'Thông báo mừng thọ toàn dòng họ',
      authorName: 'Trưởng Họ',
    });

    // Chia sẻ lần 2 cùng bài Toàn họ vào phạm vi Chi Trưởng -> shareCount tăng lên 2 với người xem Chi Trưởng, 1 với người xem Chi Thứ!
    await controller.shareContent(memberA, {
      targetType: 'POST',
      targetId: postPublicId,
      scope: 'TRONG_CHI',
      branchId: branchA,
      message: 'Nhắc riêng anh em Chi Trưởng',
    });

    const feedForA = await controller.listPosts(memberA, {});
    const originForA = feedForA.items.find((p) => p.id === postPublicId)!;
    expect(originForA.shareCount).toBe(2);

    const feedForB = await controller.listPosts(memberB, {});
    const originForB = feedForB.items.find((p) => p.id === postPublicId)!;
    expect(originForB.shareCount).toBe(1);

    // 2) Chia sẻ hồ sơ thành viên (PROFILE): hồ sơ cấp Toàn họ chia sẻ được ra TOAN_HO, hồ sơ thuộc Chi A chỉ chia sẻ trong Chi A
    const rootProfileShare = await controller.shareContent(memberA, {
      targetType: 'PROFILE',
      targetId: profileClanRootId,
      scope: 'TOAN_HO',
      message: 'Tưởng nhớ Cụ Thủy Tổ!',
    });
    expect(rootProfileShare.embedPayload).toMatchObject({
      targetType: 'PROFILE',
      targetProfileId: profileClanRootId,
      available: true,
      fullName: 'Cụ Thủy Tổ',
      generation: 1,
      branchId: null,
    });

    const profileShare = await controller.shareContent(memberA, {
      targetType: 'PROFILE',
      targetId: profileAliveId,
      scope: 'TRONG_CHI',
      branchId: branchA,
      message: 'Chúc mừng cháu Dũng!',
    });
    expect(profileShare.embedPayload).toMatchObject({
      targetType: 'PROFILE',
      targetProfileId: profileAliveId,
      available: true,
      fullName: 'Nguyễn Văn Dũng',
      generation: 4,
      branchId: branchA,
    });

    // 3) Chia sẻ sự kiện (EVENT)
    const eventShare = await controller.shareContent(memberA, {
      targetType: 'EVENT',
      targetId: eventPublicId,
      message: 'Nhớ lịch Giỗ Tổ nhé cả nhà',
    });
    expect(eventShare.embedPayload).toMatchObject({
      targetType: 'EVENT',
      targetEventId: eventPublicId,
      available: true,
      title: 'Giỗ Tổ dòng họ 2026',
    });

    // 4) Chia sẻ đợt vận động quỹ (FUNDRAISING) trong đúng chi (kèm targetAmount, closedAt, isClosed)
    const campaignShare = await controller.shareContent(memberA, {
      targetType: 'FUNDRAISING',
      targetId: campaignBranchAId,
      scope: 'TRONG_CHI',
      branchId: branchA,
    });
    expect(campaignShare.content).toBe('Đã chia sẻ một đợt vận động quỹ');
    expect(campaignShare.embedPayload).toMatchObject({
      targetType: 'FUNDRAISING',
      targetCampaignId: campaignBranchAId,
      available: true,
      name: 'Tu sửa nhà thờ Chi Trưởng',
      branchId: branchA,
      targetAmount: 20000000,
      closedAt: null,
      isClosed: false,
    });

    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: memberA.id,
        action: 'POST_SHARED',
        entityType: 'POST',
        after: expect.objectContaining({
          clanId,
          targetType: 'FUNDRAISING',
          targetId: campaignBranchAId,
        }),
      }),
    );
  });

  it('chặn nới rộng phạm vi nội bộ chi ra Toàn họ / chi khác, chặn chia sẻ nội dung chi khác, đối tượng ẩn/hủy/REMOVED và KTV', async () => {
    const { controller } = makeHarness();

    // KTV không được chia sẻ -> 403
    await expect(
      controller.sharePost(techSupport, postPublicId, { message: 'KTV chia sẻ' }),
    ).rejects.toThrow(ForbiddenException);

    // Thành viên Chi A chia sẻ bài Chi B -> 403
    await expect(
      controller.sharePost(memberA, postBranchBId, { scope: 'TRONG_CHI', branchId: branchA }),
    ).rejects.toThrow(ForbiddenException);

    // Nới rộng bài nội bộ Chi A ra Toàn họ -> 403
    await expect(
      controller.sharePost(memberA, postBranchAId, { scope: 'TOAN_HO' }),
    ).rejects.toThrow(ForbiddenException);

    // Trưởng họ cố chia sẻ bài nội bộ Chi A sang Chi B -> 403
    await expect(
      controller.sharePost(clanHead, postBranchAId, { scope: 'TRONG_CHI', branchId: branchB }),
    ).rejects.toThrow(ForbiddenException);

    // Nới rộng sự kiện nội bộ Chi A ra Toàn họ -> 403; chia sẻ sự kiện Chi B -> 403; sự kiện hủy -> 400
    await expect(
      controller.shareContent(memberA, {
        targetType: 'EVENT',
        targetId: eventBranchAId,
        scope: 'TOAN_HO',
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      controller.shareContent(memberA, {
        targetType: 'EVENT',
        targetId: eventBranchBId,
        scope: 'TRONG_CHI',
        branchId: branchA,
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      controller.shareContent(memberA, {
        targetType: 'EVENT',
        targetId: eventCancelledId,
        scope: 'TOAN_HO',
      }),
    ).rejects.toThrow(BadRequestException);

    // Nới rộng đợt quỹ nội bộ Chi A ra Toàn họ -> 403; quỹ Chi B -> 403
    await expect(
      controller.shareContent(memberA, {
        targetType: 'FUNDRAISING',
        targetId: campaignBranchAId,
        scope: 'TOAN_HO',
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      controller.shareContent(memberA, {
        targetType: 'FUNDRAISING',
        targetId: campaignBranchBId,
        scope: 'TRONG_CHI',
        branchId: branchA,
      }),
    ).rejects.toThrow(ForbiddenException);

    // Chia sẻ đợt quỹ đã đóng (closedAt != null) -> 400
    await expect(
      controller.shareContent(memberA, {
        targetType: 'FUNDRAISING',
        targetId: campaignClosedId,
        scope: 'TOAN_HO',
      }),
    ).rejects.toThrow(BadRequestException);

    // Nhúng đợt quỹ đã đóng qua POST /posts (embedType = FUNDRAISING) -> 400
    await expect(
      controller.createPost(memberA, {
        content: 'Nhúng đợt quỹ đã đóng',
        scope: 'TOAN_HO',
        embedType: PostEmbedType.FUNDRAISING,
        embedPayload: { campaignId: campaignClosedId },
      }),
    ).rejects.toThrow(BadRequestException);

    // Nới rộng hồ sơ thuộc Chi A ra Toàn họ -> 403; chia sẻ hồ sơ Chi B -> 403; Trưởng họ chia sẻ hồ sơ Chi A sang Chi B -> 403
    await expect(
      controller.shareContent(memberA, {
        targetType: 'PROFILE',
        targetId: profileAliveId,
        scope: 'TOAN_HO',
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      controller.shareContent(memberA, {
        targetType: 'PROFILE',
        targetId: profileBranchBId,
        scope: 'TOAN_HO',
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      controller.shareContent(memberA, {
        targetType: 'PROFILE',
        targetId: profileBranchBId,
        scope: 'TRONG_CHI',
        branchId: branchA,
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      controller.shareContent(clanHead, {
        targetType: 'PROFILE',
        targetId: profileAliveId,
        scope: 'TRONG_CHI',
        branchId: branchB,
      }),
    ).rejects.toThrow(ForbiddenException);

    // Chia sẻ bài ẩn (400), hồ sơ REMOVED (400), đối tượng không tồn tại (404)
    await expect(controller.sharePost(memberA, postHiddenId, {})).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      controller.shareContent(memberA, {
        targetType: 'PROFILE',
        targetId: profileRemovedId,
        scope: 'TRONG_CHI',
        branchId: branchA,
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      controller.shareContent(memberA, {
        targetType: 'POST',
        targetId: 'ffff9999-9999-4999-8999-999999999999',
      }),
    ).rejects.toThrow(NotFoundException);
    expect(otherClanId).toBeDefined();
  });

  it('khi bài/hồ sơ/sự kiện/quỹ gốc bị ẩn, xóa, hủy hoặc đổi phạm vi: GET /posts trả available = false rõ ràng, không lỗi 500 và không lộ nội dung gốc', async () => {
    const { controller, posts, profiles, events, campaigns } = makeHarness();

    const sharedPost = await controller.sharePost(memberA, postPublicId, {
      message: 'Chia sẻ bài viết',
    });
    const sharedProfile = await controller.shareContent(memberA, {
      targetType: 'PROFILE',
      targetId: profileAliveId,
      scope: 'TRONG_CHI',
      branchId: branchA,
      message: 'Chia sẻ hồ sơ',
    });
    const sharedRootProfile = await controller.shareContent(memberA, {
      targetType: 'PROFILE',
      targetId: profileClanRootId,
      scope: 'TOAN_HO',
      message: 'Chia sẻ hồ sơ sẽ chuyển sang Chi B',
    });
    const sharedEvent = await controller.shareContent(memberA, {
      targetType: 'EVENT',
      targetId: eventPublicId,
      message: 'Chia sẻ sự kiện',
    });
    const sharedCampaign = await controller.shareContent(memberA, {
      targetType: 'FUNDRAISING',
      targetId: campaignPublicId,
      message: 'Chia sẻ quỹ',
    });

    // Sau khi chia sẻ: bài gốc bị xóa mềm (DELETED), hồ sơ chuyển REMOVED, hồ sơ khác chuyển sang Chi B (mất quyền), sự kiện bị hủy, quỹ chuyển về Chi B (người xem Chi A mất quyền)
    posts.find((p) => p.id === postPublicId)!.status = ContentStatus.DELETED;
    profiles[profileAliveId].status = MemberStatus.REMOVED;
    profiles[profileClanRootId].branchId = branchB;
    events[eventPublicId].cancelled = true;
    campaigns[campaignPublicId].fund.branchId = branchB;

    const feed = await controller.listPosts(memberA, {});
    const postCard = feed.items.find((p) => p.id === sharedPost.id)!;
    const profileCard = feed.items.find((p) => p.id === sharedProfile.id)!;
    const forbiddenProfileCard = feed.items.find((p) => p.id === sharedRootProfile.id)!;
    const eventCard = feed.items.find((p) => p.id === sharedEvent.id)!;
    const campaignCard = feed.items.find((p) => p.id === sharedCampaign.id)!;

    expect(postCard.embedPayload).toMatchObject({
      targetType: 'POST',
      targetPostId: postPublicId,
      available: false,
      unavailableReason: 'DELETED',
      content: null,
      author: null,
    });
    expect(JSON.stringify(postCard.embedPayload)).not.toContain('Thông báo mừng thọ');

    expect(profileCard.embedPayload).toMatchObject({
      targetType: 'PROFILE',
      targetProfileId: null,
      available: false,
      unavailableReason: 'PROFILE_REMOVED',
      isAnonymous: true,
      fullName: 'Khuyết danh',
    });
    expect(JSON.stringify(profileCard.embedPayload)).not.toContain('Nguyễn Văn Dũng');

    expect(forbiddenProfileCard.embedPayload).toMatchObject({
      targetType: 'PROFILE',
      targetProfileId: profileClanRootId,
      available: false,
      unavailableReason: 'FORBIDDEN',
      fullName: null,
      generation: null,
      branchId: null,
      branchName: null,
    });
    expect(JSON.stringify(forbiddenProfileCard.embedPayload)).not.toContain('Cụ Thủy Tổ');

    expect(eventCard.embedPayload).toMatchObject({
      targetType: 'EVENT',
      targetEventId: eventPublicId,
      available: false,
      unavailableReason: 'CANCELLED',
      cancelled: true,
      title: null,
    });
    expect(JSON.stringify(eventCard.embedPayload)).not.toContain('Giỗ Tổ dòng họ 2026');

    expect(campaignCard.embedPayload).toMatchObject({
      targetType: 'FUNDRAISING',
      targetCampaignId: campaignPublicId,
      available: false,
      unavailableReason: 'FORBIDDEN',
      name: null,
      fundName: null,
    });
    expect(JSON.stringify(campaignCard.embedPayload)).not.toContain('Quỹ Khuyến học 2026');
  });

  it('gửi thông báo POST_SHARED (PR #59), hỗ trợ nhắc tên @thành viên trong lời nhắn chia sẻ và hiển thị closedAt/isClosed khi đợt quỹ đóng sau đó', async () => {
    const { controller, notifications, campaigns } = makeHarness();

    const shared = await controller.sharePost(memberA, postPublicId, {
      message: `Mời @[Nguyễn Văn Dũng](${profileAliveId}) xem thông báo mừng thọ`,
      scope: 'TOAN_HO',
      mentionedProfileIds: [profileAliveId],
    });

    expect(shared.mentions?.map((m) => m.profileId)).toEqual([profileAliveId]);
    expect(notifications.notifyGroupedInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: NOTIFICATION_TYPES.POST_SHARED,
        recipientId: clanHead.id,
        refType: NOTIFICATION_REF_TYPES.POST,
        refId: postPublicId,
      }),
    );
    expect(notifications.notifyGroupedInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: NOTIFICATION_TYPES.POST_MENTIONED,
        recipientId: 'acc-dung',
        refType: NOTIFICATION_REF_TYPES.POST,
        refId: shared.id,
      }),
    );

    // Chia sẻ đợt quỹ đang mở, sau đó đóng đợt quỹ -> khi đọc lại bảng tin phải phản ánh isClosed = true & closedAt
    const fundShare = await controller.shareContent(memberA, {
      targetType: 'FUNDRAISING',
      targetId: campaignPublicId,
      scope: 'TOAN_HO',
    });
    const closedTimestamp = new Date('2026-07-01T00:00:00.000Z');
    campaigns[campaignPublicId].closedAt = closedTimestamp;

    const feed = await controller.listPosts(memberA, {});
    const fundCard = feed.items.find((p) => p.id === fundShare.id)!;
    expect(fundCard.embedPayload).toMatchObject({
      targetType: 'FUNDRAISING',
      targetCampaignId: campaignPublicId,
      available: true,
      targetAmount: 50000000,
      closedAt: closedTimestamp.toISOString(),
      isClosed: true,
    });
  });

  it('che BR-13 (@Khuyết danh, không lộ tên thật/UUID) cho token nhắc tên nằm trong nội dung bài gốc của thẻ chia sẻ, và đồng nhất gửi POST_SHARED qua POST /posts (embedType = SHARE)', async () => {
    const { controller, notifications, profiles } = makeHarness();

    // 1) Tạo bài gốc có token nhắc tên @[Nguyễn Văn Dũng](profileAliveId), sau đó chia sẻ bài gốc
    const originPost = await controller.createPost(clanHead, {
      content: `Tuyên dương @[Nguyễn Văn Dũng](${profileAliveId}) đạt giải thưởng`,
      scope: 'TOAN_HO',
    });
    const sharedViaPostEndpoint = await controller.createPost(memberA, {
      content: 'Chia sẻ tin vui qua POST /posts',
      scope: 'TOAN_HO',
      embedType: PostEmbedType.SHARE,
      embedPayload: { targetPostId: originPost.id },
    });

    // POST /posts với embedType = SHARE cũng phải gửi thông báo POST_SHARED cho tác giả bài gốc
    expect(notifications.notifyGroupedInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: NOTIFICATION_TYPES.POST_SHARED,
        recipientId: clanHead.id,
        refType: NOTIFICATION_REF_TYPES.POST,
        refId: originPost.id,
      }),
    );

    // 2) Chuyển hồ sơ được nhắc sang REMOVED (BR-13) -> khi đọc lại bảng tin, nội dung bài gốc trong thẻ chia sẻ phải được che thành @Khuyết danh
    profiles[profileAliveId].status = MemberStatus.REMOVED;

    const feed = await controller.listPosts(memberA, {});
    const shareCard = feed.items.find((p) => p.id === sharedViaPostEndpoint.id)!;
    expect(shareCard.embedPayload).toMatchObject({
      targetPostId: originPost.id,
      available: true,
      content: 'Tuyên dương @Khuyết danh đạt giải thưởng',
    });
    expect(JSON.stringify(shareCard.embedPayload)).not.toContain('Nguyễn Văn Dũng');
    expect(JSON.stringify(shareCard.embedPayload)).not.toContain(profileAliveId);
  });

  it('che BR-13 (@Khuyết danh, không lộ tên thật/UUID) cho embedPayload.quote trên cả listPosts lẫn listHomeFeed (kể cả khi bài gốc PUBLISHED hoặc HIDDEN/DELETED)', async () => {
    const { controller, posts, profiles } = makeHarness();

    const sharedWithQuote = await controller.createPost(memberA, {
      content: 'Chia sẻ kèm trích dẫn nhắc tên',
      scope: 'TOAN_HO',
      embedType: PostEmbedType.SHARE,
      embedPayload: {
        targetPostId: postPublicId,
        quote: `Gửi lời chúc tới @[Nguyễn Văn Dũng](${profileAliveId})`,
      },
    });

    // Chuyển hồ sơ được nhắc trong quote sang REMOVED (BR-13)
    profiles[profileAliveId].status = MemberStatus.REMOVED;

    // 1) Khi bài gốc vẫn PUBLISHED: cả listPosts và listHomeFeed phải che embedPayload.quote thành @Khuyết danh
    const feedAvailable = await controller.listPosts(memberA, {});
    const cardAvailable = feedAvailable.items.find((p) => p.id === sharedWithQuote.id)!;
    expect(cardAvailable.embedPayload).toMatchObject({
      targetPostId: postPublicId,
      available: true,
      quote: 'Gửi lời chúc tới @Khuyết danh',
    });
    expect(JSON.stringify(cardAvailable.embedPayload)).not.toContain('Nguyễn Văn Dũng');
    expect(JSON.stringify(cardAvailable.embedPayload)).not.toContain(profileAliveId);

    const homeAvailable = await controller.listHomeFeed(memberA, {});
    const homeCardAvailable = homeAvailable.items.find((p) => p.id === sharedWithQuote.id)!;
    expect(homeCardAvailable.embedPayload).toMatchObject({
      targetPostId: postPublicId,
      available: true,
      quote: 'Gửi lời chúc tới @Khuyết danh',
    });
    expect(JSON.stringify(homeCardAvailable.embedPayload)).not.toContain('Nguyễn Văn Dũng');
    expect(JSON.stringify(homeCardAvailable.embedPayload)).not.toContain(profileAliveId);

    // 2) Khi bài gốc chuyển sang HIDDEN (available = false): embedPayload.quote vẫn phải được che BR-13
    posts.find((p) => p.id === postPublicId)!.status = ContentStatus.HIDDEN;

    const feedHidden = await controller.listPosts(memberA, {});
    const cardHidden = feedHidden.items.find((p) => p.id === sharedWithQuote.id)!;
    expect(cardHidden.embedPayload).toMatchObject({
      targetPostId: postPublicId,
      available: false,
      quote: 'Gửi lời chúc tới @Khuyết danh',
    });
    expect(JSON.stringify(cardHidden.embedPayload)).not.toContain('Nguyễn Văn Dũng');
    expect(JSON.stringify(cardHidden.embedPayload)).not.toContain(profileAliveId);
  });

  it('ValidationPipe xác thực ShareTargetDto chuẩn xác', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    const valid = (await pipe.transform(
      {
        targetType: 'EVENT',
        targetId: eventPublicId,
        message: '  Hẹn gặp mọi người  ',
        scope: 'TOAN_HO',
      },
      { type: 'body', metatype: ShareTargetDto },
    )) as ShareTargetDto;
    expect(valid).toEqual({
      targetType: 'EVENT',
      targetId: eventPublicId,
      message: 'Hẹn gặp mọi người',
      scope: 'TOAN_HO',
    });

    await expect(
      pipe.transform(
        { targetType: 'UNKNOWN', targetId: eventPublicId },
        { type: 'body', metatype: ShareTargetDto },
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
