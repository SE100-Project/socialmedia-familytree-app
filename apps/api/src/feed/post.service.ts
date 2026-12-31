import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ContentStatus, MemberStatus, PostEmbedType, PostTagStatus, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PaginatedResult } from '../common/pagination.dto';
import { MediaAssetUrls } from '../media/media.service';
import { buildVisiblePostsBranchFilter } from '../notifications/post-visibility.helper';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreatePostDto,
  ListAlbumQueryDto,
  ListHomeFeedQueryDto,
  ListPostsQueryDto,
  PaginatedAlbumResponseDto,
  PostMediaItemDto,
  PostScopeDto,
  PostViewDto,
  UpdatePostDto,
} from './dto';
import {
  FeedContextService,
  FeedViewerContext,
  isSystemGeneratedEmbed,
  POST_ATTACHMENT_MEDIA_SELECT,
  PostViewSource,
  SAFE_AUTHOR_SELECT,
  SinglePostHydrationOptions,
} from './feed-context.service';
import { FeedEmbedService } from './feed-embed.service';
import { FeedMediaService } from './feed-media.service';
import { FeedMentionService } from './feed-mention.service';
import { FeedModerationService } from './feed-moderation.service';
import { FeedShareService } from './feed-share.service';
import { PostTagService } from './post-tag.service';
import { ReactionService } from './reaction.service';

/**
 * Provider chuyên trách vòng đời bài viết & luồng đọc bảng tin (UC-19, UC-20, UC-22, UC-23, UC-24):
 * - Đăng bài mới (`createPost`) kèm media, embed và nhắc tên.
 * - Sửa nội dung / chuyển trạng thái kiểm duyệt bài viết (`updatePost`).
 * - Truy vấn bảng tin dòng họ/chi (`listPosts`), bảng tin trang chủ (`listHomeFeed`),
 *   và ủy quyền media/album (`listPostMedia`, `listAlbum`) sang `FeedMediaService`.
 */
@Injectable()
export class PostService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    private readonly context: FeedContextService,
    private readonly media: FeedMediaService,
    private readonly embed: FeedEmbedService,
    private readonly mention: FeedMentionService,
    private readonly share: FeedShareService,
    private readonly reactions: ReactionService,
    private readonly moderation: FeedModerationService,
    @Optional() private readonly postTags?: PostTagService,
  ) {}

  private hydrateSinglePostView(
    user: AuthUser,
    viewer: FeedViewerContext,
    post: PostViewSource,
    options: SinglePostHydrationOptions = true,
  ): Promise<PostViewDto> {
    return this.context.hydrateSinglePostView(
      user,
      viewer,
      post,
      {
        mapMediaList: (attachments, mediaUrlCache) =>
          this.media.mapPostMediaList(attachments, mediaUrlCache),
        hydrateEmbedPayloads: (posts, scope, avatarCache, avatarViewer) =>
          this.embed.hydrateEmbedPayloads(
            posts,
            scope,
            this.mention.hydrateMentionsAndMaskContent.bind(this.mention),
            avatarCache,
            avatarViewer,
          ),
        aggregateReactionsForPosts: (postIds, viewerId) =>
          this.reactions.aggregateReactionsForPosts(postIds, viewerId),
        aggregateShareCountsForPosts: (postIds, scope) =>
          this.share.aggregateShareCountsForPosts(postIds, scope),
        hydrateMentionsAndMaskContent: this.mention.hydrateMentionsAndMaskContent.bind(
          this.mention,
        ),
        hydrateApprovedTagsForPosts: this.postTags
          ? (postIds, viewerUser, viewerScope, avatarCache) =>
              this.postTags!.hydrateApprovedTagsForPosts(
                postIds,
                viewerUser,
                viewerScope,
                avatarCache,
              )
          : undefined,
      },
      options,
    );
  }

  /**
   * UC-19 & UC-22 (B3-04, B3-08, B3-13): Đăng bài mới lên bảng tin dòng họ hoặc chi kèm nhiều ảnh, nội dung nhúng
   * và tùy chọn thông báo chính thức (`official`) / ghim (`pinned`).
   * - BR-07: Bài viết hợp lệ có trạng thái `PUBLISHED` ngay lập tức (không qua duyệt).
   * - `official` / `pinned` chỉ cho phép Trưởng họ (phạm vi toàn họ) hoặc Trưởng chi (phạm vi chi quản lý).
   * - Kiểm tra `MediaAsset` và tạo `Attachment` bên trong cùng transaction (kết hợp partial unique index ở DB -> 409).
   */
  async createPost(user: AuthUser, dto: CreatePostDto): Promise<PostViewDto> {
    const viewer = await this.context.resolveViewerContext(user);
    const content = dto.content?.trim() ?? '';
    if (!content) {
      throw new BadRequestException('Nội dung bài viết không được để trống');
    }

    const scope: PostScopeDto = dto.scope ?? 'TOAN_HO';
    if (scope === 'TOAN_HO' && dto.branchId !== undefined) {
      throw new BadRequestException(
        'Không được truyền branchId khi đăng bài ở phạm vi Toàn họ (TOAN_HO)',
      );
    }

    const category = this.context.resolveValidatedCategory(dto.category);
    let targetBranchId: string | null = null;

    if (scope === 'TRONG_CHI') {
      targetBranchId =
        dto.branchId ?? viewer.profile?.branchId ?? viewer.allowedBranchIds[0] ?? null;
      if (!targetBranchId) {
        throw new BadRequestException('Bạn chưa thuộc chi phái nào để đăng bài phạm vi Trong chi');
      }
      const branch = await this.prisma.branch.findUnique({
        where: { id: targetBranchId },
        select: { id: true, clanId: true },
      });
      if (!branch || branch.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy chi phái trong dòng họ');
      }
      const canPostToBranch =
        viewer.allowedBranchIds.includes(targetBranchId) ||
        this.policy.canManageBranch(user, viewer.clanId, targetBranchId);
      if (!canPostToBranch) {
        throw new ForbiddenException('Bạn không có quyền đăng bài vào chi phái khác');
      }
    }

    const official = dto.official ?? false;
    const pinned = dto.pinned ?? false;
    if ((official || pinned) && !this.policy.canManageBranch(user, viewer.clanId, targetBranchId)) {
      throw new ForbiddenException(
        'Chỉ Trưởng họ (phạm vi toàn họ) hoặc Trưởng chi (phạm vi chi quản lý) mới có quyền đăng thông báo chính thức hoặc ghim bài viết',
      );
    }

    const embedType = dto.embedType ?? PostEmbedType.NORMAL;
    const mentionCandidateIds = this.mention.extractMentionProfileIds(
      content,
      dto.mentionedProfileIds,
    );
    const resolvedMentions = await this.mention.resolveAllowedMentions(
      viewer.clanId,
      targetBranchId,
      mentionCandidateIds,
    );

    const { post: created, sharedPostMeta } = await this.prisma.$transaction(async (tx) => {
      const { payload: normalizedEmbedPayload, sharedPostMeta: embeddedShareMeta } =
        await this.embed.validateAndNormalizeEmbed(
          embedType,
          dto.embedPayload,
          viewer,
          targetBranchId,
          tx,
        );
      const preparedMedia = await this.media.validateAndPrepareMediaItems(
        user,
        viewer,
        dto.mediaItems,
        tx,
      );

      let post;
      try {
        post = await tx.post.create({
          data: {
            clanId: viewer.clanId,
            branchId: targetBranchId,
            authorId: user.id,
            category,
            content,
            embedType,
            embedPayload:
              normalizedEmbedPayload !== null
                ? (normalizedEmbedPayload as Prisma.InputJsonValue)
                : Prisma.DbNull,
            pinned,
            official,
            status: ContentStatus.PUBLISHED,
            ...(preparedMedia.length > 0
              ? {
                  attachments: {
                    create: preparedMedia.map((item) => ({
                      fileName: item.fileName,
                      mimeType: item.mimeType,
                      sizeBytes: item.sizeBytes,
                      storageKey: item.storageKey,
                      sortOrder: item.sortOrder,
                      caption: item.caption,
                      mediaAssetId: item.mediaAssetId,
                    })),
                  },
                }
              : {}),
          },
          include: this.context.buildPostInclude(),
        });
      } catch (err) {
        if (this.context.isPrismaUniqueError(err)) {
          throw new ConflictException('Tệp ảnh này đã được đính kèm vào một bài viết khác');
        }
        throw err;
      }

      await this.audit.log({
        actorId: user.id,
        action: 'POST_CREATED',
        entityType: 'POST',
        entityId: post.id,
        after: {
          clanId: viewer.clanId,
          branchId: targetBranchId,
          scope,
          category,
          embedType,
          mediaCount: preparedMedia.length,
          pinned,
          official,
          status: ContentStatus.PUBLISHED,
        },
        tx,
      });

      return { post, sharedPostMeta: embeddedShareMeta };
    });

    await Promise.all([
      this.mention.dispatchMentionNotifications(user.id, resolvedMentions, {
        postId: created.id,
        groupKey: created.id,
      }),
      sharedPostMeta
        ? this.share.dispatchPostSharedNotification({
            actorId: user.id,
            sharedPost: sharedPostMeta,
          })
        : Promise.resolve(),
    ]);

    return this.hydrateSinglePostView(user, viewer, created, {
      includeReactions: false,
      includeShareCount: false,
      resolvedMentions,
    });
  }

  /**
   * UC-20 (B3-04, B3-07, B3-13): Xem bảng tin phân trang con trỏ (`{ items, nextCursor }`).
   * - Chỉ lấy bài `PUBLISHED` (loại `HIDDEN`, `DELETED`).
   * - Hỗ trợ lọc theo chuyên mục (`category`), phạm vi (`scope` / `branchId`), `official` và `pinned`.
   * - Ưu tiên bài ghim (`pinned: 'desc'`, `createdAt: 'desc'`, `id: 'desc'`), đảm bảo không lặp/mất bài giữa trang.
   * - Thành viên chỉ thấy bài `TOAN_HO` của dòng họ mình và bài `TRONG_CHI` thuộc chi của mình;
   *   Trưởng họ thấy bài của tất cả các chi trong dòng họ.
   * - Tổng hợp cảm xúc bằng `reaction.groupBy`, trả đầy đủ `tep_dinh_kem` (`media`/`images`) với URL ký tạm.
   */
  async listPosts(user: AuthUser, query: ListPostsQueryDto): Promise<PaginatedResult<PostViewDto>> {
    const viewer = await this.context.resolveViewerContext(user);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);

    if (query.scope === 'TOAN_HO' && query.branchId !== undefined) {
      throw new BadRequestException(
        'Không được truyền branchId khi lọc bảng tin ở phạm vi Toàn họ (TOAN_HO)',
      );
    }

    const normalizedCategory = query.category?.trim()
      ? this.context.resolveValidatedCategory(query.category)
      : undefined;

    const baseWhere: Prisma.PostWhereInput = {
      clanId: viewer.clanId,
      status: ContentStatus.PUBLISHED,
      ...(normalizedCategory ? { category: normalizedCategory } : {}),
      ...(typeof query.official === 'boolean' ? { official: query.official } : {}),
      ...(typeof query.pinned === 'boolean' ? { pinned: query.pinned } : {}),
      ...(query.taggedProfileId
        ? {
            tags: {
              some: {
                taggedProfileId: query.taggedProfileId.trim().toLowerCase(),
                status: PostTagStatus.APPROVED,
                taggedProfile: { status: { not: MemberStatus.REMOVED } },
              },
            },
          }
        : {}),
    };

    const andClauses: Prisma.PostWhereInput[] = [baseWhere];

    if (query.branchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: query.branchId },
        select: { id: true, clanId: true },
      });
      if (!branch || branch.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy chi phái trong dòng họ');
      }
      if (!viewer.isClanHead && !viewer.allowedBranchIds.includes(query.branchId)) {
        throw new ForbiddenException('Bạn không có quyền xem bảng tin của chi khác');
      }
      baseWhere.branchId = query.branchId;
    } else if (query.scope === 'TOAN_HO') {
      baseWhere.branchId = null;
    } else if (query.scope === 'TRONG_CHI') {
      if (viewer.isClanHead) {
        baseWhere.branchId = { not: null };
      } else if (viewer.allowedBranchIds.length > 0) {
        baseWhere.branchId = { in: viewer.allowedBranchIds };
      } else {
        return { items: [], nextCursor: null };
      }
    } else if (!viewer.isClanHead) {
      const branchFilter = buildVisiblePostsBranchFilter(viewer);
      if (Object.keys(branchFilter).length > 0) {
        andClauses.push(branchFilter);
      }
    }

    if (query.cursor !== undefined && query.cursor !== '') {
      const cursorTuple = await this.context.resolvePostCursorTuple(query.cursor, viewer);
      andClauses.push(this.context.buildPostKeysetWhere(cursorTuple));
    }

    const where: Prisma.PostWhereInput =
      andClauses.length === 1 ? andClauses[0] : { AND: andClauses };

    const rows = await this.prisma.post.findMany({
      where,
      take: limit + 1,
      orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      include: this.context.buildPostInclude(),
    });

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const lastRow = sliced[sliced.length - 1];
    const nextCursor = hasMore && lastRow ? this.context.encodePostCursor(lastRow) : null;
    const [reactionSummaries, shareCounts] = await Promise.all([
      this.reactions.aggregateReactionsForPosts(
        sliced.map((row) => row.id),
        user.id,
      ),
      this.share.aggregateShareCountsForPosts(
        sliced.map((row) => row.id),
        viewer,
      ),
    ]);

    const avatarCache = new Map<string, Promise<string | null>>();
    const mediaUrlCache = new Map<string, Promise<MediaAssetUrls | null>>();
    const avatarViewer = {
      user,
      clanId: viewer.clanId,
      isClanHead: viewer.isClanHead,
      viewerBranchId: viewer.profile?.branchId ?? null,
    };
    const [hydratedEmbeds, mentionHydration, approvedTags] = await Promise.all([
      this.embed.hydrateEmbedPayloads(
        sliced,
        viewer,
        this.mention.hydrateMentionsAndMaskContent.bind(this.mention),
        avatarCache,
        avatarViewer,
      ),
      this.mention.hydrateMentionsAndMaskContent(sliced, viewer.clanId),
      this.postTags
        ? this.postTags.hydrateApprovedTagsForPosts(
            sliced.map((row) => row.id),
            user,
            viewer,
            avatarCache,
          )
        : Promise.resolve(undefined),
    ]);

    const items = await Promise.all(
      sliced.map(async (row) => {
        const [avatarUrl, media] = await Promise.all([
          this.context.resolveAuthorAvatarUrl(row.author, avatarViewer, avatarCache),
          this.media.mapPostMediaList(row.attachments, mediaUrlCache),
        ]);
        const mentionData = mentionHydration.get(row.id);
        return this.context.mapPostView(
          mentionData ? { ...row, content: mentionData.content } : row,
          reactionSummaries.get(row.id),
          avatarUrl,
          media,
          hydratedEmbeds.get(row.id) ?? null,
          shareCounts.get(row.id) ?? 0,
          mentionData?.mentions,
          approvedTags?.get(row.id),
        );
      }),
    );

    return {
      items,
      nextCursor,
    };
  }

  /**
   * UC-20 mở rộng (B3-16): Bảng tin trang chủ tổng hợp gộp bài `TOAN_HO` và `TRONG_CHI` thuộc phạm vi người xem,
   * sắp xếp ưu tiên bài ghim + thời gian giảm dần (`pinned DESC, createdAt DESC, id DESC`),
   * dùng keyset cursor mã hóa `(pinned, createdAt, id)` để tránh lỗi 400 khi bài tại cursor bị ẩn/xóa
   * và loại trừ chính bài tại cursor nếu bài đó bị bỏ ghim. Lưu ý: vì `pinned` có thể thay đổi giữa các lần cuộn,
   * FE nên dedupe theo `id` khi nối trang.
   */
  async listHomeFeed(
    user: AuthUser,
    query: ListHomeFeedQueryDto = {},
  ): Promise<PaginatedResult<PostViewDto>> {
    const viewer = await this.context.resolveViewerContext(user);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const normalizedCategory = query.category?.trim()
      ? this.context.resolveValidatedCategory(query.category)
      : undefined;

    const andClauses: Prisma.PostWhereInput[] = [
      {
        clanId: viewer.clanId,
        status: ContentStatus.PUBLISHED,
        ...(normalizedCategory ? { category: normalizedCategory } : {}),
      },
    ];

    if (!viewer.isClanHead) {
      andClauses.push({
        OR: [
          { branchId: null },
          ...(viewer.allowedBranchIds.length > 0
            ? [{ branchId: { in: viewer.allowedBranchIds } }]
            : []),
        ],
      });
    }

    if (query.cursor?.trim()) {
      const decoded = this.context.decodeHomeFeedCursor(query.cursor);
      if (decoded.pinned) {
        andClauses.push({
          OR: [
            {
              pinned: true,
              OR: [
                { createdAt: { lt: decoded.createdAt } },
                { createdAt: decoded.createdAt, id: { lt: decoded.id } },
              ],
            },
            { pinned: false, id: { not: decoded.id } },
          ],
        });
      } else {
        andClauses.push({
          pinned: false,
          OR: [
            { createdAt: { lt: decoded.createdAt } },
            { createdAt: decoded.createdAt, id: { lt: decoded.id } },
          ],
        });
      }
    }

    const rows = await this.prisma.post.findMany({
      where: { AND: andClauses },
      take: limit + 1,
      orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      include: {
        branch: { select: { name: true } },
        author: { select: SAFE_AUTHOR_SELECT },
        attachments: {
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          include: { mediaAsset: { select: POST_ATTACHMENT_MEDIA_SELECT } },
        },
        _count: { select: { comments: { where: { status: ContentStatus.PUBLISHED } } } },
      },
    });

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const lastRow = sliced[sliced.length - 1];
    const nextCursor = hasMore && lastRow ? this.context.encodeHomeFeedCursor(lastRow) : null;

    const [reactionSummaries, shareCounts] = await Promise.all([
      this.reactions.aggregateReactionsForPosts(
        sliced.map((row) => row.id),
        user.id,
      ),
      this.share.aggregateShareCountsForPosts(
        sliced.map((row) => row.id),
        viewer,
      ),
    ]);

    const avatarCache = new Map<string, Promise<string | null>>();
    const mediaUrlCache = new Map<string, Promise<MediaAssetUrls | null>>();
    const avatarViewer = {
      user,
      clanId: viewer.clanId,
      isClanHead: viewer.isClanHead,
      viewerBranchId: viewer.profile?.branchId ?? null,
    };
    const [hydratedEmbeds, mentionHydration, approvedTags] = await Promise.all([
      this.embed.hydrateEmbedPayloads(
        sliced,
        viewer,
        this.mention.hydrateMentionsAndMaskContent.bind(this.mention),
        avatarCache,
        avatarViewer,
      ),
      this.mention.hydrateMentionsAndMaskContent(sliced, viewer.clanId),
      this.postTags
        ? this.postTags.hydrateApprovedTagsForPosts(
            sliced.map((row) => row.id),
            user,
            viewer,
            avatarCache,
          )
        : Promise.resolve(undefined),
    ]);

    const items = await Promise.all(
      sliced.map(async (row) => {
        const [avatarUrl, media] = await Promise.all([
          this.context.resolveAuthorAvatarUrl(row.author, avatarViewer, avatarCache),
          this.media.mapPostMediaList(row.attachments, mediaUrlCache),
        ]);
        const mentionData = mentionHydration.get(row.id);
        return this.context.mapPostView(
          mentionData ? { ...row, content: mentionData.content } : row,
          reactionSummaries.get(row.id),
          avatarUrl,
          media,
          hydratedEmbeds.get(row.id) ?? null,
          shareCounts.get(row.id) ?? 0,
          mentionData?.mentions,
          approvedTags?.get(row.id),
        );
      }),
    );

    return {
      items,
      nextCursor,
    };
  }

  /**
   * UC-23 & UC-24 (B3-08):
   * - Tác giả tự sửa `content` / `category` bài viết đang hiển thị của chính mình (không ai sửa được nội dung người khác).
   * - Trưởng họ (toàn họ) / Trưởng chi (đúng chi quản lý) kiểm duyệt ẩn (`HIDDEN`), khôi phục (`PUBLISHED`) hoặc xóa mềm (`DELETED`)
   *   kèm `reason` bắt buộc theo ADR-0004.
   * - KTV (`TECH_SUPPORT`) bị chặn (`403 Forbidden`).
   */
  async updatePost(user: AuthUser, postId: string, dto: UpdatePostDto): Promise<PostViewDto> {
    const wantsEditContent = dto.content !== undefined || dto.category !== undefined;
    const wantsStatusChange = dto.status !== undefined;

    if (!wantsEditContent && !wantsStatusChange) {
      throw new BadRequestException(
        'Vui lòng cung cấp nội dung, chuyên mục hoặc trạng thái cần cập nhật',
      );
    }

    if (wantsEditContent && wantsStatusChange) {
      throw new BadRequestException(
        'Không thể gộp sửa nội dung và thay đổi trạng thái kiểm duyệt trong cùng một yêu cầu',
      );
    }

    let nextContent: string | undefined;
    if (dto.content !== undefined) {
      const trimmed = typeof dto.content === 'string' ? dto.content.trim() : '';
      if (!trimmed) {
        throw new BadRequestException('Nội dung bài viết không được để trống');
      }
      if (trimmed.length > 5000) {
        throw new BadRequestException('Nội dung bài viết tối đa 5000 ký tự');
      }
      nextContent = trimmed;
    }

    const nextCategory =
      dto.category !== undefined ? this.context.resolveValidatedCategory(dto.category) : undefined;

    if (
      dto.status !== undefined &&
      dto.status !== ContentStatus.PUBLISHED &&
      dto.status !== ContentStatus.HIDDEN &&
      dto.status !== ContentStatus.DELETED
    ) {
      throw new BadRequestException(
        'Trạng thái bài viết chỉ chấp nhận PUBLISHED, HIDDEN hoặc DELETED',
      );
    }

    const viewer = await this.context.resolveViewerContext(user);
    const reason = this.moderation.normalizeModerationReason(dto.reason);

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.post.findUnique({
        where: { id: postId },
        include: this.context.buildPostInclude(),
      });
      if (!existing || existing.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy bài viết');
      }
      this.context.assertCanViewPostScope(existing, viewer);

      const isAuthor = existing.authorId === user.id;
      const isSystemPost = isSystemGeneratedEmbed(existing.embedPayload);
      const isScopeManager = this.moderation.canManageScope(
        user,
        existing.clanId,
        existing.branchId,
      );

      // Kiểm tra quyền TRƯỚC khi kiểm tra trạng thái để không rò rỉ trạng thái bài viết ngoài phạm vi
      if (wantsEditContent) {
        if (isSystemPost) {
          throw new ForbiddenException(
            'Không thể chỉnh sửa nội dung hoặc chuyên mục của bài viết tự động từ hệ thống',
          );
        }
        if (!isAuthor) {
          throw new ForbiddenException(
            'Chỉ tác giả bài viết mới có quyền chỉnh sửa nội dung hoặc chuyên mục bài viết',
          );
        }
      }

      if (wantsStatusChange) {
        if (isSystemPost) {
          if (!isScopeManager) {
            throw new ForbiddenException(
              'Chỉ Trưởng họ (phạm vi toàn họ) hoặc Trưởng chi (phạm vi chi quản lý) mới có quyền ẩn, xóa hoặc khôi phục bài viết tự động từ hệ thống',
            );
          }
        } else if (dto.status === ContentStatus.DELETED) {
          if (
            !this.moderation.canModeratePost(
              user,
              existing.clanId,
              existing.branchId,
              existing.authorId,
            )
          ) {
            throw new ForbiddenException('Bạn không có quyền xóa bài viết này');
          }
        } else if (!isScopeManager) {
          throw new ForbiddenException(
            'Chỉ Trưởng họ (phạm vi toàn họ) hoặc Trưởng chi (phạm vi chi quản lý) mới có quyền ẩn hoặc khôi phục bài viết',
          );
        }
      }

      if (existing.status === ContentStatus.DELETED) {
        throw new BadRequestException(
          'Bài viết đã bị xóa, không thể chỉnh sửa hoặc thay đổi trạng thái',
        );
      }

      if (
        wantsStatusChange &&
        dto.status === ContentStatus.DELETED &&
        existing.status === ContentStatus.HIDDEN &&
        !isScopeManager
      ) {
        throw new BadRequestException(
          'Bài viết đang bị quản lý ẩn để kiểm duyệt, tác giả không thể tự xóa',
        );
      }

      if (wantsEditContent && existing.status !== ContentStatus.PUBLISHED) {
        throw new BadRequestException('Không thể chỉnh sửa nội dung bài viết đã bị ẩn');
      }

      const desiredStatus = dto.status ?? existing.status;
      const statusChanged = desiredStatus !== existing.status;
      const isManagerModeration =
        wantsStatusChange &&
        (isSystemPost ||
          dto.status === ContentStatus.HIDDEN ||
          (dto.status === ContentStatus.PUBLISHED && existing.status === ContentStatus.HIDDEN) ||
          (dto.status === ContentStatus.DELETED && !isAuthor));

      if (isManagerModeration && !reason) {
        throw new BadRequestException('Kiểm duyệt nội dung bắt buộc phải nhập lý do');
      }

      const contentChanged = nextContent !== undefined && nextContent !== existing.content;
      const categoryChanged = nextCategory !== undefined && nextCategory !== existing.category;

      if (!contentChanged && !categoryChanged && !statusChanged) {
        return existing;
      }

      const updateData: Prisma.PostUpdateInput = {};
      if (contentChanged && nextContent !== undefined) updateData.content = nextContent;
      if (categoryChanged && nextCategory !== undefined) updateData.category = nextCategory;
      if (statusChanged) {
        updateData.status = desiredStatus;
        if (desiredStatus === ContentStatus.DELETED || desiredStatus === ContentStatus.HIDDEN) {
          updateData.pinned = false;
        }
      }

      const saved = await tx.post.update({
        where: { id: postId },
        data: updateData,
        include: this.context.buildPostInclude(),
      });

      const action = statusChanged
        ? desiredStatus === ContentStatus.HIDDEN
          ? 'POST_HIDDEN'
          : desiredStatus === ContentStatus.DELETED
            ? 'POST_DELETED'
            : 'POST_RESTORED'
        : 'POST_UPDATED';

      await this.audit.log({
        actorId: user.id,
        action,
        entityType: 'POST',
        entityId: postId,
        reason,
        before: {
          clanId: existing.clanId,
          branchId: existing.branchId,
          authorId: existing.authorId,
          status: existing.status,
          pinned: existing.pinned,
          ...(contentChanged ? { content: existing.content } : {}),
          ...(categoryChanged ? { category: existing.category } : {}),
        },
        after: {
          clanId: existing.clanId,
          branchId: existing.branchId,
          authorId: existing.authorId,
          status: saved.status,
          pinned: saved.pinned,
          ...(contentChanged ? { content: saved.content } : {}),
          ...(categoryChanged ? { category: saved.category } : {}),
          ...(statusChanged ? { moderatedByManager: !isAuthor || isManagerModeration } : {}),
        },
        tx,
      });

      return saved;
    });

    return this.hydrateSinglePostView(user, viewer, updated, true);
  }

  listPostMedia(user: AuthUser, postId: string): Promise<PostMediaItemDto[]> {
    return this.media.listPostMedia(user, postId);
  }

  listAlbum(user: AuthUser, query: ListAlbumQueryDto): Promise<PaginatedAlbumResponseDto> {
    return this.media.listAlbum(user, query);
  }

  /**
   * B3-18: Đọc tường cá nhân của một hồ sơ thành viên trong dòng họ:
   * - Gồm bài viết `PUBLISHED` do thành viên đó đăng HOẶC có thẻ đã xác nhận (`PostTagStatus.APPROVED`).
   * - Luôn áp chặt phạm vi xem bài của người gọi (`TOAN_HO` + chi của người xem; Trưởng họ xem tất cả).
   * - Gỡ thẻ (`status = REMOVED`) có hiệu lực ngay lập tức: bài viết sẽ lập tức biến mất khỏi tường cá nhân.
   * - Hồ sơ `REMOVED` (BR-13) trả về danh sách rỗng.
   */
  async listProfilePosts(
    user: AuthUser,
    profileId: string,
    query: ListHomeFeedQueryDto = {},
  ): Promise<PaginatedResult<PostViewDto>> {
    const viewer = await this.context.resolveViewerContext(user);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);

    const normalizedProfileId = profileId.trim().toLowerCase();
    const targetProfile = await this.prisma.memberProfile.findFirst({
      where: { id: normalizedProfileId, clanId: viewer.clanId },
      select: {
        id: true,
        status: true,
        accountId: true,
        accountProfileLink: { select: { accountId: true } },
      },
    });
    if (!targetProfile) {
      throw new NotFoundException('Không tìm thấy hồ sơ thành viên trong dòng họ');
    }
    if (targetProfile.status === MemberStatus.REMOVED) {
      return { items: [], nextCursor: null };
    }

    const normalizedCategory = query.category?.trim()
      ? this.context.resolveValidatedCategory(query.category)
      : undefined;
    const targetAccountId =
      targetProfile.accountProfileLink?.accountId ?? targetProfile.accountId ?? null;

    const wallCriteria: Prisma.PostWhereInput[] = [
      {
        tags: {
          some: {
            taggedProfileId: targetProfile.id,
            status: PostTagStatus.APPROVED,
          },
        },
      },
    ];
    if (targetAccountId) {
      wallCriteria.unshift({ authorId: targetAccountId });
    }

    const andClauses: Prisma.PostWhereInput[] = [
      {
        clanId: viewer.clanId,
        status: ContentStatus.PUBLISHED,
        ...(normalizedCategory ? { category: normalizedCategory } : {}),
      },
      wallCriteria.length === 1 ? wallCriteria[0] : { OR: wallCriteria },
    ];

    if (!viewer.isClanHead) {
      const branchFilter = buildVisiblePostsBranchFilter(viewer);
      if (Object.keys(branchFilter).length > 0) {
        andClauses.push(branchFilter);
      }
    }

    if (query.cursor?.trim()) {
      const cursorTuple = await this.context.resolvePostCursorTuple(query.cursor, viewer);
      andClauses.push(this.context.buildPostKeysetWhere(cursorTuple));
    }

    const rows = await this.prisma.post.findMany({
      where: { AND: andClauses },
      take: limit + 1,
      orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      include: this.context.buildPostInclude(),
    });

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const lastRow = sliced[sliced.length - 1];
    const nextCursor = hasMore && lastRow ? this.context.encodePostCursor(lastRow) : null;

    const [reactionSummaries, shareCounts] = await Promise.all([
      this.reactions.aggregateReactionsForPosts(
        sliced.map((row) => row.id),
        user.id,
      ),
      this.share.aggregateShareCountsForPosts(
        sliced.map((row) => row.id),
        viewer,
      ),
    ]);

    const avatarCache = new Map<string, Promise<string | null>>();
    const mediaUrlCache = new Map<string, Promise<MediaAssetUrls | null>>();
    const avatarViewer = {
      user,
      clanId: viewer.clanId,
      isClanHead: viewer.isClanHead,
      viewerBranchId: viewer.profile?.branchId ?? null,
    };
    const [hydratedEmbeds, mentionHydration, approvedTags] = await Promise.all([
      this.embed.hydrateEmbedPayloads(
        sliced,
        viewer,
        this.mention.hydrateMentionsAndMaskContent.bind(this.mention),
        avatarCache,
        avatarViewer,
      ),
      this.mention.hydrateMentionsAndMaskContent(sliced, viewer.clanId),
      this.postTags
        ? this.postTags.hydrateApprovedTagsForPosts(
            sliced.map((row) => row.id),
            user,
            viewer,
            avatarCache,
          )
        : Promise.resolve(undefined),
    ]);

    const items = await Promise.all(
      sliced.map(async (row) => {
        const [avatarUrl, media] = await Promise.all([
          this.context.resolveAuthorAvatarUrl(row.author, avatarViewer, avatarCache),
          this.media.mapPostMediaList(row.attachments, mediaUrlCache),
        ]);
        const mentionData = mentionHydration.get(row.id);
        return this.context.mapPostView(
          mentionData ? { ...row, content: mentionData.content } : row,
          reactionSummaries.get(row.id),
          avatarUrl,
          media,
          hydratedEmbeds.get(row.id) ?? null,
          shareCounts.get(row.id) ?? 0,
          mentionData?.mentions,
          approvedTags?.get(row.id),
        );
      }),
    );

    return { items, nextCursor };
  }
}
