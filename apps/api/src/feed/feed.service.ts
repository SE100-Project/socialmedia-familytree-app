import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ContentStatus, PostEmbedType, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PaginatedResult } from '../common/pagination.dto';
import { MediaAssetUrls, MediaService } from '../media/media.service';
import { NotificationService } from '../notifications/notification.service';
import {
  buildVisiblePostsBranchFilter,
  PostVisibilityTarget,
} from '../notifications/post-visibility.helper';
import { PrismaService } from '../prisma/prisma.service';
import {
  CommentReactionResultDto,
  CommentViewDto,
  CreateCommentDto,
  CreatePostDto,
  DeleteCommentResultDto,
  DeletePostResultDto,
  ListAlbumQueryDto,
  ListCommentRepliesQueryDto,
  ListCommentsQueryDto,
  ListHomeFeedQueryDto,
  ListPostsQueryDto,
  MentionCandidateDto,
  MentionCandidatesQueryDto,
  ModerateContentDto,
  PaginatedAlbumResponseDto,
  PaginatedCommentsResponseDto,
  PinPostDto,
  PostMediaItemDto,
  PostScopeDto,
  PostViewDto,
  PutReactionDto,
  ReactionResultDto,
  ShareTargetDto,
  UpdateCommentDto,
  UpdatePostDto,
} from './dto';
import { CommentService } from './comment.service';
import {
  FeedContextService,
  FeedViewerContext,
  POST_ATTACHMENT_MEDIA_SELECT,
  PostViewSource,
  SAFE_AUTHOR_SELECT,
  SinglePostHydrationOptions,
} from './feed-context.service';
import { FeedEmbedService } from './feed-embed.service';
import { FeedMediaService } from './feed-media.service';
import { FeedMentionService } from './feed-mention.service';
import { FeedShareService } from './feed-share.service';
import { ReactionService } from './reaction.service';

export {
  AlbumMediaItemDto,
  CommentReactionResultDto,
  CommentViewDto,
  DeleteCommentResultDto,
  DeletePostResultDto,
  MentionCandidateDto,
  PaginatedAlbumResponseDto,
  PaginatedCommentsResponseDto,
  PostAuthorDto,
  PostMediaItemDto,
  PostViewDto,
  ReactionResultDto,
  ResolvedMentionDto,
} from './dto';

/**
 * Service nghiệp vụ Bảng tin dòng họ / chi (B3-04, B3-05, B3-13, B3-14 / UC-19, UC-20, UC-21 — UI-13).
 *
 * - Kiểm tra quyền thành viên bằng `PolicyService.assertMember(user)` và xác nhận đúng `clanId`.
 * - BR-07: Bài viết hợp lệ có trạng thái `PUBLISHED` ngay lập tức (không qua duyệt) và ghi `AuditLog`.
 * - Điều phối các service chuyên biệt theo domain con: `FeedContextService`, `FeedMediaService`,
 *   `FeedEmbedService`, `FeedMentionService`, `FeedShareService`, `ReactionService` và `CommentService`.
 */
@Injectable()
export class FeedService {
  private readonly feedContext: FeedContextService;
  private readonly feedMedia: FeedMediaService;
  private readonly feedEmbed: FeedEmbedService;
  private readonly feedMention: FeedMentionService;
  private readonly feedShare: FeedShareService;
  private readonly reactionService: ReactionService;
  private readonly commentService: CommentService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    @Optional() private readonly media?: MediaService,
    @Optional() private readonly notifications?: NotificationService,
    @Optional() feedContext?: FeedContextService,
    @Optional() feedMedia?: FeedMediaService,
    @Optional() feedEmbed?: FeedEmbedService,
    @Optional() feedMention?: FeedMentionService,
    @Optional() feedShare?: FeedShareService,
    @Optional() reactionService?: ReactionService,
    @Optional() commentService?: CommentService,
  ) {
    this.feedContext = feedContext ?? new FeedContextService(prisma, policy, media);
    this.feedMedia = feedMedia ?? new FeedMediaService(prisma, this.feedContext, media);
    this.feedEmbed = feedEmbed ?? new FeedEmbedService(prisma, this.feedContext);
    this.feedMention = feedMention ?? new FeedMentionService(prisma, this.feedContext, notifications);
    this.feedShare =
      feedShare ??
      new FeedShareService(
        prisma,
        policy,
        audit,
        this.feedContext,
        this.feedMedia,
        this.feedEmbed,
        this.feedMention,
        notifications,
      );
    this.reactionService =
      reactionService ?? new ReactionService(prisma, audit, this.feedContext, notifications);
    this.commentService =
      commentService ??
      new CommentService(
        prisma,
        policy,
        audit,
        this.feedContext,
        this.feedMention,
        this.reactionService,
        notifications,
      );
  }

  private hydrateSinglePostView(
    user: AuthUser,
    viewer: FeedViewerContext,
    post: PostViewSource,
    options: SinglePostHydrationOptions = true,
  ): Promise<PostViewDto> {
    return this.feedContext.hydrateSinglePostView(
      user,
      viewer,
      post,
      {
        mapMediaList: (attachments, mediaUrlCache) =>
          this.feedMedia.mapPostMediaList(attachments, mediaUrlCache),
        hydrateEmbedPayloads: (posts, scope, avatarCache, avatarViewer) =>
          this.feedEmbed.hydrateEmbedPayloads(
            posts,
            scope,
            this.feedMention.hydrateMentionsAndMaskContent.bind(this.feedMention),
            avatarCache,
            avatarViewer,
          ),
        aggregateReactionsForPosts: (postIds, viewerId) =>
          this.reactionService.aggregateReactionsForPosts(postIds, viewerId),
        aggregateShareCountsForPosts: (postIds, scope) =>
          this.feedShare.aggregateShareCountsForPosts(postIds, scope),
        hydrateMentionsAndMaskContent: this.feedMention.hydrateMentionsAndMaskContent.bind(this.feedMention),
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
    const viewer = await this.feedContext.resolveViewerContext(user);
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

    const category = this.feedContext.resolveValidatedCategory(dto.category);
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
    const mentionCandidateIds = this.feedMention.extractMentionProfileIds(content, dto.mentionedProfileIds);
    const resolvedMentions = await this.feedMention.resolveAllowedMentions(
      viewer.clanId,
      targetBranchId,
      mentionCandidateIds,
    );

    const { post: created, sharedPostMeta } = await this.prisma.$transaction(async (tx) => {
      const { payload: normalizedEmbedPayload, sharedPostMeta: embeddedShareMeta } =
        await this.feedEmbed.validateAndNormalizeEmbed(
          embedType,
          dto.embedPayload,
          viewer,
          targetBranchId,
          tx,
        );
      const preparedMedia = await this.feedMedia.validateAndPrepareMediaItems(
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
          include: this.feedContext.buildPostInclude(),
        });
      } catch (err) {
        if (this.feedContext.isPrismaUniqueError(err)) {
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
      this.feedMention.dispatchMentionNotifications(user.id, resolvedMentions, {
        postId: created.id,
        groupKey: created.id,
      }),
      sharedPostMeta
        ? this.feedShare.dispatchPostSharedNotification({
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
   * B3-15: Chia sẻ bài viết hoặc đối tượng (`POST`, `PROFILE`, `EVENT`, `FUNDRAISING`) vào bảng tin kèm lời nhắn.
   * - Kiểm tra quyền người chia sẻ (`assertMember` + quyền xem đối tượng gốc).
   * - Tuyệt đối không cho nới rộng phạm vi xem của nội dung nội bộ chi ra Toàn họ hoặc sang chi khác (`403`).
   * - Ghi `AuditLog` trong cùng transaction và nạp lại dữ liệu hiển thị trực tiếp từ bản ghi gốc.
   */
  shareContent(user: AuthUser, dto: ShareTargetDto): Promise<PostViewDto> {
    return this.feedShare.shareContent(user, dto);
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
    const viewer = await this.feedContext.resolveViewerContext(user);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);

    if (query.scope === 'TOAN_HO' && query.branchId !== undefined) {
      throw new BadRequestException(
        'Không được truyền branchId khi lọc bảng tin ở phạm vi Toàn họ (TOAN_HO)',
      );
    }

    const normalizedCategory = query.category?.trim()
      ? this.feedContext.resolveValidatedCategory(query.category)
      : undefined;

    const baseWhere: Prisma.PostWhereInput = {
      clanId: viewer.clanId,
      status: ContentStatus.PUBLISHED,
      ...(normalizedCategory ? { category: normalizedCategory } : {}),
      ...(typeof query.official === 'boolean' ? { official: query.official } : {}),
      ...(typeof query.pinned === 'boolean' ? { pinned: query.pinned } : {}),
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
      const cursorTuple = await this.feedContext.resolvePostCursorTuple(query.cursor, viewer);
      andClauses.push(this.feedContext.buildPostKeysetWhere(cursorTuple));
    }

    const where: Prisma.PostWhereInput =
      andClauses.length === 1 ? andClauses[0] : { AND: andClauses };

    const rows = await this.prisma.post.findMany({
      where,
      take: limit + 1,
      orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      include: this.feedContext.buildPostInclude(),
    });

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const lastRow = sliced[sliced.length - 1];
    const nextCursor = hasMore && lastRow ? this.feedContext.encodePostCursor(lastRow) : null;
    const [reactionSummaries, shareCounts] = await Promise.all([
      this.reactionService.aggregateReactionsForPosts(
        sliced.map((row) => row.id),
        user.id,
      ),
      this.feedShare.aggregateShareCountsForPosts(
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
    const [hydratedEmbeds, mentionHydration] = await Promise.all([
      this.feedEmbed.hydrateEmbedPayloads(
        sliced,
        viewer,
        this.feedMention.hydrateMentionsAndMaskContent.bind(this.feedMention),
        avatarCache,
        avatarViewer,
      ),
      this.feedMention.hydrateMentionsAndMaskContent(sliced, viewer.clanId),
    ]);

    const items = await Promise.all(
      sliced.map(async (row) => {
        const [avatarUrl, media] = await Promise.all([
          this.feedContext.resolveAuthorAvatarUrl(row.author, avatarViewer, avatarCache),
          this.feedMedia.mapPostMediaList(row.attachments, mediaUrlCache),
        ]);
        const mentionData = mentionHydration.get(row.id);
        return this.feedContext.mapPostView(
          mentionData ? { ...row, content: mentionData.content } : row,
          reactionSummaries.get(row.id),
          avatarUrl,
          media,
          hydratedEmbeds.get(row.id) ?? null,
          shareCounts.get(row.id) ?? 0,
          mentionData?.mentions,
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
    const viewer = await this.feedContext.resolveViewerContext(user);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const normalizedCategory = query.category?.trim()
      ? this.feedContext.resolveValidatedCategory(query.category)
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
      const decoded = this.feedContext.decodeHomeFeedCursor(query.cursor);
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
    const nextCursor = hasMore && lastRow ? this.feedContext.encodeHomeFeedCursor(lastRow) : null;

    const [reactionSummaries, shareCounts] = await Promise.all([
      this.reactionService.aggregateReactionsForPosts(
        sliced.map((row) => row.id),
        user.id,
      ),
      this.feedShare.aggregateShareCountsForPosts(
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
    const [hydratedEmbeds, mentionHydration] = await Promise.all([
      this.feedEmbed.hydrateEmbedPayloads(
        sliced,
        viewer,
        this.feedMention.hydrateMentionsAndMaskContent.bind(this.feedMention),
        avatarCache,
        avatarViewer,
      ),
      this.feedMention.hydrateMentionsAndMaskContent(sliced, viewer.clanId),
    ]);

    const items = await Promise.all(
      sliced.map(async (row) => {
        const [avatarUrl, media] = await Promise.all([
          this.feedContext.resolveAuthorAvatarUrl(row.author, avatarViewer, avatarCache),
          this.feedMedia.mapPostMediaList(row.attachments, mediaUrlCache),
        ]);
        const mentionData = mentionHydration.get(row.id);
        return this.feedContext.mapPostView(
          mentionData ? { ...row, content: mentionData.content } : row,
          reactionSummaries.get(row.id),
          avatarUrl,
          media,
          hydratedEmbeds.get(row.id) ?? null,
          shareCounts.get(row.id) ?? 0,
          mentionData?.mentions,
        );
      }),
    );

    return {
      items,
      nextCursor,
    };
  }

  /**
   * B3-16: Gợi ý ứng viên nhắc tên `@thành viên` theo đúng phạm vi xem bài (`TOAN_HO` / `TRONG_CHI` hoặc theo `postId`),
   * trả đầy đủ `profileId`, thế hệ, chi phái để phân biệt và chọn đúng hồ sơ khi nhiều thành viên trùng tên.
   */
  listMentionCandidates(
    user: AuthUser,
    query: MentionCandidatesQueryDto = {},
  ): Promise<MentionCandidateDto[]> {
    return this.feedMention.listMentionCandidates(user, query);
  }

  /**
   * UC-22 (B3-08): Ghim / bỏ ghim hoặc đánh dấu thông báo chính thức cho bài viết.
   * - Bài Toàn họ (`branchId = null`): chỉ Trưởng họ (`CLAN_HEAD`) được phép.
   * - Bài Trong chi (`branchId != null`): Trưởng họ hoặc Trưởng chi quản lý đúng chi đó.
   * - Chặn KTV (`TECH_SUPPORT`), thành viên thường và bài đã ẩn/xóa; ghi `AuditLog` trong cùng transaction.
   */
  async pinPost(user: AuthUser, postId: string, dto: PinPostDto): Promise<PostViewDto> {
    if (dto.pinned === undefined && dto.official === undefined) {
      throw new BadRequestException(
        'Vui lòng cung cấp trạng thái pinned hoặc official cần cập nhật',
      );
    }

    const viewer = await this.feedContext.resolveViewerContext(user);
    const reason = this.feedContext.normalizeModerationReason(dto.reason);

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.post.findUnique({
        where: { id: postId },
        include: this.feedContext.buildPostInclude(),
      });
      if (!existing || existing.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy bài viết');
      }
      this.feedContext.assertCanViewPostScope(existing, viewer);

      if (!this.policy.canManageBranch(user, existing.clanId, existing.branchId)) {
        throw new ForbiddenException(
          'Chỉ Trưởng họ (phạm vi toàn họ) hoặc Trưởng chi (phạm vi chi quản lý) mới có quyền ghim hoặc đánh dấu thông báo chính thức',
        );
      }

      if (existing.status !== ContentStatus.PUBLISHED) {
        throw new BadRequestException(
          'Không thể ghim hoặc thay đổi trạng thái thông báo của bài viết đã bị ẩn hoặc đã xóa',
        );
      }

      const nextPinned = dto.pinned ?? existing.pinned;
      const nextOfficial = dto.official ?? existing.official;
      const pinnedChanged = nextPinned !== existing.pinned;
      const officialChanged = nextOfficial !== existing.official;

      if (!pinnedChanged && !officialChanged) {
        return existing;
      }

      const saved = await tx.post.update({
        where: { id: postId },
        data: {
          pinned: nextPinned,
          official: nextOfficial,
        },
        include: this.feedContext.buildPostInclude(),
      });

      const action = pinnedChanged
        ? nextPinned
          ? 'POST_PINNED'
          : 'POST_UNPINNED'
        : 'POST_OFFICIAL_UPDATED';

      await this.audit.log({
        actorId: user.id,
        action,
        entityType: 'POST',
        entityId: postId,
        reason,
        before: {
          clanId: existing.clanId,
          branchId: existing.branchId,
          pinned: existing.pinned,
          official: existing.official,
        },
        after: {
          clanId: existing.clanId,
          branchId: existing.branchId,
          pinned: nextPinned,
          official: nextOfficial,
        },
        tx,
      });

      return saved;
    });

    return this.hydrateSinglePostView(user, viewer, updated, true);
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
      dto.category !== undefined ? this.feedContext.resolveValidatedCategory(dto.category) : undefined;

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

    const viewer = await this.feedContext.resolveViewerContext(user);
    const reason = this.feedContext.normalizeModerationReason(dto.reason);

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.post.findUnique({
        where: { id: postId },
        include: this.feedContext.buildPostInclude(),
      });
      if (!existing || existing.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy bài viết');
      }
      this.feedContext.assertCanViewPostScope(existing, viewer);

      const isAuthor = existing.authorId === user.id;
      const isScopeManager = this.policy.canManageBranch(user, existing.clanId, existing.branchId);

      // Kiểm tra quyền TRƯỚC khi kiểm tra trạng thái để không rò rỉ trạng thái bài viết ngoài phạm vi
      if (wantsEditContent && !isAuthor) {
        throw new ForbiddenException(
          'Chỉ tác giả bài viết mới có quyền chỉnh sửa nội dung hoặc chuyên mục bài viết',
        );
      }

      if (wantsStatusChange) {
        if (dto.status === ContentStatus.DELETED) {
          if (
            !this.policy.canModeratePost(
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
        (dto.status === ContentStatus.HIDDEN ||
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
        include: this.feedContext.buildPostInclude(),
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

  /**
   * UC-23 & UC-24 (B3-08): Xóa mềm bài viết (`status = DELETED`, bỏ ghim `pinned = false`).
   * - Tác giả được tự xóa bài của chính mình (không bắt buộc lý do).
   * - Trưởng họ (toàn họ) / Trưởng chi (đúng chi quản lý) được xóa bài thuộc phạm vi kèm `reason` bắt buộc (ADR-0004).
   * - Chặn KTV (`TECH_SUPPORT`) và người ngoài phạm vi (`403`).
   */
  async deletePost(
    user: AuthUser,
    postId: string,
    dto?: ModerateContentDto,
    queryReason?: string,
  ): Promise<DeletePostResultDto> {
    const viewer = await this.feedContext.resolveViewerContext(user);
    const reason = this.feedContext.normalizeModerationReason(dto?.reason, queryReason);

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.post.findUnique({
        where: { id: postId },
        select: {
          id: true,
          clanId: true,
          branchId: true,
          authorId: true,
          status: true,
          pinned: true,
        },
      });
      if (!existing || existing.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy bài viết');
      }
      this.feedContext.assertCanViewPostScope(existing, viewer);

      const isAuthor = existing.authorId === user.id;
      const isScopeManager = this.policy.canManageBranch(user, existing.clanId, existing.branchId);
      if (
        !this.policy.canModeratePost(user, existing.clanId, existing.branchId, existing.authorId)
      ) {
        throw new ForbiddenException('Bạn không có quyền xóa bài viết này');
      }

      if (existing.status === ContentStatus.DELETED) {
        throw new BadRequestException('Bài viết này đã bị xóa trước đó');
      }

      if (existing.status === ContentStatus.HIDDEN && !isScopeManager) {
        throw new BadRequestException(
          'Bài viết đang bị quản lý ẩn để kiểm duyệt, tác giả không thể tự xóa',
        );
      }

      if (!isAuthor && !reason) {
        throw new BadRequestException('Kiểm duyệt xóa bài viết bắt buộc phải nhập lý do');
      }

      await tx.post.update({
        where: { id: postId },
        data: {
          status: ContentStatus.DELETED,
          pinned: false,
        },
      });

      await this.audit.log({
        actorId: user.id,
        action: 'POST_DELETED',
        entityType: 'POST',
        entityId: postId,
        reason,
        before: {
          clanId: existing.clanId,
          branchId: existing.branchId,
          authorId: existing.authorId,
          status: existing.status,
          pinned: existing.pinned,
        },
        after: {
          clanId: existing.clanId,
          branchId: existing.branchId,
          authorId: existing.authorId,
          status: ContentStatus.DELETED,
          pinned: false,
          moderatedByManager: !isAuthor,
        },
        tx,
      });

      return {
        id: postId,
        status: ContentStatus.DELETED,
      };
    });
  }

  /**
   * UC-19 mở rộng (B3-13): Lấy danh sách ảnh đính kèm theo bài viết đã sắp xếp theo `sortOrder`.
   * Chỉ trả tệp ảnh `READY` (`MediaKind.IMAGE`) để đồng bộ với `listAlbum`; chặn bài chi khác (403) và bài ẩn/xóa (400).
   */
  listPostMedia(user: AuthUser, postId: string): Promise<PostMediaItemDto[]> {
    return this.feedMedia.listPostMedia(user, postId);
  }

  /**
   * UC-19 mở rộng (B3-13): Lấy album ảnh dòng họ / chi phân trang con trỏ (`{ items, nextCursor }`).
   * - Chỉ lấy ảnh READY thuộc các bài PUBLISHED trong phạm vi quyền của người xem.
   * - Chặn rò rỉ ảnh từ bài `HIDDEN` (`DA_AN`), `DELETED` (`DA_XOA`) hoặc bài `TRONG_CHI` của chi khác.
   */
  listAlbum(user: AuthUser, query: ListAlbumQueryDto): Promise<PaginatedAlbumResponseDto> {
    return this.feedMedia.listAlbum(user, query);
  }

  listComments(
    user: AuthUser,
    postId: string,
    query: ListCommentsQueryDto = {},
  ): Promise<PaginatedCommentsResponseDto> {
    return this.commentService.listComments(user, postId, query);
  }

  listCommentReplies(
    user: AuthUser,
    postId: string,
    commentId: string,
    query: ListCommentRepliesQueryDto = {},
  ): Promise<PaginatedCommentsResponseDto> {
    return this.commentService.listCommentReplies(user, postId, commentId, query);
  }

  createComment(user: AuthUser, postId: string, dto: CreateCommentDto): Promise<CommentViewDto> {
    return this.commentService.createComment(user, postId, dto);
  }

  updateComment(
    user: AuthUser,
    commentId: string,
    dto: UpdateCommentDto,
  ): Promise<CommentViewDto> {
    return this.commentService.updateComment(user, commentId, dto);
  }

  deleteCommentById(
    user: AuthUser,
    commentId: string,
    dto?: ModerateContentDto,
    queryReason?: string,
  ): Promise<DeleteCommentResultDto> {
    return this.commentService.deleteCommentById(user, commentId, dto, queryReason);
  }

  softDeleteComment(
    user: AuthUser,
    postId: string,
    commentId: string,
    dto?: ModerateContentDto,
    queryReason?: string,
  ): Promise<DeleteCommentResultDto> {
    return this.commentService.softDeleteComment(user, postId, commentId, dto, queryReason);
  }

  putCommentReaction(
    user: AuthUser,
    postId: string,
    commentId: string,
    dto: PutReactionDto,
  ): Promise<CommentReactionResultDto> {
    return this.reactionService.putCommentReaction(user, postId, commentId, dto);
  }

  putReaction(user: AuthUser, postId: string, dto: PutReactionDto): Promise<ReactionResultDto> {
    return this.reactionService.putReaction(user, postId, dto);
  }

  private notifyCommentCreatedInTx(
    tx: Prisma.TransactionClient,
    params: {
      actorId: string;
      post: PostVisibilityTarget & { id: string; authorId?: string };
      parentComment: { id: string; authorId?: string } | null;
    },
  ): Promise<void> {
    return this.commentService.notifyCommentCreatedInTx(tx, params);
  }
}
