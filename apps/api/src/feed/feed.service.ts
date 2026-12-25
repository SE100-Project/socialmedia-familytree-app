import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AccountStatus,
  ContentStatus,
  MediaKind,
  MediaStatus,
  MemberStatus,
  PostEmbedType,
  Prisma,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PaginatedResult } from '../common/pagination.dto';
import {
  canViewerSeeScope,
  DEFAULT_PRIVACY_SCOPES,
  isProfileOwner,
} from '../genealogy/profile-privacy.mapper';
import {
  resolveEffectiveEventOccurrence,
  resolveEventDisplayFields,
} from '../events/event-display.helper';
import { getTodayVietnamDateKey } from '../genealogy/genealogy.helpers';
import { MediaAssetUrls, MediaService } from '../media/media.service';
import {
  assertNotVoucher,
  lockMediaForAttach,
  pendingProfileRequestMediaWhere,
} from '../media/media-lock';
import {
  acquireNotificationGroupLocksInTx,
  buildGroupedNotificationDedupeKey,
  NotificationService,
} from '../notifications/notification.service';
import {
  buildFeedNotificationContent,
  FeedGroupedNotificationType,
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
  REACTION_RERAISE_COOLDOWN_MS,
} from '../notifications/notification.types';
import {
  buildPostVisibilityScope,
  buildVisiblePostsBranchFilter,
  canScopeViewPost,
  filterActivePostViewersInTx,
  PostVisibilityTarget,
} from '../notifications/post-visibility.helper';
import { PrismaService } from '../prisma/prisma.service';
import {
  AlbumMediaItemDto,
  CommentReactionResultDto,
  CommentViewDto,
  CreateCommentDto,
  CreatePostDto,
  CreatePostMediaItemDto,
  DEFAULT_POST_CATEGORY,
  DeleteCommentResultDto,
  ListAlbumQueryDto,
  ListCommentRepliesQueryDto,
  ListCommentsQueryDto,
  ListHomeFeedQueryDto,
  ListPostsQueryDto,
  MAX_COMMENT_DEPTH,
  MAX_MENTIONS_PER_CONTENT,
  MAX_POST_MEDIA_ITEMS,
  MAX_POST_VIDEOS,
  MentionCandidateDto,
  MentionCandidatesQueryDto,
  normalizePostCategoryInput,
  PaginatedAlbumResponseDto,
  PaginatedCommentsResponseDto,
  POST_CATEGORIES,
  PostAuthorDto,
  PostCategoryDto,
  PostMediaItemDto,
  PostScopeDto,
  PostViewDto,
  PutReactionDto,
  REACTION_KINDS,
  ReactionKindDto,
  ReactionResultDto,
  resolveCategoryLabel,
  ResolvedMentionDto,
  SHARE_TARGET_TYPES,
  ShareTargetDto,
  ShareTargetTypeDto,
} from './dto';

export {
  AlbumMediaItemDto,
  CommentReactionResultDto,
  CommentViewDto,
  DeleteCommentResultDto,
  MentionCandidateDto,
  PaginatedAlbumResponseDto,
  PaginatedCommentsResponseDto,
  PostAuthorDto,
  PostMediaItemDto,
  PostViewDto,
  ReactionResultDto,
  ResolvedMentionDto,
} from './dto';

const ANONYMOUS_AUTHOR_NAME = 'Khuyết danh';
const FALLBACK_AUTHOR_NAME = 'Thành viên gia tộc';
const DELETED_COMMENT_PLACEHOLDER = 'Bình luận đã bị xóa';
const HIDDEN_COMMENT_PLACEHOLDER = 'Bình luận đã bị ẩn';
const MASKED_COMMENT_AUTHOR_NAME = 'Đã ẩn';
const MAX_EMBED_PAYLOAD_BYTES = 8192;
const MAX_SHARE_QUOTE_LENGTH = 500;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MENTION_TOKEN_REGEX =
  /@\[[^\]]{1,120}\]\(([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;

const POST_ATTACHMENT_MEDIA_SELECT = {
  id: true,
  status: true,
  kind: true,
  storageKey: true,
  thumbnailKey: true,
  width: true,
  height: true,
  durationSec: true,
} as const;

const SAFE_MEDIA_SELECT = {
  storageKey: true,
  thumbnailKey: true,
  status: true,
} as const;

type DbClient = PrismaService | Prisma.TransactionClient;

interface PostAttachmentSource {
  id: string;
  postId: string | null;
  mediaAssetId: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  sortOrder?: number;
  caption?: string | null;
  createdAt: Date;
  mediaAsset?: {
    id: string;
    status: MediaStatus;
    kind: MediaKind;
    storageKey: string;
    thumbnailKey: string | null;
    width: number | null;
    height: number | null;
    durationSec?: number | null;
  } | null;
}

interface MediaRef {
  storageKey: string;
  thumbnailKey: string | null;
  status: MediaStatus;
}

interface AuthorSource {
  id?: string;
  displayName?: string | null;
  avatarMedia?: MediaRef | null;
  profile?: {
    id?: string;
    accountId?: string | null;
    fullName: string;
    status?: MemberStatus;
    branchId?: string | null;
    generation?: number | null;
    portraitMedia?: MediaRef | null;
    privacy?: { avatarScope: VisibilityScope } | null;
  } | null;
}

const SAFE_AUTHOR_SELECT = {
  id: true,
  displayName: true,
  avatarMedia: { select: SAFE_MEDIA_SELECT },
  profile: {
    select: {
      id: true,
      accountId: true,
      fullName: true,
      status: true,
      branchId: true,
      generation: true,
      portraitMedia: { select: SAFE_MEDIA_SELECT },
      privacy: { select: { avatarScope: true } },
    },
  },
} as const;

/**
 * Service nghiệp vụ Bảng tin dòng họ / chi (B3-04, B3-05, B3-13, B3-14 / UC-19, UC-20, UC-21 — UI-13).
 *
 * - Kiểm tra quyền thành viên bằng `PolicyService.assertMember(user)` và xác nhận đúng `clanId`.
 * - BR-07: Bài viết hợp lệ có trạng thái `PUBLISHED` ngay lập tức (không qua duyệt) và ghi `AuditLog`.
 * - Hỗ trợ nhiều ảnh đính kèm (B1-13 `MediaAsset`), album ảnh theo phạm vi quyền và 5 loại nội dung nhúng (`embedType`).
 * - Hỗ trợ bình luận trả lời lồng nhau (tối đa 2 cấp), xóa mềm giữ cấu trúc cây nhánh và cảm xúc trên bình luận.
 * - Lọc tác giả an toàn: không bao giờ trả SĐT/mã tài khoản làm tên tác giả; hồ sơ `REMOVED` hiển thị `"Khuyết danh"`.
 */
@Injectable()
export class FeedService {
  private readonly logger = new Logger(FeedService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    @Optional() private readonly media?: MediaService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  private async resolveViewerContext(user: AuthUser) {
    const clanId = user.clanId ?? user.profileLinks?.[0]?.clanId ?? null;
    if (!clanId) {
      this.policy.assertMember(user);
      throw new ForbiddenException('Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ');
    }
    this.policy.assertMember(user, clanId);

    const profileId =
      user.profileLinks?.find((l) => l.clanId === clanId)?.profileId ?? user.profileId ?? null;
    const profile = profileId
      ? await this.prisma.memberProfile.findUnique({
          where: { id: profileId },
          select: { id: true, branchId: true, fullName: true },
        })
      : null;

    const scope = buildPostVisibilityScope({
      clanId,
      profileBranchId: profile?.branchId ?? null,
      roles: user.roles,
    });

    return {
      clanId: scope.clanId,
      isClanHead: scope.isClanHead,
      profile,
      allowedBranchIds: [...scope.allowedBranchIds],
    };
  }

  private assertCanViewPostScope(
    post: { clanId: string; branchId: string | null },
    viewer: { clanId: string; isClanHead: boolean; allowedBranchIds: string[] },
  ) {
    if (post.clanId !== viewer.clanId) {
      throw new NotFoundException('Không tìm thấy bài viết');
    }
    if (!canScopeViewPost(post, viewer)) {
      throw new ForbiddenException(
        'Bạn không có quyền xem hoặc tương tác với bài viết của chi khác',
      );
    }
  }

  /**
   * Helper dùng chung (UC-21 / B3-05, B3-13, B3-14):
   * - Kiểm tra bài viết tồn tại trong cùng `clanId` (404).
   * - Kiểm tra quyền phạm vi chi phái (`assertCanViewPostScope`, 403) TRƯỚC khi kiểm tra trạng thái
   *   `PUBLISHED` (400) để không rò rỉ trạng thái ẩn/xóa của bài viết thuộc chi khác.
   */
  private async assertPostInteractable(
    postId: string,
    viewer: { clanId: string; isClanHead: boolean; allowedBranchIds: string[] },
    db: DbClient = this.prisma,
  ) {
    const post = await db.post.findUnique({
      where: { id: postId },
      select: { id: true, clanId: true, branchId: true, status: true, authorId: true },
    });
    if (!post || post.clanId !== viewer.clanId) {
      throw new NotFoundException('Không tìm thấy bài viết');
    }
    this.assertCanViewPostScope(post, viewer);
    if (post.status !== ContentStatus.PUBLISHED) {
      throw new BadRequestException('Bài viết đã bị ẩn hoặc đã xóa, không thể tương tác');
    }
    return post;
  }

  private assertValidReactionKind(desiredKind: ReactionKindDto | null): void {
    if (desiredKind !== null && !(REACTION_KINDS as readonly string[]).includes(desiredKind)) {
      throw new BadRequestException('Loại cảm xúc không hợp lệ (LOVE, LIKE, CARE, JOY)');
    }
  }

  private resolveAuthorAvatarUrl(
    author?: AuthorSource | null,
    viewerCtx?: {
      user: AuthUser;
      clanId: string;
      isClanHead: boolean;
      viewerBranchId: string | null;
    },
    cache?: Map<string, Promise<string | null>>,
  ): Promise<string | null> {
    if (!this.media || !author) return Promise.resolve(null);
    if (author.profile?.status === MemberStatus.REMOVED) return Promise.resolve(null);

    let chosen: MediaRef | null = null;
    if (author.avatarMedia?.status === MediaStatus.READY) {
      chosen = author.avatarMedia;
    } else if (author.profile?.portraitMedia?.status === MediaStatus.READY) {
      const profile = author.profile;
      let canUsePortrait = true;
      if (viewerCtx) {
        const accountId = profile.accountId ?? author.id ?? null;
        const hasPrivacyOwner = accountId !== null || profile.privacy != null;
        if (hasPrivacyOwner) {
          const isOwner = isProfileOwner({ id: profile.id ?? '', accountId }, viewerCtx.user);
          const avatarScope = profile.privacy?.avatarScope ?? DEFAULT_PRIVACY_SCOPES.avatarScope;
          if (!isOwner && !viewerCtx.isClanHead && avatarScope !== VisibilityScope.CLAN) {
            canUsePortrait = canViewerSeeScope(avatarScope, profile.branchId ?? null, false, {
              user: viewerCtx.user,
              clanId: viewerCtx.clanId,
              viewerBranchId: viewerCtx.viewerBranchId,
              policy: this.policy,
            }).allowed;
          }
        }
      }
      if (canUsePortrait) {
        chosen = profile.portraitMedia ?? null;
      }
    }
    if (!chosen) return Promise.resolve(null);

    const cacheKey = chosen.thumbnailKey ?? chosen.storageKey;
    const cached = cache?.get(cacheKey);
    if (cached) {
      return cached;
    }

    const pending = this.media
      .resolveSignedUrls(chosen)
      .then((urls) => urls?.thumbnailUrl ?? urls?.url ?? null)
      .catch(() => null);
    cache?.set(cacheKey, pending);
    return pending;
  }

  private mapSafeAuthor(
    authorId: string,
    author?: AuthorSource | null,
    avatarUrl: string | null = null,
  ): PostAuthorDto {
    const profile = author?.profile ?? null;
    if (profile?.status === MemberStatus.REMOVED) {
      return {
        id: authorId,
        profileId: null,
        displayName: ANONYMOUS_AUTHOR_NAME,
        isAnonymous: true,
        branchId: null,
        generation: null,
        avatarUrl: null,
      };
    }

    const displayName =
      profile?.fullName?.trim() || author?.displayName?.trim() || FALLBACK_AUTHOR_NAME;

    return {
      id: authorId,
      profileId: profile?.id ?? null,
      displayName,
      isAnonymous: false,
      branchId: profile?.branchId ?? null,
      generation: profile?.generation ?? null,
      avatarUrl,
    };
  }

  /**
   * Bộ lọc hiển thị bình luận bảo toàn cấu trúc cây nhánh (depth 0..2):
   * - Giữ bình luận đang PUBLISHED.
   * - Giữ bình luận đã ẩn/xóa mềm NẾU còn ít nhất một trả lời con/cháu đang PUBLISHED
   *   (khi trả về sẽ che nội dung, tác giả và `authorId`).
   */
  private buildVisibleCommentFilter(): Prisma.CommentWhereInput {
    return {
      OR: [
        { status: ContentStatus.PUBLISHED },
        {
          replies: {
            some: {
              OR: [
                { status: ContentStatus.PUBLISHED },
                { replies: { some: { status: ContentStatus.PUBLISHED } } },
              ],
            },
          },
        },
      ],
    };
  }

  private async aggregateReactionsForPosts(
    postIds: readonly string[],
    viewerId: string,
  ): Promise<
    Map<
      string,
      {
        reactionCount: number;
        reactionCounts: Record<string, number>;
        myReaction: ReactionKindDto | null;
      }
    >
  > {
    const summaryByPostId = new Map<
      string,
      {
        reactionCount: number;
        reactionCounts: Record<string, number>;
        myReaction: ReactionKindDto | null;
      }
    >();
    if (postIds.length === 0) {
      return summaryByPostId;
    }

    const ids = [...postIds];
    const [grouped, viewerReactions] = await Promise.all([
      this.prisma.reaction.groupBy({
        by: ['postId', 'kind'],
        where: { postId: { in: ids } },
        _count: { _all: true },
      }),
      this.prisma.reaction.findMany({
        where: { postId: { in: ids }, accountId: viewerId },
        select: { postId: true, kind: true },
      }),
    ]);

    for (const id of ids) {
      summaryByPostId.set(id, {
        reactionCount: 0,
        reactionCounts: {},
        myReaction: null,
      });
    }

    for (const row of grouped) {
      const entry = summaryByPostId.get(row.postId);
      if (!entry) continue;
      const count = row._count._all;
      entry.reactionCounts[row.kind] = (entry.reactionCounts[row.kind] ?? 0) + count;
      entry.reactionCount += count;
    }

    for (const row of viewerReactions) {
      const entry = summaryByPostId.get(row.postId);
      if (!entry) continue;
      entry.myReaction = row.kind as ReactionKindDto;
    }

    return summaryByPostId;
  }

  private async aggregateReactionsForComments(
    commentIds: readonly string[],
    viewerId: string,
    db: DbClient = this.prisma,
  ): Promise<
    Map<
      string,
      {
        reactionCount: number;
        reactionCounts: Record<string, number>;
        myReaction: ReactionKindDto | null;
      }
    >
  > {
    const summaryByCommentId = new Map<
      string,
      {
        reactionCount: number;
        reactionCounts: Record<string, number>;
        myReaction: ReactionKindDto | null;
      }
    >();
    if (commentIds.length === 0) {
      return summaryByCommentId;
    }

    const ids = [...commentIds];
    const [grouped, viewerReactions] = await Promise.all([
      db.commentReaction.groupBy({
        by: ['commentId', 'kind'],
        where: { commentId: { in: ids } },
        _count: { _all: true },
      }),
      db.commentReaction.findMany({
        where: { commentId: { in: ids }, accountId: viewerId },
        select: { commentId: true, kind: true },
      }),
    ]);

    for (const id of ids) {
      summaryByCommentId.set(id, {
        reactionCount: 0,
        reactionCounts: {},
        myReaction: null,
      });
    }

    for (const row of grouped) {
      const entry = summaryByCommentId.get(row.commentId);
      if (!entry) continue;
      const count = row._count._all;
      entry.reactionCounts[row.kind] = (entry.reactionCounts[row.kind] ?? 0) + count;
      entry.reactionCount += count;
    }

    for (const row of viewerReactions) {
      const entry = summaryByCommentId.get(row.commentId);
      if (!entry) continue;
      entry.myReaction = row.kind as ReactionKindDto;
    }

    return summaryByCommentId;
  }

  private resolveAttachmentSignedUrls(
    asset: MediaRef,
    cache?: Map<string, Promise<MediaAssetUrls | null>>,
  ): Promise<MediaAssetUrls | null> {
    if (!this.media || asset.status !== MediaStatus.READY) {
      return Promise.resolve(null);
    }

    const cacheKey = `${asset.storageKey}::${asset.thumbnailKey ?? ''}`;
    const cached = cache?.get(cacheKey);
    if (cached) {
      return cached;
    }

    const pending = this.media.resolveSignedUrls(asset).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Không thể ký Presigned URL cho tệp ${asset.storageKey} (trả về null an toàn): ${message}`,
      );
      return null;
    });
    cache?.set(cacheKey, pending);
    return pending;
  }

  private async mapPostMediaItem(
    att: PostAttachmentSource,
    mediaUrlCache?: Map<string, Promise<MediaAssetUrls | null>>,
  ): Promise<PostMediaItemDto | null> {
    if (att.mediaAsset && att.mediaAsset.status !== MediaStatus.READY) {
      return null;
    }

    const signed = att.mediaAsset
      ? await this.resolveAttachmentSignedUrls(att.mediaAsset, mediaUrlCache)
      : null;

    return {
      id: att.id,
      postId: att.postId ?? '',
      mediaAssetId: att.mediaAssetId ?? att.mediaAsset?.id ?? null,
      kind:
        att.mediaAsset?.kind ??
        (att.mimeType.startsWith('video/') ? MediaKind.VIDEO : MediaKind.IMAGE),
      fileName: att.fileName,
      mimeType: att.mimeType,
      sizeBytes: att.sizeBytes,
      width: att.mediaAsset?.width ?? null,
      height: att.mediaAsset?.height ?? null,
      durationSec: att.mediaAsset?.durationSec ?? null,
      sortOrder: att.sortOrder ?? 0,
      caption: att.caption ?? null,
      url: signed?.url ?? null,
      thumbnailUrl: signed?.thumbnailUrl ?? null,
      expiresInSeconds: signed?.expiresInSeconds ?? null,
      createdAt: att.createdAt.toISOString(),
    };
  }

  private async mapPostMediaList(
    attachments?: readonly PostAttachmentSource[],
    mediaUrlCache?: Map<string, Promise<MediaAssetUrls | null>>,
  ): Promise<PostMediaItemDto[]> {
    if (!attachments || attachments.length === 0) {
      return [];
    }
    const resolved = await Promise.all(
      attachments.map((att) => this.mapPostMediaItem(att, mediaUrlCache)),
    );
    return resolved.filter((item): item is PostMediaItemDto => item !== null);
  }

  /**
   * B3-15: Gom đếm số lượt chia sẻ đang hiển thị (`PUBLISHED`, `embedType = SHARE`) trực tiếp ở PostgreSQL
   * bằng `GROUP BY ("embedPayload"->>'targetPostId')` theo đúng phạm vi xem của người gọi.
   */
  private async aggregateShareCountsForPosts(
    postIds: readonly string[],
    viewer: { clanId: string; isClanHead: boolean; allowedBranchIds: string[] },
  ): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (postIds.length === 0) {
      return counts;
    }
    const ids = [...postIds];
    for (const id of ids) {
      counts.set(id, 0);
    }

    const branchScopeSql = viewer.isClanHead
      ? Prisma.sql`TRUE`
      : viewer.allowedBranchIds.length > 0
        ? Prisma.sql`("branchId" IS NULL OR "branchId" = ANY(${viewer.allowedBranchIds}::text[]))`
        : Prisma.sql`"branchId" IS NULL`;

    const grouped = await this.prisma.$queryRaw<Array<{ targetPostId: string; count: number }>>(
      Prisma.sql`
        SELECT
          ("embedPayload"->>'targetPostId') AS "targetPostId",
          COUNT(*)::int AS "count"
        FROM "Post"
        WHERE "clanId" = ${viewer.clanId}
          AND "status" = ${ContentStatus.PUBLISHED}::"ContentStatus"
          AND "embedType" = ${PostEmbedType.SHARE}::"PostEmbedType"
          AND ("embedPayload"->>'targetPostId') = ANY(${ids}::text[])
          AND ${branchScopeSql}
        GROUP BY ("embedPayload"->>'targetPostId')
      `,
    );

    for (const row of grouped) {
      if (row.targetPostId && counts.has(row.targetPostId)) {
        counts.set(row.targetPostId, Number(row.count) || 0);
      }
    }

    return counts;
  }

  private async mapPostView(
    post: {
      id: string;
      clanId: string;
      branchId: string | null;
      category: string;
      status?: ContentStatus;
      authorId: string;
      content: string;
      embedType?: PostEmbedType;
      embedPayload?: Prisma.JsonValue | null;
      pinned: boolean;
      official: boolean;
      createdAt: Date;
      branch?: { name: string } | null;
      author?: AuthorSource | null;
      attachments?: PostAttachmentSource[];
      _count?: { comments: number };
    },
    reactionSummary: {
      reactionCount: number;
      reactionCounts: Record<string, number>;
      myReaction: ReactionKindDto | null;
    } = { reactionCount: 0, reactionCounts: {}, myReaction: null },
    authorAvatarUrl: string | null = null,
    mediaUrlCache?: Map<string, Promise<MediaAssetUrls | null>>,
    hydratedEmbedPayload: Record<string, unknown> | null = null,
    shareCount = 0,
    mentions?: ResolvedMentionDto[],
  ): Promise<PostViewDto> {
    const author = this.mapSafeAuthor(post.authorId, post.author, authorAvatarUrl);
    const media = await this.mapPostMediaList(post.attachments, mediaUrlCache);
    const images = media
      .map((item) => item.url ?? item.thumbnailUrl)
      .filter((url): url is string => Boolean(url));

    return {
      id: post.id,
      clanId: post.clanId,
      branchId: post.branchId,
      branchName: post.branch?.name ?? null,
      scope: post.branchId ? 'TRONG_CHI' : 'TOAN_HO',
      category: post.category,
      categoryLabel: resolveCategoryLabel(post.category),
      status: post.status ?? ContentStatus.PUBLISHED,
      authorId: post.authorId,
      authorName: author.displayName,
      author,
      content: post.content,
      embedType: post.embedType ?? PostEmbedType.NORMAL,
      embedPayload: hydratedEmbedPayload,
      media,
      mediaCount: media.length,
      images,
      pinned: post.pinned,
      official: post.official,
      createdAt: post.createdAt.toISOString(),
      reactionCount: reactionSummary.reactionCount,
      reactionCounts: reactionSummary.reactionCounts,
      myReaction: reactionSummary.myReaction,
      commentCount: post._count?.comments ?? 0,
      shareCount,
      ...(mentions !== undefined ? { mentions } : {}),
    };
  }

  private mapCommentView(
    row: {
      id: string;
      postId: string;
      parentCommentId?: string | null;
      depth?: number;
      authorId: string;
      content: string;
      status?: ContentStatus;
      createdAt: Date;
      author?: AuthorSource | null;
      _count?: { replies: number };
    },
    reactionSummary: {
      reactionCount: number;
      reactionCounts: Record<string, number>;
      myReaction: ReactionKindDto | null;
    } = { reactionCount: 0, reactionCounts: {}, myReaction: null },
    authorAvatarUrl: string | null = null,
    mentions?: ResolvedMentionDto[],
  ): CommentViewDto {
    const status = row.status ?? ContentStatus.PUBLISHED;
    const isDeleted = status !== ContentStatus.PUBLISHED;
    const replyCount = row._count?.replies ?? 0;

    if (isDeleted) {
      return {
        id: row.id,
        postId: row.postId,
        parentCommentId: row.parentCommentId ?? null,
        depth: row.depth ?? 0,
        status,
        isDeleted: true,
        authorId: null,
        authorName: MASKED_COMMENT_AUTHOR_NAME,
        author: {
          id: null,
          profileId: null,
          displayName: MASKED_COMMENT_AUTHOR_NAME,
          isAnonymous: true,
          branchId: null,
          generation: null,
          avatarUrl: null,
        },
        authorAvatarUrl: null,
        content:
          status === ContentStatus.HIDDEN
            ? HIDDEN_COMMENT_PLACEHOLDER
            : DELETED_COMMENT_PLACEHOLDER,
        createdAt: row.createdAt.toISOString(),
        replyCount,
        reactionCount: 0,
        reactionCounts: {},
        myReaction: null,
      };
    }

    const author = this.mapSafeAuthor(row.authorId, row.author, authorAvatarUrl);
    return {
      id: row.id,
      postId: row.postId,
      parentCommentId: row.parentCommentId ?? null,
      depth: row.depth ?? 0,
      status,
      isDeleted: false,
      authorId: row.authorId,
      authorName: author.displayName,
      author,
      authorAvatarUrl: author.avatarUrl ?? null,
      content: row.content,
      createdAt: row.createdAt.toISOString(),
      replyCount,
      reactionCount: reactionSummary.reactionCount,
      reactionCounts: reactionSummary.reactionCounts,
      myReaction: reactionSummary.myReaction,
      ...(mentions !== undefined ? { mentions } : {}),
    };
  }

  private assertUuidField(payload: Record<string, unknown>, fieldName: string, label: string) {
    const value = payload[fieldName];
    if (typeof value !== 'string' || !UUID_REGEX.test(value.trim())) {
      throw new BadRequestException(`embedPayload.${fieldName} (${label}) phải là UUID hợp lệ`);
    }
    return value.trim();
  }

  private assertAllowedEmbedKeys(
    payload: Record<string, unknown>,
    allowedKeys: readonly string[],
    embedType: PostEmbedType,
  ): void {
    const disallowed = Object.keys(payload).filter((key) => !allowedKeys.includes(key));
    if (disallowed.length > 0) {
      throw new BadRequestException(
        `embedPayload cho ${embedType} chứa trường không được phép: ${disallowed.join(', ')}`,
      );
    }
  }

  private readStoredEmbedObject(
    raw: Prisma.JsonValue | null | undefined,
  ): Record<string, unknown> | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    return raw as Record<string, unknown>;
  }

  private readStoredUuid(raw: Record<string, unknown> | null, fieldName: string): string | null {
    const value = raw?.[fieldName];
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return UUID_REGEX.test(trimmed) ? trimmed : null;
  }

  /**
   * Nạp dữ liệu hiển thị cho `embedPayload` trực tiếp từ bản ghi gốc tại thời điểm đọc (`createPost` / `listPosts`).
   * - Tuyệt đối không trả lại nguyên JSON do client từng gửi (chống giả mạo nội dung/thông tin tài khoản quỹ).
   * - Tự động ẩn/che nếu hồ sơ tưởng niệm chuyển sang `REMOVED` (BR-13 Khuyết danh), sự kiện bị hủy,
   *   bài viết gốc bị ẩn/xóa (`HIDDEN` / `DELETED`) hoặc nằm ngoài phạm vi chi của người xem.
   */
  private async hydrateEmbedPayloads(
    posts: ReadonlyArray<{
      id: string;
      embedType?: PostEmbedType;
      embedPayload?: Prisma.JsonValue | null;
    }>,
    viewer: { clanId: string; isClanHead: boolean; allowedBranchIds: string[] },
    avatarCache?: Map<string, Promise<string | null>>,
    avatarViewer?: {
      user: AuthUser;
      clanId: string;
      isClanHead: boolean;
      viewerBranchId: string | null;
    },
  ): Promise<Map<string, Record<string, unknown> | null>> {
    const result = new Map<string, Record<string, unknown> | null>();
    const memorialProfileIds = new Set<string>();
    const eventIds = new Set<string>();
    const campaignIds = new Set<string>();
    const sharedPostIds = new Set<string>();

    const parsedByPostId = new Map<
      string,
      { embedType: PostEmbedType; raw: Record<string, unknown> | null }
    >();

    for (const post of posts) {
      const embedType = post.embedType ?? PostEmbedType.NORMAL;
      const raw = this.readStoredEmbedObject(post.embedPayload);
      parsedByPostId.set(post.id, { embedType, raw });

      if (embedType === PostEmbedType.MEMORIAL) {
        const profileId = this.readStoredUuid(raw, 'profileId');
        if (profileId) memorialProfileIds.add(profileId);
      } else if (embedType === PostEmbedType.EVENT) {
        const eventId = this.readStoredUuid(raw, 'eventId');
        if (eventId) eventIds.add(eventId);
      } else if (embedType === PostEmbedType.FUNDRAISING) {
        const campaignId = this.readStoredUuid(raw, 'campaignId');
        if (campaignId) campaignIds.add(campaignId);
      } else if (embedType === PostEmbedType.SHARE) {
        const shareKind = this.resolveStoredShareTargetType(raw);
        if (shareKind === 'POST') {
          const targetPostId = this.readStoredUuid(raw, 'targetPostId');
          if (targetPostId) sharedPostIds.add(targetPostId);
        } else if (shareKind === 'PROFILE') {
          const targetProfileId = this.readStoredUuid(raw, 'targetProfileId');
          if (targetProfileId) memorialProfileIds.add(targetProfileId);
        } else if (shareKind === 'EVENT') {
          const targetEventId = this.readStoredUuid(raw, 'targetEventId');
          if (targetEventId) eventIds.add(targetEventId);
        } else if (shareKind === 'FUNDRAISING') {
          const targetCampaignId = this.readStoredUuid(raw, 'targetCampaignId');
          if (targetCampaignId) campaignIds.add(targetCampaignId);
        }
      }
    }

    if (
      memorialProfileIds.size === 0 &&
      eventIds.size === 0 &&
      campaignIds.size === 0 &&
      sharedPostIds.size === 0
    ) {
      for (const post of posts) {
        result.set(post.id, null);
      }
      return result;
    }

    const [profiles, events, campaigns, sharedPosts] = await Promise.all([
      memorialProfileIds.size > 0
        ? this.prisma.memberProfile.findMany({
            where: { id: { in: Array.from(memorialProfileIds) }, clanId: viewer.clanId },
            select: {
              id: true,
              fullName: true,
              status: true,
              generation: true,
              branchId: true,
              deathDate: true,
              deathCalendar: true,
              branch: { select: { name: true } },
            },
          })
        : Promise.resolve([]),
      eventIds.size > 0
        ? this.prisma.event.findMany({
            where: { id: { in: Array.from(eventIds) }, clanId: viewer.clanId },
            select: {
              id: true,
              clanId: true,
              branchId: true,
              sourceProfileId: true,
              title: true,
              description: true,
              location: true,
              calendar: true,
              originalDate: true,
              solarDate: true,
              recurringYearly: true,
              cancelled: true,
              branch: { select: { name: true } },
            },
          })
        : Promise.resolve([]),
      campaignIds.size > 0
        ? this.prisma.campaign.findMany({
            where: { id: { in: Array.from(campaignIds) }, fund: { clanId: viewer.clanId } },
            select: {
              id: true,
              name: true,
              purpose: true,
              targetAmount: true,
              startAt: true,
              endAt: true,
              closedAt: true,
              fund: {
                select: {
                  id: true,
                  clanId: true,
                  branchId: true,
                  scope: true,
                  name: true,
                  branch: { select: { name: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
      sharedPostIds.size > 0
        ? this.prisma.post.findMany({
            where: { id: { in: Array.from(sharedPostIds) }, clanId: viewer.clanId },
            select: {
              id: true,
              clanId: true,
              branchId: true,
              category: true,
              status: true,
              authorId: true,
              content: true,
              createdAt: true,
              branch: { select: { name: true } },
              author: { select: SAFE_AUTHOR_SELECT },
            },
          })
        : Promise.resolve([]),
    ]);

    const profileMap = new Map(profiles.map((p) => [p.id, p]));
    const eventMap = new Map(events.map((e) => [e.id, e]));
    const campaignMap = new Map(campaigns.map((c) => [c.id, c]));
    const sharedPostMap = new Map(sharedPosts.map((p) => [p.id, p]));

    // BR-13: Lọc & che token nhắc tên `@[Họ Tên](profileId)` trong nội dung bài gốc được chia sẻ
    // để không rò rỉ tên thật / UUID của hồ sơ đã chuyển sang `REMOVED` qua thẻ chia sẻ.
    const publishedSharedPosts = sharedPosts.filter((p) => p.status === ContentStatus.PUBLISHED);
    const sharedPostMentions = await this.hydrateMentionsAndMaskContent(
      publishedSharedPosts,
      viewer.clanId,
    );

    // BR-13: Tải trạng thái hồ sơ nguồn của các lịch giỗ gắn vào bài viết để che tên thật nếu đã REMOVED.
    const missingEventSourceProfileIds = Array.from(
      new Set(
        events
          .map((e) => e.sourceProfileId)
          .filter(
            (id): id is string => typeof id === 'string' && id.length > 0 && !profileMap.has(id),
          ),
      ),
    );
    const eventSourceStatusMap = new Map<string, { fullName: string; status: MemberStatus }>();
    for (const p of profiles) {
      eventSourceStatusMap.set(p.id, { fullName: p.fullName, status: p.status });
    }
    if (missingEventSourceProfileIds.length > 0) {
      const extraProfiles = await this.prisma.memberProfile.findMany({
        where: { id: { in: missingEventSourceProfileIds }, clanId: viewer.clanId },
        select: { id: true, fullName: true, status: true },
      });
      for (const p of extraProfiles) {
        eventSourceStatusMap.set(p.id, { fullName: p.fullName, status: p.status });
      }
    }
    const todayDateKey = getTodayVietnamDateKey();

    const canViewBranch = (branchId: string | null) =>
      !branchId || viewer.isClanHead || viewer.allowedBranchIds.includes(branchId);

    for (const post of posts) {
      const parsed = parsedByPostId.get(post.id);
      if (!parsed || parsed.embedType === PostEmbedType.NORMAL || !parsed.raw) {
        result.set(post.id, null);
        continue;
      }

      switch (parsed.embedType) {
        case PostEmbedType.MEMORIAL: {
          const profileId = this.readStoredUuid(parsed.raw, 'profileId');
          if (!profileId) {
            result.set(post.id, null);
            break;
          }
          const profile = profileMap.get(profileId);
          if (!profile) {
            result.set(post.id, {
              profileId,
              available: false,
              isAnonymous: false,
              fullName: null,
              status: null,
              generation: null,
              branchId: null,
              branchName: null,
              deathDate: null,
              deathCalendar: null,
            });
            break;
          }
          if (profile.status === MemberStatus.REMOVED) {
            result.set(post.id, {
              profileId: null,
              available: false,
              isAnonymous: true,
              fullName: ANONYMOUS_AUTHOR_NAME,
              status: MemberStatus.REMOVED,
              generation: null,
              branchId: null,
              branchName: null,
              deathDate: null,
              deathCalendar: null,
            });
            break;
          }
          result.set(post.id, {
            profileId: profile.id,
            available: true,
            isAnonymous: false,
            fullName: profile.fullName,
            status: profile.status,
            generation: profile.generation ?? null,
            branchId: profile.branchId ?? null,
            branchName: profile.branch?.name ?? null,
            deathDate: profile.deathDate ? profile.deathDate.toISOString().slice(0, 10) : null,
            deathCalendar: profile.deathCalendar ?? null,
          });
          break;
        }

        case PostEmbedType.EVENT: {
          const eventId = this.readStoredUuid(parsed.raw, 'eventId');
          if (!eventId) {
            result.set(post.id, null);
            break;
          }
          const event = eventMap.get(eventId);
          if (!event || !canViewBranch(event.branchId) || event.cancelled) {
            result.set(post.id, {
              eventId,
              available: false,
              cancelled: Boolean(event?.cancelled && canViewBranch(event.branchId)),
              title: null,
              description: null,
              location: null,
              calendar: null,
              originalDate: null,
              solarDate: null,
              recurringYearly: false,
              branchId: null,
              branchName: null,
            });
            break;
          }
          const sourceProfile = event.sourceProfileId
            ? eventSourceStatusMap.get(event.sourceProfileId)
            : undefined;
          const display = resolveEventDisplayFields(
            {
              title: event.title,
              description: event.description ?? null,
              sourceProfileId: event.sourceProfileId ?? null,
            },
            sourceProfile
              ? {
                  displayName: sourceProfile.fullName,
                  isRemoved: sourceProfile.status === MemberStatus.REMOVED,
                }
              : null,
          );
          const effectiveOccurrence = resolveEffectiveEventOccurrence(event, todayDateKey);
          result.set(post.id, {
            eventId: event.id,
            available: true,
            cancelled: false,
            title: display.title,
            description: display.description,
            location: event.location ?? null,
            calendar: event.calendar,
            originalDate: event.originalDate,
            solarDate:
              effectiveOccurrence?.solarDate ??
              (event.solarDate ? event.solarDate.toISOString().slice(0, 10) : null),
            recurringYearly: event.recurringYearly,
            branchId: event.branchId ?? null,
            branchName: event.branch?.name ?? null,
          });
          break;
        }

        case PostEmbedType.FUNDRAISING: {
          const campaignId = this.readStoredUuid(parsed.raw, 'campaignId');
          if (!campaignId) {
            result.set(post.id, null);
            break;
          }
          const rawTargetAmount = parsed.raw.targetAmount;
          const storedTargetAmount =
            typeof rawTargetAmount === 'number' &&
            Number.isFinite(rawTargetAmount) &&
            rawTargetAmount > 0
              ? rawTargetAmount
              : null;
          const campaign = campaignMap.get(campaignId);
          const fundBranchId = campaign?.fund?.branchId ?? null;
          const liveTargetAmount =
            campaign?.targetAmount !== null && campaign?.targetAmount !== undefined
              ? Number(campaign.targetAmount)
              : null;
          const targetAmount = storedTargetAmount ?? liveTargetAmount;
          if (!campaign || !campaign.fund || !canViewBranch(fundBranchId)) {
            result.set(post.id, {
              campaignId,
              available: false,
              name: null,
              purpose: null,
              startAt: null,
              endAt: null,
              closedAt: null,
              isClosed: false,
              fundId: null,
              fundName: null,
              fundScope: null,
              branchId: null,
              branchName: null,
              targetAmount,
            });
            break;
          }
          result.set(post.id, {
            campaignId: campaign.id,
            available: true,
            name: campaign.name,
            purpose: campaign.purpose ?? null,
            startAt: campaign.startAt ? campaign.startAt.toISOString() : null,
            endAt: campaign.endAt ? campaign.endAt.toISOString() : null,
            closedAt: campaign.closedAt ? campaign.closedAt.toISOString() : null,
            isClosed: Boolean(campaign.closedAt),
            fundId: campaign.fund.id,
            fundName: campaign.fund.name,
            fundScope: campaign.fund.scope,
            branchId: fundBranchId,
            branchName: campaign.fund.branch?.name ?? null,
            targetAmount,
          });
          break;
        }

        case PostEmbedType.SHARE: {
          const shareKind = this.resolveStoredShareTargetType(parsed.raw);
          const rawQuote = parsed.raw.quote;
          const quote =
            typeof rawQuote === 'string' && rawQuote.trim().length > 0
              ? rawQuote.trim().slice(0, MAX_SHARE_QUOTE_LENGTH)
              : null;

          if (shareKind === 'PROFILE') {
            const targetProfileId = this.readStoredUuid(parsed.raw, 'targetProfileId');
            if (!targetProfileId) {
              result.set(post.id, null);
              break;
            }
            const profile = profileMap.get(targetProfileId);
            if (!profile) {
              result.set(post.id, {
                targetType: 'PROFILE',
                targetProfileId,
                available: false,
                unavailableReason: 'NOT_FOUND',
                isAnonymous: false,
                fullName: null,
                status: null,
                generation: null,
                branchId: null,
                branchName: null,
              });
              break;
            }
            if (profile.status === MemberStatus.REMOVED) {
              result.set(post.id, {
                targetType: 'PROFILE',
                targetProfileId: null,
                available: false,
                unavailableReason: 'PROFILE_REMOVED',
                isAnonymous: true,
                fullName: ANONYMOUS_AUTHOR_NAME,
                status: MemberStatus.REMOVED,
                generation: null,
                branchId: null,
                branchName: null,
              });
              break;
            }
            result.set(post.id, {
              targetType: 'PROFILE',
              targetProfileId: profile.id,
              available: true,
              isAnonymous: false,
              fullName: profile.fullName,
              status: profile.status,
              generation: profile.generation ?? null,
              branchId: profile.branchId ?? null,
              branchName: profile.branch?.name ?? null,
            });
            break;
          }

          if (shareKind === 'EVENT') {
            const targetEventId = this.readStoredUuid(parsed.raw, 'targetEventId');
            if (!targetEventId) {
              result.set(post.id, null);
              break;
            }
            const event = eventMap.get(targetEventId);
            if (!event || !canViewBranch(event.branchId) || event.cancelled) {
              result.set(post.id, {
                targetType: 'EVENT',
                targetEventId,
                available: false,
                unavailableReason: !event
                  ? 'NOT_FOUND'
                  : !canViewBranch(event.branchId)
                    ? 'FORBIDDEN'
                    : 'CANCELLED',
                cancelled: Boolean(event?.cancelled && canViewBranch(event.branchId)),
                title: null,
                description: null,
                location: null,
                calendar: null,
                originalDate: null,
                solarDate: null,
                recurringYearly: false,
                branchId: null,
                branchName: null,
              });
              break;
            }
            const sourceProfile = event.sourceProfileId
              ? eventSourceStatusMap.get(event.sourceProfileId)
              : undefined;
            const display = resolveEventDisplayFields(
              {
                title: event.title,
                description: event.description ?? null,
                sourceProfileId: event.sourceProfileId ?? null,
              },
              sourceProfile
                ? {
                    displayName: sourceProfile.fullName,
                    isRemoved: sourceProfile.status === MemberStatus.REMOVED,
                  }
                : null,
            );
            const effectiveOccurrence = resolveEffectiveEventOccurrence(event, todayDateKey);
            result.set(post.id, {
              targetType: 'EVENT',
              targetEventId: event.id,
              available: true,
              cancelled: false,
              title: display.title,
              description: display.description,
              location: event.location ?? null,
              calendar: event.calendar,
              originalDate: event.originalDate,
              solarDate:
                effectiveOccurrence?.solarDate ??
                (event.solarDate ? event.solarDate.toISOString().slice(0, 10) : null),
              recurringYearly: event.recurringYearly,
              branchId: event.branchId ?? null,
              branchName: event.branch?.name ?? null,
            });
            break;
          }

          if (shareKind === 'FUNDRAISING') {
            const targetCampaignId = this.readStoredUuid(parsed.raw, 'targetCampaignId');
            if (!targetCampaignId) {
              result.set(post.id, null);
              break;
            }
            const campaign = campaignMap.get(targetCampaignId);
            const fundBranchId = campaign?.fund?.branchId ?? null;
            if (!campaign || !campaign.fund || !canViewBranch(fundBranchId)) {
              result.set(post.id, {
                targetType: 'FUNDRAISING',
                targetCampaignId,
                available: false,
                unavailableReason: !campaign || !campaign.fund ? 'NOT_FOUND' : 'FORBIDDEN',
                name: null,
                purpose: null,
                targetAmount: null,
                startAt: null,
                endAt: null,
                closedAt: null,
                isClosed: false,
                fundId: null,
                fundName: null,
                fundScope: null,
                branchId: null,
                branchName: null,
              });
              break;
            }
            result.set(post.id, {
              targetType: 'FUNDRAISING',
              targetCampaignId: campaign.id,
              available: true,
              name: campaign.name,
              purpose: campaign.purpose ?? null,
              targetAmount:
                campaign.targetAmount !== null && campaign.targetAmount !== undefined
                  ? Number(campaign.targetAmount)
                  : null,
              startAt: campaign.startAt ? campaign.startAt.toISOString() : null,
              endAt: campaign.endAt ? campaign.endAt.toISOString() : null,
              closedAt: campaign.closedAt ? campaign.closedAt.toISOString() : null,
              isClosed: Boolean(campaign.closedAt),
              fundId: campaign.fund.id,
              fundName: campaign.fund.name,
              fundScope: campaign.fund.scope,
              branchId: fundBranchId,
              branchName: campaign.fund.branch?.name ?? null,
            });
            break;
          }

          const targetPostId = this.readStoredUuid(parsed.raw, 'targetPostId');
          if (!targetPostId) {
            result.set(post.id, null);
            break;
          }
          const isExplicitPostShare = parsed.raw.targetType === 'POST';
          const shared = sharedPostMap.get(targetPostId);
          if (
            !shared ||
            !canViewBranch(shared.branchId) ||
            shared.status !== ContentStatus.PUBLISHED
          ) {
            const unavailableReason = !shared
              ? 'NOT_FOUND'
              : !canViewBranch(shared.branchId)
                ? 'FORBIDDEN'
                : shared.status === ContentStatus.HIDDEN
                  ? 'HIDDEN'
                  : 'DELETED';
            result.set(post.id, {
              ...(isExplicitPostShare ? { targetType: 'POST', unavailableReason } : {}),
              targetPostId,
              available: false,
              ...(quote ? { quote } : {}),
              content: null,
              category: null,
              categoryLabel: null,
              scope: null,
              branchId: null,
              branchName: null,
              authorId: null,
              authorName: null,
              author: null,
              createdAt: null,
            });
            break;
          }
          const sharedAvatarUrl = await this.resolveAuthorAvatarUrl(
            shared.author,
            avatarViewer,
            avatarCache,
          );
          const safeAuthor = this.mapSafeAuthor(shared.authorId, shared.author, sharedAvatarUrl);
          const sharedMentionData = sharedPostMentions.get(shared.id);
          result.set(post.id, {
            ...(isExplicitPostShare ? { targetType: 'POST' } : {}),
            targetPostId: shared.id,
            available: true,
            ...(quote ? { quote } : {}),
            content: sharedMentionData ? sharedMentionData.content : shared.content,
            category: shared.category,
            categoryLabel: resolveCategoryLabel(shared.category),
            scope: shared.branchId ? 'TRONG_CHI' : 'TOAN_HO',
            branchId: shared.branchId ?? null,
            branchName: shared.branch?.name ?? null,
            authorId: shared.authorId,
            authorName: safeAuthor.displayName,
            author: safeAuthor,
            createdAt: shared.createdAt.toISOString(),
          });
          break;
        }

        default:
          result.set(post.id, null);
      }
    }

    return result;
  }

  private async validateAndNormalizeEmbed(
    embedType: PostEmbedType,
    rawPayload: Record<string, unknown> | null | undefined,
    viewer: { clanId: string; isClanHead: boolean; allowedBranchIds: string[] },
    targetBranchId: string | null,
    db: DbClient = this.prisma,
  ): Promise<{
    payload: Record<string, unknown> | null;
    sharedPostMeta?: PostVisibilityTarget & { id: string; authorId: string };
  }> {
    if (embedType === PostEmbedType.NORMAL) {
      if (rawPayload !== undefined && rawPayload !== null) {
        throw new BadRequestException('Bài viết thường (NORMAL) không đi kèm embedPayload');
      }
      return { payload: null };
    }

    if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
      throw new BadRequestException(
        `embedPayload là bắt buộc và phải là đối tượng JSON khi embedType = ${embedType}`,
      );
    }

    const serializedSize = Buffer.byteLength(JSON.stringify(rawPayload), 'utf8');
    if (serializedSize > MAX_EMBED_PAYLOAD_BYTES) {
      throw new BadRequestException(
        `embedPayload vượt quá giới hạn tối đa ${MAX_EMBED_PAYLOAD_BYTES} bytes`,
      );
    }

    switch (embedType) {
      case PostEmbedType.MEMORIAL: {
        this.assertAllowedEmbedKeys(rawPayload, ['profileId'], PostEmbedType.MEMORIAL);
        const profileId = this.assertUuidField(rawPayload, 'profileId', 'ID hồ sơ tưởng niệm');
        const targetProfile = await db.memberProfile.findUnique({
          where: { id: profileId },
          select: { id: true, clanId: true, status: true },
        });
        if (!targetProfile || targetProfile.clanId !== viewer.clanId) {
          throw new NotFoundException('Không tìm thấy hồ sơ tưởng niệm trong dòng họ');
        }
        if (targetProfile.status === MemberStatus.REMOVED) {
          throw new BadRequestException('Không thể nhúng hồ sơ đã xóa mềm (Khuyết danh)');
        }
        return { payload: { profileId } };
      }

      case PostEmbedType.EVENT: {
        this.assertAllowedEmbedKeys(rawPayload, ['eventId'], PostEmbedType.EVENT);
        const eventId = this.assertUuidField(rawPayload, 'eventId', 'ID sự kiện dòng họ');
        const targetEvent = await db.event.findUnique({
          where: { id: eventId },
          select: { id: true, clanId: true, branchId: true, cancelled: true },
        });
        if (!targetEvent || targetEvent.clanId !== viewer.clanId) {
          throw new NotFoundException('Không tìm thấy sự kiện trong dòng họ');
        }
        if (
          targetEvent.branchId &&
          !viewer.isClanHead &&
          !viewer.allowedBranchIds.includes(targetEvent.branchId)
        ) {
          throw new ForbiddenException('Bạn không có quyền nhúng sự kiện của chi khác');
        }
        if (targetEvent.cancelled) {
          throw new BadRequestException('Không thể nhúng sự kiện đã bị hủy');
        }
        if (targetEvent.branchId && targetEvent.branchId !== targetBranchId) {
          throw new ForbiddenException(
            'Không thể nhúng sự kiện nội bộ chi ra phạm vi Toàn họ hoặc sang chi khác',
          );
        }
        return { payload: { eventId } };
      }

      case PostEmbedType.FUNDRAISING: {
        this.assertAllowedEmbedKeys(
          rawPayload,
          ['campaignId', 'targetAmount'],
          PostEmbedType.FUNDRAISING,
        );
        const campaignId = this.assertUuidField(rawPayload, 'campaignId', 'ID đợt vận động quỹ');
        let targetAmount: number | undefined;
        if (rawPayload.targetAmount !== undefined && rawPayload.targetAmount !== null) {
          if (
            typeof rawPayload.targetAmount !== 'number' ||
            !Number.isFinite(rawPayload.targetAmount) ||
            rawPayload.targetAmount <= 0
          ) {
            throw new BadRequestException('embedPayload.targetAmount phải là số dương hợp lệ');
          }
          targetAmount = rawPayload.targetAmount;
        }
        const targetCampaign = await db.campaign.findUnique({
          where: { id: campaignId },
          select: {
            id: true,
            closedAt: true,
            fund: { select: { id: true, clanId: true, branchId: true, scope: true } },
          },
        });
        if (
          !targetCampaign ||
          !targetCampaign.fund ||
          targetCampaign.fund.clanId !== viewer.clanId
        ) {
          throw new NotFoundException('Không tìm thấy đợt vận động quỹ trong dòng họ');
        }
        const fundBranchId = targetCampaign.fund.branchId ?? null;
        if (fundBranchId && !viewer.isClanHead && !viewer.allowedBranchIds.includes(fundBranchId)) {
          throw new ForbiddenException('Bạn không có quyền nhúng đợt vận động quỹ của chi khác');
        }
        if (targetCampaign.closedAt) {
          throw new BadRequestException('Không thể nhúng đợt vận động quỹ đã đóng');
        }
        if (fundBranchId && fundBranchId !== targetBranchId) {
          throw new ForbiddenException(
            'Không thể nhúng đợt vận động quỹ nội bộ chi ra phạm vi Toàn họ hoặc sang chi khác',
          );
        }
        return {
          payload: targetAmount !== undefined ? { campaignId, targetAmount } : { campaignId },
        };
      }

      case PostEmbedType.SHARE: {
        this.assertAllowedEmbedKeys(rawPayload, ['targetPostId', 'quote'], PostEmbedType.SHARE);
        const targetPostId = this.assertUuidField(
          rawPayload,
          'targetPostId',
          'ID bài viết được chia sẻ',
        );
        let quote: string | undefined;
        if (rawPayload.quote !== undefined && rawPayload.quote !== null) {
          if (typeof rawPayload.quote !== 'string') {
            throw new BadRequestException('embedPayload.quote phải là chuỗi ký tự');
          }
          const trimmedQuote = rawPayload.quote.trim();
          if (trimmedQuote.length > MAX_SHARE_QUOTE_LENGTH) {
            throw new BadRequestException(
              `embedPayload.quote tối đa ${MAX_SHARE_QUOTE_LENGTH} ký tự`,
            );
          }
          if (trimmedQuote.length > 0) {
            quote = trimmedQuote;
          }
        }
        const sharedPost = await db.post.findUnique({
          where: { id: targetPostId },
          select: { id: true, clanId: true, branchId: true, status: true, authorId: true },
        });
        if (!sharedPost || sharedPost.clanId !== viewer.clanId) {
          throw new NotFoundException('Không tìm thấy bài viết gốc để chia sẻ');
        }
        this.assertCanViewPostScope(sharedPost, viewer);
        if (sharedPost.status !== ContentStatus.PUBLISHED) {
          throw new BadRequestException('Không thể chia sẻ bài viết đã bị ẩn hoặc đã xóa');
        }
        if (sharedPost.branchId && sharedPost.branchId !== targetBranchId) {
          throw new ForbiddenException(
            'Không thể chia sẻ bài viết nội bộ chi ra phạm vi Toàn họ hoặc sang chi khác',
          );
        }
        return {
          payload: quote !== undefined ? { targetPostId, quote } : { targetPostId },
          sharedPostMeta: sharedPost,
        };
      }

      default:
        throw new BadRequestException('embedType không được hỗ trợ');
    }
  }

  private async validateAndPrepareMediaItems(
    user: AuthUser,
    viewer: { clanId: string },
    rawItems: CreatePostMediaItemDto[] | undefined,
    tx: Prisma.TransactionClient,
  ): Promise<
    Array<{
      mediaAssetId: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      storageKey: string;
      sortOrder: number;
      caption: string | null;
    }>
  > {
    if (!rawItems || rawItems.length === 0) {
      return [];
    }

    if (rawItems.length > MAX_POST_MEDIA_ITEMS) {
      throw new BadRequestException(`Mỗi bài viết tối đa ${MAX_POST_MEDIA_ITEMS} ảnh đính kèm`);
    }

    const seenIds = new Set<string>();
    const indexed = rawItems.map((item, idx) => {
      const mediaId = item.mediaId?.trim();
      if (!mediaId || !UUID_REGEX.test(mediaId)) {
        throw new BadRequestException('mediaId phải là UUID hợp lệ');
      }
      if (seenIds.has(mediaId)) {
        throw new BadRequestException('Danh sách ảnh đính kèm không được chứa mediaId trùng lặp');
      }
      seenIds.add(mediaId);
      const caption =
        typeof item.caption === 'string' && item.caption.trim().length > 0
          ? item.caption.trim()
          : null;
      if (caption && caption.length > 300) {
        throw new BadRequestException('Chú thích ảnh tối đa 300 ký tự');
      }
      const sortOrder = item.sortOrder ?? idx;
      if (!Number.isInteger(sortOrder) || sortOrder < 0) {
        throw new BadRequestException('sortOrder phải là số nguyên không âm');
      }
      return { mediaId, caption, sortOrder, originalIndex: idx };
    });

    // Khóa dòng MediaAsset ở mức FOR SHARE theo thứ tự ID tăng dần trong cùng transaction (PR #50 / media-lock)
    // để chống deadlock và tuần tự hóa với deleteMedia / MediaCleanupService (FOR UPDATE / SKIP LOCKED).
    const sortedUniqueIds = Array.from(seenIds).sort();
    const lockedMap = new Map<string, Awaited<ReturnType<typeof lockMediaForAttach>>>();
    for (const mediaId of sortedUniqueIds) {
      const locked = await lockMediaForAttach(tx, mediaId);
      lockedMap.set(mediaId, locked);
    }

    const assets = await tx.mediaAsset.findMany({
      where: { id: { in: sortedUniqueIds } },
      include: {
        accountAvatar: { select: { id: true } },
        profilePortrait: { select: { id: true } },
        attachments: {
          where: { postId: { not: null } },
          select: { id: true, postId: true },
        },
      },
    });
    const assetMap = new Map(assets.map((asset) => [asset.id, asset]));

    const sorted = [...indexed].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.originalIndex - b.originalIndex,
    );

    let videoCount = 0;
    const unboundClanAssetIds: string[] = [];

    const prepared = sorted.map((item) => {
      const locked = lockedMap.get(item.mediaId);
      const asset = assetMap.get(item.mediaId);
      if (
        !locked ||
        locked.status === MediaStatus.DELETED ||
        !asset ||
        asset.status === MediaStatus.DELETED
      ) {
        throw new NotFoundException(`Không tìm thấy tệp media đính kèm (${item.mediaId})`);
      }
      if (locked.uploaderId !== user.id) {
        throw new ForbiddenException('Bạn chỉ có thể đính kèm tệp media do chính mình tải lên');
      }
      if (locked.clanId && locked.clanId !== viewer.clanId) {
        throw new ForbiddenException('Không thể đính kèm tệp media thuộc dòng họ khác');
      }
      if (locked.status !== MediaStatus.READY) {
        throw new BadRequestException(
          'Tệp đính kèm chưa hoàn tất xác nhận tải lên (chưa ở trạng thái READY)',
        );
      }
      if (locked.kind !== MediaKind.IMAGE && locked.kind !== MediaKind.VIDEO) {
        throw new BadRequestException('Bài viết chỉ hỗ trợ đính kèm tệp ảnh hoặc video');
      }
      if (locked.kind === MediaKind.VIDEO) {
        videoCount++;
        if (videoCount > MAX_POST_VIDEOS) {
          throw new BadRequestException(`Mỗi bài viết chỉ hỗ trợ tối đa ${MAX_POST_VIDEOS} video`);
        }
      }
      if (asset.accountAvatar) {
        throw new ConflictException(
          'Tệp này đang được dùng làm ảnh đại diện tài khoản, vui lòng tải tệp riêng cho bài viết',
        );
      }
      if (asset.profilePortrait) {
        throw new ConflictException(
          'Tệp này đang được dùng làm ảnh chân dung hồ sơ, vui lòng tải tệp riêng cho bài viết',
        );
      }
      assertNotVoucher(locked);
      if (asset.attachments && asset.attachments.length > 0) {
        throw new ConflictException('Tệp media này đã được đính kèm vào một bài viết khác');
      }

      if (locked.clanId === null) {
        unboundClanAssetIds.push(asset.id);
      }

      return {
        mediaAssetId: asset.id,
        fileName: asset.fileName,
        mimeType: asset.mimeType,
        sizeBytes: asset.sizeBytes,
        storageKey: asset.storageKey,
        sortOrder: item.sortOrder,
        caption: item.caption,
      };
    });

    if (typeof tx.profileUpdateRequest?.count === 'function') {
      const pendingCounts = await Promise.all(
        sortedUniqueIds.map((mediaId) =>
          tx.profileUpdateRequest.count({
            where: pendingProfileRequestMediaWhere(mediaId),
          }),
        ),
      );
      if (pendingCounts.some((count) => count > 0)) {
        throw new ConflictException(
          'Tệp này đang nằm trong một đề nghị cập nhật hồ sơ chờ duyệt, vui lòng tải tệp riêng cho bài viết',
        );
      }
    }

    if (unboundClanAssetIds.length > 0 && typeof tx.mediaAsset.updateMany === 'function') {
      await tx.mediaAsset.updateMany({
        where: { id: { in: unboundClanAssetIds }, clanId: null },
        data: { clanId: viewer.clanId },
      });
    }

    return prepared;
  }

  private encodeHomeFeedCursor(row: { pinned: boolean; createdAt: Date; id: string }): string {
    const payload = JSON.stringify({
      p: row.pinned ? 1 : 0,
      t: row.createdAt.toISOString(),
      id: row.id,
    });
    return Buffer.from(payload, 'utf8').toString('base64url');
  }

  private decodeHomeFeedCursor(rawCursor: string): {
    pinned: boolean;
    createdAt: Date;
    id: string;
  } {
    const trimmed = rawCursor.trim();
    if (!trimmed) {
      throw new BadRequestException('Con trỏ phân trang không hợp lệ');
    }
    try {
      const json = Buffer.from(trimmed, 'base64url').toString('utf8');
      const parsed = JSON.parse(json) as { p?: unknown; t?: unknown; id?: unknown };
      if (
        (parsed.p !== 0 && parsed.p !== 1) ||
        typeof parsed.t !== 'string' ||
        typeof parsed.id !== 'string' ||
        !UUID_REGEX.test(parsed.id)
      ) {
        throw new Error('Invalid cursor shape');
      }
      const createdAt = new Date(parsed.t);
      if (Number.isNaN(createdAt.getTime())) {
        throw new Error('Invalid cursor date');
      }
      return {
        pinned: parsed.p === 1,
        createdAt,
        id: parsed.id,
      };
    } catch {
      throw new BadRequestException('Con trỏ phân trang không hợp lệ');
    }
  }

  private extractMentionProfileIds(
    content: string,
    explicitProfileIds?: readonly string[],
  ): string[] {
    const collected: string[] = [];
    const seen = new Set<string>();

    const addId = (raw: string) => {
      const trimmed = raw.trim();
      if (!UUID_REGEX.test(trimmed)) {
        throw new BadRequestException('Mỗi phần tử trong mentionedProfileIds phải là UUID hợp lệ');
      }
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        collected.push(trimmed);
      }
    };

    if (Array.isArray(explicitProfileIds)) {
      if (explicitProfileIds.length > MAX_MENTIONS_PER_CONTENT) {
        throw new BadRequestException(
          `Tối đa ${MAX_MENTIONS_PER_CONTENT} lượt nhắc tên mỗi nội dung`,
        );
      }
      for (const id of explicitProfileIds) {
        if (typeof id !== 'string') {
          throw new BadRequestException(
            'Mỗi phần tử trong mentionedProfileIds phải là UUID hợp lệ',
          );
        }
        addId(id);
      }
    }

    const tokenRegex = new RegExp(MENTION_TOKEN_REGEX.source, 'gi');
    let match: RegExpExecArray | null;
    while ((match = tokenRegex.exec(content)) !== null) {
      const tokenId = match[1];
      if (tokenId && !seen.has(tokenId) && collected.length < MAX_MENTIONS_PER_CONTENT) {
        seen.add(tokenId);
        collected.push(tokenId);
      }
    }

    return collected;
  }

  private canProfileAccountViewPostScope(
    profileBranchId: string | null,
    clanId: string,
    postBranchId: string | null,
    activeRoles: ReadonlyArray<{ type: RoleType; clanId: string; branchId: string | null }>,
  ): boolean {
    if (!postBranchId) {
      return true;
    }
    if (profileBranchId === postBranchId) {
      return true;
    }
    return activeRoles.some(
      (role) =>
        (role.type === RoleType.CLAN_HEAD && role.clanId === clanId) ||
        (role.type === RoleType.BRANCH_HEAD && role.branchId === postBranchId),
    );
  }

  private async resolveAllowedMentions(
    clanId: string,
    postBranchId: string | null,
    candidateProfileIds: readonly string[],
    db: DbClient = this.prisma,
  ): Promise<ResolvedMentionDto[]> {
    if (candidateProfileIds.length === 0) {
      return [];
    }

    const now = new Date();
    const profiles = await db.memberProfile.findMany({
      where: {
        id: { in: [...candidateProfileIds] },
        clanId,
        status: { not: MemberStatus.REMOVED },
      },
      select: {
        id: true,
        fullName: true,
        status: true,
        branchId: true,
        generation: true,
        accountId: true,
        account: {
          select: {
            id: true,
            status: true,
            roles: {
              where: {
                clanId,
                OR: [{ validTo: null }, { validTo: { gt: now } }],
              },
              select: { type: true, clanId: true, branchId: true },
            },
          },
        },
        accountProfileLink: {
          select: {
            accountId: true,
            account: {
              select: {
                id: true,
                status: true,
                roles: {
                  where: {
                    clanId,
                    OR: [{ validTo: null }, { validTo: { gt: now } }],
                  },
                  select: { type: true, clanId: true, branchId: true },
                },
              },
            },
          },
        },
      },
    });

    const byId = new Map(profiles.map((p) => [p.id, p]));
    const resolved: ResolvedMentionDto[] = [];
    const seenAccountIds = new Set<string>();

    for (const profileId of candidateProfileIds) {
      const profile = byId.get(profileId);
      if (!profile || profile.status === MemberStatus.REMOVED) {
        continue;
      }

      const linkedAccount = profile.account ?? profile.accountProfileLink?.account ?? null;
      if (!linkedAccount || linkedAccount.status !== AccountStatus.ACTIVE) {
        continue;
      }

      const activeRoles = linkedAccount.roles ?? [];
      if (
        !this.canProfileAccountViewPostScope(
          profile.branchId ?? null,
          clanId,
          postBranchId,
          activeRoles,
        )
      ) {
        continue;
      }

      if (seenAccountIds.has(linkedAccount.id)) {
        continue;
      }
      seenAccountIds.add(linkedAccount.id);

      resolved.push({
        profileId: profile.id,
        accountId: linkedAccount.id,
        fullName: profile.fullName,
        branchId: profile.branchId ?? null,
        generation: profile.generation ?? null,
      });
    }

    return resolved;
  }

  /**
   * B3-16: Khi đọc danh sách bài viết hoặc bình luận (`listPosts`, `listHomeFeed`, `listComments`),
   * tự động giải quyết token `@[Họ Tên](profileId)` trong `content` theo lô:
   * - Nếu hồ sơ đã chuyển sang `REMOVED` (BR-13): che token thành `@Khuyết danh` (xóa tên thật và UUID) và không trả trong `mentions`.
   * - Nếu hồ sơ còn hiệu lực: đồng bộ tên hiển thị mới nhất và trả danh sách `mentions` tương ứng.
   * - Không phát sinh truy vấn DB nào nếu không có item nào chứa token nhắc tên.
   */
  private async hydrateMentionsAndMaskContent<
    T extends { id: string; content: string; branchId?: string | null },
  >(
    items: readonly T[],
    clanId: string,
    fallbackBranchId: string | null = null,
  ): Promise<Map<string, { content: string; mentions: ResolvedMentionDto[] }>> {
    const result = new Map<string, { content: string; mentions: ResolvedMentionDto[] }>();
    const allProfileIds = new Set<string>();
    const itemProfileIds = new Map<string, string[]>();

    for (const item of items) {
      const tokenRegex = new RegExp(MENTION_TOKEN_REGEX.source, 'gi');
      const ids: string[] = [];
      const seen = new Set<string>();
      let match: RegExpExecArray | null;
      while ((match = tokenRegex.exec(item.content)) !== null) {
        const pid = match[1];
        if (pid && !seen.has(pid)) {
          seen.add(pid);
          ids.push(pid);
          allProfileIds.add(pid);
        }
      }
      if (ids.length > 0) {
        itemProfileIds.set(item.id, ids);
      }
    }

    if (allProfileIds.size === 0) {
      return result;
    }

    const now = new Date();
    const profiles = await this.prisma.memberProfile.findMany({
      where: {
        id: { in: Array.from(allProfileIds) },
        clanId,
      },
      select: {
        id: true,
        fullName: true,
        status: true,
        branchId: true,
        generation: true,
        accountId: true,
        account: {
          select: {
            id: true,
            status: true,
            roles: {
              where: {
                clanId,
                OR: [{ validTo: null }, { validTo: { gt: now } }],
              },
              select: { type: true, clanId: true, branchId: true },
            },
          },
        },
        accountProfileLink: {
          select: {
            accountId: true,
            account: {
              select: {
                id: true,
                status: true,
                roles: {
                  where: {
                    clanId,
                    OR: [{ validTo: null }, { validTo: { gt: now } }],
                  },
                  select: { type: true, clanId: true, branchId: true },
                },
              },
            },
          },
        },
      },
    });
    const profileMap = new Map(profiles.map((p) => [p.id, p]));

    for (const item of items) {
      const ids = itemProfileIds.get(item.id);
      if (!ids) continue;

      const postBranchId = item.branchId !== undefined ? item.branchId : fallbackBranchId;
      const mentions: ResolvedMentionDto[] = [];
      const seenAccounts = new Set<string>();

      const sanitizedContent = item.content.replace(
        new RegExp(MENTION_TOKEN_REGEX.source, 'gi'),
        (fullMatch, profileId: string) => {
          const profile = profileMap.get(profileId);
          if (!profile || profile.status === MemberStatus.REMOVED) {
            return `@${ANONYMOUS_AUTHOR_NAME}`;
          }
          const linkedAccount = profile.account ?? profile.accountProfileLink?.account ?? null;
          const activeRoles = linkedAccount?.roles ?? [];
          if (
            linkedAccount &&
            linkedAccount.status === AccountStatus.ACTIVE &&
            this.canProfileAccountViewPostScope(
              profile.branchId ?? null,
              clanId,
              postBranchId,
              activeRoles,
            ) &&
            !seenAccounts.has(linkedAccount.id)
          ) {
            seenAccounts.add(linkedAccount.id);
            mentions.push({
              profileId: profile.id,
              accountId: linkedAccount.id,
              fullName: profile.fullName,
              branchId: profile.branchId ?? null,
              generation: profile.generation ?? null,
            });
          }
          return `@[${profile.fullName}](${profile.id})`;
        },
      );

      result.set(item.id, { content: sanitizedContent, mentions });
    }

    return result;
  }

  /**
   * B3-16 + PR #59: Đẩy thông báo nhắc tên (`POST_MENTIONED`, `refType = POST`, `refId = postId`)
   * qua `NotificationService.notifyGroupedInTx` SAU KHI transaction nghiệp vụ chính đã commit.
   * - Tự động hưởng luồng realtime SSE và che nội dung khi bài bị ẩn/xóa (`MASKED_POST_NOTIFICATION_CONTENT`).
   * - Lỗi từ `NotificationService` chỉ ghi cảnh báo và tuyệt đối không làm hỏng giao dịch gốc.
   */
  private async dispatchMentionNotifications(
    actorAccountId: string,
    mentions: readonly ResolvedMentionDto[],
    params: { postId: string; groupKey: string },
  ): Promise<void> {
    if (!this.notifications || mentions.length === 0) {
      return;
    }

    const recipientIds = Array.from(
      new Set(
        mentions
          .map((m) => m.accountId)
          .filter((accountId) => accountId && accountId !== actorAccountId),
      ),
    );
    if (recipientIds.length === 0) {
      return;
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        const dedupeKeys = recipientIds.map((recipientId) =>
          buildGroupedNotificationDedupeKey(
            NOTIFICATION_TYPES.POST_MENTIONED,
            params.groupKey,
            recipientId,
          ),
        );
        if (typeof tx.$queryRaw === 'function') {
          await acquireNotificationGroupLocksInTx(tx, dedupeKeys);
        }
        for (const recipientId of recipientIds) {
          await this.notifications!.notifyGroupedInTx(tx, {
            type: NOTIFICATION_TYPES.POST_MENTIONED,
            recipientId,
            groupKey: params.groupKey,
            refType: NOTIFICATION_REF_TYPES.POST,
            refId: params.postId,
            content: buildFeedNotificationContent(NOTIFICATION_TYPES.POST_MENTIONED, 1),
          });
        }
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Không thể tạo thông báo nhắc tên (${NOTIFICATION_TYPES.POST_MENTIONED}, postId=${params.postId}): ${message}`,
      );
    }
  }

  /**
   * B3-15 + PR #59: Gửi thông báo gộp `POST_SHARED` cho tác giả bài viết gốc sau khi chia sẻ thành công.
   * Cô lập lỗi để không làm hỏng transaction tạo bài chia sẻ.
   */
  private async dispatchPostSharedNotification(params: {
    actorId: string;
    sharedPost: PostVisibilityTarget & { id: string; authorId: string };
  }): Promise<void> {
    if (
      !this.notifications ||
      !params.sharedPost.authorId ||
      params.sharedPost.authorId === params.actorId
    ) {
      return;
    }

    const recipientId = params.sharedPost.authorId;
    try {
      await this.prisma.$transaction(async (tx) => {
        const eligibleIds = await filterActivePostViewersInTx(tx, params.sharedPost, [recipientId]);
        if (!eligibleIds.has(recipientId)) {
          return;
        }
        const dedupeKey = buildGroupedNotificationDedupeKey(
          NOTIFICATION_TYPES.POST_SHARED,
          params.sharedPost.id,
          recipientId,
        );
        if (typeof tx.$queryRaw === 'function') {
          await acquireNotificationGroupLocksInTx(tx, [dedupeKey]);
        }
        const distinctRows = await tx.$queryRaw<Array<{ count: number }>>(Prisma.sql`
          SELECT COUNT(DISTINCT "authorId")::int AS "count"
          FROM "Post"
          WHERE "clanId" = ${params.sharedPost.clanId}
            AND "status" = ${ContentStatus.PUBLISHED}::"ContentStatus"
            AND "embedType" = ${PostEmbedType.SHARE}::"PostEmbedType"
            AND ("embedPayload"->>'targetPostId') = ${params.sharedPost.id}
            AND "authorId" <> ${recipientId}
        `);
        const actorCount = Math.max(1, Number(distinctRows?.[0]?.count ?? 1));
        await this.notifications!.notifyGroupedInTx(tx, {
          type: NOTIFICATION_TYPES.POST_SHARED,
          recipientId,
          groupKey: params.sharedPost.id,
          refType: NOTIFICATION_REF_TYPES.POST,
          refId: params.sharedPost.id,
          content: buildFeedNotificationContent(NOTIFICATION_TYPES.POST_SHARED, actorCount),
        });
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Không thể tạo thông báo chia sẻ (${NOTIFICATION_TYPES.POST_SHARED}, postId=${params.sharedPost.id}): ${message}`,
      );
    }
  }

  private resolveValidatedCategory(rawCategory?: string): PostCategoryDto {
    if (rawCategory === undefined || rawCategory.trim() === '') {
      return DEFAULT_POST_CATEGORY;
    }
    const normalized = normalizePostCategoryInput(rawCategory);
    if (
      typeof normalized !== 'string' ||
      !(POST_CATEGORIES as readonly string[]).includes(normalized)
    ) {
      throw new BadRequestException(
        'Chuyên mục không hợp lệ (chỉ chấp nhận: Báo hỷ, Tin buồn, Kỷ niệm gia đình, Khuyến học–Thành tích, Góc hoài niệm)',
      );
    }
    return normalized as PostCategoryDto;
  }

  private isPrismaUniqueError(err: unknown): boolean {
    return (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code?: string }).code === 'P2002'
    );
  }

  /**
   * UC-19 (B3-04, B3-13): Đăng bài mới lên bảng tin dòng họ hoặc chi kèm nhiều ảnh và nội dung nhúng.
   * - BR-07: Bài viết hợp lệ có trạng thái `PUBLISHED` ngay lập tức (không qua duyệt).
   * - Kiểm tra `MediaAsset` và tạo `Attachment` bên trong cùng transaction (kết hợp partial unique index ở DB -> 409).
   */
  async createPost(user: AuthUser, dto: CreatePostDto): Promise<PostViewDto> {
    const viewer = await this.resolveViewerContext(user);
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

    const category = this.resolveValidatedCategory(dto.category);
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

    const embedType = dto.embedType ?? PostEmbedType.NORMAL;
    const mentionCandidateIds = this.extractMentionProfileIds(content, dto.mentionedProfileIds);
    const resolvedMentions = await this.resolveAllowedMentions(
      viewer.clanId,
      targetBranchId,
      mentionCandidateIds,
    );

    const { post: created, sharedPostMeta } = await this.prisma.$transaction(async (tx) => {
      const { payload: normalizedEmbedPayload, sharedPostMeta: embeddedShareMeta } =
        await this.validateAndNormalizeEmbed(
          embedType,
          dto.embedPayload,
          viewer,
          targetBranchId,
          tx,
        );
      const preparedMedia = await this.validateAndPrepareMediaItems(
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
      } catch (err) {
        if (this.isPrismaUniqueError(err)) {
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
          status: ContentStatus.PUBLISHED,
        },
        tx,
      });

      return { post, sharedPostMeta: embeddedShareMeta };
    });

    await Promise.all([
      this.dispatchMentionNotifications(user.id, resolvedMentions, {
        postId: created.id,
        groupKey: created.id,
      }),
      sharedPostMeta
        ? this.dispatchPostSharedNotification({
            actorId: user.id,
            sharedPost: sharedPostMeta,
          })
        : Promise.resolve(),
    ]);

    const avatarCache = new Map<string, Promise<string | null>>();
    const avatarViewer = {
      user,
      clanId: viewer.clanId,
      isClanHead: viewer.isClanHead,
      viewerBranchId: viewer.profile?.branchId ?? null,
    };
    const [avatarUrl, hydratedEmbeds] = await Promise.all([
      this.resolveAuthorAvatarUrl(created.author, avatarViewer, avatarCache),
      this.hydrateEmbedPayloads([created], viewer, avatarCache, avatarViewer),
    ]);
    return this.mapPostView(
      created,
      undefined,
      avatarUrl,
      undefined,
      hydratedEmbeds.get(created.id) ?? null,
      0,
      resolvedMentions,
    );
  }

  private resolveStoredShareTargetType(raw: Record<string, unknown> | null): ShareTargetTypeDto {
    const declared = raw?.targetType;
    if (
      typeof declared === 'string' &&
      (SHARE_TARGET_TYPES as readonly string[]).includes(declared)
    ) {
      return declared as ShareTargetTypeDto;
    }
    if (this.readStoredUuid(raw, 'targetProfileId')) return 'PROFILE';
    if (this.readStoredUuid(raw, 'targetEventId')) return 'EVENT';
    if (this.readStoredUuid(raw, 'targetCampaignId')) return 'FUNDRAISING';
    return 'POST';
  }

  private async validateShareTargetInTx(
    targetType: ShareTargetTypeDto,
    targetId: string,
    viewer: { clanId: string; isClanHead: boolean; allowedBranchIds: string[] },
    targetBranchId: string | null,
    tx: Prisma.TransactionClient,
  ): Promise<{
    payload: Record<string, unknown>;
    sharedPostMeta?: PostVisibilityTarget & { id: string; authorId: string };
  }> {
    switch (targetType) {
      case 'POST': {
        const sharedPost = await tx.post.findUnique({
          where: { id: targetId },
          select: { id: true, clanId: true, branchId: true, status: true, authorId: true },
        });
        if (!sharedPost || sharedPost.clanId !== viewer.clanId) {
          throw new NotFoundException('Không tìm thấy bài viết gốc để chia sẻ');
        }
        this.assertCanViewPostScope(sharedPost, viewer);
        if (sharedPost.status !== ContentStatus.PUBLISHED) {
          throw new BadRequestException('Không thể chia sẻ bài viết đã bị ẩn hoặc đã xóa');
        }
        if (sharedPost.branchId && sharedPost.branchId !== targetBranchId) {
          throw new ForbiddenException(
            'Không thể chia sẻ bài viết nội bộ chi ra phạm vi Toàn họ hoặc sang chi khác',
          );
        }
        return {
          payload: { targetType: 'POST', targetPostId: targetId },
          sharedPostMeta: sharedPost,
        };
      }

      case 'PROFILE': {
        const profile = await tx.memberProfile.findUnique({
          where: { id: targetId },
          select: { id: true, clanId: true, status: true },
        });
        if (!profile || profile.clanId !== viewer.clanId) {
          throw new NotFoundException('Không tìm thấy hồ sơ thành viên trong dòng họ để chia sẻ');
        }
        if (profile.status === MemberStatus.REMOVED) {
          throw new BadRequestException('Không thể chia sẻ hồ sơ đã xóa mềm (Khuyết danh)');
        }
        return { payload: { targetType: 'PROFILE', targetProfileId: targetId } };
      }

      case 'EVENT': {
        const event = await tx.event.findUnique({
          where: { id: targetId },
          select: { id: true, clanId: true, branchId: true, cancelled: true },
        });
        if (!event || event.clanId !== viewer.clanId) {
          throw new NotFoundException('Không tìm thấy sự kiện trong dòng họ để chia sẻ');
        }
        if (
          event.branchId &&
          !viewer.isClanHead &&
          !viewer.allowedBranchIds.includes(event.branchId)
        ) {
          throw new ForbiddenException('Bạn không có quyền chia sẻ sự kiện của chi khác');
        }
        if (event.cancelled) {
          throw new BadRequestException('Không thể chia sẻ sự kiện đã bị hủy');
        }
        if (event.branchId && event.branchId !== targetBranchId) {
          throw new ForbiddenException(
            'Không thể chia sẻ sự kiện nội bộ chi ra phạm vi Toàn họ hoặc sang chi khác',
          );
        }
        return { payload: { targetType: 'EVENT', targetEventId: targetId } };
      }

      case 'FUNDRAISING': {
        const campaign = await tx.campaign.findUnique({
          where: { id: targetId },
          select: {
            id: true,
            closedAt: true,
            fund: { select: { id: true, clanId: true, branchId: true, scope: true } },
          },
        });
        if (!campaign || !campaign.fund || campaign.fund.clanId !== viewer.clanId) {
          throw new NotFoundException('Không tìm thấy đợt vận động quỹ trong dòng họ để chia sẻ');
        }
        const fundBranchId = campaign.fund.branchId ?? null;
        if (fundBranchId && !viewer.isClanHead && !viewer.allowedBranchIds.includes(fundBranchId)) {
          throw new ForbiddenException('Bạn không có quyền chia sẻ đợt vận động quỹ của chi khác');
        }
        if (campaign.closedAt) {
          throw new BadRequestException('Không thể chia sẻ đợt vận động quỹ đã đóng');
        }
        if (fundBranchId && fundBranchId !== targetBranchId) {
          throw new ForbiddenException(
            'Không thể chia sẻ đợt vận động quỹ nội bộ chi ra phạm vi Toàn họ hoặc sang chi khác',
          );
        }
        return { payload: { targetType: 'FUNDRAISING', targetCampaignId: targetId } };
      }

      default:
        throw new BadRequestException(
          'targetType chỉ chấp nhận POST, PROFILE, EVENT hoặc FUNDRAISING',
        );
    }
  }

  /**
   * B3-15: Chia sẻ bài viết hoặc đối tượng (`POST`, `PROFILE`, `EVENT`, `FUNDRAISING`) vào bảng tin kèm lời nhắn.
   * - Kiểm tra quyền người chia sẻ (`assertMember` + quyền xem đối tượng gốc).
   * - Tuyệt đối không cho nới rộng phạm vi xem của nội dung nội bộ chi ra Toàn họ hoặc sang chi khác (`403`).
   * - Ghi `AuditLog` trong cùng transaction và nạp lại dữ liệu hiển thị trực tiếp từ bản ghi gốc.
   */
  async shareContent(user: AuthUser, dto: ShareTargetDto): Promise<PostViewDto> {
    if (!(SHARE_TARGET_TYPES as readonly string[]).includes(dto.targetType)) {
      throw new BadRequestException(
        'targetType chỉ chấp nhận POST, PROFILE, EVENT hoặc FUNDRAISING',
      );
    }
    const targetId = dto.targetId?.trim() ?? '';
    if (!UUID_REGEX.test(targetId)) {
      throw new BadRequestException('targetId phải là UUID hợp lệ');
    }

    const viewer = await this.resolveViewerContext(user);
    const scope: PostScopeDto = dto.scope ?? 'TOAN_HO';
    if (scope === 'TOAN_HO' && dto.branchId !== undefined) {
      throw new BadRequestException(
        'Không được truyền branchId khi chia sẻ bài ở phạm vi Toàn họ (TOAN_HO)',
      );
    }

    let targetBranchId: string | null = null;
    if (scope === 'TRONG_CHI') {
      targetBranchId =
        dto.branchId ?? viewer.profile?.branchId ?? viewer.allowedBranchIds[0] ?? null;
      if (!targetBranchId) {
        throw new BadRequestException('Bạn chưa thuộc chi phái nào để chia sẻ phạm vi Trong chi');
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
        throw new ForbiddenException('Bạn không có quyền chia sẻ vào chi phái khác');
      }
    }

    const defaultMessageByTarget: Record<ShareTargetTypeDto, string> = {
      POST: 'Đã chia sẻ một bài viết',
      PROFILE: 'Đã chia sẻ hồ sơ thành viên',
      EVENT: 'Đã chia sẻ một sự kiện dòng họ',
      FUNDRAISING: 'Đã chia sẻ một đợt vận động quỹ',
    };
    const trimmedMessage = typeof dto.message === 'string' ? dto.message.trim() : '';
    if (trimmedMessage.length > 5000) {
      throw new BadRequestException('Lời nhắn chia sẻ tối đa 5000 ký tự');
    }
    const content =
      trimmedMessage.length > 0 ? trimmedMessage : defaultMessageByTarget[dto.targetType];

    const category = dto.category
      ? this.resolveValidatedCategory(dto.category)
      : dto.targetType === 'FUNDRAISING'
        ? 'KHUYEN_HOC_THANH_TICH'
        : DEFAULT_POST_CATEGORY;

    const mentionCandidateIds = this.extractMentionProfileIds(content, dto.mentionedProfileIds);
    const resolvedMentions = await this.resolveAllowedMentions(
      viewer.clanId,
      targetBranchId,
      mentionCandidateIds,
    );

    const { post: created, sharedPostMeta } = await this.prisma.$transaction(async (tx) => {
      const validated = await this.validateShareTargetInTx(
        dto.targetType,
        targetId,
        viewer,
        targetBranchId,
        tx,
      );

      const post = await tx.post.create({
        data: {
          clanId: viewer.clanId,
          branchId: targetBranchId,
          authorId: user.id,
          category,
          content,
          embedType: PostEmbedType.SHARE,
          embedPayload: validated.payload as Prisma.InputJsonValue,
          status: ContentStatus.PUBLISHED,
        },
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

      await this.audit.log({
        actorId: user.id,
        action: 'POST_SHARED',
        entityType: 'POST',
        entityId: post.id,
        after: {
          clanId: viewer.clanId,
          branchId: targetBranchId,
          scope,
          category,
          embedType: PostEmbedType.SHARE,
          targetType: dto.targetType,
          targetId,
          status: ContentStatus.PUBLISHED,
        },
        tx,
      });

      return { post, sharedPostMeta: validated.sharedPostMeta };
    });

    await Promise.all([
      this.dispatchMentionNotifications(user.id, resolvedMentions, {
        postId: created.id,
        groupKey: created.id,
      }),
      sharedPostMeta
        ? this.dispatchPostSharedNotification({
            actorId: user.id,
            sharedPost: sharedPostMeta,
          })
        : Promise.resolve(),
    ]);

    const avatarCache = new Map<string, Promise<string | null>>();
    const avatarViewer = {
      user,
      clanId: viewer.clanId,
      isClanHead: viewer.isClanHead,
      viewerBranchId: viewer.profile?.branchId ?? null,
    };
    const [avatarUrl, hydratedEmbeds] = await Promise.all([
      this.resolveAuthorAvatarUrl(created.author, avatarViewer, avatarCache),
      this.hydrateEmbedPayloads([created], viewer, avatarCache, avatarViewer),
    ]);
    return this.mapPostView(
      created,
      undefined,
      avatarUrl,
      undefined,
      hydratedEmbeds.get(created.id) ?? null,
      0,
      resolvedMentions,
    );
  }

  /**
   * UC-20 (B3-04, B3-13): Xem bảng tin phân trang con trỏ (`{ items, nextCursor }`).
   * - Chỉ lấy bài `PUBLISHED` (loại `HIDDEN`, `DELETED`).
   * - Thành viên chỉ thấy bài `TOAN_HO` của dòng họ mình và bài `TRONG_CHI` thuộc chi của mình;
   *   Trưởng họ thấy bài của tất cả các chi trong dòng họ.
   * - Tổng hợp cảm xúc bằng `reaction.groupBy`, ký URL ảnh đính kèm & avatar có cache + chống lỗi đơn lẻ.
   */
  async listPosts(user: AuthUser, query: ListPostsQueryDto): Promise<PaginatedResult<PostViewDto>> {
    const viewer = await this.resolveViewerContext(user);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const normalizedCategory = query.category?.trim()
      ? this.resolveValidatedCategory(query.category)
      : undefined;

    const where: Prisma.PostWhereInput = {
      clanId: viewer.clanId,
      status: ContentStatus.PUBLISHED,
      ...(normalizedCategory ? { category: normalizedCategory } : {}),
    };

    if (query.scope === 'TOAN_HO') {
      where.branchId = null;
    } else if (query.scope === 'TRONG_CHI') {
      if (viewer.isClanHead) {
        where.branchId = { not: null };
      } else if (viewer.allowedBranchIds.length > 0) {
        where.branchId = { in: viewer.allowedBranchIds };
      } else {
        return { items: [], nextCursor: null };
      }
    } else if (!viewer.isClanHead) {
      Object.assign(where, buildVisiblePostsBranchFilter(viewer));
    }

    const rows = await this.prisma.post.findMany({
      where,
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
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
    const nextCursor = hasMore ? (sliced[sliced.length - 1]?.id ?? null) : null;
    const [reactionSummaries, shareCounts] = await Promise.all([
      this.aggregateReactionsForPosts(
        sliced.map((row) => row.id),
        user.id,
      ),
      this.aggregateShareCountsForPosts(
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
      this.hydrateEmbedPayloads(sliced, viewer, avatarCache, avatarViewer),
      this.hydrateMentionsAndMaskContent(sliced, viewer.clanId),
    ]);

    const items = await Promise.all(
      sliced.map(async (row) => {
        const avatarUrl = await this.resolveAuthorAvatarUrl(row.author, avatarViewer, avatarCache);
        const mentionData = mentionHydration.get(row.id);
        return this.mapPostView(
          mentionData ? { ...row, content: mentionData.content } : row,
          reactionSummaries.get(row.id),
          avatarUrl,
          mediaUrlCache,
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
   * dùng keyset cursor mã hóa `(pinned, createdAt, id)` để không lặp/mất bài giữa các trang ngay cả khi bài tại cursor bị ẩn/xóa/bỏ ghim.
   */
  async listHomeFeed(
    user: AuthUser,
    query: ListHomeFeedQueryDto = {},
  ): Promise<PaginatedResult<PostViewDto>> {
    const viewer = await this.resolveViewerContext(user);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const normalizedCategory = query.category?.trim()
      ? this.resolveValidatedCategory(query.category)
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
      const decoded = this.decodeHomeFeedCursor(query.cursor);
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
            { pinned: false },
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
    const nextCursor = hasMore && lastRow ? this.encodeHomeFeedCursor(lastRow) : null;

    const [reactionSummaries, shareCounts] = await Promise.all([
      this.aggregateReactionsForPosts(
        sliced.map((row) => row.id),
        user.id,
      ),
      this.aggregateShareCountsForPosts(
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
      this.hydrateEmbedPayloads(sliced, viewer, avatarCache, avatarViewer),
      this.hydrateMentionsAndMaskContent(sliced, viewer.clanId),
    ]);

    const items = await Promise.all(
      sliced.map(async (row) => {
        const avatarUrl = await this.resolveAuthorAvatarUrl(row.author, avatarViewer, avatarCache);
        const mentionData = mentionHydration.get(row.id);
        return this.mapPostView(
          mentionData ? { ...row, content: mentionData.content } : row,
          reactionSummaries.get(row.id),
          avatarUrl,
          mediaUrlCache,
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
  async listMentionCandidates(
    user: AuthUser,
    query: MentionCandidatesQueryDto = {},
  ): Promise<MentionCandidateDto[]> {
    const viewer = await this.resolveViewerContext(user);
    const limit = Math.min(Math.max(query.limit ?? 10, 1), 20);
    let targetBranchId: string | null = null;

    if (query.postId) {
      const post = await this.assertPostInteractable(query.postId, viewer);
      targetBranchId = post.branchId;
    } else {
      if (query.scope === 'TOAN_HO' && query.branchId !== undefined) {
        throw new BadRequestException(
          'Không được truyền branchId khi tìm ứng viên nhắc tên phạm vi Toàn họ (TOAN_HO)',
        );
      }
      if (query.branchId) {
        const branch = await this.prisma.branch.findUnique({
          where: { id: query.branchId },
          select: { id: true, clanId: true },
        });
        if (!branch || branch.clanId !== viewer.clanId) {
          throw new NotFoundException('Không tìm thấy chi phái trong dòng họ');
        }
        if (!viewer.isClanHead && !viewer.allowedBranchIds.includes(query.branchId)) {
          throw new ForbiddenException('Bạn không có quyền truy vấn thành viên thuộc chi khác');
        }
        targetBranchId = query.branchId;
      } else if (query.scope === 'TRONG_CHI') {
        targetBranchId = viewer.profile?.branchId ?? viewer.allowedBranchIds[0] ?? null;
        if (!targetBranchId) {
          return [];
        }
      }
    }

    const search = query.q?.trim();
    const now = new Date();
    const activeRoleFilterForBranch = (
      branchId: string,
    ): Prisma.RoleAssignmentListRelationFilter => ({
      some: {
        clanId: viewer.clanId,
        OR: [{ type: RoleType.CLAN_HEAD }, { type: RoleType.BRANCH_HEAD, branchId }],
        AND: [{ OR: [{ validTo: null }, { validTo: { gt: now } }] }],
      },
    });
    const whereClauses: Prisma.MemberProfileWhereInput[] = [
      {
        clanId: viewer.clanId,
        status: MemberStatus.ALIVE,
        ...(search ? { fullName: { contains: search, mode: 'insensitive' } } : {}),
      },
      {
        OR: [
          { account: { status: AccountStatus.ACTIVE } },
          { accountProfileLink: { account: { status: AccountStatus.ACTIVE } } },
        ],
      },
    ];
    if (targetBranchId) {
      whereClauses.push({
        OR: [
          { branchId: targetBranchId },
          { account: { roles: activeRoleFilterForBranch(targetBranchId) } },
          { accountProfileLink: { account: { roles: activeRoleFilterForBranch(targetBranchId) } } },
        ],
      });
    }

    const profiles = await this.prisma.memberProfile.findMany({
      where: { AND: whereClauses },
      orderBy: [{ fullName: 'asc' }, { generation: 'asc' }, { id: 'asc' }],
      take: Math.min(limit * 3, 60),
      select: {
        id: true,
        fullName: true,
        status: true,
        generation: true,
        branchId: true,
        branch: { select: { name: true } },
        portraitMedia: { select: SAFE_MEDIA_SELECT },
        privacy: { select: { avatarScope: true } },
        accountId: true,
        account: {
          select: {
            id: true,
            status: true,
            displayName: true,
            avatarMedia: { select: SAFE_MEDIA_SELECT },
            roles: {
              where: {
                clanId: viewer.clanId,
                OR: [{ validTo: null }, { validTo: { gt: now } }],
              },
              select: { type: true, clanId: true, branchId: true },
            },
          },
        },
        accountProfileLink: {
          select: {
            accountId: true,
            account: {
              select: {
                id: true,
                status: true,
                displayName: true,
                avatarMedia: { select: SAFE_MEDIA_SELECT },
                roles: {
                  where: {
                    clanId: viewer.clanId,
                    OR: [{ validTo: null }, { validTo: { gt: now } }],
                  },
                  select: { type: true, clanId: true, branchId: true },
                },
              },
            },
          },
        },
      },
    });

    const avatarCache = new Map<string, Promise<string | null>>();
    const avatarViewer = {
      user,
      clanId: viewer.clanId,
      isClanHead: viewer.isClanHead,
      viewerBranchId: viewer.profile?.branchId ?? null,
    };

    const candidates: MentionCandidateDto[] = [];
    const seenAccounts = new Set<string>();

    for (const profile of profiles) {
      if (candidates.length >= limit) break;
      const linkedAccount = profile.account ?? profile.accountProfileLink?.account ?? null;
      if (!linkedAccount || linkedAccount.status !== AccountStatus.ACTIVE) continue;
      if (linkedAccount.id === user.id || seenAccounts.has(linkedAccount.id)) continue;

      const activeRoles = linkedAccount.roles ?? [];
      if (
        !this.canProfileAccountViewPostScope(
          profile.branchId ?? null,
          viewer.clanId,
          targetBranchId,
          activeRoles,
        )
      ) {
        continue;
      }

      seenAccounts.add(linkedAccount.id);
      const avatarUrl = await this.resolveAuthorAvatarUrl(
        {
          id: linkedAccount.id,
          displayName: linkedAccount.displayName,
          avatarMedia: linkedAccount.avatarMedia,
          profile: {
            id: profile.id,
            accountId: linkedAccount.id,
            fullName: profile.fullName,
            status: profile.status,
            branchId: profile.branchId,
            generation: profile.generation,
            portraitMedia: profile.portraitMedia,
            privacy: profile.privacy,
          },
        },
        avatarViewer,
        avatarCache,
      );

      candidates.push({
        profileId: profile.id,
        accountId: linkedAccount.id,
        fullName: profile.fullName,
        generation: profile.generation ?? null,
        branchId: profile.branchId ?? null,
        branchName: profile.branch?.name ?? null,
        avatarUrl,
      });
    }

    return candidates;
  }

  /**
   * UC-19 mở rộng (B3-13): Lấy danh sách ảnh đính kèm theo bài viết đã sắp xếp theo `sortOrder`.
   * Chỉ trả tệp ảnh `READY` (`MediaKind.IMAGE`) để đồng bộ với `listAlbum`; chặn bài chi khác (403) và bài ẩn/xóa (400).
   */
  async listPostMedia(user: AuthUser, postId: string): Promise<PostMediaItemDto[]> {
    const viewer = await this.resolveViewerContext(user);
    await this.assertPostInteractable(postId, viewer);

    const attachments = await this.prisma.attachment.findMany({
      where: {
        postId,
        mediaAsset: {
          status: MediaStatus.READY,
          kind: { in: [MediaKind.IMAGE, MediaKind.VIDEO] },
        },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      include: {
        mediaAsset: { select: POST_ATTACHMENT_MEDIA_SELECT },
      },
    });

    const mediaUrlCache = new Map<string, Promise<MediaAssetUrls | null>>();
    return this.mapPostMediaList(attachments, mediaUrlCache);
  }

  /**
   * UC-19 mở rộng (B3-13): Lấy album ảnh dòng họ / chi phân trang con trỏ (`{ items, nextCursor }`).
   * - Chỉ lấy ảnh READY thuộc các bài PUBLISHED trong phạm vi quyền của người xem.
   * - Chặn rò rỉ ảnh từ bài `HIDDEN` (`DA_AN`), `DELETED` (`DA_XOA`) hoặc bài `TRONG_CHI` của chi khác.
   */
  async listAlbum(user: AuthUser, query: ListAlbumQueryDto): Promise<PaginatedAlbumResponseDto> {
    const viewer = await this.resolveViewerContext(user);
    const limit = Math.min(Math.max(query.limit ?? 24, 1), 50);
    const scope = query.scope ?? 'ALL';

    if (scope === 'TOAN_HO' && query.branchId !== undefined) {
      throw new BadRequestException(
        'Không được truyền branchId khi lọc album ở phạm vi Toàn họ (TOAN_HO)',
      );
    }

    const normalizedCategory = query.category?.trim()
      ? this.resolveValidatedCategory(query.category)
      : undefined;

    const postWhere: Prisma.PostWhereInput = {
      clanId: viewer.clanId,
      status: ContentStatus.PUBLISHED,
      ...(normalizedCategory ? { category: normalizedCategory } : {}),
    };

    if (query.branchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: query.branchId },
        select: { id: true, clanId: true },
      });
      if (!branch || branch.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy chi phái trong dòng họ');
      }
      if (!viewer.isClanHead && !viewer.allowedBranchIds.includes(query.branchId)) {
        throw new ForbiddenException('Bạn không có quyền xem album ảnh của chi khác');
      }
      postWhere.branchId = query.branchId;
    } else if (scope === 'TOAN_HO') {
      postWhere.branchId = null;
    } else if (scope === 'TRONG_CHI') {
      if (viewer.isClanHead) {
        postWhere.branchId = { not: null };
      } else if (viewer.allowedBranchIds.length > 0) {
        postWhere.branchId = { in: viewer.allowedBranchIds };
      } else {
        return { items: [], nextCursor: null };
      }
    } else if (!viewer.isClanHead) {
      Object.assign(postWhere, buildVisiblePostsBranchFilter(viewer));
    }

    const rows = await this.prisma.attachment.findMany({
      where: {
        postId: { not: null },
        mediaAsset: {
          status: MediaStatus.READY,
          kind: MediaKind.IMAGE,
        },
        post: postWhere,
      },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { sortOrder: 'asc' }, { id: 'desc' }],
      include: {
        mediaAsset: { select: POST_ATTACHMENT_MEDIA_SELECT },
        post: {
          select: {
            id: true,
            clanId: true,
            branchId: true,
            category: true,
            authorId: true,
            createdAt: true,
            branch: { select: { name: true } },
            author: { select: SAFE_AUTHOR_SELECT },
          },
        },
      },
    });

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? (sliced[sliced.length - 1]?.id ?? null) : null;

    const avatarCache = new Map<string, Promise<string | null>>();
    const mediaUrlCache = new Map<string, Promise<MediaAssetUrls | null>>();
    const avatarViewer = {
      user,
      clanId: viewer.clanId,
      isClanHead: viewer.isClanHead,
      viewerBranchId: viewer.profile?.branchId ?? null,
    };

    const items = (
      await Promise.all(
        sliced.map(async (row): Promise<AlbumMediaItemDto | null> => {
          if (!row.post) return null;
          const [mediaItem, avatarUrl] = await Promise.all([
            this.mapPostMediaItem(row, mediaUrlCache),
            this.resolveAuthorAvatarUrl(row.post.author, avatarViewer, avatarCache),
          ]);
          if (!mediaItem) return null;
          return {
            ...mediaItem,
            postId: row.post.id,
            postScope: row.post.branchId ? 'TRONG_CHI' : 'TOAN_HO',
            branchId: row.post.branchId,
            branchName: row.post.branch?.name ?? null,
            category: row.post.category,
            categoryLabel: resolveCategoryLabel(row.post.category),
            postCreatedAt: row.post.createdAt.toISOString(),
            author: this.mapSafeAuthor(row.post.authorId, row.post.author, avatarUrl),
          };
        }),
      )
    ).filter((item): item is AlbumMediaItemDto => item !== null);

    return { items, nextCursor };
  }

  /**
   * UC-21 mở rộng (B3-14): Lấy danh sách bình luận gốc hoặc nhánh trả lời theo phân trang con trỏ (`{ items, nextCursor }`).
   * - Giữ lại khung ẩn nội dung (và ẩn `authorId`/`authorAvatarUrl`) cho bình luận đã xóa mềm nếu vẫn còn trả lời con đang hiển thị.
   * - Đếm `replyCount` và tổng hợp cảm xúc bình luận bằng `commentReaction.groupBy`.
   * - Hạn chế đã biết của Prisma `{ id }` cursor: nếu bình luận tại vị trí `cursor` vừa bị xóa mềm và không còn
   *   trả lời con nào, trang kế tiếp có thể kết thúc sớm (hướng nâng cấp dài hạn: keyset cursor `(createdAt, id)`).
   */
  async listComments(
    user: AuthUser,
    postId: string,
    query: ListCommentsQueryDto = {},
  ): Promise<PaginatedCommentsResponseDto> {
    const viewer = await this.resolveViewerContext(user);
    const post = await this.assertPostInteractable(postId, viewer);

    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const parentCommentId = query.parentCommentId ?? null;

    if (parentCommentId) {
      const parent = await this.prisma.comment.findUnique({
        where: { id: parentCommentId },
        select: { id: true, postId: true },
      });
      if (!parent || parent.postId !== postId) {
        throw new NotFoundException('Không tìm thấy bình luận cha trong bài viết');
      }
    }

    const visibleFilter = this.buildVisibleCommentFilter();

    const rows = await this.prisma.comment.findMany({
      where: {
        postId,
        parentCommentId,
        AND: [visibleFilter],
      },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: {
        author: { select: SAFE_AUTHOR_SELECT },
        _count: {
          select: {
            replies: { where: visibleFilter },
          },
        },
      },
    });

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? (sliced[sliced.length - 1]?.id ?? null) : null;

    const publishedRows = sliced.filter(
      (row) => (row.status ?? ContentStatus.PUBLISHED) === ContentStatus.PUBLISHED,
    );
    const publishedIds = publishedRows.map((row) => row.id);
    const [reactionSummaries, mentionHydration] = await Promise.all([
      this.aggregateReactionsForComments(publishedIds, user.id),
      this.hydrateMentionsAndMaskContent(publishedRows, viewer.clanId, post.branchId),
    ]);

    const avatarCache = new Map<string, Promise<string | null>>();
    const avatarViewer = {
      user,
      clanId: viewer.clanId,
      isClanHead: viewer.isClanHead,
      viewerBranchId: viewer.profile?.branchId ?? null,
    };
    const items = await Promise.all(
      sliced.map(async (row) => {
        const isPublished = (row.status ?? ContentStatus.PUBLISHED) === ContentStatus.PUBLISHED;
        const avatarUrl = isPublished
          ? await this.resolveAuthorAvatarUrl(row.author, avatarViewer, avatarCache)
          : null;
        const mentionData = isPublished ? mentionHydration.get(row.id) : undefined;
        return this.mapCommentView(
          mentionData ? { ...row, content: mentionData.content } : row,
          reactionSummaries.get(row.id),
          avatarUrl,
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
   * UC-21 mở rộng (B3-14): Lấy danh sách trả lời theo nhánh của một bình luận cha (phân trang cursor).
   */
  async listCommentReplies(
    user: AuthUser,
    postId: string,
    commentId: string,
    query: ListCommentRepliesQueryDto = {},
  ): Promise<PaginatedCommentsResponseDto> {
    return this.listComments(user, postId, {
      ...query,
      parentCommentId: commentId,
    });
  }

  /**
   * UC-21 mở rộng (B3-14): Thêm bình luận hoặc trả lời lồng nhau (có giới hạn độ sâu `MAX_COMMENT_DEPTH = 2`).
   * - Kiểm tra lại bài viết `PUBLISHED` và bình luận cha `PUBLISHED` ngay trong transaction.
   * - Ghi `AuditService.log(...)` trong cùng transaction.
   */
  async createComment(
    user: AuthUser,
    postId: string,
    dto: CreateCommentDto,
  ): Promise<CommentViewDto> {
    const viewer = await this.resolveViewerContext(user);
    const content = dto.content?.trim() ?? '';
    if (!content) {
      throw new BadRequestException('Nội dung bình luận không được để trống');
    }

    const parentCommentId = dto.parentCommentId ?? null;
    const mentionCandidateIds = this.extractMentionProfileIds(content, dto.mentionedProfileIds);

    const { comment: created, resolvedMentions } = await this.prisma.$transaction(async (tx) => {
      const post = await this.assertPostInteractable(postId, viewer, tx);
      let depth = 0;
      let parentComment: { id: string; authorId: string } | null = null;

      if (parentCommentId) {
        const parent = await tx.comment.findUnique({
          where: { id: parentCommentId },
          select: { id: true, postId: true, authorId: true, depth: true, status: true },
        });
        if (!parent || parent.postId !== postId) {
          throw new NotFoundException('Không tìm thấy bình luận cha trong bài viết');
        }
        if (parent.status !== ContentStatus.PUBLISHED) {
          throw new BadRequestException(
            'Bình luận cha đã bị ẩn hoặc đã xóa, không thể gửi trả lời',
          );
        }
        if (parent.depth >= MAX_COMMENT_DEPTH) {
          throw new BadRequestException(
            `Bình luận trả lời chỉ hỗ trợ tối đa ${MAX_COMMENT_DEPTH} cấp lồng nhau`,
          );
        }
        depth = parent.depth + 1;
        parentComment = { id: parent.id, authorId: parent.authorId };
      }

      // Giải quyết danh sách nhắc tên ngay TRONG transaction (trước khi tạo bình luận) để nếu DB lỗi
      // thì toàn bộ transaction rollback, không bao giờ để sót bình luận đã lưu nhưng API báo lỗi.
      const resolvedInTx = await this.resolveAllowedMentions(
        viewer.clanId,
        post.branchId,
        mentionCandidateIds,
        tx,
      );

      const comment = await tx.comment.create({
        data: {
          postId,
          authorId: user.id,
          parentCommentId,
          depth,
          content,
          status: ContentStatus.PUBLISHED,
        },
        include: {
          author: { select: SAFE_AUTHOR_SELECT },
          _count: { select: { replies: true } },
        },
      });

      await this.audit.log({
        actorId: user.id,
        action: 'COMMENT_CREATED',
        entityType: 'COMMENT',
        entityId: comment.id,
        after: {
          clanId: viewer.clanId,
          branchId: post.branchId,
          postId,
          parentCommentId,
          depth,
          status: ContentStatus.PUBLISHED,
        },
        tx,
      });

      await this.notifyCommentCreatedInTx(tx, {
        actorId: user.id,
        post,
        parentComment,
      });

      return { comment, resolvedMentions: resolvedInTx };
    });

    await this.dispatchMentionNotifications(user.id, resolvedMentions, {
      postId,
      groupKey: created.id,
    });

    const avatarUrl = await this.resolveAuthorAvatarUrl(created.author, {
      user,
      clanId: viewer.clanId,
      isClanHead: viewer.isClanHead,
      viewerBranchId: viewer.profile?.branchId ?? null,
    });
    return this.mapCommentView(created, undefined, avatarUrl, resolvedMentions);
  }

  /**
   * UC-21 mở rộng (B3-14): Xóa mềm bình luận (chuyển sang `DELETED`, giữ nguyên cấu trúc cây nhánh con)
   * và ghi `AuditService.log(...)`.
   */
  async softDeleteComment(
    user: AuthUser,
    postId: string,
    commentId: string,
  ): Promise<DeleteCommentResultDto> {
    const viewer = await this.resolveViewerContext(user);
    const visibleFilter = this.buildVisibleCommentFilter();

    return this.prisma.$transaction(async (tx) => {
      const post = await this.assertPostInteractable(postId, viewer, tx);

      const existing = await tx.comment.findUnique({
        where: { id: commentId },
        select: {
          id: true,
          postId: true,
          authorId: true,
          parentCommentId: true,
          status: true,
          _count: {
            select: {
              replies: { where: visibleFilter },
            },
          },
        },
      });

      if (!existing || existing.postId !== postId) {
        throw new NotFoundException('Không tìm thấy bình luận trong bài viết');
      }

      const canDelete =
        existing.authorId === user.id ||
        viewer.isClanHead ||
        (post.branchId !== null && this.policy.isBranchHead(user, post.branchId));

      if (!canDelete) {
        throw new ForbiddenException('Bạn không có quyền xóa bình luận này');
      }

      if (existing.status === ContentStatus.DELETED) {
        throw new BadRequestException('Bình luận này đã bị xóa trước đó');
      }

      await tx.comment.update({
        where: { id: commentId },
        data: { status: ContentStatus.DELETED },
      });

      await this.audit.log({
        actorId: user.id,
        action: 'COMMENT_DELETED',
        entityType: 'COMMENT',
        entityId: commentId,
        before: {
          status: existing.status,
          parentCommentId: existing.parentCommentId,
        },
        after: {
          clanId: viewer.clanId,
          branchId: post.branchId,
          postId,
          parentCommentId: existing.parentCommentId,
          status: ContentStatus.DELETED,
        },
        tx,
      });

      const replyCount = existing._count?.replies ?? 0;
      return {
        id: commentId,
        postId,
        status: ContentStatus.DELETED,
        preservedChildren: replyCount > 0,
        replyCount,
      };
    });
  }

  /**
   * UC-21 mở rộng (B3-14): Thả / đổi / gỡ cảm xúc trên bình luận (toggle chính xác khi bấm lặp).
   * Kiểm tra `REACTION_KINDS`, chặn nếu bài viết hoặc bình luận đã ẩn/xóa; ghi `AuditService.log(...)` khi có thay đổi.
   */
  async putCommentReaction(
    user: AuthUser,
    postId: string,
    commentId: string,
    dto: PutReactionDto,
  ): Promise<CommentReactionResultDto> {
    const desiredKind = dto.kind ?? null;
    this.assertValidReactionKind(desiredKind);

    const viewer = await this.resolveViewerContext(user);

    return this.prisma.$transaction(async (tx) => {
      const post = await this.assertPostInteractable(postId, viewer, tx);

      const comment = await tx.comment.findUnique({
        where: { id: commentId },
        select: { id: true, postId: true, authorId: true, status: true },
      });
      if (!comment || comment.postId !== postId) {
        throw new NotFoundException('Không tìm thấy bình luận trong bài viết');
      }
      if (comment.status !== ContentStatus.PUBLISHED) {
        throw new BadRequestException('Bình luận đã bị ẩn hoặc đã xóa, không thể thả cảm xúc');
      }

      const existing = await tx.commentReaction.findUnique({
        where: { commentId_accountId: { commentId, accountId: user.id } },
      });

      let nextReaction: ReactionKindDto | null = (existing?.kind as ReactionKindDto) ?? null;
      let changed = false;
      let isNew = false;

      if (!desiredKind && !existing) {
        nextReaction = null;
      } else if (!desiredKind || (existing && existing.kind === desiredKind)) {
        const deleted = await tx.commentReaction.deleteMany({
          where: { commentId, accountId: user.id },
        });
        nextReaction = null;
        changed = deleted.count > 0;
      } else {
        // Bấm đúp gửi hai yêu cầu cùng lúc: chỉ yêu cầu thật sự thêm được dòng mới báo cho tác giả
        const inserted = await tx.commentReaction.createMany({
          data: [{ commentId, accountId: user.id, kind: desiredKind }],
          skipDuplicates: true,
        });
        isNew = inserted.count > 0;
        if (!isNew) {
          const updated = await tx.commentReaction.updateMany({
            where: { commentId, accountId: user.id, kind: { not: desiredKind } },
            data: { kind: desiredKind },
          });
          changed = updated.count > 0;
        } else {
          changed = true;
        }
        nextReaction = desiredKind;
      }

      if (changed) {
        await this.audit.log({
          actorId: user.id,
          action: 'COMMENT_REACTION_UPDATED',
          entityType: 'COMMENT',
          entityId: commentId,
          before: { kind: existing?.kind ?? null },
          after: {
            clanId: viewer.clanId,
            branchId: post.branchId,
            postId,
            commentId,
            kind: nextReaction,
          },
          tx,
        });

        if (isNew) {
          await this.notifyCommentReactedInTx(tx, {
            actorId: user.id,
            post,
            comment,
          });
        }
      }

      const grouped = await tx.commentReaction.groupBy({
        by: ['kind'],
        where: { commentId },
        _count: { _all: true },
      });

      const reactionCounts: Record<string, number> = {};
      let reactionCount = 0;
      for (const row of grouped) {
        const count = row._count._all;
        reactionCounts[row.kind] = count;
        reactionCount += count;
      }

      return {
        postId,
        commentId,
        myReaction: nextReaction,
        reactionCount,
        reactionCounts,
      };
    });
  }

  /**
   * UC-21 (B3-05): Thả / đổi / gỡ cảm xúc trên bài viết (mỗi tài khoản tối đa 1 cảm xúc cho mỗi bài).
   * Kiểm tra `REACTION_KINDS`, chạy trong transaction, đếm bằng `groupBy` và ghi `AuditService.log(...)` khi có thay đổi.
   */
  async putReaction(
    user: AuthUser,
    postId: string,
    dto: PutReactionDto,
  ): Promise<ReactionResultDto> {
    const desiredKind = dto.kind ?? null;
    this.assertValidReactionKind(desiredKind);

    const viewer = await this.resolveViewerContext(user);

    return this.prisma.$transaction(async (tx) => {
      const post = await this.assertPostInteractable(postId, viewer, tx);

      const existing = await tx.reaction.findUnique({
        where: { postId_accountId: { postId, accountId: user.id } },
      });

      let nextReaction: ReactionKindDto | null = (existing?.kind as ReactionKindDto) ?? null;
      let changed = false;
      let isNew = false;

      if (!desiredKind && !existing) {
        nextReaction = null;
      } else if (!desiredKind || (existing && existing.kind === desiredKind)) {
        const deleted = await tx.reaction.deleteMany({
          where: { postId, accountId: user.id },
        });
        nextReaction = null;
        changed = deleted.count > 0;
      } else {
        // Bấm đúp gửi hai yêu cầu cùng lúc: chỉ yêu cầu thật sự thêm được dòng mới báo cho tác giả
        const inserted = await tx.reaction.createMany({
          data: [{ postId, accountId: user.id, kind: desiredKind }],
          skipDuplicates: true,
        });
        isNew = inserted.count > 0;
        if (!isNew) {
          const updated = await tx.reaction.updateMany({
            where: { postId, accountId: user.id, kind: { not: desiredKind } },
            data: { kind: desiredKind },
          });
          changed = updated.count > 0;
        } else {
          changed = true;
        }
        nextReaction = desiredKind;
      }

      if (changed) {
        await this.audit.log({
          actorId: user.id,
          action: 'POST_REACTION_UPDATED',
          entityType: 'POST',
          entityId: postId,
          before: { kind: existing?.kind ?? null },
          after: {
            clanId: viewer.clanId,
            branchId: post.branchId,
            postId,
            kind: nextReaction,
          },
          tx,
        });

        if (isNew) {
          await this.notifyPostReactedInTx(tx, {
            actorId: user.id,
            post,
          });
        }
      }

      const grouped = await tx.reaction.groupBy({
        by: ['kind'],
        where: { postId },
        _count: { _all: true },
      });

      const reactionCounts: Record<string, number> = {};
      let reactionCount = 0;
      for (const row of grouped) {
        const count = row._count._all;
        reactionCounts[row.kind] = count;
        reactionCount += count;
      }

      return {
        postId,
        myReaction: nextReaction,
        reactionCount,
        reactionCounts,
      };
    });
  }

  /**
   * Thông báo gộp khi bình luận / trả lời bài viết (B1-20 / UC-27 mở rộng):
   * - Bình luận gốc: báo tác giả bài (`POST_COMMENTED`).
   * - Trả lời: báo tác giả bình luận cha (`COMMENT_REPLIED`, ưu tiên nếu trùng tác giả bài)
   *   và tác giả bài (`POST_COMMENTED`).
   * - Không tự báo; chỉ gửi người nhận ACTIVE còn quyền xem bài.
   * - Lấy khóa `pg_advisory_xact_lock` theo thứ tự sắp xếp của `dedupeKey` TRƯỚC khi đếm từ DB
   *   để hai hành động đồng thời không đếm thiếu và không tạo deadlock.
   */
  private async notifyCommentCreatedInTx(
    tx: Prisma.TransactionClient,
    params: {
      actorId: string;
      post: PostVisibilityTarget & { id: string; authorId?: string };
      parentComment: { id: string; authorId?: string } | null;
    },
  ): Promise<void> {
    if (!this.notifications) {
      return;
    }

    const targets: Array<{
      type: FeedGroupedNotificationType;
      recipientId: string;
      groupKey: string;
      dedupeKey: string;
    }> = [];

    const parentAuthorId = params.parentComment?.authorId ?? null;
    const postAuthorId = params.post.authorId ?? null;

    if (params.parentComment && parentAuthorId && parentAuthorId !== params.actorId) {
      targets.push({
        type: NOTIFICATION_TYPES.COMMENT_REPLIED,
        recipientId: parentAuthorId,
        groupKey: params.parentComment.id,
        dedupeKey: buildGroupedNotificationDedupeKey(
          NOTIFICATION_TYPES.COMMENT_REPLIED,
          params.parentComment.id,
          parentAuthorId,
        ),
      });
    }

    if (
      postAuthorId &&
      postAuthorId !== params.actorId &&
      (!params.parentComment || postAuthorId !== parentAuthorId)
    ) {
      targets.push({
        type: NOTIFICATION_TYPES.POST_COMMENTED,
        recipientId: postAuthorId,
        groupKey: params.post.id,
        dedupeKey: buildGroupedNotificationDedupeKey(
          NOTIFICATION_TYPES.POST_COMMENTED,
          params.post.id,
          postAuthorId,
        ),
      });
    }

    if (targets.length === 0) {
      return;
    }

    const eligibleIds = await filterActivePostViewersInTx(
      tx,
      params.post,
      targets.map((t) => t.recipientId),
    );
    const activeTargets = targets
      .filter((t) => eligibleIds.has(t.recipientId))
      .sort((a, b) => (a.dedupeKey < b.dedupeKey ? -1 : a.dedupeKey > b.dedupeKey ? 1 : 0));

    if (activeTargets.length === 0) {
      return;
    }

    // Lấy toàn bộ khóa theo thứ tự tăng dần TRƯỚC khi đếm người thao tác
    await acquireNotificationGroupLocksInTx(
      tx,
      activeTargets.map((t) => t.dedupeKey),
    );

    for (const target of activeTargets) {
      const distinctActors =
        target.type === NOTIFICATION_TYPES.COMMENT_REPLIED
          ? await tx.comment.findMany({
              where: {
                parentCommentId: target.groupKey,
                status: ContentStatus.PUBLISHED,
                authorId: { not: target.recipientId },
              },
              distinct: ['authorId'],
              select: { authorId: true },
            })
          : await tx.comment.findMany({
              where: {
                postId: params.post.id,
                status: ContentStatus.PUBLISHED,
                authorId: { not: target.recipientId },
              },
              distinct: ['authorId'],
              select: { authorId: true },
            });

      const actorCount = distinctActors.length;
      if (actorCount <= 0) {
        continue;
      }

      await this.notifications.notifyGroupedInTx(tx, {
        type: target.type,
        recipientId: target.recipientId,
        groupKey: target.groupKey,
        refId: params.post.id,
        content: buildFeedNotificationContent(target.type, actorCount),
      });
    }
  }

  /**
   * Thông báo gộp khi có cảm xúc mới trên bài viết (B1-20 / UC-27 mở rộng):
   * - Chỉ gọi khi trước đó người thao tác chưa thả cảm xúc; đổi/bỏ cảm xúc không gọi.
   * - Áp dụng cooldown 10 phút cho dòng đã đọc (`REACTION_RERAISE_COOLDOWN_MS`).
   */
  private async notifyPostReactedInTx(
    tx: Prisma.TransactionClient,
    params: {
      actorId: string;
      post: PostVisibilityTarget & { id: string; authorId?: string };
    },
  ): Promise<void> {
    if (!this.notifications || !params.post.authorId || params.post.authorId === params.actorId) {
      return;
    }

    const recipientId = params.post.authorId;
    const eligibleIds = await filterActivePostViewersInTx(tx, params.post, [recipientId]);
    if (!eligibleIds.has(recipientId)) {
      return;
    }

    const dedupeKey = buildGroupedNotificationDedupeKey(
      NOTIFICATION_TYPES.POST_REACTED,
      params.post.id,
      recipientId,
    );
    await acquireNotificationGroupLocksInTx(tx, [dedupeKey]);

    const actorCount = await tx.reaction.count({
      where: {
        postId: params.post.id,
        accountId: { not: recipientId },
      },
    });
    if (actorCount <= 0) {
      return;
    }

    await this.notifications.notifyGroupedInTx(tx, {
      type: NOTIFICATION_TYPES.POST_REACTED,
      recipientId,
      groupKey: params.post.id,
      refId: params.post.id,
      content: buildFeedNotificationContent(NOTIFICATION_TYPES.POST_REACTED, actorCount),
      reRaiseCooldownMs: REACTION_RERAISE_COOLDOWN_MS,
    });
  }

  /**
   * Thông báo gộp khi có cảm xúc mới trên bình luận (B1-20 / UC-27 mở rộng):
   * - Chỉ gọi khi trước đó người thao tác chưa thả cảm xúc; đổi/bỏ cảm xúc không gọi.
   * - `groupKey` là `commentId`, `refType = POST`, `refId = postId`; cooldown 10 phút cho dòng đã đọc.
   */
  private async notifyCommentReactedInTx(
    tx: Prisma.TransactionClient,
    params: {
      actorId: string;
      post: PostVisibilityTarget & { id: string; authorId?: string };
      comment: { id: string; authorId?: string };
    },
  ): Promise<void> {
    if (
      !this.notifications ||
      !params.comment.authorId ||
      params.comment.authorId === params.actorId
    ) {
      return;
    }

    const recipientId = params.comment.authorId;
    const eligibleIds = await filterActivePostViewersInTx(tx, params.post, [recipientId]);
    if (!eligibleIds.has(recipientId)) {
      return;
    }

    const dedupeKey = buildGroupedNotificationDedupeKey(
      NOTIFICATION_TYPES.COMMENT_REACTED,
      params.comment.id,
      recipientId,
    );
    await acquireNotificationGroupLocksInTx(tx, [dedupeKey]);

    const actorCount = await tx.commentReaction.count({
      where: {
        commentId: params.comment.id,
        accountId: { not: recipientId },
      },
    });
    if (actorCount <= 0) {
      return;
    }

    await this.notifications.notifyGroupedInTx(tx, {
      type: NOTIFICATION_TYPES.COMMENT_REACTED,
      recipientId,
      groupKey: params.comment.id,
      refId: params.post.id,
      content: buildFeedNotificationContent(NOTIFICATION_TYPES.COMMENT_REACTED, actorCount),
      reRaiseCooldownMs: REACTION_RERAISE_COOLDOWN_MS,
    });
  }
}
