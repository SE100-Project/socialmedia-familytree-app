import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import {
  AccountStatus,
  ContentStatus,
  MediaKind,
  MediaStatus,
  MemberStatus,
  PostEmbedType,
  RoleType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { CommentsController } from './comments.controller';
import {
  CreatePostDto,
  ListPostsQueryDto,
  ModerateContentDto,
  PinPostDto,
  UpdateCommentDto,
  UpdatePostDto,
} from './dto';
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
  attachments: Array<{
    id: string;
    postId: string;
    mediaAssetId: string | null;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    storageKey: string;
    sortOrder: number;
    caption: string | null;
    createdAt: Date;
    mediaAsset: {
      id: string;
      status: MediaStatus;
      kind: MediaKind;
      storageKey: string;
      thumbnailKey: string | null;
      width: number | null;
      height: number | null;
    } | null;
  }>;
}

interface StatefulComment {
  id: string;
  postId: string;
  parentCommentId: string | null;
  depth: number;
  authorId: string;
  content: string;
  status: ContentStatus;
  createdAt: Date;
  author: StatefulPost['author'];
}

describe('FeedService B3-07 & B3-08 — Lọc chuyên mục/phạm vi, đính kèm, ghim, kiểm duyệt & sửa/xóa (UC-20, UC-22, UC-23, UC-24)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const otherClanId = '99999999-9999-4999-8999-999999999999';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const branchB = '33333333-3333-4333-8333-333333333333';

  const memberA: AuthUser = {
    id: 'acc-member-a',
    profileId: 'prof-member-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-member-a' }],
    roles: [],
  };

  const memberA2: AuthUser = {
    id: 'acc-member-a2',
    profileId: 'prof-member-a2',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-member-a2' }],
    roles: [],
  };

  const memberB: AuthUser = {
    id: 'acc-member-b',
    profileId: 'prof-member-b',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-member-b' }],
    roles: [],
  };

  const branchHeadA: AuthUser = {
    id: 'acc-head-a',
    profileId: 'prof-head-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-head-a' }],
    roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchA }],
  };

  const branchHeadB: AuthUser = {
    id: 'acc-head-b',
    profileId: 'prof-head-b',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-head-b' }],
    roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchB }],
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

  const techSupportWithProfile: AuthUser = {
    id: 'acc-tech-linked',
    profileId: 'prof-tech-linked',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-tech-linked' }],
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

  function makeHarness(seed?: { posts?: StatefulPost[]; comments?: StatefulComment[] }) {
    const posts: StatefulPost[] = seed?.posts ? seed.posts.map((p) => ({ ...p })) : [];
    const comments: StatefulComment[] = seed?.comments ? seed.comments.map((c) => ({ ...c })) : [];
    let seq = 1;
    const nextUuid = (prefix: string) =>
      `${prefix}0000-0000-4000-8000-${String(seq++).padStart(12, '0')}`;

    const profiles: Record<
      string,
      { id: string; clanId: string; branchId: string | null; fullName: string }
    > = {
      'prof-member-a': { id: 'prof-member-a', clanId, branchId: branchA, fullName: 'Nguyễn Văn A' },
      'prof-member-a2': {
        id: 'prof-member-a2',
        clanId,
        branchId: branchA,
        fullName: 'Nguyễn Văn A2',
      },
      'prof-member-b': { id: 'prof-member-b', clanId, branchId: branchB, fullName: 'Nguyễn Văn B' },
      'prof-head-a': { id: 'prof-head-a', clanId, branchId: branchA, fullName: 'Trưởng Chi A' },
      'prof-head-b': { id: 'prof-head-b', clanId, branchId: branchB, fullName: 'Trưởng Chi B' },
      'prof-clan-head': { id: 'prof-clan-head', clanId, branchId: branchA, fullName: 'Trưởng Họ' },
      'prof-tech-linked': {
        id: 'prof-tech-linked',
        clanId,
        branchId: branchA,
        fullName: 'Kỹ thuật viên',
      },
    };

    const matchesPostWhere = (post: StatefulPost, where?: Record<string, unknown>): boolean => {
      if (!where) return true;
      if (typeof where.clanId === 'string' && post.clanId !== where.clanId) return false;
      if (where.status && post.status !== where.status) return false;
      if (typeof where.category === 'string' && post.category !== where.category) return false;
      if (typeof where.official === 'boolean' && post.official !== where.official) return false;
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

    const countVisibleReplies = (commentId: string): number =>
      comments.filter((c) => {
        if (c.parentCommentId !== commentId) return false;
        if (c.status === ContentStatus.PUBLISHED) return true;
        return comments.some(
          (gc) => gc.parentCommentId === c.id && gc.status === ContentStatus.PUBLISHED,
        );
      }).length;

    const enrichPost = (p: StatefulPost) => ({
      ...p,
      _count: {
        comments: comments.filter((c) => c.postId === p.id && c.status === ContentStatus.PUBLISHED)
          .length,
      },
    });

    const prisma: any = {
      $queryRaw: jest.fn(
        async (sql: { strings?: readonly string[]; values?: readonly unknown[] }) => {
          const text = (sql?.strings ?? []).join('?');
          const values = sql?.values ?? [];
          if (text.includes('GROUP BY ("embedPayload"->>\'targetPostId\')')) {
            const [qClanId, targetPostIds, allowedBranches] = values as [
              string,
              string[],
              string[] | undefined,
            ];
            const countMap = new Map<string, number>();
            for (const p of posts) {
              if (
                p.clanId !== qClanId ||
                p.status !== ContentStatus.PUBLISHED ||
                p.embedType !== PostEmbedType.SHARE
              ) {
                continue;
              }
              const targetId = p.embedPayload?.targetPostId;
              if (typeof targetId !== 'string' || !targetPostIds.includes(targetId)) continue;
              if (allowedBranches !== undefined) {
                if (p.branchId !== null && !allowedBranches.includes(p.branchId)) continue;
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
      branch: {
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
          if (where.id === branchA || where.id === branchB) {
            return { id: where.id, clanId };
          }
          return null;
        }),
      },
      reaction: {
        groupBy: jest.fn().mockResolvedValue([]),
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      commentReaction: {
        groupBy: jest.fn().mockResolvedValue([]),
        findMany: jest.fn().mockResolvedValue([]),
      },
      post: {
        create: jest.fn(async ({ data }: any) => {
          const created: StatefulPost = {
            id: nextUuid('aaaa'),
            clanId: data.clanId,
            branchId: data.branchId ?? null,
            authorId: data.authorId,
            category: data.category,
            content: data.content,
            embedType: data.embedType ?? PostEmbedType.NORMAL,
            embedPayload:
              data.embedPayload && typeof data.embedPayload === 'object' ? data.embedPayload : null,
            pinned: Boolean(data.pinned),
            official: Boolean(data.official),
            status: data.status ?? ContentStatus.PUBLISHED,
            createdAt: new Date(Date.UTC(2026, 11, 20, 12, seq, 0)),
            branch: data.branchId
              ? { name: data.branchId === branchA ? 'Chi Trưởng' : 'Chi Thứ' }
              : null,
            author: makeAuthor(data.authorId, 'Tác giả', data.branchId ?? branchA),
            attachments: [],
          };
          posts.push(created);
          return enrichPost(created);
        }),
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
          const found = posts.find((p) => p.id === where.id);
          return found ? enrichPost(found) : null;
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
          return rows.map(enrichPost);
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const target = posts.find((p) => p.id === where.id);
          if (!target) throw new Error('Post not found');
          if (data.content !== undefined) target.content = data.content;
          if (data.category !== undefined) target.category = data.category;
          if (data.status !== undefined) target.status = data.status;
          if (data.pinned !== undefined) target.pinned = data.pinned;
          if (data.official !== undefined) target.official = data.official;
          return enrichPost(target);
        }),
      },
      comment: {
        create: jest.fn(async ({ data }: any) => {
          const created: StatefulComment = {
            id: nextUuid('cccc'),
            postId: data.postId,
            parentCommentId: data.parentCommentId ?? null,
            depth: data.depth ?? 0,
            authorId: data.authorId,
            content: data.content,
            status: data.status ?? ContentStatus.PUBLISHED,
            createdAt: new Date(Date.UTC(2026, 11, 20, 13, seq, 0)),
            author: makeAuthor(data.authorId, 'Người bình luận', branchA),
          };
          comments.push(created);
          return {
            ...created,
            _count: { replies: 0 },
          };
        }),
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
          const found = comments.find((c) => c.id === where.id);
          if (!found) return null;
          const post = posts.find((p) => p.id === found.postId) ?? null;
          return {
            ...found,
            post: post
              ? { id: post.id, clanId: post.clanId, branchId: post.branchId, status: post.status }
              : null,
            _count: { replies: countVisibleReplies(found.id) },
          };
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const target = comments.find((c) => c.id === where.id);
          if (!target) throw new Error('Comment not found');
          if (data.content !== undefined) target.content = data.content;
          if (data.status !== undefined) target.status = data.status;
          return {
            ...target,
            _count: { replies: countVisibleReplies(target.id) },
          };
        }),
      },
    };
    prisma.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma));

    const mediaService = {
      resolveSignedUrls: jest.fn(
        async (asset: { storageKey: string; thumbnailKey: string | null }) => ({
          url: `https://storage.local/signed/${asset.storageKey}`,
          thumbnailUrl: asset.thumbnailKey
            ? `https://storage.local/signed/${asset.thumbnailKey}`
            : null,
          expiresInSeconds: 1800,
        }),
      ),
    } as unknown as MediaService;

    const audit = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const service = new FeedService(
      prisma as unknown as PrismaService,
      new PolicyService(),
      audit,
      mediaService,
    );
    const feedController = new FeedController(service);
    const commentsController = new CommentsController(service);

    return { service, feedController, commentsController, prisma, audit, posts, comments };
  }

  function makeSamplePost(overrides: Partial<StatefulPost> & { id: string }): StatefulPost {
    return {
      clanId,
      branchId: null,
      authorId: memberA.id,
      category: 'KY_NIEM_GIA_DINH',
      content: `Nội dung ${overrides.id}`,
      embedType: PostEmbedType.NORMAL,
      embedPayload: null,
      pinned: false,
      official: false,
      status: ContentStatus.PUBLISHED,
      createdAt: new Date('2026-12-20T08:00:00.000Z'),
      branch: null,
      author: makeAuthor(overrides.authorId ?? memberA.id, 'Nguyễn Văn A', branchA),
      attachments: [],
      ...overrides,
    };
  }

  // ───────────────────────── B3-07 (UC-20): Lọc chuyên mục/phạm vi, ghim, đính kèm & cursor ─────────────────────────

  describe('B3-07 (UC-20) — GET /api/posts lọc chuyên mục/phạm vi/official/pinned, ưu tiên bài ghim, trả đính kèm & không lặp/mất trang', () => {
    it('ưu tiên bài ghim trước bài mới hơn, phân trang cursor không lặp/mất bài, lọc đúng category/scope/branchId/official và trả tep_dinh_kem', async () => {
      const attAssetId = '88888888-8888-4888-8888-888888888881';
      const pPinnedOld = makeSamplePost({
        id: '10000000-0000-4000-8000-000000000001',
        category: 'BAO_HY',
        pinned: true,
        official: true,
        createdAt: new Date('2026-12-10T08:00:00.000Z'),
        attachments: [
          {
            id: '90000000-0000-4000-8000-000000000001',
            postId: '10000000-0000-4000-8000-000000000001',
            mediaAssetId: attAssetId,
            fileName: 'thong-bao-gio-to.jpg',
            mimeType: 'image/jpeg',
            sizeBytes: 150_000,
            storageKey: `clans/${clanId}/2026-12/thong-bao.jpg`,
            sortOrder: 0,
            caption: 'Thông báo chính thức',
            createdAt: new Date('2026-12-10T08:00:00.000Z'),
            mediaAsset: {
              id: attAssetId,
              status: MediaStatus.READY,
              kind: MediaKind.IMAGE,
              storageKey: `clans/${clanId}/2026-12/thong-bao.jpg`,
              thumbnailKey: `clans/${clanId}/2026-12/thong-bao.thumb.webp`,
              width: 1200,
              height: 800,
            },
          },
        ],
      });
      const pNormalNewest = makeSamplePost({
        id: '10000000-0000-4000-8000-000000000002',
        category: 'BAO_HY',
        createdAt: new Date('2026-12-20T10:00:00.000Z'),
      });
      const pBranchA = makeSamplePost({
        id: '10000000-0000-4000-8000-000000000003',
        branchId: branchA,
        branch: { name: 'Chi Trưởng' },
        category: 'KHUYEN_HOC_THANH_TICH',
        official: true,
        createdAt: new Date('2026-12-19T10:00:00.000Z'),
      });
      const pBranchB = makeSamplePost({
        id: '10000000-0000-4000-8000-000000000004',
        branchId: branchB,
        branch: { name: 'Chi Thứ' },
        category: 'BAO_HY',
        createdAt: new Date('2026-12-20T11:00:00.000Z'),
      });
      const pHidden = makeSamplePost({
        id: '10000000-0000-4000-8000-000000000005',
        category: 'BAO_HY',
        status: ContentStatus.HIDDEN,
        pinned: true,
        createdAt: new Date('2026-12-21T00:00:00.000Z'),
      });
      const pDeleted = makeSamplePost({
        id: '10000000-0000-4000-8000-000000000006',
        category: 'BAO_HY',
        status: ContentStatus.DELETED,
        createdAt: new Date('2026-12-21T01:00:00.000Z'),
      });

      const { feedController } = makeHarness({
        posts: [pNormalNewest, pBranchA, pBranchB, pHidden, pDeleted, pPinnedOld],
      });

      // Thành viên Chi A tải từng trang (limit = 2): không lặp, không mất bài, không lộ bài Chi B / HIDDEN / DELETED
      const page1 = await feedController.listPosts(memberA, { limit: 2 });
      expect(page1.items.map((i) => i.id)).toEqual([pPinnedOld.id, pNormalNewest.id]);
      expect(page1.items[0].pinned).toBe(true);
      expect(page1.items[0].mediaCount).toBe(1);
      expect(page1.items[0].media[0]).toMatchObject({
        fileName: 'thong-bao-gio-to.jpg',
        url: `https://storage.local/signed/clans/${clanId}/2026-12/thong-bao.jpg`,
        thumbnailUrl: `https://storage.local/signed/clans/${clanId}/2026-12/thong-bao.thumb.webp`,
      });
      expect(page1.nextCursor).toBeTruthy();

      // Kể cả khi bài tại vị trí cursor (pNormalNewest) bị ẩn giữa 2 trang, keyset cursor vẫn nạp đúng trang 2 không mất bài
      const originalNormalStatus = pNormalNewest.status;
      pNormalNewest.status = ContentStatus.HIDDEN;
      const page2 = await feedController.listPosts(memberA, {
        limit: 2,
        cursor: page1.nextCursor!,
      });
      expect(page2.items.map((i) => i.id)).toEqual([pBranchA.id]);
      expect(page2.nextCursor).toBeNull();
      pNormalNewest.status = originalNormalStatus;

      // Cursor sai định dạng hoặc UUID bài Chi B ngoài phạm vi xem -> 400
      await expect(
        feedController.listPosts(memberA, { cursor: 'not-a-valid-cursor' }),
      ).rejects.toThrow(BadRequestException);
      await expect(feedController.listPosts(memberA, { cursor: pBranchB.id })).rejects.toThrow(
        BadRequestException,
      );

      // Lọc chuyên mục + phạm vi Toàn họ
      const baoHyPublic = await feedController.listPosts(memberA, {
        category: 'BAO_HY',
        scope: 'TOAN_HO',
      });
      expect(baoHyPublic.items.map((i) => i.id)).toEqual([pPinnedOld.id, pNormalNewest.id]);

      // Lọc thông báo chính thức (official = true)
      const officialOnly = await feedController.listPosts(memberA, { official: true });
      expect(officialOnly.items.map((i) => i.id)).toEqual([pPinnedOld.id, pBranchA.id]);

      // Lọc theo branchId cụ thể: thành viên Chi A bị chặn xem Chi B (403); Trưởng họ xem được Chi B
      await expect(feedController.listPosts(memberA, { branchId: branchB })).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        feedController.listPosts(clanHead, { scope: 'TOAN_HO', branchId: branchA }),
      ).rejects.toThrow(BadRequestException);

      const headBranchB = await feedController.listPosts(clanHead, { branchId: branchB });
      expect(headBranchB.items.map((i) => i.id)).toEqual([pBranchB.id]);
    });
  });

  // ───────────────────────── B3-08 (UC-22): Thông báo chính thức & Ghim / bỏ ghim ─────────────────────────

  describe('B3-08 (UC-22) — Thông báo chính thức và PATCH /api/posts/:id/pin theo phạm vi quyền', () => {
    it('chỉ Trưởng họ được đăng official/pinned Toàn họ và ghim bài Toàn họ; Trưởng chi chỉ ghim được bài chi mình; chặn thành viên thường & KTV', async () => {
      const { feedController, audit } = makeHarness();

      // Thành viên thường không được đăng thông báo chính thức / ghim -> 403
      await expect(
        feedController.createPost(memberA, {
          content: 'Giả mạo thông báo chính thức',
          scope: 'TOAN_HO',
          official: true,
        }),
      ).rejects.toThrow(ForbiddenException);

      // Trưởng chi A không được đăng thông báo chính thức phạm vi Toàn họ -> 403
      await expect(
        feedController.createPost(branchHeadA, {
          content: 'Trưởng chi đăng thông báo toàn họ',
          scope: 'TOAN_HO',
          official: true,
        }),
      ).rejects.toThrow(ForbiddenException);

      // Trưởng họ đăng thông báo chính thức + ghim Toàn họ -> thành công
      const officialClanPost = await feedController.createPost(clanHead, {
        content: 'Thông báo lịch Giỗ Tổ 2026',
        scope: 'TOAN_HO',
        category: 'BAO_HY',
        official: true,
        pinned: true,
      });
      expect(officialClanPost.official).toBe(true);
      expect(officialClanPost.pinned).toBe(true);

      // Trưởng chi A đăng bài Trong chi thường -> thành công
      const branchAPost = await feedController.createPost(memberA, {
        content: 'Họp mặt Chi Trưởng cuối tuần',
        scope: 'TRONG_CHI',
        branchId: branchA,
      });
      expect(branchAPost.pinned).toBe(false);

      // Thành viên thường (dù là tác giả), Trưởng chi B, KTV không được ghim bài Chi A -> 403
      await expect(
        feedController.pinPost(memberA, branchAPost.id, { pinned: true }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        feedController.pinPost(branchHeadB, branchAPost.id, { pinned: true }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        feedController.pinPost(techSupport, branchAPost.id, { pinned: true }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        feedController.pinPost(techSupportWithProfile, branchAPost.id, { pinned: true }),
      ).rejects.toThrow(ForbiddenException);

      // Trưởng chi A không được bỏ ghim bài Toàn họ -> 403
      await expect(
        feedController.pinPost(branchHeadA, officialClanPost.id, { pinned: false }),
      ).rejects.toThrow(ForbiddenException);

      // Trưởng chi A ghim + đánh dấu chính thức bài Chi A -> thành công & ghi audit
      (audit.log as jest.Mock).mockClear();
      const pinnedBranchA = await feedController.pinPost(branchHeadA, branchAPost.id, {
        pinned: true,
        official: true,
        reason: 'Thông báo quan trọng của Chi Trưởng',
      });
      expect(pinnedBranchA.pinned).toBe(true);
      expect(pinnedBranchA.official).toBe(true);
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: branchHeadA.id,
          action: 'POST_PINNED',
          entityType: 'POST',
          entityId: branchAPost.id,
          reason: 'Thông báo quan trọng của Chi Trưởng',
          before: expect.objectContaining({
            clanId,
            branchId: branchA,
            pinned: false,
            official: false,
          }),
          after: expect.objectContaining({
            clanId,
            branchId: branchA,
            pinned: true,
            official: true,
          }),
        }),
      );

      // Trưởng họ bỏ ghim bài Chi A -> thành công & ghi POST_UNPINNED
      const unpinned = await feedController.pinPost(clanHead, branchAPost.id, { pinned: false });
      expect(unpinned.pinned).toBe(false);
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: clanHead.id,
          action: 'POST_UNPINNED',
          entityType: 'POST',
          entityId: branchAPost.id,
        }),
      );

      // Thiếu cả pinned và official -> 400
      await expect(feedController.pinPost(clanHead, branchAPost.id, {})).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  // ───────────────────────── B3-08 (UC-23 & UC-24): Kiểm duyệt bài viết & tác giả tự sửa/xóa ─────────────────────────

  describe('B3-08 (UC-23, UC-24 & ADR-0004) — PATCH/DELETE /api/posts/:id và chặn bình luận vào bài ẩn', () => {
    it('áp dụng đủ ma trận quyền ADR-0004 (T23-1..T23-5): chặn KTV, chặn Trưởng chi ngoài phạm vi, bắt buộc reason khi kiểm duyệt, tác giả không sửa bài người khác, bài ẩn không nhận bình luận', async () => {
      const publicPost = makeSamplePost({
        id: '20000000-0000-4000-8000-000000000001',
        branchId: null,
        authorId: memberA.id,
        content: 'Bài viết toàn họ của A',
      });
      const branchAPost = makeSamplePost({
        id: '20000000-0000-4000-8000-000000000002',
        branchId: branchA,
        branch: { name: 'Chi Trưởng' },
        authorId: memberA.id,
        content: 'Bài viết nội bộ Chi A của A',
        pinned: true,
      });
      const branchBPost = makeSamplePost({
        id: '20000000-0000-4000-8000-000000000003',
        branchId: branchB,
        branch: { name: 'Chi Thứ' },
        authorId: memberB.id,
        content: 'Bài viết nội bộ Chi B của B',
      });
      const otherClanPost = makeSamplePost({
        id: '20000000-0000-4000-8000-000000000004',
        clanId: otherClanId,
        authorId: memberA.id,
      });

      const { feedController, audit, posts } = makeHarness({
        posts: [publicPost, branchAPost, branchBPost, otherClanPost],
      });

      // T23-1: KTV (kể cả thuần TECH_SUPPORT hay có hồ sơ liên kết) KHÔNG được ẩn hoặc xóa bài viết -> 403
      await expect(
        feedController.updatePost(techSupport, publicPost.id, {
          status: ContentStatus.HIDDEN,
          reason: 'KTV thử ẩn bài',
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        feedController.deletePost(techSupport, publicPost.id, { reason: 'KTV thử xóa bài' }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        feedController.updatePost(techSupportWithProfile, publicPost.id, {
          status: ContentStatus.HIDDEN,
          reason: 'KTV có hồ sơ thử ẩn bài người khác',
        }),
      ).rejects.toThrow(ForbiddenException);
      expect(posts.find((p) => p.id === publicPost.id)!.status).toBe(ContentStatus.PUBLISHED);

      // T23-2: Trưởng chi A KHÔNG được ẩn/xóa bài thuộc Chi B hoặc bài Toàn họ -> 403
      await expect(
        feedController.updatePost(branchHeadA, branchBPost.id, {
          status: ContentStatus.HIDDEN,
          reason: 'Ngoài chi',
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        feedController.updatePost(branchHeadA, publicPost.id, {
          status: ContentStatus.HIDDEN,
          reason: 'Bài toàn họ',
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        feedController.deletePost(branchHeadA, publicPost.id, { reason: 'Bài toàn họ' }),
      ).rejects.toThrow(ForbiddenException);

      // Bài khác dòng họ -> 404
      await expect(
        feedController.updatePost(clanHead, otherClanPost.id, {
          status: ContentStatus.HIDDEN,
          reason: 'Khác họ',
        }),
      ).rejects.toThrow(NotFoundException);

      // Không ai (kể cả Trưởng họ, Trưởng chi, thành viên khác) được sửa nội dung bài viết của người khác -> 403
      await expect(
        feedController.updatePost(memberA2, publicPost.id, { content: 'Sửa trộm bài A' }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        feedController.updatePost(clanHead, publicPost.id, { content: 'Trưởng họ sửa chữ bài A' }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        feedController.updatePost(branchHeadA, branchAPost.id, { category: 'TIN_BUON' }),
      ).rejects.toThrow(ForbiddenException);

      // Tác giả KHÔNG được tự ẩn bài của mình -> 403
      await expect(
        feedController.updatePost(memberA, publicPost.id, {
          status: ContentStatus.HIDDEN,
          reason: 'Tự ẩn',
        }),
      ).rejects.toThrow(ForbiddenException);

      // T23-5: Tác giả tự sửa nội dung & chuyên mục bài viết của chính mình -> thành công & ghi audit
      const editedByAuthor = await feedController.updatePost(memberA, publicPost.id, {
        content: 'Bài viết toàn họ của A (đã chỉnh sửa)',
        category: 'GOC_HOAI_NIEM',
      });
      expect(editedByAuthor.content).toBe('Bài viết toàn họ của A (đã chỉnh sửa)');
      expect(editedByAuthor.category).toBe('GOC_HOAI_NIEM');
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: memberA.id,
          action: 'POST_UPDATED',
          entityType: 'POST',
          entityId: publicPost.id,
        }),
      );

      // T23-3: Trưởng chi A ẩn bài Chi A nhưng bỏ trống reason -> 400; status không đổi
      await expect(
        feedController.updatePost(branchHeadA, branchAPost.id, {
          status: ContentStatus.HIDDEN,
          reason: '   ',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(posts.find((p) => p.id === branchAPost.id)!.status).toBe(ContentStatus.PUBLISHED);

      // T23-4: Trưởng chi A ẩn bài Chi A kèm reason -> thành công, status = HIDDEN, tự bỏ ghim (pinned = false) và có AuditLog
      (audit.log as jest.Mock).mockClear();
      const hiddenPost = await feedController.updatePost(branchHeadA, branchAPost.id, {
        status: ContentStatus.HIDDEN,
        reason: 'Nội dung gây tranh cãi nội bộ chi',
      });
      expect(hiddenPost.status).toBe(ContentStatus.HIDDEN);
      expect(hiddenPost.pinned).toBe(false);
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: branchHeadA.id,
          action: 'POST_HIDDEN',
          entityType: 'POST',
          entityId: branchAPost.id,
          reason: 'Nội dung gây tranh cãi nội bộ chi',
          before: expect.objectContaining({
            clanId,
            branchId: branchA,
            status: ContentStatus.PUBLISHED,
            pinned: true,
          }),
          after: expect.objectContaining({
            clanId,
            branchId: branchA,
            status: ContentStatus.HIDDEN,
            pinned: false,
            moderatedByManager: true,
          }),
        }),
      );

      // Tác giả KHÔNG được tự xóa bài đang bị quản lý đặt HIDDEN (tránh phá khả năng khôi phục kiểm duyệt) -> 400
      await expect(feedController.deletePost(memberA, branchAPost.id)).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        feedController.updatePost(memberA, branchAPost.id, { status: ContentStatus.DELETED }),
      ).rejects.toThrow(BadRequestException);

      // Không được gộp sửa nội dung và đổi trạng thái kiểm duyệt trong cùng một request PATCH -> 400
      await expect(
        feedController.updatePost(clanHead, publicPost.id, {
          content: 'Vừa sửa vừa ẩn',
          status: ContentStatus.HIDDEN,
          reason: 'Gộp 2 thao tác',
        }),
      ).rejects.toThrow(BadRequestException);

      // Bài ẩn KHÔNG xuất hiện trên GET /posts, KHÔNG nhận bình luận, KHÔNG nhận cảm xúc, KHÔNG cho ghim hay tác giả sửa
      const feedAfterHide = await feedController.listPosts(memberA, {});
      expect(feedAfterHide.items.map((p) => p.id)).not.toContain(branchAPost.id);
      await expect(
        feedController.createComment(memberA, branchAPost.id, { content: 'Thử bình luận bài ẩn' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        feedController.putReaction(memberA, branchAPost.id, { kind: 'LIKE' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        feedController.pinPost(branchHeadA, branchAPost.id, { pinned: false }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        feedController.updatePost(memberA, branchAPost.id, { content: 'Sửa bài đang ẩn' }),
      ).rejects.toThrow(BadRequestException);

      // Trưởng họ khôi phục bài ẩn kèm lý do -> bài lại nhận bình luận bình thường và KHÔNG tự ghim lại
      const restored = await feedController.updatePost(clanHead, branchAPost.id, {
        status: ContentStatus.PUBLISHED,
        reason: 'Đã xác minh lại thông tin',
      });
      expect(restored.status).toBe(ContentStatus.PUBLISHED);
      expect(restored.pinned).toBe(false);
      const commentAfterRestore = await feedController.createComment(memberA, branchAPost.id, {
        content: 'Bình luận sau khi khôi phục',
      });
      expect(commentAfterRestore.content).toBe('Bình luận sau khi khôi phục');

      // Kiểm duyệt xóa bài người khác thiếu lý do -> 400; có lý do (qua query ?reason=) -> xóa mềm DELETED + bỏ ghim
      await expect(feedController.deletePost(clanHead, branchAPost.id)).rejects.toThrow(
        BadRequestException,
      );
      const deletedByHead = await feedController.deletePost(
        clanHead,
        branchAPost.id,
        undefined,
        'Vi phạm quy ước dòng họ',
      );
      expect(deletedByHead).toEqual({ id: branchAPost.id, status: ContentStatus.DELETED });
      expect(posts.find((p) => p.id === branchAPost.id)!.pinned).toBe(false);
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: clanHead.id,
          action: 'POST_DELETED',
          entityType: 'POST',
          entityId: branchAPost.id,
          reason: 'Vi phạm quy ước dòng họ',
        }),
      );

      // Tác giả tự xóa bài của chính mình (không bắt buộc lý do) -> thành công (xóa mềm)
      const selfDeleted = await feedController.deletePost(memberA, publicPost.id);
      expect(selfDeleted).toEqual({ id: publicPost.id, status: ContentStatus.DELETED });
      // Xóa lại bài đã xóa -> 400
      await expect(feedController.deletePost(memberA, publicPost.id)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  // ───────────────────────── B3-08 (UC-23 & UC-24): PATCH/DELETE /api/comments/:id ─────────────────────────

  describe('B3-08 (UC-23 & UC-24) — PATCH/DELETE /api/comments/:id theo phạm vi quyền & AuditService', () => {
    it('tác giả sửa/xóa bình luận của mình; không ai sửa được bình luận người khác; Trưởng họ/Trưởng chi ẩn/xóa đúng phạm vi bắt buộc lý do; chặn KTV', async () => {
      const publicPost = makeSamplePost({
        id: '30000000-0000-4000-8000-000000000001',
        branchId: null,
        authorId: memberA.id,
      });
      const branchAPost = makeSamplePost({
        id: '30000000-0000-4000-8000-000000000002',
        branchId: branchA,
        branch: { name: 'Chi Trưởng' },
        authorId: memberA.id,
      });

      const publicComment: StatefulComment = {
        id: '40000000-0000-4000-8000-000000000001',
        postId: publicPost.id,
        parentCommentId: null,
        depth: 0,
        authorId: memberA.id,
        content: 'Bình luận gốc ở bài Toàn họ',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T09:00:00.000Z'),
        author: makeAuthor(memberA.id, 'Nguyễn Văn A', branchA),
      };
      const branchAComment: StatefulComment = {
        id: '40000000-0000-4000-8000-000000000002',
        postId: branchAPost.id,
        parentCommentId: null,
        depth: 0,
        authorId: memberA.id,
        content: 'Bình luận gốc ở bài Chi A',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T09:05:00.000Z'),
        author: makeAuthor(memberA.id, 'Nguyễn Văn A', branchA),
      };
      const childReply: StatefulComment = {
        id: '40000000-0000-4000-8000-000000000003',
        postId: branchAPost.id,
        parentCommentId: branchAComment.id,
        depth: 1,
        authorId: memberA2.id,
        content: 'Trả lời con được giữ cây',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T09:10:00.000Z'),
        author: makeAuthor(memberA2.id, 'Nguyễn Văn A2', branchA),
      };

      const { feedController, commentsController, audit, posts } = makeHarness({
        posts: [publicPost, branchAPost],
        comments: [publicComment, branchAComment, childReply],
      });

      // Chặn KTV ẩn/xóa/sửa bình luận -> 403
      await expect(
        commentsController.updateComment(techSupport, publicComment.id, {
          status: ContentStatus.HIDDEN,
          reason: 'KTV thử ẩn',
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        commentsController.deleteComment(techSupport, publicComment.id, { reason: 'KTV thử xóa' }),
      ).rejects.toThrow(ForbiddenException);

      // Không ai (kể cả Trưởng họ, thành viên khác) được sửa nội dung bình luận của người khác -> 403
      await expect(
        commentsController.updateComment(memberA2, publicComment.id, { content: 'Sửa trộm' }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        commentsController.updateComment(clanHead, publicComment.id, {
          content: 'Trưởng họ sửa chữ',
        }),
      ).rejects.toThrow(ForbiddenException);

      // Trưởng chi A không được ẩn/xóa bình luận trên bài Toàn họ -> 403
      await expect(
        commentsController.updateComment(branchHeadA, publicComment.id, {
          status: ContentStatus.HIDDEN,
          reason: 'Ngoài phạm vi chi',
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        commentsController.deleteComment(branchHeadA, publicComment.id, {
          reason: 'Ngoài phạm vi chi',
        }),
      ).rejects.toThrow(ForbiddenException);

      // Tác giả tự sửa bình luận của chính mình -> thành công & ghi COMMENT_UPDATED
      const edited = await commentsController.updateComment(memberA, publicComment.id, {
        content: 'Bình luận đã chỉnh sửa bởi tác giả',
      });
      expect(edited.content).toBe('Bình luận đã chỉnh sửa bởi tác giả');
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: memberA.id,
          action: 'COMMENT_UPDATED',
          entityType: 'COMMENT',
          entityId: publicComment.id,
        }),
      );

      // Trưởng chi A ẩn bình luận ở bài Chi A thiếu lý do -> 400; có lý do -> thành công & che nội dung/tác giả
      await expect(
        commentsController.updateComment(branchHeadA, branchAComment.id, {
          status: ContentStatus.HIDDEN,
        }),
      ).rejects.toThrow(BadRequestException);

      const hiddenComment = await commentsController.updateComment(branchHeadA, branchAComment.id, {
        status: ContentStatus.HIDDEN,
        reason: 'Ngôn từ chưa chuẩn mực',
      });
      expect(hiddenComment.status).toBe(ContentStatus.HIDDEN);
      expect(hiddenComment.isDeleted).toBe(true);
      expect(hiddenComment.authorId).toBeNull();
      expect(hiddenComment.content).toBe('Bình luận đã bị ẩn');
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: branchHeadA.id,
          action: 'COMMENT_HIDDEN',
          entityType: 'COMMENT',
          entityId: branchAComment.id,
          reason: 'Ngôn từ chưa chuẩn mực',
        }),
      );

      // Tác giả KHÔNG được tự xóa bình luận đang bị quản lý ẩn -> 400
      await expect(commentsController.deleteComment(memberA, branchAComment.id)).rejects.toThrow(
        BadRequestException,
      );

      // Đồng nhất hành vi xóa bình luận trên bài HIDDEN giữa DELETE /comments/:id, PATCH /comments/:id { status: DELETED }
      // và DELETE /posts/:id/comments/:commentId: tác giả bị chặn (400), còn quản lý đúng phạm vi vẫn kiểm duyệt được kèm reason
      posts.find((p) => p.id === branchAPost.id)!.status = ContentStatus.HIDDEN;
      await expect(
        feedController.softDeleteComment(memberA2, branchAPost.id, childReply.id),
      ).rejects.toThrow(BadRequestException);
      await expect(commentsController.deleteComment(memberA2, childReply.id)).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        commentsController.updateComment(memberA2, childReply.id, {
          status: ContentStatus.DELETED,
        }),
      ).rejects.toThrow(BadRequestException);

      // Con trỏ UUID cũ trỏ tới bài HIDDEN -> 400
      await expect(feedController.listPosts(memberA, { cursor: branchAPost.id })).rejects.toThrow(
        BadRequestException,
      );

      const deletedChildOnHiddenPost = await feedController.softDeleteComment(
        branchHeadA,
        branchAPost.id,
        childReply.id,
        { reason: 'Dọn bình luận vi phạm trên bài đang ẩn' },
      );
      expect(deletedChildOnHiddenPost.status).toBe(ContentStatus.DELETED);
      posts.find((p) => p.id === branchAPost.id)!.status = ContentStatus.PUBLISHED;

      // Trưởng chi A xóa mềm bình luận cha ở bài Chi A qua DELETE /api/comments/:id (bắt buộc reason)
      await expect(
        commentsController.deleteComment(branchHeadA, branchAComment.id),
      ).rejects.toThrow(BadRequestException);

      const deletedByBranchHead = await commentsController.deleteComment(
        branchHeadA,
        branchAComment.id,
        { reason: 'Xóa theo yêu cầu ban liên lạc chi' },
      );
      expect(deletedByBranchHead).toEqual({
        id: branchAComment.id,
        postId: branchAPost.id,
        status: ContentStatus.DELETED,
        preservedChildren: false,
        replyCount: 0,
      });

      // Tác giả tự xóa bình luận của mình qua DELETE /api/comments/:id (không bắt buộc reason)
      const selfDeletedComment = await commentsController.deleteComment(memberA, publicComment.id);
      expect(selfDeletedComment).toEqual({
        id: publicComment.id,
        postId: publicPost.id,
        status: ContentStatus.DELETED,
        preservedChildren: false,
        replyCount: 0,
      });
    });

    it('chặn tác giả đã chuyển sang chi khác (mất quyền xem chi cũ) sửa/xóa bài viết và bình luận cũ theo ID -> 403', async () => {
      // Giả lập memberB (hồ sơ hiện thuộc Chi B) từng là tác giả của bài viết và bình luận cũ thuộc Chi A
      const legacyBranchAPost = makeSamplePost({
        id: '30000000-0000-4000-8000-000000000099',
        branchId: branchA,
        branch: { name: 'Chi Trưởng' },
        authorId: memberB.id,
        author: makeAuthor(memberB.id, 'Nguyễn Văn B', branchB),
      });
      const legacyBranchAComment: StatefulComment = {
        id: '40000000-0000-4000-8000-000000000099',
        postId: legacyBranchAPost.id,
        parentCommentId: null,
        depth: 0,
        authorId: memberB.id,
        content: 'Bình luận cũ ở Chi A trước khi chuyển chi',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T09:00:00.000Z'),
        author: makeAuthor(memberB.id, 'Nguyễn Văn B', branchB),
      };

      const { feedController, commentsController } = makeHarness({
        posts: [legacyBranchAPost],
        comments: [legacyBranchAComment],
      });

      // Cả 4 endpoint sửa/xóa theo ID đều phải chặn bằng 403 Forbidden (assertCanViewPostScope trước isAuthor)
      await expect(
        feedController.updatePost(memberB, legacyBranchAPost.id, {
          content: 'Cố sửa bài chi cũ',
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(feedController.deletePost(memberB, legacyBranchAPost.id)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        commentsController.updateComment(memberB, legacyBranchAComment.id, {
          content: 'Cố sửa bình luận chi cũ',
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        commentsController.deleteComment(memberB, legacyBranchAComment.id),
      ).rejects.toThrow(ForbiddenException);
    });

    it('ghim bài (pinPost), sửa bài (updatePost) và sửa bình luận (updateComment) trả đầy đủ shareCount, mentions và che BR-13 cho hồ sơ REMOVED', async () => {
      const aliveMentionProfileId = '66666666-6666-4666-8666-666666666601';
      const removedMentionProfileId = '66666666-6666-4666-8666-666666666602';

      const targetPost = makeSamplePost({
        id: '30000000-0000-4000-8000-000000000088',
        branchId: null,
        authorId: memberA.id,
        content: `Chúc mừng @[Nguyễn Văn An](${aliveMentionProfileId}) và @[Người Đã Xóa](${removedMentionProfileId})`,
      });
      const shareOfTarget = makeSamplePost({
        id: '30000000-0000-4000-8000-000000000089',
        branchId: null,
        authorId: memberA2.id,
        embedType: PostEmbedType.SHARE,
        embedPayload: { targetType: 'POST', targetPostId: targetPost.id },
        content: 'Chia sẻ lại bài này',
      });
      const targetComment: StatefulComment = {
        id: '40000000-0000-4000-8000-000000000088',
        postId: targetPost.id,
        parentCommentId: null,
        depth: 0,
        authorId: memberA.id,
        content: 'Bình luận ban đầu',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T09:00:00.000Z'),
        author: makeAuthor(memberA.id, 'Nguyễn Văn A', branchA),
      };

      const { feedController, commentsController, prisma } = makeHarness({
        posts: [targetPost, shareOfTarget],
        comments: [targetComment],
      });

      const extraMentionProfiles: Record<string, any> = {
        [aliveMentionProfileId]: {
          id: aliveMentionProfileId,
          clanId,
          branchId: branchA,
          fullName: 'Nguyễn Văn An',
          status: MemberStatus.ALIVE,
          generation: 3,
          accountId: 'acc-mention-alive',
          account: { id: 'acc-mention-alive', status: AccountStatus.ACTIVE, roles: [] },
          accountProfileLink: null,
        },
        [removedMentionProfileId]: {
          id: removedMentionProfileId,
          clanId,
          branchId: branchA,
          fullName: 'Người Đã Xóa',
          status: MemberStatus.REMOVED,
          generation: 3,
          accountId: 'acc-mention-removed',
          account: { id: 'acc-mention-removed', status: AccountStatus.ACTIVE, roles: [] },
          accountProfileLink: null,
        },
      };
      (prisma.memberProfile.findMany as jest.Mock).mockImplementation(async ({ where }: any) => {
        const ids: string[] = where?.id?.in ?? [];
        return ids.map((id) => extraMentionProfiles[id]).filter(Boolean);
      });

      // 1) Ghim bài (hydrateSinglePostView) -> trả đúng shareCount = 1, mentions chỉ có người ALIVE và che BR-13
      const pinnedView = await feedController.pinPost(clanHead, targetPost.id, { pinned: true });
      expect(pinnedView.shareCount).toBe(1);
      expect(pinnedView.content).toBe(
        `Chúc mừng @[Nguyễn Văn An](${aliveMentionProfileId}) và @Khuyết danh`,
      );
      expect(pinnedView.mentions?.map((m) => m.profileId)).toEqual([aliveMentionProfileId]);
      expect(JSON.stringify(pinnedView)).not.toContain('Người Đã Xóa');
      expect(JSON.stringify(pinnedView)).not.toContain(removedMentionProfileId);

      // 2) Sửa bài (hydrateSinglePostView) -> trả đúng shareCount = 1, mentions và che BR-13
      const editedPostView = await feedController.updatePost(memberA, targetPost.id, {
        content: `Cập nhật cho @[Nguyễn Văn An](${aliveMentionProfileId}) và @[Người Đã Xóa](${removedMentionProfileId})`,
      });
      expect(editedPostView.shareCount).toBe(1);
      expect(editedPostView.content).toBe(
        `Cập nhật cho @[Nguyễn Văn An](${aliveMentionProfileId}) và @Khuyết danh`,
      );
      expect(editedPostView.mentions?.map((m) => m.profileId)).toEqual([aliveMentionProfileId]);
      expect(JSON.stringify(editedPostView)).not.toContain('Người Đã Xóa');
      expect(JSON.stringify(editedPostView)).not.toContain(removedMentionProfileId);

      // 3) Sửa bình luận (updateComment) -> trả đúng mentions và che BR-13
      const editedCommentView = await commentsController.updateComment(memberA, targetComment.id, {
        content: `Nhắc @[Nguyễn Văn An](${aliveMentionProfileId}) và @[Người Đã Xóa](${removedMentionProfileId})`,
      });
      expect(editedCommentView.content).toBe(
        `Nhắc @[Nguyễn Văn An](${aliveMentionProfileId}) và @Khuyết danh`,
      );
      expect(editedCommentView.mentions?.map((m) => m.profileId)).toEqual([aliveMentionProfileId]);
      expect(JSON.stringify(editedCommentView)).not.toContain('Người Đã Xóa');
      expect(JSON.stringify(editedCommentView)).not.toContain(removedMentionProfileId);
    });

    it('ValidationPipe xác thực DTO cho ListPostsQueryDto, PinPostDto, UpdatePostDto, UpdateCommentDto và ModerateContentDto', async () => {
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      const listQuery = (await pipe.transform(
        { scope: 'TRONG_CHI', category: 'Báo hỷ', official: 'true', pinned: 'false', limit: '10' },
        { type: 'query', metatype: ListPostsQueryDto },
      )) as ListPostsQueryDto;
      expect(listQuery).toMatchObject({
        scope: 'TRONG_CHI',
        category: 'BAO_HY',
        official: true,
        pinned: false,
        limit: 10,
      });

      await expect(
        pipe.transform(
          { official: 'invalid-bool' },
          { type: 'query', metatype: ListPostsQueryDto },
        ),
      ).rejects.toThrow(BadRequestException);

      const createOfficial = (await pipe.transform(
        { content: '  Thông báo  ', official: true, pinned: true },
        { type: 'body', metatype: CreatePostDto },
      )) as CreatePostDto;
      expect(createOfficial).toMatchObject({ content: 'Thông báo', official: true, pinned: true });

      const pinDto = (await pipe.transform(
        { pinned: true, official: false, reason: '  Ghim lên đầu  ' },
        { type: 'body', metatype: PinPostDto },
      )) as PinPostDto;
      expect(pinDto).toEqual({ pinned: true, official: false, reason: 'Ghim lên đầu' });

      const updatePostDto = (await pipe.transform(
        {
          content: '  Nội dung mới  ',
          category: 'Góc hoài niệm',
          status: 'HIDDEN',
          reason: '  Vi phạm  ',
        },
        { type: 'body', metatype: UpdatePostDto },
      )) as UpdatePostDto;
      expect(updatePostDto).toEqual({
        content: 'Nội dung mới',
        category: 'GOC_HOAI_NIEM',
        status: ContentStatus.HIDDEN,
        reason: 'Vi phạm',
      });

      const updateCommentDto = (await pipe.transform(
        { content: '  Sửa bình luận  ' },
        { type: 'body', metatype: UpdateCommentDto },
      )) as UpdateCommentDto;
      expect(updateCommentDto).toEqual({ content: 'Sửa bình luận' });

      const moderateDto = (await pipe.transform(
        { reason: '  Lý do xóa  ' },
        { type: 'body', metatype: ModerateContentDto },
      )) as ModerateContentDto;
      expect(moderateDto).toEqual({ reason: 'Lý do xóa' });
    });
  });
});
