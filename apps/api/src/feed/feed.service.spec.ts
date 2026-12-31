import 'reflect-metadata';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  ContentStatus,
  MediaStatus,
  MemberStatus,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreatePostDto,
  ListPostsQueryDto,
  normalizePostCategoryInput,
  POST_CATEGORIES,
} from './dto';
import { FeedController } from './feed.controller';
import { FeedService } from './feed.service';

interface MockPostRecord {
  id: string;
  clanId: string;
  branchId: string | null;
  authorId: string;
  category: string;
  content: string;
  pinned: boolean;
  official: boolean;
  status: ContentStatus;
  createdAt: Date;
  branch: { name: string } | null;
  author: {
    id: string;
    displayName?: string | null;
    avatarMedia?: { storageKey: string; thumbnailKey: string | null; status: MediaStatus } | null;
    profile: {
      id: string;
      fullName: string;
      status: MemberStatus;
      branchId: string | null;
      generation: number | null;
      portraitMedia?: {
        storageKey: string;
        thumbnailKey: string | null;
        status: MediaStatus;
      } | null;
    } | null;
  };
  reactions: { accountId: string; kind: string }[];
  _count: { comments: number };
}

describe('FeedService & FeedController (B3-04 & B3-05 / UC-19, UC-20, UC-21)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const otherClanId = '99999999-9999-4999-8999-999999999999';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const branchB = '33333333-3333-4333-8333-333333333333';
  const postId = '44444444-4444-4444-8444-444444444444';

  const memberBranchA: AuthUser = {
    id: 'acc-member-a',
    profileId: 'prof-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-a' }],
    roles: [],
  };

  const branchHeadB: AuthUser = {
    id: 'acc-head-b',
    profileId: 'prof-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-a' }],
    roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchB }],
  };

  const clanHead: AuthUser = {
    id: 'acc-clan-head',
    profileId: 'prof-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  const unlinkedUser: AuthUser = {
    id: 'acc-unlinked',
    profileId: null,
    clanId: null,
    profileLinks: [],
    roles: [],
  };

  const techSupportUser: AuthUser = {
    id: 'acc-tech',
    profileId: null,
    clanId,
    profileLinks: [],
    roles: [{ type: RoleType.TECH_SUPPORT, clanId, branchId: null }],
  };

  function matchesPostWhere(post: MockPostRecord, where?: Record<string, unknown>): boolean {
    if (!where) return true;
    if (typeof where.clanId === 'string' && post.clanId !== where.clanId) return false;
    if (where.status && post.status !== where.status) return false;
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
      const idCmp = where.id as { lt?: string; in?: string[] };
      if (idCmp.lt && !(post.id < idCmp.lt)) return false;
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

    if (Array.isArray(where.OR)) {
      const matchedAny = (where.OR as Record<string, unknown>[]).some((sub) =>
        matchesPostWhere(post, sub),
      );
      if (!matchedAny) return false;
    }

    if (Array.isArray(where.AND)) {
      const matchedAll = (where.AND as Record<string, unknown>[]).every((sub) =>
        matchesPostWhere(post, sub),
      );
      if (!matchedAll) return false;
    }

    return true;
  }

  function makeService(mocks?: {
    profileBranchId?: string | null;
    postRecord?: Record<string, unknown> | null;
    existingReaction?: { kind: string } | null;
    reactionsAfter?: { accountId: string; kind: string }[];
    storedPosts?: MockPostRecord[];
    branchClanMap?: Record<string, string>;
    media?: Partial<Pick<MediaService, 'resolveSignedUrls'>>;
  }) {
    const branchClanMap = mocks?.branchClanMap ?? { [branchA]: clanId, [branchB]: clanId };
    const storedPosts = mocks?.storedPosts ?? [];

    const prisma: any = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      memberProfile: {
        findUnique: jest.fn().mockImplementation(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          branchId: mocks?.profileBranchId === undefined ? branchA : mocks.profileBranchId,
          fullName: 'Nguyễn Văn A',
        })),
        findMany: jest.fn().mockResolvedValue([]),
      },
      branch: {
        findUnique: jest.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
          const cid = branchClanMap[where.id];
          return cid ? { id: where.id, clanId: cid } : null;
        }),
      },
      post: {
        create: jest
          .fn()
          .mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
            id: postId,
            clanId: data.clanId,
            branchId: data.branchId ?? null,
            authorId: data.authorId,
            category: data.category,
            content: data.content,
            pinned: false,
            official: false,
            status: data.status ?? ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-16T00:00:00.000Z'),
            branch: data.branchId
              ? { name: data.branchId === branchA ? 'Chi Trưởng' : 'Chi Thứ' }
              : null,
            author: {
              id: data.authorId,
              displayName: 'Nguyễn Văn A',
              profile: {
                id: 'prof-a',
                fullName: 'Nguyễn Văn A',
                status: MemberStatus.ALIVE,
                branchId: branchA,
                generation: 3,
              },
            },
            reactions: [],
            _count: { comments: 0 },
          })),
        findMany: jest
          .fn()
          .mockImplementation(
            async (args?: {
              where?: Record<string, unknown>;
              take?: number;
              cursor?: { id: string };
              skip?: number;
            }) => {
              let rows = storedPosts.filter((p) => matchesPostWhere(p, args?.where));
              rows = [...rows].sort((a, b) => {
                if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
                const td = b.createdAt.getTime() - a.createdAt.getTime();
                if (td !== 0) return td;
                return b.id.localeCompare(a.id);
              });
              if (args?.cursor?.id) {
                const idx = rows.findIndex((r) => r.id === args.cursor!.id);
                rows = idx >= 0 ? rows.slice(idx + (args.skip ?? 0)) : [];
              }
              if (args?.take !== undefined) {
                rows = rows.slice(0, args.take);
              }
              return rows;
            },
          ),
        findUnique: jest.fn().mockResolvedValue(mocks?.postRecord ?? null),
      },
      comment: {
        create: jest
          .fn()
          .mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
            id: 'comment-1',
            postId: data.postId,
            authorId: data.authorId,
            content: data.content,
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-16T00:05:00.000Z'),
            author: {
              id: data.authorId,
              displayName: 'Nguyễn Văn A',
              profile: {
                id: 'prof-a',
                fullName: 'Nguyễn Văn A',
                status: MemberStatus.ALIVE,
                branchId: branchA,
                generation: 3,
              },
            },
          })),
        findMany: jest.fn().mockResolvedValue([]),
      },
      reaction: {
        findUnique: jest.fn().mockResolvedValue(mocks?.existingReaction ?? null),
        createMany: jest.fn().mockResolvedValue({ count: mocks?.existingReaction ? 0 : 1 }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        delete: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: mocks?.existingReaction ? 1 : 0 }),
        groupBy: jest
          .fn()
          .mockImplementation(
            async (args?: { where?: { postId?: string | { in?: string[] } } }) => {
              const singlePostId =
                typeof args?.where?.postId === 'string' ? args.where.postId : undefined;
              if (mocks?.reactionsAfter !== undefined && singlePostId) {
                const counts = new Map<string, number>();
                for (const r of mocks.reactionsAfter) {
                  counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1);
                }
                return Array.from(counts.entries()).map(([kind, count]) => ({
                  postId: singlePostId,
                  kind,
                  _count: { _all: count },
                }));
              }
              const postFilter = args?.where?.postId;
              const targetIds =
                typeof postFilter === 'string'
                  ? new Set([postFilter])
                  : new Set(postFilter?.in ?? []);
              const counts = new Map<string, { postId: string; kind: string; count: number }>();
              for (const post of storedPosts) {
                if (targetIds.size > 0 && !targetIds.has(post.id)) continue;
                for (const r of post.reactions) {
                  const key = `${post.id}:${r.kind}`;
                  const existing = counts.get(key);
                  if (existing) {
                    existing.count += 1;
                  } else {
                    counts.set(key, { postId: post.id, kind: r.kind, count: 1 });
                  }
                }
              }
              return Array.from(counts.values()).map((row) => ({
                postId: row.postId,
                kind: row.kind,
                _count: { _all: row.count },
              }));
            },
          ),
        findMany: jest
          .fn()
          .mockImplementation(
            async (args?: {
              where?: { postId?: string | { in?: string[] }; accountId?: string };
            }) => {
              if (mocks?.reactionsAfter !== undefined) {
                return mocks.reactionsAfter;
              }
              const postFilter = args?.where?.postId;
              const targetIds =
                typeof postFilter === 'string'
                  ? new Set([postFilter])
                  : new Set(postFilter?.in ?? []);
              const accountFilter = args?.where?.accountId;
              const results: { postId: string; accountId: string; kind: string }[] = [];
              for (const post of storedPosts) {
                if (targetIds.size > 0 && !targetIds.has(post.id)) continue;
                for (const r of post.reactions) {
                  if (accountFilter && r.accountId !== accountFilter) continue;
                  results.push({ postId: post.id, accountId: r.accountId, kind: r.kind });
                }
              }
              return results;
            },
          ),
      },
    };
    (prisma as Record<string, unknown>).$transaction = jest.fn(
      async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma),
    );
    const typedPrisma = prisma as unknown as PrismaService;

    const audit = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const service = new FeedService(
      typedPrisma,
      new PolicyService(),
      audit,
      mocks?.media as MediaService | undefined,
    );
    const controller = new FeedController(service);
    return { service, controller, prisma: typedPrisma, audit };
  }

  // ───────────────────────── Phân quyền (403) ─────────────────────────

  describe('Kiểm tra quyền bằng PolicyService.assertMember (403)', () => {
    it('chặn tài khoản chưa liên kết hồ sơ và TECH_SUPPORT ở cả POST /api/posts và GET /api/posts', async () => {
      const { service } = makeService();

      await expect(service.createPost(unlinkedUser, { content: 'Xin chào' })).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.listPosts(unlinkedUser, {})).rejects.toThrow(ForbiddenException);
      await expect(service.createPost(techSupportUser, { content: 'Xin chào' })).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.listPosts(techSupportUser, {})).rejects.toThrow(ForbiddenException);
    });
  });

  // ───────────────────────── Đăng bài POST /api/posts (UC-19) ─────────────────────────

  describe('POST /api/posts (UC-19, BR-07)', () => {
    it('đăng bài TOAN_HO xuất bản ngay (PUBLISHED), hỗ trợ 5 chuyên mục theo thiết kế và ghi audit', async () => {
      const { service, audit } = makeService();

      const created = await service.createPost(memberBranchA, {
        content: '  Chúc mừng cháu đỗ đại học!  ',
        scope: 'TOAN_HO',
        category: 'KHUYEN_HOC_THANH_TICH',
      });

      expect(created.scope).toBe('TOAN_HO');
      expect(created.branchId).toBeNull();
      expect(created.status).toBe(ContentStatus.PUBLISHED);
      expect(created.content).toBe('Chúc mừng cháu đỗ đại học!');
      expect(created.category).toBe('KHUYEN_HOC_THANH_TICH');
      expect(created.categoryLabel).toBe('Khuyến học–Thành tích');
      expect(created.author).toMatchObject({
        id: memberBranchA.id,
        displayName: 'Nguyễn Văn A',
        isAnonymous: false,
      });
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: memberBranchA.id,
          action: 'POST_CREATED',
          entityType: 'POST',
          entityId: postId,
          after: expect.objectContaining({
            clanId,
            branchId: null,
            scope: 'TOAN_HO',
            category: 'KHUYEN_HOC_THANH_TICH',
            status: ContentStatus.PUBLISHED,
          }),
        }),
      );
    });

    it('từ chối nội dung rỗng sau trim và chuyên mục ngoài 5 chuyên mục quy định (400)', async () => {
      const { service } = makeService();

      await expect(service.createPost(memberBranchA, { content: '    ' })).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        service.createPost(memberBranchA, {
          content: 'Bài viết hợp lệ',
          category: 'CHUYEN_MUC_LA' as never,
        }),
      ).rejects.toThrow(BadRequestException);

      // Chặn truyền branchId khi scope = TOAN_HO (tránh lộ nhầm bài nội bộ chi ra toàn họ)
      await expect(
        service.createPost(memberBranchA, {
          content: 'Chọn chi nhưng quên đổi scope sang TRONG_CHI',
          scope: 'TOAN_HO',
          branchId: branchA,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.createPost(memberBranchA, {
          content: 'Truyền branchId nhưng bỏ trống scope (mặc định TOAN_HO)',
          branchId: branchA,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('chặn thành viên chi A đăng bài TRONG_CHI vào chi B (403), nhưng cho phép Trưởng chi B và Trưởng họ', async () => {
      const { service } = makeService({ profileBranchId: branchA });

      await expect(
        service.createPost(memberBranchA, {
          content: 'Đăng nhầm sang chi khác',
          scope: 'TRONG_CHI',
          branchId: branchB,
        }),
      ).rejects.toThrow(ForbiddenException);

      // Trưởng chi B đăng được vào chi B
      const byBranchHead = await service.createPost(branchHeadB, {
        content: 'Thông báo họp mặt Chi Thứ',
        scope: 'TRONG_CHI',
        branchId: branchB,
        category: 'BAO_HY',
      });
      expect(byBranchHead.scope).toBe('TRONG_CHI');
      expect(byBranchHead.branchId).toBe(branchB);

      // Trưởng họ đăng được vào chi B
      const byClanHead = await service.createPost(clanHead, {
        content: 'Trưởng họ gửi lời chúc Chi Thứ',
        scope: 'TRONG_CHI',
        branchId: branchB,
      });
      expect(byClanHead.branchId).toBe(branchB);
    });

    it('trả 404 khi đăng bài TRONG_CHI vào chi thuộc dòng họ khác', async () => {
      const foreignBranchId = '55555555-5555-4555-8555-555555555555';
      const { service } = makeService({
        branchClanMap: { [branchA]: clanId, [foreignBranchId]: otherClanId },
      });

      await expect(
        service.createPost(clanHead, {
          content: 'Đăng vào chi khác họ',
          scope: 'TRONG_CHI',
          branchId: foreignBranchId,
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ───────────────────────── Xem bảng tin GET /api/posts (UC-20) ─────────────────────────

  describe('GET /api/posts (UC-20) — phạm vi TOAN_HO vs TRONG_CHI, phân trang & ẩn danh tác giả', () => {
    const baseAuthor = {
      id: 'acc-author',
      displayName: 'Nguyễn Văn An',
      profile: {
        id: 'prof-an',
        fullName: 'Nguyễn Văn An',
        status: MemberStatus.ALIVE,
        branchId: branchA,
        generation: 3,
      },
    };

    const removedAuthor = {
      id: 'acc-removed',
      displayName: 'Tên Thật Không Được Lộ',
      profile: {
        id: 'prof-removed',
        fullName: 'Tên Thật Không Được Lộ',
        status: MemberStatus.REMOVED,
        branchId: branchA,
        generation: 2,
      },
    };

    const feedDataset: MockPostRecord[] = [
      {
        id: '10000000-0000-4000-8000-000000000001',
        clanId,
        branchId: null,
        authorId: baseAuthor.id,
        category: 'BAO_HY',
        content: 'Bài toàn họ 1',
        pinned: true,
        official: true,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-16T08:00:00.000Z'),
        branch: null,
        author: baseAuthor,
        reactions: [
          { accountId: memberBranchA.id, kind: 'LOVE' },
          { accountId: 'acc-other', kind: 'LIKE' },
        ],
        _count: { comments: 3 },
      },
      {
        id: '10000000-0000-4000-8000-000000000002',
        clanId,
        branchId: branchA,
        authorId: removedAuthor.id,
        category: 'GOC_HOAI_NIEM',
        content: 'Bài nội bộ Chi A (tác giả đã xóa mềm)',
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-16T07:00:00.000Z'),
        branch: { name: 'Chi Trưởng' },
        author: removedAuthor,
        reactions: [],
        _count: { comments: 1 },
      },
      {
        id: '10000000-0000-4000-8000-000000000003',
        clanId,
        branchId: branchB,
        authorId: baseAuthor.id,
        category: 'KY_NIEM_GIA_DINH',
        content: 'Bài nội bộ Chi B — thành viên Chi A KHÔNG ĐƯỢC THẤY',
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-16T06:00:00.000Z'),
        branch: { name: 'Chi Thứ' },
        author: baseAuthor,
        reactions: [],
        _count: { comments: 0 },
      },
      {
        id: '10000000-0000-4000-8000-000000000004',
        clanId,
        branchId: null,
        authorId: baseAuthor.id,
        category: 'TIN_BUON',
        content: 'Bài đã bị ẩn (HIDDEN)',
        pinned: false,
        official: false,
        status: ContentStatus.HIDDEN,
        createdAt: new Date('2026-12-16T05:00:00.000Z'),
        branch: null,
        author: baseAuthor,
        reactions: [],
        _count: { comments: 0 },
      },
      {
        id: '10000000-0000-4000-8000-000000000005',
        clanId,
        branchId: branchA,
        authorId: baseAuthor.id,
        category: 'TIN_BUON',
        content: 'Bài đã bị xóa (DELETED)',
        pinned: false,
        official: false,
        status: ContentStatus.DELETED,
        createdAt: new Date('2026-12-16T04:00:00.000Z'),
        branch: { name: 'Chi Trưởng' },
        author: baseAuthor,
        reactions: [],
        _count: { comments: 0 },
      },
      {
        id: '10000000-0000-4000-8000-000000000006',
        clanId: otherClanId,
        branchId: null,
        authorId: baseAuthor.id,
        category: 'BAO_HY',
        content: 'Bài dòng họ khác',
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-16T09:00:00.000Z'),
        branch: null,
        author: baseAuthor,
        reactions: [],
        _count: { comments: 0 },
      },
    ];

    it('thành viên Chi A chỉ thấy bài TOAN_HO và bài TRONG_CHI của Chi A; KHÔNG thấy bài TRONG_CHI Chi B, HIDDEN, DELETED hay họ khác', async () => {
      const { service } = makeService({ profileBranchId: branchA, storedPosts: feedDataset });

      const res = await service.listPosts(memberBranchA, { limit: 20 });

      expect(res.items.map((p) => p.id)).toEqual([
        '10000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000002',
      ]);
      expect(res.nextCursor).toBeNull();

      // Bài 1: tổng hợp cảm xúc, cảm xúc hiện tại của user và số bình luận
      expect(res.items[0]).toMatchObject({
        scope: 'TOAN_HO',
        category: 'BAO_HY',
        categoryLabel: 'Báo hỷ',
        commentCount: 3,
        reactionCount: 2,
        reactionCounts: { LOVE: 1, LIKE: 1 },
        myReaction: 'LOVE',
      });

      // Bài 2: tác giả có hồ sơ REMOVED phải hiển thị "Khuyết danh" và không lộ profileId/branchId/generation
      expect(res.items[1]).toMatchObject({
        scope: 'TRONG_CHI',
        branchId: branchA,
        authorName: 'Khuyết danh',
        author: {
          id: removedAuthor.id,
          profileId: null,
          displayName: 'Khuyết danh',
          isAnonymous: true,
          branchId: null,
          generation: null,
        },
      });
      expect(JSON.stringify(res)).not.toContain('Tên Thật Không Được Lộ');
      expect(JSON.stringify(res)).not.toContain('prof-removed');
      expect(JSON.stringify(res)).not.toContain('Bài nội bộ Chi B');
    });

    it('listPosts dùng reaction.groupBy thay vì kéo toàn bộ danh sách reactions về Node.js', async () => {
      const { service, prisma } = makeService({
        profileBranchId: branchA,
        storedPosts: feedDataset,
      });

      await service.listPosts(memberBranchA, { limit: 10 });

      const postFindArg = (prisma.post.findMany as jest.Mock).mock.calls[0][0];
      expect(postFindArg.include.reactions).toBeUndefined();
      expect(prisma.reaction.groupBy).toHaveBeenCalledTimes(1);
    });

    it('Trưởng họ xem được bài PUBLISHED của tất cả các chi (kể cả Chi A và Chi B) trong dòng họ mình', async () => {
      const { service } = makeService({ profileBranchId: branchA, storedPosts: feedDataset });

      const res = await service.listPosts(clanHead, { scope: 'ALL', limit: 20 });

      expect(res.items.map((p) => p.id)).toEqual([
        '10000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000002',
        '10000000-0000-4000-8000-000000000003',
      ]);
    });

    it('hỗ trợ phân trang keyset cursor { items, nextCursor } chuẩn xác', async () => {
      const { service } = makeService({ profileBranchId: branchA, storedPosts: feedDataset });

      const page1 = await service.listPosts(clanHead, { limit: 2 });
      expect(page1.items.map((p) => p.id)).toEqual([
        '10000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000002',
      ]);
      expect(typeof page1.nextCursor).toBe('string');
      expect(page1.nextCursor).not.toBeNull();

      const page2 = await service.listPosts(clanHead, { limit: 2, cursor: page1.nextCursor! });
      expect(page2.items.map((p) => p.id)).toEqual(['10000000-0000-4000-8000-000000000003']);
      expect(page2.nextCursor).toBeNull();
    });
  });

  // ───────────────────────── DTO & Controller ─────────────────────────

  describe('CreatePostDto, ListPostsQueryDto & FeedController', () => {
    it('chấp nhận cả 6 chuyên mục (gồm Không chuyên mục, mã hoặc tên tiếng Việt) và từ chối giá trị không hợp lệ', async () => {
      expect(POST_CATEGORIES).toHaveLength(6);

      const freeformFromCode = plainToInstance(CreatePostDto, {
        content: 'Bài viết tự do',
        scope: 'TOAN_HO',
        category: 'KHONG_CHUYEN_MUC',
      });
      expect(await validate(freeformFromCode)).toHaveLength(0);
      expect(freeformFromCode.category).toBe('KHONG_CHUYEN_MUC');

      const freeformFromVietnamese = plainToInstance(CreatePostDto, {
        content: 'Bài viết tự do',
        scope: 'TOAN_HO',
        category: 'Không chọn chuyên mục',
      });
      expect(await validate(freeformFromVietnamese)).toHaveLength(0);
      expect(freeformFromVietnamese.category).toBe('KHONG_CHUYEN_MUC');

      const fromVietnamese = plainToInstance(CreatePostDto, {
        content: '  Tin vui gia tộc  ',
        scope: 'TOAN_HO',
        category: 'Khuyến học–Thành tích',
      });
      expect(await validate(fromVietnamese)).toHaveLength(0);
      expect(fromVietnamese.content).toBe('Tin vui gia tộc');
      expect(fromVietnamese.category).toBe('KHUYEN_HOC_THANH_TICH');

      const invalid = plainToInstance(CreatePostDto, {
        content: '   ',
        scope: 'INVALID_SCOPE',
        category: 'Quảng cáo',
      });
      const errors = await validate(invalid);
      expect(errors.map((e) => e.property).sort()).toEqual(['category', 'content', 'scope']);

      const validQuery = plainToInstance(ListPostsQueryDto, {
        scope: 'TRONG_CHI',
        category: 'Báo hỷ',
        limit: '15',
      });
      expect(await validate(validQuery)).toHaveLength(0);
      expect(validQuery.category).toBe('BAO_HY');
      expect(validQuery.limit).toBe(15);

      // Chuẩn hóa Unicode NFD (macOS/iOS) và các biến thể gạch ngang / khoảng trắng thừa
      expect(normalizePostCategoryInput('Báo  hỷ'.normalize('NFD'))).toBe('BAO_HY');
      expect(normalizePostCategoryInput('Khuyến học — Thành tích'.normalize('NFD'))).toBe(
        'KHUYEN_HOC_THANH_TICH',
      );
      expect(normalizePostCategoryInput('Góc   hoài   niệm'.normalize('NFD'))).toBe(
        'GOC_HOAI_NIEM',
      );
    });

    it('FeedController ủy quyền đúng cho FeedService', async () => {
      const { controller } = makeService();
      const created = await controller.createPost(memberBranchA, {
        content: 'Bài đăng qua controller',
        scope: 'TOAN_HO',
        category: 'BAO_HY',
      });
      expect(created.category).toBe('BAO_HY');

      const list = await controller.listPosts(memberBranchA, {});
      expect(list).toEqual({ items: [], nextCursor: null });
    });
  });

  // ───────────────────────── Tương tác UC-21 (giữ tương thích) ─────────────────────────

  describe('Bình luận & cảm xúc (UC-21)', () => {
    it('không cho bình luận vào bài viết đã ẩn hoặc đã xóa', async () => {
      const { service } = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.HIDDEN },
      });

      await expect(
        service.createComment(memberBranchA, postId, { content: 'Thử bình luận bài ẩn' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('chặn bình luận bài của chi khác (403)', async () => {
      const { service } = makeService({
        profileBranchId: branchA,
        postRecord: { id: postId, clanId, branchId: branchB, status: ContentStatus.PUBLISHED },
      });

      await expect(
        service.createComment(memberBranchA, postId, { content: 'Thử bình luận chi khác' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('putReaction tạo mới, đổi loại cảm xúc và gỡ cảm xúc khi bấm lặp', async () => {
      const { service, prisma } = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
        existingReaction: null,
        reactionsAfter: [{ accountId: memberBranchA.id, kind: 'LOVE' }],
      });

      const first = await service.putReaction(memberBranchA, postId, { kind: 'LOVE' });
      expect(prisma.reaction.createMany).toHaveBeenCalledTimes(1);
      expect(first.myReaction).toBe('LOVE');
      expect(first.reactionCount).toBe(1);

      const toggleOff = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
        existingReaction: { kind: 'LOVE' },
        reactionsAfter: [],
      });
      const removed = await toggleOff.service.putReaction(memberBranchA, postId, { kind: 'LOVE' });
      expect(toggleOff.prisma.reaction.deleteMany).toHaveBeenCalledTimes(1);
      expect(removed.myReaction).toBeNull();
      expect(removed.reactionCount).toBe(0);
    });
  });

  // ───────────────────────── Ảnh đại diện tác giả & cache dedupe ─────────────────────────

  describe('Ảnh đại diện tác giả trên bảng tin (ưu tiên avatar -> fallback portrait -> BR-13 REMOVED)', () => {
    const avatarAsset = {
      storageKey: 'clans/c1/avatars/a1.jpg',
      thumbnailKey: 'clans/c1/avatars/a1.thumb.webp',
      status: MediaStatus.READY,
    };
    const portraitAsset = {
      storageKey: 'clans/c1/portraits/p1.jpg',
      thumbnailKey: 'clans/c1/portraits/p1.thumb.webp',
      status: MediaStatus.READY,
    };

    const buildPost = (
      id: string,
      overrides: Partial<MockPostRecord['author']> & { createdAt?: Date } = {},
    ): MockPostRecord => ({
      id,
      clanId,
      branchId: null,
      authorId: overrides.id ?? memberBranchA.id,
      category: 'CHUNG',
      content: `Nội dung ${id}`,
      pinned: false,
      official: false,
      status: ContentStatus.PUBLISHED,
      createdAt: overrides.createdAt ?? new Date('2026-12-16T00:00:00.000Z'),
      branch: null,
      author: {
        id: overrides.id ?? memberBranchA.id,
        displayName: overrides.displayName ?? 'Nguyễn Văn A',
        avatarMedia: overrides.avatarMedia ?? null,
        profile:
          overrides.profile !== undefined
            ? overrides.profile
            : {
                id: 'prof-a',
                fullName: 'Nguyễn Văn A',
                status: MemberStatus.ALIVE,
                branchId: branchA,
                generation: 3,
                portraitMedia: null,
              },
      },
      reactions: [],
      _count: { comments: 0 },
    });

    it('ưu tiên Account.avatar, fallback sang MemberProfile.portrait và ẩn về null khi hồ sơ REMOVED (BR-13)', async () => {
      const resolveSignedUrls = jest
        .fn()
        .mockImplementation(
          async (asset: { thumbnailKey: string | null; storageKey: string } | null) => {
            if (!asset) return null;
            return {
              url: `https://signed.local/${asset.storageKey}`,
              thumbnailUrl: asset.thumbnailKey
                ? `https://signed.local/${asset.thumbnailKey}`
                : null,
              expiresInSeconds: 1800,
            };
          },
        );

      const { service } = makeService({
        media: { resolveSignedUrls },
        storedPosts: [
          buildPost('post-has-both', {
            id: 'acc-1',
            createdAt: new Date('2026-12-16T03:00:00.000Z'),
            avatarMedia: avatarAsset,
            profile: {
              id: 'prof-1',
              fullName: 'Người Có Cả Hai',
              status: MemberStatus.ALIVE,
              branchId: branchA,
              generation: 3,
              portraitMedia: portraitAsset,
            },
          }),
          buildPost('post-fallback-portrait', {
            id: 'acc-2',
            createdAt: new Date('2026-12-16T02:00:00.000Z'),
            avatarMedia: null,
            profile: {
              id: 'prof-2',
              fullName: 'Người Chỉ Có Chân Dung',
              status: MemberStatus.ALIVE,
              branchId: branchA,
              generation: 3,
              portraitMedia: portraitAsset,
            },
          }),
          buildPost('post-removed-author', {
            id: 'acc-3',
            createdAt: new Date('2026-12-16T01:00:00.000Z'),
            avatarMedia: avatarAsset,
            profile: {
              id: 'prof-3',
              fullName: 'Người Đã Xóa',
              status: MemberStatus.REMOVED,
              branchId: branchA,
              generation: 3,
              portraitMedia: portraitAsset,
            },
          }),
        ],
      });

      const res = await service.listPosts(memberBranchA, {});
      expect(res.items).toHaveLength(3);

      // 1. Có cả avatar và portrait -> ưu tiên avatar
      expect(res.items[0].id).toBe('post-has-both');
      expect(res.items[0].author.avatarUrl).toBe(
        `https://signed.local/${avatarAsset.thumbnailKey}`,
      );

      // 2. Không có avatar -> fallback sang portrait
      expect(res.items[1].id).toBe('post-fallback-portrait');
      expect(res.items[1].author.avatarUrl).toBe(
        `https://signed.local/${portraitAsset.thumbnailKey}`,
      );

      // 3. Hồ sơ REMOVED -> ẩn cả hai về null (BR-13)
      expect(res.items[2].id).toBe('post-removed-author');
      expect(res.items[2].author.isAnonymous).toBe(true);
      expect(res.items[2].author.avatarUrl).toBeNull();
    });

    it('khử trùng lặp lời gọi ký URL khi Promise.all xử lý nhiều bài cùng tác giả và không làm sập feed khi storage lỗi', async () => {
      const resolveSignedUrls = jest
        .fn()
        .mockImplementation(async (asset: { thumbnailKey: string | null; storageKey: string }) => {
          await new Promise((r) => setTimeout(r, 10));
          if (asset.storageKey.includes('broken')) {
            throw new Error('MinIO timeout');
          }
          return {
            url: `https://signed.local/${asset.storageKey}`,
            thumbnailUrl: asset.thumbnailKey ? `https://signed.local/${asset.thumbnailKey}` : null,
            expiresInSeconds: 1800,
          };
        });

      const brokenAsset = {
        storageKey: 'clans/c1/avatars/broken.jpg',
        thumbnailKey: 'clans/c1/avatars/broken.thumb.webp',
        status: MediaStatus.READY,
      };

      const { service } = makeService({
        media: { resolveSignedUrls },
        storedPosts: [
          buildPost('post-same-1', {
            id: 'acc-same',
            createdAt: new Date('2026-12-16T03:00:00.000Z'),
            avatarMedia: avatarAsset,
          }),
          buildPost('post-same-2', {
            id: 'acc-same',
            createdAt: new Date('2026-12-16T02:00:00.000Z'),
            avatarMedia: avatarAsset,
          }),
          buildPost('post-broken-storage', {
            id: 'acc-broken',
            createdAt: new Date('2026-12-16T01:00:00.000Z'),
            avatarMedia: brokenAsset,
          }),
        ],
      });

      const res = await service.listPosts(memberBranchA, {});
      expect(res.items).toHaveLength(3);
      expect(res.items[0].author.avatarUrl).toBe(
        `https://signed.local/${avatarAsset.thumbnailKey}`,
      );
      expect(res.items[1].author.avatarUrl).toBe(
        `https://signed.local/${avatarAsset.thumbnailKey}`,
      );
      // Lỗi ký ảnh ở bài 3 không làm sập cả danh sách, trả null an toàn
      expect(res.items[2].author.avatarUrl).toBeNull();
      // 2 bài cùng tác giả + 1 bài broken -> chỉ ký tổng cộng 2 lần (đã dedupe Promise.all)
      expect(resolveSignedUrls).toHaveBeenCalledTimes(2);
    });

    it('không rò rỉ ảnh chân dung fallback khi tác giả đặt avatarScope = PRIVATE (chỉ chủ hồ sơ / Trưởng họ thấy)', async () => {
      const resolveSignedUrls = jest.fn().mockResolvedValue({
        url: 'https://signed.local/private-portrait.jpg',
        thumbnailUrl: 'https://signed.local/private-portrait.thumb.webp',
        expiresInSeconds: 1800,
      });

      const privateAuthorPost = {
        id: 'post-private-portrait',
        clanId,
        branchId: null,
        authorId: 'acc-private',
        category: 'SINH_HOAT_CHUNG',
        content: 'Bài đăng toàn họ của thành viên đặt ảnh chân dung riêng tư',
        status: ContentStatus.PUBLISHED,
        pinned: false,
        official: false,
        createdAt: new Date('2026-12-16T05:00:00.000Z'),
        branch: null,
        author: {
          id: 'acc-private',
          displayName: 'Nguyễn Văn Riêng Tư',
          avatarMedia: null,
          profile: {
            id: 'prof-private',
            accountId: 'acc-private',
            fullName: 'Nguyễn Văn Riêng Tư',
            status: MemberStatus.ALIVE,
            branchId: branchA,
            generation: 3,
            portraitMedia: portraitAsset,
            privacy: { avatarScope: VisibilityScope.PRIVATE },
          },
        },
        _count: { comments: 0 },
        reactions: [],
      };

      const { service } = makeService({
        media: { resolveSignedUrls },
        storedPosts: [privateAuthorPost],
        profileBranchId: branchA,
      });

      // Thành viên khác không được nhận URL ảnh chân dung fallback
      const forOther = await service.listPosts(memberBranchA, {});
      expect(forOther.items[0].author.avatarUrl).toBeNull();
      expect(resolveSignedUrls).not.toHaveBeenCalled();

      // Trưởng họ vẫn xem được
      const forClanHead = await service.listPosts(clanHead, {});
      expect(forClanHead.items[0].author.avatarUrl).toBe(
        'https://signed.local/private-portrait.thumb.webp',
      );
      expect(resolveSignedUrls).toHaveBeenCalledTimes(1);
    });
  });
});
