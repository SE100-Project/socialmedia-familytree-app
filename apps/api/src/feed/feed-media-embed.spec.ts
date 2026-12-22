import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import {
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
import { CreatePostDto, ListAlbumQueryDto, MAX_POST_MEDIA_ITEMS } from './dto';
import { FeedController } from './feed.controller';
import { FeedService } from './feed.service';

interface MockAssetRecord {
  id: string;
  clanId: string | null;
  uploaderId: string;
  kind: MediaKind;
  status: MediaStatus;
  storageKey: string;
  thumbnailKey: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  attachments: Array<{ id: string; postId: string | null }>;
}

interface MockAttachmentRecord {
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
  post: {
    id: string;
    clanId: string;
    branchId: string | null;
    category: string;
    status: ContentStatus;
    authorId: string;
    createdAt: Date;
    branch: { name: string } | null;
    author: {
      id: string;
      displayName: string | null;
      profile: {
        id: string;
        fullName: string;
        status: MemberStatus;
        branchId: string | null;
        generation: number | null;
      } | null;
    };
  };
}

describe('FeedService Multi-Image Posts, Album & Embed Contract (B3-13 / UC-19 mở rộng)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const otherClanId = '99999999-9999-4999-8999-999999999999';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const branchB = '33333333-3333-4333-8333-333333333333';
  const media1Id = 'aaaa1111-1111-4111-8111-111111111111';
  const media2Id = 'aaaa2222-2222-4222-8222-222222222222';
  const postPublicId = 'bbbb1111-1111-4111-8111-111111111111';
  const postBranchAId = 'bbbb2222-2222-4222-8222-222222222222';
  const postBranchBId = 'bbbb3333-3333-4333-8333-333333333333';
  const postHiddenId = 'bbbb4444-4444-4444-8444-444444444444';
  const postDeletedId = 'bbbb5555-5555-4555-8555-555555555555';

  const memberBranchA: AuthUser = {
    id: 'acc-member-a',
    profileId: 'prof-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-a' }],
    roles: [],
  };

  const clanHead: AuthUser = {
    id: 'acc-clan-head',
    profileId: 'prof-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  function makeAsset(id: string, overrides: Partial<MockAssetRecord> = {}): MockAssetRecord {
    return {
      id,
      clanId,
      uploaderId: memberBranchA.id,
      kind: MediaKind.IMAGE,
      status: MediaStatus.READY,
      storageKey: `clans/${clanId}/2026-12/${id}.jpg`,
      thumbnailKey: `clans/${clanId}/2026-12/${id}.thumb.webp`,
      fileName: `${id.slice(0, 8)}.jpg`,
      mimeType: 'image/jpeg',
      sizeBytes: 120_000,
      width: 1200,
      height: 800,
      attachments: [],
      ...overrides,
    };
  }

  function makeHarness(opts?: {
    profileBranchId?: string | null;
    assets?: MockAssetRecord[];
    postsById?: Record<
      string,
      { id: string; clanId: string; branchId: string | null; status: ContentStatus }
    >;
    profilesById?: Record<
      string,
      {
        id: string;
        clanId: string;
        branchId: string | null;
        status: MemberStatus;
        fullName: string;
      }
    >;
    albumRows?: MockAttachmentRecord[];
    postCreateError?: unknown;
    failingStorageKeys?: string[];
  }) {
    const assets = opts?.assets ?? [makeAsset(media1Id), makeAsset(media2Id)];
    const postsById = opts?.postsById ?? {
      [postPublicId]: {
        id: postPublicId,
        clanId,
        branchId: null,
        status: ContentStatus.PUBLISHED,
      },
      [postBranchAId]: {
        id: postBranchAId,
        clanId,
        branchId: branchA,
        status: ContentStatus.PUBLISHED,
      },
      [postBranchBId]: {
        id: postBranchBId,
        clanId,
        branchId: branchB,
        status: ContentStatus.PUBLISHED,
      },
      [postHiddenId]: {
        id: postHiddenId,
        clanId,
        branchId: null,
        status: ContentStatus.HIDDEN,
      },
      [postDeletedId]: {
        id: postDeletedId,
        clanId,
        branchId: branchA,
        status: ContentStatus.DELETED,
      },
    };
    const albumRows = opts?.albumRows ?? [];

    const matchesPostWhere = (
      post: MockAttachmentRecord['post'],
      where?: Record<string, unknown>,
    ): boolean => {
      if (!where) return true;
      if (typeof where.clanId === 'string' && post.clanId !== where.clanId) return false;
      if (where.status && post.status !== where.status) return false;
      if (typeof where.category === 'string' && post.category !== where.category) return false;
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
      return true;
    };

    const prisma: any = {
      $queryRaw: jest
        .fn()
        .mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
          const sqlText = Array.isArray(strings) ? strings.join(' ') : String(strings);
          if (sqlText.includes('FROM "MediaAsset"') && sqlText.includes('FOR SHARE')) {
            const mediaId = String(values[0] ?? '');
            const found = assets.find((a) => a.id === mediaId);
            return found
              ? [
                  {
                    id: found.id,
                    status: found.status,
                    kind: found.kind,
                    uploaderId: found.uploaderId,
                    clanId: found.clanId,
                    storageKey: found.storageKey,
                    thumbnailKey: found.thumbnailKey,
                  },
                ]
              : [];
          }
          return [];
        }),
      memberProfile: {
        findUnique: jest.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
          if (opts?.profilesById && where.id in opts.profilesById) {
            return opts.profilesById[where.id];
          }
          if (where.id === 'prof-a' || where.id === 'prof-head') {
            return {
              id: where.id,
              clanId,
              branchId: opts?.profileBranchId === undefined ? branchA : opts.profileBranchId,
              status: MemberStatus.ALIVE,
              fullName: 'Nguyễn Văn A',
            };
          }
          if (where.id === '55555555-5555-4555-8555-555555555555') {
            return {
              id: where.id,
              clanId,
              branchId: branchA,
              status: MemberStatus.DECEASED,
              fullName: 'Cụ Nguyễn Phúc Khang',
            };
          }
          return null;
        }),
      },
      branch: {
        findUnique: jest.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
          if (where.id === branchA || where.id === branchB) {
            return { id: where.id, clanId };
          }
          return null;
        }),
      },
      mediaAsset: {
        findMany: jest
          .fn()
          .mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
            assets.filter((a) => where.id.in.includes(a.id)),
          ),
      },
      post: {
        findUnique: jest
          .fn()
          .mockImplementation(
            async ({ where }: { where: { id: string } }) => postsById[where.id] ?? null,
          ),
        create: jest.fn().mockImplementation(async ({ data }: { data: any }) => {
          if (opts?.postCreateError) {
            throw opts.postCreateError;
          }
          const createdPostId = 'cccc0000-0000-4000-8000-000000000001';
          const createdAt = new Date('2026-12-20T09:00:00.000Z');
          const attCreates = (data.attachments?.create ?? []) as Array<{
            fileName: string;
            mimeType: string;
            sizeBytes: number;
            storageKey: string;
            sortOrder: number;
            caption: string | null;
            mediaAssetId: string;
          }>;
          const attachments = attCreates.map((a, idx) => {
            const asset = assets.find((m) => m.id === a.mediaAssetId) ?? null;
            return {
              id: `dddd0000-0000-4000-8000-00000000000${idx + 1}`,
              postId: createdPostId,
              mediaAssetId: a.mediaAssetId,
              fileName: a.fileName,
              mimeType: a.mimeType,
              sizeBytes: a.sizeBytes,
              storageKey: a.storageKey,
              sortOrder: a.sortOrder,
              caption: a.caption,
              createdAt,
              mediaAsset: asset
                ? {
                    id: asset.id,
                    status: asset.status,
                    kind: asset.kind,
                    storageKey: asset.storageKey,
                    thumbnailKey: asset.thumbnailKey,
                    width: asset.width,
                    height: asset.height,
                  }
                : null,
            };
          });
          return {
            id: createdPostId,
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
            createdAt,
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
            attachments,
            _count: { comments: 0 },
          };
        }),
      },
      attachment: {
        findMany: jest.fn().mockImplementation(async (args: any) => {
          let rows = albumRows.filter((row) => {
            if (typeof args?.where?.postId === 'string' && row.postId !== args.where.postId) {
              return false;
            }
            if (args?.where?.mediaAsset) {
              if (
                !row.mediaAsset ||
                row.mediaAsset.status !== args.where.mediaAsset.status ||
                row.mediaAsset.kind !== args.where.mediaAsset.kind
              ) {
                return false;
              }
            }
            if (args?.where?.post && !matchesPostWhere(row.post, args.where.post)) {
              return false;
            }
            return true;
          });

          if (typeof args?.where?.postId === 'string') {
            rows = [...rows].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
          } else {
            rows = [...rows].sort((a, b) => {
              const td = b.createdAt.getTime() - a.createdAt.getTime();
              if (td !== 0) return td;
              if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
              return b.id.localeCompare(a.id);
            });
          }

          if (args?.cursor?.id) {
            const idx = rows.findIndex((r) => r.id === args.cursor.id);
            rows = idx >= 0 ? rows.slice(idx + (args.skip ?? 0)) : [];
          }
          if (args?.take !== undefined) {
            rows = rows.slice(0, args.take);
          }
          return rows;
        }),
      },
    };
    prisma.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma));

    const mediaService = {
      resolveSignedUrls: jest
        .fn()
        .mockImplementation(
          async (asset: {
            storageKey: string;
            thumbnailKey: string | null;
            status: MediaStatus;
          }) => {
            if (!asset || asset.status !== MediaStatus.READY) return null;
            if (opts?.failingStorageKeys?.includes(asset.storageKey)) {
              throw new Error('MinIO presign timeout');
            }
            return {
              url: `https://storage.local/signed/${asset.storageKey}`,
              thumbnailUrl: asset.thumbnailKey
                ? `https://storage.local/signed/${asset.thumbnailKey}`
                : null,
              expiresInSeconds: 1800,
            };
          },
        ),
    } as unknown as MediaService;

    const audit = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const service = new FeedService(
      prisma as unknown as PrismaService,
      new PolicyService(),
      audit,
      mediaService,
    );
    const controller = new FeedController(service);
    return { service, controller, prisma, audit, mediaService };
  }

  // ───────────────────────── Đăng bài nhiều ảnh (B3-13) ─────────────────────────

  describe('POST /api/posts với nhiều ảnh đính kèm (mediaItems)', () => {
    it('đăng bài kèm nhiều ảnh có sortOrder, caption, url và thumbnailUrl ký tạm từ B1-13, khóa FOR SHARE theo thứ tự ID tăng dần và ghi audit', async () => {
      const { service, prisma, audit } = makeHarness();

      const created = await service.createPost(memberBranchA, {
        content: 'Ảnh ngày giỗ tổ dòng họ năm 2026',
        scope: 'TOAN_HO',
        category: 'KY_NIEM_GIA_DINH',
        mediaItems: [
          { mediaId: media2Id, caption: 'Toàn thể con cháu dâng hương', sortOrder: 2 },
          { mediaId: media1Id, caption: 'Nhà thờ tổ buổi sáng', sortOrder: 1 },
        ],
      });

      // Xác minh lockMediaForAttach ($queryRaw ... FOR SHARE) được gọi theo thứ tự mediaId tăng dần (chống deadlock)
      const queryRawCalls = (prisma.$queryRaw as jest.Mock).mock.calls;
      expect(queryRawCalls).toHaveLength(2);
      expect(queryRawCalls[0][0].join(' ')).toContain('FOR SHARE');
      expect(queryRawCalls[0][1]).toBe(media1Id);
      expect(queryRawCalls[1][0].join(' ')).toContain('FOR SHARE');
      expect(queryRawCalls[1][1]).toBe(media2Id);

      expect(created.mediaCount).toBe(2);
      expect(created.media).toHaveLength(2);
      // Đã sắp xếp đúng theo sortOrder tăng dần
      expect(created.media[0]).toMatchObject({
        mediaAssetId: media1Id,
        sortOrder: 1,
        caption: 'Nhà thờ tổ buổi sáng',
        url: `https://storage.local/signed/clans/${clanId}/2026-12/${media1Id}.jpg`,
        thumbnailUrl: `https://storage.local/signed/clans/${clanId}/2026-12/${media1Id}.thumb.webp`,
        expiresInSeconds: 1800,
      });
      expect(created.media[1]).toMatchObject({
        mediaAssetId: media2Id,
        sortOrder: 2,
        caption: 'Toàn thể con cháu dâng hương',
      });
      expect(created.images).toHaveLength(2);
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'POST_CREATED',
          entityType: 'POST',
          after: expect.objectContaining({
            embedType: PostEmbedType.NORMAL,
            mediaCount: 2,
          }),
        }),
      );
    });

    it('chặn đính kèm ảnh trùng lặp, vượt 10 ảnh, chưa READY, là VIDEO, của người khác hoặc đã gắn bài khác', async () => {
      const { service } = makeHarness({
        assets: [
          makeAsset(media1Id),
          makeAsset('aaaa3333-3333-4333-8333-333333333333', { status: MediaStatus.PENDING }),
          makeAsset('aaaa4444-4444-4444-8444-444444444444', { kind: MediaKind.VIDEO }),
          makeAsset('aaaa5555-5555-4555-8555-555555555555', { uploaderId: 'acc-other' }),
          makeAsset('aaaa6666-6666-4666-8666-666666666666', { clanId: otherClanId }),
          makeAsset('aaaa7777-7777-4777-8777-777777777777', {
            attachments: [{ id: 'att-used', postId: postPublicId }],
          }),
        ],
      });

      // Trùng mediaId -> 400
      await expect(
        service.createPost(memberBranchA, {
          content: 'Trùng ảnh',
          mediaItems: [{ mediaId: media1Id }, { mediaId: media1Id }],
        }),
      ).rejects.toThrow(BadRequestException);

      // Vượt quá MAX_POST_MEDIA_ITEMS -> 400
      const tooMany = Array.from({ length: MAX_POST_MEDIA_ITEMS + 1 }, (_, i) => ({
        mediaId: `10000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`,
      }));
      await expect(
        service.createPost(memberBranchA, { content: 'Quá nhiều ảnh', mediaItems: tooMany }),
      ).rejects.toThrow(BadRequestException);

      // Ảnh PENDING -> 400
      await expect(
        service.createPost(memberBranchA, {
          content: 'Ảnh chưa complete',
          mediaItems: [{ mediaId: 'aaaa3333-3333-4333-8333-333333333333' }],
        }),
      ).rejects.toThrow(BadRequestException);

      // Tệp VIDEO -> 400
      await expect(
        service.createPost(memberBranchA, {
          content: 'Đính kèm video',
          mediaItems: [{ mediaId: 'aaaa4444-4444-4444-8444-444444444444' }],
        }),
      ).rejects.toThrow(BadRequestException);

      // Ảnh của người tải khác -> 403
      await expect(
        service.createPost(memberBranchA, {
          content: 'Mượn ảnh người khác',
          mediaItems: [{ mediaId: 'aaaa5555-5555-4555-8555-555555555555' }],
        }),
      ).rejects.toThrow(ForbiddenException);

      // Ảnh thuộc dòng họ khác -> 403
      await expect(
        service.createPost(memberBranchA, {
          content: 'Ảnh khác dòng họ',
          mediaItems: [{ mediaId: 'aaaa6666-6666-4666-8666-666666666666' }],
        }),
      ).rejects.toThrow(ForbiddenException);

      // Ảnh đã đính kèm vào bài khác -> 409 Conflict
      await expect(
        service.createPost(memberBranchA, {
          content: 'Dùng lại ảnh đã đính kèm',
          mediaItems: [{ mediaId: 'aaaa7777-7777-4777-8777-777777777777' }],
        }),
      ).rejects.toThrow(ConflictException);

      // Race condition (TOCTOU): DB ném P2002 từ partial unique index -> chuyển thành 409 Conflict
      const raceHarness = makeHarness({
        postCreateError: { code: 'P2002' },
      });
      await expect(
        raceHarness.service.createPost(memberBranchA, {
          content: 'Đính kèm song song cùng mediaAssetId',
          mediaItems: [{ mediaId: media1Id }],
        }),
      ).rejects.toThrow(ConflictException);

      // Ảnh không tồn tại -> 404
      await expect(
        service.createPost(memberBranchA, {
          content: 'Ảnh không tồn tại',
          mediaItems: [{ mediaId: 'aaaa9999-9999-4999-8999-999999999999' }],
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ───────────────────────── Khung nội dung nhúng (embedType / embedPayload) ─────────────────────────

  describe('Hợp đồng nội dung nhúng (embedType: NORMAL | MEMORIAL | EVENT | FUNDRAISING | SHARE)', () => {
    it('hỗ trợ đầy đủ MEMORIAL, EVENT, FUNDRAISING và SHARE hợp lệ cùng phạm vi', async () => {
      const { service } = makeHarness();

      const memorialPost = await service.createPost(memberBranchA, {
        content: 'Tưởng niệm ngày giỗ Cụ Tổ',
        category: 'TIN_BUON',
        embedType: PostEmbedType.MEMORIAL,
        embedPayload: {
          profileId: '55555555-5555-4555-8555-555555555555',
          fullName: 'Cụ Nguyễn Phúc Khang',
          calendarType: 'LUNAR',
        },
      });
      expect(memorialPost.embedType).toBe(PostEmbedType.MEMORIAL);
      expect(memorialPost.embedPayload).toMatchObject({
        profileId: '55555555-5555-4555-8555-555555555555',
      });

      const eventPost = await service.createPost(memberBranchA, {
        content: 'Thông báo họp mặt đầu xuân',
        embedType: PostEmbedType.EVENT,
        embedPayload: {
          eventId: '66666666-6666-4666-8666-666666666666',
          title: 'Họp mặt đầu xuân Bính Ngọ',
        },
      });
      expect(eventPost.embedType).toBe(PostEmbedType.EVENT);

      const fundraisingPost = await service.createPost(memberBranchA, {
        content: 'Kêu gọi đóng góp quỹ khuyến học',
        category: 'KHUYEN_HOC_THANH_TICH',
        embedType: PostEmbedType.FUNDRAISING,
        embedPayload: {
          campaignId: '77777777-7777-4777-8777-777777777777',
          title: 'Quỹ khuyến học 2026',
          targetAmount: 50_000_000,
        },
      });
      expect(fundraisingPost.embedType).toBe(PostEmbedType.FUNDRAISING);

      const sharePost = await service.createPost(memberBranchA, {
        content: 'Chia sẻ lại bài viết toàn họ',
        scope: 'TOAN_HO',
        embedType: PostEmbedType.SHARE,
        embedPayload: {
          targetPostId: postPublicId,
          quote: 'Rất ý nghĩa!',
        },
      });
      expect(sharePost.embedType).toBe(PostEmbedType.SHARE);
    });

    it('chặn embedPayload sai quy ước và chặn SHARE bài đã ẩn/xóa hoặc lộ bài nội bộ chi ra toàn họ', async () => {
      const { service } = makeHarness();

      // NORMAL không được gửi kèm embedPayload
      await expect(
        service.createPost(memberBranchA, {
          content: 'Bài thường nhưng lại kèm payload',
          embedType: PostEmbedType.NORMAL,
          embedPayload: { foo: 'bar' },
        }),
      ).rejects.toThrow(BadRequestException);

      // MEMORIAL thiếu profileId UUID -> 400
      await expect(
        service.createPost(memberBranchA, {
          content: 'Thiếu profileId',
          embedType: PostEmbedType.MEMORIAL,
          embedPayload: { fullName: 'Cụ Tổ' },
        }),
      ).rejects.toThrow(BadRequestException);

      // MEMORIAL nhúng hồ sơ khác dòng họ (404) hoặc đã xóa mềm REMOVED (400)
      const memorialGuard = makeHarness({
        profilesById: {
          '55555555-5555-4555-8555-555555555556': {
            id: '55555555-5555-4555-8555-555555555556',
            clanId: otherClanId,
            branchId: null,
            status: MemberStatus.DECEASED,
            fullName: 'Hồ sơ dòng họ khác',
          },
          '55555555-5555-4555-8555-555555555557': {
            id: '55555555-5555-4555-8555-555555555557',
            clanId,
            branchId: branchA,
            status: MemberStatus.REMOVED,
            fullName: 'Hồ sơ đã xóa mềm',
          },
        },
      });
      await expect(
        memorialGuard.service.createPost(memberBranchA, {
          content: 'Tưởng niệm hồ sơ dòng họ khác',
          embedType: PostEmbedType.MEMORIAL,
          embedPayload: { profileId: '55555555-5555-4555-8555-555555555556' },
        }),
      ).rejects.toThrow(NotFoundException);
      await expect(
        memorialGuard.service.createPost(memberBranchA, {
          content: 'Tưởng niệm hồ sơ đã xóa mềm',
          embedType: PostEmbedType.MEMORIAL,
          embedPayload: { profileId: '55555555-5555-4555-8555-555555555557' },
        }),
      ).rejects.toThrow(BadRequestException);

      // FUNDRAISING targetAmount âm -> 400
      await expect(
        service.createPost(memberBranchA, {
          content: 'Quỹ số âm',
          embedType: PostEmbedType.FUNDRAISING,
          embedPayload: {
            campaignId: '77777777-7777-4777-8777-777777777777',
            targetAmount: -100,
          },
        }),
      ).rejects.toThrow(BadRequestException);

      // SHARE bài viết đã ẩn (HIDDEN) -> 400
      await expect(
        service.createPost(memberBranchA, {
          content: 'Chia sẻ bài ẩn',
          embedType: PostEmbedType.SHARE,
          embedPayload: { targetPostId: postHiddenId },
        }),
      ).rejects.toThrow(BadRequestException);

      // SHARE bài nội bộ Chi B bởi thành viên Chi A -> 403
      await expect(
        service.createPost(memberBranchA, {
          content: 'Chia sẻ lén bài Chi B',
          embedType: PostEmbedType.SHARE,
          embedPayload: { targetPostId: postBranchBId },
        }),
      ).rejects.toThrow(ForbiddenException);

      // SHARE bài nội bộ Chi A ra phạm vi TOAN_HO -> 403 (chặn lộ bài nội bộ chi)
      await expect(
        service.createPost(memberBranchA, {
          content: 'Chia sẻ bài Chi A ra Toàn họ',
          scope: 'TOAN_HO',
          embedType: PostEmbedType.SHARE,
          embedPayload: { targetPostId: postBranchAId },
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  // ───────────────────────── Danh sách ảnh bài viết & Album theo phạm vi quyền ─────────────────────────

  describe('GET /api/posts/:id/media và GET /api/posts/album', () => {
    const aliveAuthor = {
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
      displayName: 'Tên Ẩn',
      profile: {
        id: 'prof-removed',
        fullName: 'Tên Ẩn',
        status: MemberStatus.REMOVED,
        branchId: branchA,
        generation: 2,
      },
    };

    const albumDataset: MockAttachmentRecord[] = [
      {
        id: 'e0000000-0000-4000-8000-000000000001',
        postId: postPublicId,
        mediaAssetId: media1Id,
        fileName: 'toan-ho-1.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 100_000,
        storageKey: `clans/${clanId}/2026-12/toan-ho-1.jpg`,
        sortOrder: 0,
        caption: 'Ảnh toàn họ',
        createdAt: new Date('2026-12-20T08:00:00.000Z'),
        mediaAsset: {
          id: media1Id,
          status: MediaStatus.READY,
          kind: MediaKind.IMAGE,
          storageKey: `clans/${clanId}/2026-12/toan-ho-1.jpg`,
          thumbnailKey: `clans/${clanId}/2026-12/toan-ho-1.thumb.webp`,
          width: 1200,
          height: 800,
        },
        post: {
          id: postPublicId,
          clanId,
          branchId: null,
          category: 'BAO_HY',
          status: ContentStatus.PUBLISHED,
          authorId: aliveAuthor.id,
          createdAt: new Date('2026-12-20T08:00:00.000Z'),
          branch: null,
          author: aliveAuthor,
        },
      },
      {
        id: 'e0000000-0000-4000-8000-000000000002',
        postId: postBranchAId,
        mediaAssetId: media2Id,
        fileName: 'chi-a-1.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 110_000,
        storageKey: `clans/${clanId}/2026-12/chi-a-1.jpg`,
        sortOrder: 0,
        caption: 'Ảnh Chi Trưởng',
        createdAt: new Date('2026-12-20T07:00:00.000Z'),
        mediaAsset: {
          id: media2Id,
          status: MediaStatus.READY,
          kind: MediaKind.IMAGE,
          storageKey: `clans/${clanId}/2026-12/chi-a-1.jpg`,
          thumbnailKey: `clans/${clanId}/2026-12/chi-a-1.thumb.webp`,
          width: 800,
          height: 600,
        },
        post: {
          id: postBranchAId,
          clanId,
          branchId: branchA,
          category: 'GOC_HOAI_NIEM',
          status: ContentStatus.PUBLISHED,
          authorId: removedAuthor.id,
          createdAt: new Date('2026-12-20T07:00:00.000Z'),
          branch: { name: 'Chi Trưởng' },
          author: removedAuthor,
        },
      },
      {
        id: 'e0000000-0000-4000-8000-000000000003',
        postId: postBranchBId,
        mediaAssetId: 'aaaa8888-8888-4888-8888-888888888888',
        fileName: 'chi-b-secret.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 120_000,
        storageKey: `clans/${clanId}/2026-12/chi-b-secret.jpg`,
        sortOrder: 0,
        caption: 'Ảnh nội bộ Chi Thứ',
        createdAt: new Date('2026-12-20T06:00:00.000Z'),
        mediaAsset: {
          id: 'aaaa8888-8888-4888-8888-888888888888',
          status: MediaStatus.READY,
          kind: MediaKind.IMAGE,
          storageKey: `clans/${clanId}/2026-12/chi-b-secret.jpg`,
          thumbnailKey: `clans/${clanId}/2026-12/chi-b-secret.thumb.webp`,
          width: 800,
          height: 600,
        },
        post: {
          id: postBranchBId,
          clanId,
          branchId: branchB,
          category: 'KY_NIEM_GIA_DINH',
          status: ContentStatus.PUBLISHED,
          authorId: aliveAuthor.id,
          createdAt: new Date('2026-12-20T06:00:00.000Z'),
          branch: { name: 'Chi Thứ' },
          author: aliveAuthor,
        },
      },
      {
        id: 'e0000000-0000-4000-8000-000000000004',
        postId: postHiddenId,
        mediaAssetId: 'aaaa9999-9999-4999-8999-999999999991',
        fileName: 'hidden-post.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 90_000,
        storageKey: `clans/${clanId}/2026-12/hidden.jpg`,
        sortOrder: 0,
        caption: 'Ảnh bài ẩn',
        createdAt: new Date('2026-12-20T05:00:00.000Z'),
        mediaAsset: {
          id: 'aaaa9999-9999-4999-8999-999999999991',
          status: MediaStatus.READY,
          kind: MediaKind.IMAGE,
          storageKey: `clans/${clanId}/2026-12/hidden.jpg`,
          thumbnailKey: null,
          width: 600,
          height: 400,
        },
        post: {
          id: postHiddenId,
          clanId,
          branchId: null,
          category: 'TIN_BUON',
          status: ContentStatus.HIDDEN,
          authorId: aliveAuthor.id,
          createdAt: new Date('2026-12-20T05:00:00.000Z'),
          branch: null,
          author: aliveAuthor,
        },
      },
      {
        id: 'e0000000-0000-4000-8000-000000000005',
        postId: postDeletedId,
        mediaAssetId: 'aaaa9999-9999-4999-8999-999999999992',
        fileName: 'deleted-post.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 90_000,
        storageKey: `clans/${clanId}/2026-12/deleted.jpg`,
        sortOrder: 0,
        caption: 'Ảnh bài đã xóa',
        createdAt: new Date('2026-12-20T04:00:00.000Z'),
        mediaAsset: {
          id: 'aaaa9999-9999-4999-8999-999999999992',
          status: MediaStatus.READY,
          kind: MediaKind.IMAGE,
          storageKey: `clans/${clanId}/2026-12/deleted.jpg`,
          thumbnailKey: null,
          width: 600,
          height: 400,
        },
        post: {
          id: postDeletedId,
          clanId,
          branchId: branchA,
          category: 'TIN_BUON',
          status: ContentStatus.DELETED,
          authorId: aliveAuthor.id,
          createdAt: new Date('2026-12-20T04:00:00.000Z'),
          branch: { name: 'Chi Trưởng' },
          author: aliveAuthor,
        },
      },
    ];

    it('listPostMedia trả danh sách ảnh theo bài viết và chặn bài chi khác (403) / bài ẩn-xóa (400)', async () => {
      const { service, controller } = makeHarness({ albumRows: albumDataset });

      const publicMedia = await controller.listPostMedia(memberBranchA, postPublicId);
      expect(publicMedia).toHaveLength(1);
      expect(publicMedia[0].thumbnailUrl).toContain('toan-ho-1.thumb.webp');

      await expect(service.listPostMedia(memberBranchA, postBranchBId)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.listPostMedia(memberBranchA, postHiddenId)).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.listPostMedia(memberBranchA, postDeletedId)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('listAlbum chỉ trả ảnh thuộc bài PUBLISHED trong phạm vi quyền (TOAN_HO / TRONG_CHI), hỗ trợ cursor và ẩn danh tác giả REMOVED', async () => {
      const { service, controller } = makeHarness({ albumRows: albumDataset });

      // Thành viên Chi A: thấy ảnh TOAN_HO và Chi A; KHÔNG thấy Chi B, HIDDEN, DELETED
      const memberAlbum = await controller.listAlbum(memberBranchA, { scope: 'ALL' });
      expect(memberAlbum.items.map((i) => i.id)).toEqual([
        'e0000000-0000-4000-8000-000000000001',
        'e0000000-0000-4000-8000-000000000002',
      ]);
      expect(memberAlbum.items[1].author).toMatchObject({
        displayName: 'Khuyết danh',
        isAnonymous: true,
        profileId: null,
      });
      expect(JSON.stringify(memberAlbum)).not.toContain('chi-b-secret.jpg');
      expect(JSON.stringify(memberAlbum)).not.toContain('hidden-post.jpg');
      expect(JSON.stringify(memberAlbum)).not.toContain('deleted-post.jpg');

      // Chặn thành viên Chi A lọc album Chi B (403) và chặn scope=TOAN_HO + branchId (400)
      await expect(
        service.listAlbum(memberBranchA, { scope: 'TRONG_CHI', branchId: branchB }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.listAlbum(clanHead, { scope: 'TOAN_HO', branchId: branchA }),
      ).rejects.toThrow(BadRequestException);

      // Trưởng họ xem được toàn bộ 3 ảnh PUBLISHED (gồm cả Chi B) với phân trang cursor
      const headPage1 = await service.listAlbum(clanHead, { limit: 2 });
      expect(headPage1.items).toHaveLength(2);
      expect(headPage1.nextCursor).toBe('e0000000-0000-4000-8000-000000000002');
      const headPage2 = await service.listAlbum(clanHead, {
        limit: 2,
        cursor: headPage1.nextCursor!,
      });
      expect(headPage2.items.map((i) => i.id)).toEqual(['e0000000-0000-4000-8000-000000000003']);
      expect(headPage2.nextCursor).toBeNull();

      // Lỗi ký URL 1 ảnh từ MinIO/S3 KHÔNG được làm sập 500 cả trang album
      const flakyStorage = makeHarness({
        albumRows: albumDataset,
        failingStorageKeys: [`clans/${clanId}/2026-12/toan-ho-1.jpg`],
      });
      const resilientAlbum = await flakyStorage.service.listAlbum(memberBranchA, { scope: 'ALL' });
      expect(resilientAlbum.items).toHaveLength(2);
      expect(resilientAlbum.items[0].url).toBeNull();
      expect(resilientAlbum.items[0].thumbnailUrl).toBeNull();
      expect(resilientAlbum.items[1].url).toContain('chi-a-1.jpg');
    });

    it('ValidationPipe xác thực chặt CreatePostDto (mediaItems, embedType) và ListAlbumQueryDto', async () => {
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      const validPost = (await pipe.transform(
        {
          content: '  Ảnh gia phả  ',
          embedType: 'EVENT',
          embedPayload: { eventId: '66666666-6666-4666-8666-666666666666' },
          mediaItems: [{ mediaId: media1Id, caption: '  Ảnh 1  ', sortOrder: '0' }],
        },
        { type: 'body', metatype: CreatePostDto },
      )) as CreatePostDto;
      expect(validPost.mediaItems?.[0]).toMatchObject({
        mediaId: media1Id,
        caption: 'Ảnh 1',
        sortOrder: 0,
      });

      await expect(
        pipe.transform(
          { content: 'Test', embedType: 'INVALID_EMBED' },
          { type: 'body', metatype: CreatePostDto },
        ),
      ).rejects.toThrow(BadRequestException);

      const validAlbumQuery = (await pipe.transform(
        { scope: 'TRONG_CHI', category: 'Báo hỷ', limit: '12' },
        { type: 'query', metatype: ListAlbumQueryDto },
      )) as ListAlbumQueryDto;
      expect(validAlbumQuery).toMatchObject({
        scope: 'TRONG_CHI',
        category: 'BAO_HY',
        limit: 12,
      });
    });
  });
});
