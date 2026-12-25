import 'reflect-metadata';
import { BadRequestException, ForbiddenException, ValidationPipe } from '@nestjs/common';
import {
  AccountStatus,
  ContentStatus,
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
import {
  CreateCommentDto,
  CreatePostDto,
  ListHomeFeedQueryDto,
  MentionCandidatesQueryDto,
} from './dto';
import { FeedController } from './feed.controller';
import { FeedService } from './feed.service';

interface HomePostRecord {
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

interface MockProfileWithAccount {
  id: string;
  clanId: string;
  fullName: string;
  status: MemberStatus;
  branchId: string | null;
  generation: number | null;
  branch: { name: string } | null;
  portraitMedia: null;
  privacy: null;
  accountId: string | null;
  account: {
    id: string;
    status: AccountStatus;
    displayName: string | null;
    avatarMedia: null;
    roles: Array<{ type: RoleType; clanId: string; branchId: string | null }>;
  } | null;
  accountProfileLink: null;
}

describe('FeedService — Bảng tin trang chủ tổng hợp & Nhắc tên @thành viên (B3-16 / UC-20 mở rộng)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const branchB = '33333333-3333-4333-8333-333333333333';

  // Hai thành viên TRÙNG TÊN hoàn toàn ("Nguyễn Văn An") nhưng khác chi/thế hệ & profileId
  const dupAnBranchAProfileId = '44444444-4444-4444-8444-444444444401';
  const dupAnBranchBProfileId = '44444444-4444-4444-8444-444444444402';
  const dupAn2BranchAProfileId = '44444444-4444-4444-8444-444444444403';
  const clanHeadProfileId = '44444444-4444-4444-8444-444444444404';
  const removedProfileId = '44444444-4444-4444-8444-444444444405';
  const lockedProfileId = '44444444-4444-4444-8444-444444444406';

  const memberA: AuthUser = {
    id: 'acc-member-a',
    profileId: 'prof-member-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-member-a' }],
    roles: [],
  };

  const clanHead: AuthUser = {
    id: 'acc-clan-head',
    profileId: clanHeadProfileId,
    clanId,
    profileLinks: [{ clanId, profileId: clanHeadProfileId }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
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

  function matchesPostWhere(post: HomePostRecord, where?: Record<string, unknown>): boolean {
    if (!where) return true;
    if (typeof where.clanId === 'string' && post.clanId !== where.clanId) return false;
    if (where.status && post.status !== where.status) return false;
    if (where.embedType && post.embedType !== where.embedType) return false;
    if (typeof where.category === 'string' && post.category !== where.category) return false;
    if (typeof where.pinned === 'boolean' && post.pinned !== where.pinned) return false;

    if (where.createdAt !== undefined) {
      if (where.createdAt instanceof Date) {
        if (post.createdAt.getTime() !== where.createdAt.getTime()) return false;
      } else if (typeof where.createdAt === 'object' && where.createdAt !== null) {
        const cmp = where.createdAt as { lt?: Date };
        if (cmp.lt && !(post.createdAt.getTime() < cmp.lt.getTime())) return false;
      }
    }

    if (where.id !== undefined && typeof where.id === 'object' && where.id !== null) {
      const idCmp = where.id as { lt?: string; not?: string; in?: string[] };
      if (idCmp.lt && !(post.id < idCmp.lt)) return false;
      if (idCmp.not && post.id === idCmp.not) return false;
      if (Array.isArray(idCmp.in) && !idCmp.in.includes(post.id)) return false;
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
        if (post.embedPayload?.[filter.path[0]] !== filter.equals) return false;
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
  }

  function makeHarness(opts?: { posts?: HomePostRecord[]; notifyImpl?: jest.Mock }) {
    const posts: HomePostRecord[] = opts?.posts ? opts.posts.map((p) => ({ ...p })) : [];
    let seq = 1;

    const profiles: MockProfileWithAccount[] = [
      {
        id: 'prof-member-a',
        clanId,
        fullName: 'Nguyễn Văn Tác Giả',
        status: MemberStatus.ALIVE,
        branchId: branchA,
        generation: 3,
        branch: { name: 'Chi Trưởng' },
        portraitMedia: null,
        privacy: null,
        accountId: memberA.id,
        account: {
          id: memberA.id,
          status: AccountStatus.ACTIVE,
          displayName: 'Nguyễn Văn Tác Giả',
          avatarMedia: null,
          roles: [],
        },
        accountProfileLink: null,
      },
      {
        id: dupAnBranchAProfileId,
        clanId,
        fullName: 'Nguyễn Văn An',
        status: MemberStatus.ALIVE,
        branchId: branchA,
        generation: 3,
        branch: { name: 'Chi Trưởng' },
        portraitMedia: null,
        privacy: null,
        accountId: 'acc-an-branch-a-gen3',
        account: {
          id: 'acc-an-branch-a-gen3',
          status: AccountStatus.ACTIVE,
          displayName: 'Nguyễn Văn An',
          avatarMedia: null,
          roles: [],
        },
        accountProfileLink: null,
      },
      {
        id: dupAn2BranchAProfileId,
        clanId,
        fullName: 'Nguyễn Văn An',
        status: MemberStatus.ALIVE,
        branchId: branchA,
        generation: 4,
        branch: { name: 'Chi Trưởng' },
        portraitMedia: null,
        privacy: null,
        accountId: 'acc-an-branch-a-gen4',
        account: {
          id: 'acc-an-branch-a-gen4',
          status: AccountStatus.ACTIVE,
          displayName: 'Nguyễn Văn An',
          avatarMedia: null,
          roles: [],
        },
        accountProfileLink: null,
      },
      {
        id: dupAnBranchBProfileId,
        clanId,
        fullName: 'Nguyễn Văn An',
        status: MemberStatus.ALIVE,
        branchId: branchB,
        generation: 3,
        branch: { name: 'Chi Thứ' },
        portraitMedia: null,
        privacy: null,
        accountId: 'acc-an-branch-b',
        account: {
          id: 'acc-an-branch-b',
          status: AccountStatus.ACTIVE,
          displayName: 'Nguyễn Văn An',
          avatarMedia: null,
          roles: [],
        },
        accountProfileLink: null,
      },
      {
        id: clanHeadProfileId,
        clanId,
        fullName: 'Nguyễn Văn Trưởng Họ',
        status: MemberStatus.ALIVE,
        branchId: branchB, // Trưởng họ thuộc Chi B nhưng vẫn có quyền xem mọi chi
        generation: 2,
        branch: { name: 'Chi Thứ' },
        portraitMedia: null,
        privacy: null,
        accountId: clanHead.id,
        account: {
          id: clanHead.id,
          status: AccountStatus.ACTIVE,
          displayName: 'Nguyễn Văn Trưởng Họ',
          avatarMedia: null,
          roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
        },
        accountProfileLink: null,
      },
      {
        id: removedProfileId,
        clanId,
        fullName: 'Nguyễn Văn Đã Xóa',
        status: MemberStatus.REMOVED,
        branchId: branchA,
        generation: 3,
        branch: { name: 'Chi Trưởng' },
        portraitMedia: null,
        privacy: null,
        accountId: 'acc-removed',
        account: {
          id: 'acc-removed',
          status: AccountStatus.ACTIVE,
          displayName: 'Nguyễn Văn Đã Xóa',
          avatarMedia: null,
          roles: [],
        },
        accountProfileLink: null,
      },
      {
        id: lockedProfileId,
        clanId,
        fullName: 'Nguyễn Văn Bị Khóa',
        status: MemberStatus.ALIVE,
        branchId: branchA,
        generation: 3,
        branch: { name: 'Chi Trưởng' },
        portraitMedia: null,
        privacy: null,
        accountId: 'acc-locked',
        account: {
          id: 'acc-locked',
          status: AccountStatus.LOCKED,
          displayName: 'Nguyễn Văn Bị Khóa',
          avatarMedia: null,
          roles: [],
        },
        accountProfileLink: null,
      },
    ];

    const comments: any[] = [];

    const matchesProfileWhere = (
      p: MockProfileWithAccount,
      where?: Record<string, any>,
    ): boolean => {
      if (!where) return true;
      if (where.clanId && p.clanId !== where.clanId) return false;
      if (where.id?.in && !where.id.in.includes(p.id)) return false;
      if (where.branchId !== undefined && p.branchId !== where.branchId) return false;
      if (where.status) {
        if (typeof where.status === 'string' && p.status !== where.status) return false;
        if (where.status?.not && p.status === where.status.not) return false;
      }
      if (where.fullName?.contains) {
        if (!p.fullName.toLowerCase().includes(String(where.fullName.contains).toLowerCase())) {
          return false;
        }
      }
      if (where.account) {
        if (!p.account) return false;
        if (where.account.status && p.account.status !== where.account.status) return false;
        if (where.account.roles?.some) {
          const some = where.account.roles.some;
          const ok = p.account.roles.some((r) => {
            if (some.clanId && r.clanId !== some.clanId) return false;
            if (Array.isArray(some.OR)) {
              return some.OR.some(
                (cond: any) =>
                  r.type === cond.type &&
                  (cond.branchId === undefined || r.branchId === cond.branchId),
              );
            }
            return true;
          });
          if (!ok) return false;
        }
      }
      if (where.accountProfileLink) {
        return false;
      }
      if (Array.isArray(where.AND)) {
        if (!where.AND.every((sub: any) => matchesProfileWhere(p, sub))) return false;
      }
      if (Array.isArray(where.OR)) {
        if (!where.OR.some((sub: any) => matchesProfileWhere(p, sub))) return false;
      }
      return true;
    };

    const prisma: any = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      account: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      memberProfile: {
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
          return profiles.find((p) => p.id === where.id) ?? null;
        }),
        findMany: jest.fn(async ({ where, take }: any) => {
          const matched = profiles
            .filter((p) => matchesProfileWhere(p, where))
            .sort(
              (a, b) =>
                a.fullName.localeCompare(b.fullName) ||
                (a.generation ?? 999) - (b.generation ?? 999) ||
                a.id.localeCompare(b.id),
            );
          return take !== undefined ? matched.slice(0, take) : matched;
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
          if (args?.take !== undefined) {
            rows = rows.slice(0, args.take);
          }
          return rows.map((r) => ({ ...r, _count: { comments: 0 } }));
        }),
        create: jest.fn(async ({ data }: any) => {
          const id = `77770000-0000-4000-8000-${String(seq++).padStart(12, '0')}`;
          const created: HomePostRecord = {
            id,
            clanId: data.clanId,
            branchId: data.branchId ?? null,
            authorId: data.authorId,
            category: data.category,
            content: data.content,
            embedType: data.embedType ?? PostEmbedType.NORMAL,
            embedPayload: null,
            pinned: false,
            official: false,
            status: data.status ?? ContentStatus.PUBLISHED,
            createdAt: new Date(Date.UTC(2026, 11, 20, 12, seq, 0)),
            branch: data.branchId ? { name: 'Chi Trưởng' } : null,
            author: makeAuthor(data.authorId, 'Nguyễn Văn Tác Giả', branchA),
            attachments: [],
          };
          posts.push(created);
          return { ...created, _count: { comments: 0 } };
        }),
      },
      commentReaction: {
        groupBy: jest.fn().mockResolvedValue([]),
        findMany: jest.fn().mockResolvedValue([]),
      },
      comment: {
        findMany: jest.fn(async ({ where }: any) => {
          return comments.filter(
            (c) =>
              (!where?.postId || c.postId === where.postId) &&
              (where?.parentCommentId === undefined || c.parentCommentId === where.parentCommentId),
          );
        }),
        create: jest.fn(async ({ data }: any) => {
          const created = {
            id: `88880000-0000-4000-8000-${String(seq++).padStart(12, '0')}`,
            postId: data.postId,
            parentCommentId: data.parentCommentId ?? null,
            depth: data.depth ?? 0,
            authorId: data.authorId,
            content: data.content,
            status: data.status ?? ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-20T12:30:00.000Z'),
            author: makeAuthor(data.authorId, 'Nguyễn Văn Tác Giả', branchA),
            _count: { replies: 0 },
          };
          comments.push(created);
          return created;
        }),
      },
    };
    prisma.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma));

    const audit = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const notifications = {
      notifyGroupedInTx:
        opts?.notifyImpl ?? jest.fn().mockResolvedValue({ action: 'created', id: 'notif-1' }),
    } as unknown as NotificationService;

    const service = new FeedService(
      prisma as unknown as PrismaService,
      new PolicyService(),
      audit,
      undefined,
      notifications,
    );
    const controller = new FeedController(service);

    return { service, controller, prisma, audit, notifications, posts, profiles, comments };
  }

  // ───────────────────────── Bảng tin trang chủ tổng hợp & Keyset Cursor ổn định ─────────────────────────

  describe('GET /api/posts/home — Bảng tin trang chủ tổng hợp & phân trang keyset cursor ổn định', () => {
    it('gộp đúng bài TOAN_HO + TRONG_CHI của người xem (không lộ Chi B), ưu tiên bài ghim và phân trang không lặp/mất bài ngay cả khi bài tại cursor bị ẩn/xóa hoặc có bài mới đăng xen vào', async () => {
      const sameTs = new Date('2026-12-20T09:00:00.000Z');
      const seedPosts: HomePostRecord[] = [
        {
          id: '10000000-0000-4000-8000-000000000001',
          clanId,
          branchId: null,
          authorId: clanHead.id,
          category: 'BAO_HY',
          content: 'Bài ghim Toàn họ',
          embedType: PostEmbedType.NORMAL,
          embedPayload: null,
          pinned: true,
          official: true,
          status: ContentStatus.PUBLISHED,
          createdAt: new Date('2026-12-10T08:00:00.000Z'),
          branch: null,
          author: makeAuthor(clanHead.id, 'Trưởng Họ', branchB),
          attachments: [],
        },
        {
          id: '10000000-0000-4000-8000-000000000002',
          clanId,
          branchId: branchA,
          authorId: memberA.id,
          category: 'KY_NIEM_GIA_DINH',
          content: 'Bài Chi A cùng mốc thời gian (id nhỏ hơn)',
          embedType: PostEmbedType.NORMAL,
          embedPayload: null,
          pinned: false,
          official: false,
          status: ContentStatus.PUBLISHED,
          createdAt: sameTs,
          branch: { name: 'Chi Trưởng' },
          author: makeAuthor(memberA.id, 'Nguyễn Văn Tác Giả', branchA),
          attachments: [],
        },
        {
          id: '10000000-0000-4000-8000-000000000003',
          clanId,
          branchId: null,
          authorId: memberA.id,
          category: 'KY_NIEM_GIA_DINH',
          content: 'Bài Toàn họ cùng mốc thời gian (id lớn hơn)',
          embedType: PostEmbedType.NORMAL,
          embedPayload: null,
          pinned: false,
          official: false,
          status: ContentStatus.PUBLISHED,
          createdAt: sameTs,
          branch: null,
          author: makeAuthor(memberA.id, 'Nguyễn Văn Tác Giả', branchA),
          attachments: [],
        },
        {
          id: '10000000-0000-4000-8000-000000000004',
          clanId,
          branchId: branchA,
          authorId: memberA.id,
          category: 'GOC_HOAI_NIEM',
          content: 'Bài cũ nhất Chi A',
          embedType: PostEmbedType.NORMAL,
          embedPayload: null,
          pinned: false,
          official: false,
          status: ContentStatus.PUBLISHED,
          createdAt: new Date('2026-12-19T08:00:00.000Z'),
          branch: { name: 'Chi Trưởng' },
          author: makeAuthor(memberA.id, 'Nguyễn Văn Tác Giả', branchA),
          attachments: [],
        },
        {
          id: '10000000-0000-4000-8000-000000000005',
          clanId,
          branchId: branchB,
          authorId: 'acc-an-branch-b',
          category: 'KY_NIEM_GIA_DINH',
          content: 'Bài nội bộ Chi B — không được lộ',
          embedType: PostEmbedType.NORMAL,
          embedPayload: null,
          pinned: true,
          official: false,
          status: ContentStatus.PUBLISHED,
          createdAt: new Date('2026-12-21T00:00:00.000Z'),
          branch: { name: 'Chi Thứ' },
          author: makeAuthor('acc-an-branch-b', 'Nguyễn Văn An', branchB),
          attachments: [],
        },
      ];

      const { controller, posts } = makeHarness({ posts: seedPosts });

      // Trang 1 (limit = 2): [Bài ghim (0001), Bài mới nhất cùng ts id lớn hơn (0003)]
      const page1 = await controller.listHomeFeed(memberA, { limit: 2 });
      expect(page1.items.map((p) => p.id)).toEqual([
        '10000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000003',
      ]);
      expect(page1.nextCursor).toBeTruthy();

      // GIỮA 2 TRANG: bài tại cursor (0003) bị ẩn (HIDDEN) VÀ có bài mới hơn (0009) vừa được đăng xen vào!
      posts.find((p) => p.id === '10000000-0000-4000-8000-000000000003')!.status =
        ContentStatus.HIDDEN;
      posts.push({
        id: '10000000-0000-4000-8000-000000000009',
        clanId,
        branchId: null,
        authorId: memberA.id,
        category: 'BAO_HY',
        content: 'Bài mới đăng xen giữa trang 1 và trang 2',
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T11:00:00.000Z'),
        branch: null,
        author: makeAuthor(memberA.id, 'Nguyễn Văn Tác Giả', branchA),
        attachments: [],
      });

      // Trang 2 dùng keyset cursor từ trang 1: KHÔNG mất trang dù 0003 đã HIDDEN, KHÔNG lặp 0003/0001, lấy chính xác [0002, 0004]
      const page2 = await controller.listHomeFeed(memberA, {
        limit: 2,
        cursor: page1.nextCursor!,
      });
      expect(page2.items.map((p) => p.id)).toEqual([
        '10000000-0000-4000-8000-000000000002',
        '10000000-0000-4000-8000-000000000004',
      ]);
      expect(page2.nextCursor).toBeNull();
      expect(JSON.stringify([page1, page2])).not.toContain('Bài nội bộ Chi B');

      // Cursor sai định dạng -> 400
      await expect(
        controller.listHomeFeed(memberA, { cursor: 'invalid-cursor-payload' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('không trả lặp chính bài tại cursor khi bài ghim cuối trang 1 bị bỏ ghim trước khi tải trang 2', async () => {
      const pinnedCursorPost: HomePostRecord = {
        id: '10000000-0000-4000-8000-000000000011',
        clanId,
        branchId: null,
        authorId: clanHead.id,
        category: 'BAO_HY',
        content: 'Bài ghim tại vị trí cursor',
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: true,
        official: true,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T10:00:00.000Z'),
        branch: null,
        author: makeAuthor(clanHead.id, 'Trưởng Họ', branchB),
        attachments: [],
      };
      const regularPost: HomePostRecord = {
        id: '10000000-0000-4000-8000-000000000012',
        clanId,
        branchId: null,
        authorId: memberA.id,
        category: 'KY_NIEM_GIA_DINH',
        content: 'Bài thường nằm ở trang 2',
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T09:00:00.000Z'),
        branch: null,
        author: makeAuthor(memberA.id, 'Nguyễn Văn Tác Giả', branchA),
        attachments: [],
      };

      const { controller, posts } = makeHarness({ posts: [pinnedCursorPost, regularPost] });

      // Trang 1 (limit = 1): trả về bài ghim (0011) kèm nextCursor có pinned = true
      const page1 = await controller.listHomeFeed(memberA, { limit: 1 });
      expect(page1.items.map((p) => p.id)).toEqual([pinnedCursorPost.id]);
      expect(page1.nextCursor).toBeTruthy();

      // Trước khi tải trang 2, bài tại cursor (0011) bị bỏ ghim
      posts.find((p) => p.id === pinnedCursorPost.id)!.pinned = false;

      // Trang 2 KHÔNG được lặp lại chính bài 0011; chỉ trả về bài 0012
      const page2 = await controller.listHomeFeed(memberA, {
        limit: 5,
        cursor: page1.nextCursor!,
      });
      expect(page2.items.map((p) => p.id)).toEqual([regularPost.id]);
      expect(page2.items.map((p) => p.id)).not.toContain(pinnedCursorPost.id);
    });
  });

  // ───────────────────────── Nhắc tên @thành viên, trùng tên & NotificationService ─────────────────────────

  describe('Nhắc tên @thành viên có kiểm soát quyền, giải quyết trùng tên theo profileId & cô lập lỗi NotificationService', () => {
    it('gợi ý ứng viên nhắc tên lọc đúng phạm vi bài ngay tại Prisma WHERE và trả profileId/generation/branchName để phân biệt khi trùng tên', async () => {
      const { controller, prisma } = makeHarness();

      // Tìm "Nguyễn Văn An" cho bài TRONG_CHI (Chi A): chỉ thấy 2 hồ sơ ở Chi A (Đời 3 và Đời 4), KHÔNG thấy "Nguyễn Văn An" ở Chi B!
      const branchACandidates = await controller.listMentionCandidates(memberA, {
        q: 'Nguyễn Văn An',
        scope: 'TRONG_CHI',
        branchId: branchA,
      });
      expect(branchACandidates.map((c) => c.profileId)).toEqual([
        dupAnBranchAProfileId,
        dupAn2BranchAProfileId,
      ]);
      expect(branchACandidates.map((c) => c.generation)).toEqual([3, 4]);
      expect(branchACandidates.every((c) => c.branchId === branchA)).toBe(true);
      // Xác minh điều kiện lọc chi đã được đẩy xuống WHERE của Prisma trước khi cắt take
      expect(prisma.memberProfile.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            AND: expect.arrayContaining([
              expect.objectContaining({
                OR: expect.arrayContaining([expect.objectContaining({ branchId: branchA })]),
              }),
            ]),
          }),
        }),
      );

      // Tìm "Nguyễn Văn An" cho bài TOAN_HO: thấy đủ cả 3 hồ sơ trùng tên kèm profileId & chi khác nhau
      const clanCandidates = await controller.listMentionCandidates(memberA, {
        q: 'Nguyễn Văn An',
        scope: 'TOAN_HO',
      });
      expect(clanCandidates.map((c) => c.profileId)).toEqual([
        dupAnBranchAProfileId,
        dupAnBranchBProfileId,
        dupAn2BranchAProfileId,
      ]);

      // Chặn tìm ứng viên của Chi B từ thành viên Chi A -> 403
      await expect(
        controller.listMentionCandidates(memberA, { scope: 'TRONG_CHI', branchId: branchB }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('chỉ nhắc người có quyền xem bài (chặn người Chi B khi đăng/bình luận ở bài Chi A), chọn đúng profileId khi trùng tên và gửi thông báo qua NotificationService', async () => {
      const { controller, notifications } = makeHarness();

      // Đăng bài TRONG_CHI (Chi A), nhắc:
      // - dupAn2BranchAProfileId ("Nguyễn Văn An" Đời 4 Chi A -> HỢP LỆ, KHÔNG nhắc nhầm "Nguyễn Văn An" Đời 3!)
      // - dupAnBranchBProfileId ("Nguyễn Văn An" Chi B -> KHÔNG có quyền xem bài Chi A -> BỊ LOẠI)
      // - clanHeadProfileId (Trưởng họ thuộc Chi B nhưng xem được mọi chi -> HỢP LỆ)
      // - removedProfileId (hồ sơ REMOVED -> BỊ LOẠI)
      // - lockedProfileId (tài khoản LOCKED -> BỊ LOẠI)
      const post = await controller.createPost(memberA, {
        content: `Mời @[Nguyễn Văn An](${dupAn2BranchAProfileId}) và bác Trưởng họ xem ảnh Chi Trưởng`,
        scope: 'TRONG_CHI',
        branchId: branchA,
        mentionedProfileIds: [
          dupAn2BranchAProfileId,
          dupAnBranchBProfileId,
          clanHeadProfileId,
          removedProfileId,
          lockedProfileId,
        ],
      });

      expect(post.mentions?.map((m) => m.profileId)).toEqual([
        dupAn2BranchAProfileId,
        clanHeadProfileId,
      ]);
      // Không hề nhắc nhầm "Nguyễn Văn An" Đời 3 (dupAnBranchAProfileId) hay người ở Chi B (dupAnBranchBProfileId)
      expect(post.mentions?.map((m) => m.profileId)).not.toContain(dupAnBranchAProfileId);
      expect(post.mentions?.map((m) => m.profileId)).not.toContain(dupAnBranchBProfileId);

      expect(notifications.notifyGroupedInTx).toHaveBeenCalledTimes(2);
      expect(notifications.notifyGroupedInTx).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: NOTIFICATION_TYPES.POST_MENTIONED,
          refType: NOTIFICATION_REF_TYPES.POST,
          refId: post.id,
          recipientId: 'acc-an-branch-a-gen4',
        }),
      );
      expect(notifications.notifyGroupedInTx).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: NOTIFICATION_TYPES.POST_MENTIONED,
          refType: NOTIFICATION_REF_TYPES.POST,
          refId: post.id,
          recipientId: clanHead.id,
        }),
      );

      // Bình luận trên chính bài Chi A đó, nhắc người Chi B (bị loại) và đúng profileId Đời 3 Chi A
      (notifications.notifyGroupedInTx as jest.Mock).mockClear();
      const comment = await controller.createComment(memberA, post.id, {
        content: `Nhờ @[Nguyễn Văn An](${dupAnBranchAProfileId}) xác nhận giúp`,
        mentionedProfileIds: [dupAnBranchBProfileId],
      });

      expect(comment.mentions?.map((m) => m.profileId)).toEqual([dupAnBranchAProfileId]);
      expect(notifications.notifyGroupedInTx).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: NOTIFICATION_TYPES.POST_MENTIONED,
          refType: NOTIFICATION_REF_TYPES.POST,
          refId: post.id,
          groupKey: comment.id,
          recipientId: 'acc-an-branch-a-gen3',
        }),
      );
    });

    it('trả về mentions khi đọc listPosts/listHomeFeed/listComments và tự động che BR-13 (@Khuyết danh) nếu hồ sơ được nhắc bị xóa mềm (REMOVED)', async () => {
      const { controller, profiles } = makeHarness();

      const createdPost = await controller.createPost(memberA, {
        content: `Chúc mừng @[Nguyễn Văn An](${dupAn2BranchAProfileId}) nhé`,
        scope: 'TRONG_CHI',
        branchId: branchA,
      });
      await controller.createComment(memberA, createdPost.id, {
        content: `Đồng ý với @[Nguyễn Văn An](${dupAn2BranchAProfileId})!`,
      });

      // Khi hồ sơ còn ALIVE: cả listPosts, listHomeFeed và listComments đều trả đầy đủ mentions
      const feedBefore = await controller.listPosts(memberA, {});
      expect(feedBefore.items[0].mentions?.map((m) => m.profileId)).toEqual([
        dupAn2BranchAProfileId,
      ]);
      const homeBefore = await controller.listHomeFeed(memberA, {});
      expect(homeBefore.items[0].mentions?.map((m) => m.profileId)).toEqual([
        dupAn2BranchAProfileId,
      ]);
      const commentsBefore = await controller.listComments(memberA, createdPost.id, {});
      expect(commentsBefore.items[0].mentions?.map((m) => m.profileId)).toEqual([
        dupAn2BranchAProfileId,
      ]);

      // Chuyển hồ sơ sang REMOVED (BR-13): đọc lại bảng tin & bình luận phải che thành @Khuyết danh, không lộ tên thật
      const targetProfile = profiles.find((p) => p.id === dupAn2BranchAProfileId)!;
      targetProfile.status = MemberStatus.REMOVED;

      const feedAfter = await controller.listPosts(memberA, {});
      expect(feedAfter.items[0].content).toBe('Chúc mừng @Khuyết danh nhé');
      expect(feedAfter.items[0].mentions).toEqual([]);
      expect(JSON.stringify(feedAfter.items[0])).not.toContain('Nguyễn Văn An');

      const homeAfter = await controller.listHomeFeed(memberA, {});
      expect(homeAfter.items[0].content).toBe('Chúc mừng @Khuyết danh nhé');
      expect(homeAfter.items[0].mentions).toEqual([]);

      const commentsAfter = await controller.listComments(memberA, createdPost.id, {});
      expect(commentsAfter.items[0].content).toBe('Đồng ý với @Khuyết danh!');
      expect(commentsAfter.items[0].mentions).toEqual([]);
      expect(JSON.stringify(commentsAfter.items[0])).not.toContain('Nguyễn Văn An');
    });

    it('che token nhắc tên ngoài phạm vi chi (không có quyền xem bài), giữ nguyên tên thành viên DECEASED/LOCKED trong phạm vi hợp lệ (BR-13) và hỗ trợ UUID viết hoa', async () => {
      const { controller, profiles } = makeHarness();

      // 1) Tác giả Chi A gõ token:
      //    - dupAnBranchBProfileId (Chi B -> ngoài phạm vi bài Chi A -> BỊ CHE @Khuyết danh, không lộ UUID)
      //    - lockedProfileId (Chi A, tài khoản LOCKED -> thuộc phạm vi chi A & không REMOVED -> GIỮ TÊN hiển thị, nhưng không vào mentions)
      //    - dupAn2BranchAProfileId VIẾT HOA (Chi A, ACTIVE -> chuẩn hóa .toLowerCase() -> giữ tên & vào mentions)
      const upperBranchAId = dupAn2BranchAProfileId.toUpperCase();
      const createdPost = await controller.createPost(memberA, {
        content: `Nội bộ Chi A: @[Nguyễn Văn An](${dupAnBranchBProfileId}), @[Nguyễn Văn Bị Khóa](${lockedProfileId}) và @[Nguyễn Văn An](${upperBranchAId})`,
        scope: 'TRONG_CHI',
        branchId: branchA,
      });

      expect(createdPost.content).toBe(
        `Nội bộ Chi A: @Khuyết danh, @[Nguyễn Văn Bị Khóa](${lockedProfileId}) và @[Nguyễn Văn An](${dupAn2BranchAProfileId})`,
      );
      expect(createdPost.mentions?.map((m) => m.profileId)).toEqual([dupAn2BranchAProfileId]);
      expect(JSON.stringify(createdPost)).not.toContain(dupAnBranchBProfileId);

      // Khi tải lại bảng tin (listPosts & listHomeFeed): vẫn che người Chi B, giữ tên người LOCKED cùng chi và UUID viết hoa
      const feed = await controller.listPosts(memberA, {});
      expect(feed.items[0].content).toBe(
        `Nội bộ Chi A: @Khuyết danh, @[Nguyễn Văn Bị Khóa](${lockedProfileId}) và @[Nguyễn Văn An](${dupAn2BranchAProfileId})`,
      );
      expect(JSON.stringify(feed.items[0])).not.toContain(dupAnBranchBProfileId);

      const home = await controller.listHomeFeed(memberA, {});
      expect(home.items[0].content).toBe(
        `Nội bộ Chi A: @Khuyết danh, @[Nguyễn Văn Bị Khóa](${lockedProfileId}) và @[Nguyễn Văn An](${dupAn2BranchAProfileId})`,
      );
      expect(JSON.stringify(home.items[0])).not.toContain(dupAnBranchBProfileId);

      // 2) Thành viên từng được nhắc hợp lệ sau này qua đời (UC-14: status = DECEASED, account = LOCKED) -> BR-13 PHẢI giữ nguyên tên, KHÔNG che @Khuyết danh!
      const deceasedTarget = profiles.find((p) => p.id === dupAn2BranchAProfileId)!;
      deceasedTarget.status = MemberStatus.DECEASED;
      deceasedTarget.account!.status = AccountStatus.LOCKED;

      const feedAfterDeceased = await controller.listPosts(memberA, {});
      expect(feedAfterDeceased.items[0].content).toBe(
        `Nội bộ Chi A: @Khuyết danh, @[Nguyễn Văn Bị Khóa](${lockedProfileId}) và @[Nguyễn Văn An](${dupAn2BranchAProfileId})`,
      );
      expect(feedAfterDeceased.items[0].mentions).toEqual([]);

      // 3) Tương tự cho bình luận (cả lúc tạo lẫn listComments): che người ngoài chi, giữ nguyên tên người DECEASED/LOCKED trong chi và hỗ trợ UUID viết hoa
      const createdComment = await controller.createComment(memberA, createdPost.id, {
        content: `Bình luận nhắc ngoài chi @[Nguyễn Văn An](${dupAnBranchBProfileId}), người đã mất @[Nguyễn Văn An](${upperBranchAId}) và trong chi @[Nguyễn Văn An](${dupAnBranchAProfileId.toUpperCase()})`,
      });
      expect(createdComment.content).toBe(
        `Bình luận nhắc ngoài chi @Khuyết danh, người đã mất @[Nguyễn Văn An](${dupAn2BranchAProfileId}) và trong chi @[Nguyễn Văn An](${dupAnBranchAProfileId})`,
      );
      expect(createdComment.mentions?.map((m) => m.profileId)).toEqual([dupAnBranchAProfileId]);
      expect(JSON.stringify(createdComment)).not.toContain(dupAnBranchBProfileId);

      const listedComments = await controller.listComments(memberA, createdPost.id, {});
      expect(listedComments.items[0].content).toBe(
        `Bình luận nhắc ngoài chi @Khuyết danh, người đã mất @[Nguyễn Văn An](${dupAn2BranchAProfileId}) và trong chi @[Nguyễn Văn An](${dupAnBranchAProfileId})`,
      );
      expect(JSON.stringify(listedComments.items[0])).not.toContain(dupAnBranchBProfileId);
    });

    it('lỗi từ NotificationService KHÔNG làm hỏng transaction tạo bài viết hoặc bình luận', async () => {
      const failingNotify = jest.fn().mockRejectedValue(new Error('Notification DB timeout'));
      const { controller } = makeHarness({ notifyImpl: failingNotify });

      const post = await controller.createPost(memberA, {
        content: 'Bài viết có nhắc tên nhưng NotificationService đang lỗi',
        scope: 'TOAN_HO',
        mentionedProfileIds: [dupAnBranchAProfileId],
      });
      expect(post.id).toBeTruthy();
      expect(post.mentions).toHaveLength(1);
      expect(failingNotify).toHaveBeenCalledTimes(1);

      const comment = await controller.createComment(memberA, post.id, {
        content: 'Bình luận có nhắc tên nhưng NotificationService đang lỗi',
        mentionedProfileIds: [dupAnBranchBProfileId],
      });
      expect(comment.id).toBeTruthy();
      expect(comment.mentions).toHaveLength(1);
      expect(failingNotify).toHaveBeenCalledTimes(2);
    });

    it('nếu bước resolveAllowedMentions gặp lỗi DB khi tạo bình luận thì transaction rollback trước khi tạo bản ghi (không tạo bình luận mồ côi)', async () => {
      const { controller, prisma } = makeHarness();
      const post = await controller.createPost(memberA, {
        content: 'Bài viết bình thường',
        scope: 'TOAN_HO',
      });

      (prisma.memberProfile.findMany as jest.Mock).mockRejectedValueOnce(
        new Error('Temporary DB connection lost'),
      );

      await expect(
        controller.createComment(memberA, post.id, {
          content: `Nhắc @[Nguyễn Văn An](${dupAnBranchAProfileId})`,
        }),
      ).rejects.toThrow('Temporary DB connection lost');

      expect(prisma.comment.create).not.toHaveBeenCalled();
    });

    it('ValidationPipe xác thực ListHomeFeedQueryDto, MentionCandidatesQueryDto và mentionedProfileIds trên CreatePostDto / CreateCommentDto', async () => {
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      const homeQuery = (await pipe.transform(
        { category: 'Báo hỷ', limit: '15' },
        { type: 'query', metatype: ListHomeFeedQueryDto },
      )) as ListHomeFeedQueryDto;
      expect(homeQuery).toMatchObject({ category: 'BAO_HY', limit: 15 });

      const mentionQuery = (await pipe.transform(
        { q: '  Nguyễn Văn An  ', scope: 'TOAN_HO', limit: '5' },
        { type: 'query', metatype: MentionCandidatesQueryDto },
      )) as MentionCandidatesQueryDto;
      expect(mentionQuery).toMatchObject({ q: 'Nguyễn Văn An', scope: 'TOAN_HO', limit: 5 });

      await expect(
        pipe.transform(
          { content: 'Test', mentionedProfileIds: ['not-a-uuid'] },
          { type: 'body', metatype: CreatePostDto },
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        pipe.transform(
          { content: 'Test', mentionedProfileIds: ['not-a-uuid'] },
          { type: 'body', metatype: CreateCommentDto },
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
