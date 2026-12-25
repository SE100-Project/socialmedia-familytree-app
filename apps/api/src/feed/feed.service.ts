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
import { lockMediaForAttach } from '../media/media-lock';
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
  DeletePostResultDto,
  ListAlbumQueryDto,
  ListCommentRepliesQueryDto,
  ListCommentsQueryDto,
  ListPostsQueryDto,
  MAX_COMMENT_DEPTH,
  MAX_MODERATION_REASON_LENGTH,
  MAX_POST_MEDIA_ITEMS,
  ModerateContentDto,
  normalizePostCategoryInput,
  PaginatedAlbumResponseDto,
  PaginatedCommentsResponseDto,
  PinPostDto,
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
  UpdateCommentDto,
  UpdatePostDto,
} from './dto';

export {
  AlbumMediaItemDto,
  CommentReactionResultDto,
  CommentViewDto,
  DeleteCommentResultDto,
  DeletePostResultDto,
  PaginatedAlbumResponseDto,
  PaginatedCommentsResponseDto,
  PostAuthorDto,
  PostMediaItemDto,
  PostViewDto,
  ReactionResultDto,
} from './dto';

const ANONYMOUS_AUTHOR_NAME = 'Khuyết danh';
const FALLBACK_AUTHOR_NAME = 'Thành viên gia tộc';
const DELETED_COMMENT_PLACEHOLDER = 'Bình luận đã bị xóa';
const HIDDEN_COMMENT_PLACEHOLDER = 'Bình luận đã bị ẩn';
const MASKED_COMMENT_AUTHOR_NAME = 'Đã ẩn';
const MAX_EMBED_PAYLOAD_BYTES = 8192;
const MAX_SHARE_QUOTE_LENGTH = 500;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const POST_ATTACHMENT_MEDIA_SELECT = {
  id: true,
  status: true,
  kind: true,
  storageKey: true,
  thumbnailKey: true,
  width: true,
  height: true,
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

    const isClanHead = this.policy.isClanHead(user, clanId);
    const managedBranchIds = user.roles
      .filter((r) => r.clanId === clanId && r.type === RoleType.BRANCH_HEAD && r.branchId)
      .map((r) => r.branchId!);

    const allowedBranchIds = Array.from(
      new Set([...(profile?.branchId ? [profile.branchId] : []), ...managedBranchIds]),
    );

    return { clanId, isClanHead, profile, allowedBranchIds };
  }

  private assertCanViewPostScope(
    post: { clanId: string; branchId: string | null },
    viewer: { clanId: string; isClanHead: boolean; allowedBranchIds: string[] },
  ) {
    if (post.clanId !== viewer.clanId) {
      throw new NotFoundException('Không tìm thấy bài viết');
    }
    if (post.branchId && !viewer.isClanHead && !viewer.allowedBranchIds.includes(post.branchId)) {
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
      select: { id: true, clanId: true, branchId: true, status: true },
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
      fileName: att.fileName,
      mimeType: att.mimeType,
      sizeBytes: att.sizeBytes,
      width: att.mediaAsset?.width ?? null,
      height: att.mediaAsset?.height ?? null,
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
        const targetPostId = this.readStoredUuid(raw, 'targetPostId');
        if (targetPostId) sharedPostIds.add(targetPostId);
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
              startAt: true,
              endAt: true,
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
          const targetAmount =
            typeof rawTargetAmount === 'number' &&
            Number.isFinite(rawTargetAmount) &&
            rawTargetAmount > 0
              ? rawTargetAmount
              : null;
          const campaign = campaignMap.get(campaignId);
          const fundBranchId = campaign?.fund?.branchId ?? null;
          if (!campaign || !campaign.fund || !canViewBranch(fundBranchId)) {
            result.set(post.id, {
              campaignId,
              available: false,
              name: null,
              purpose: null,
              startAt: null,
              endAt: null,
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
          const targetPostId = this.readStoredUuid(parsed.raw, 'targetPostId');
          if (!targetPostId) {
            result.set(post.id, null);
            break;
          }
          const rawQuote = parsed.raw.quote;
          const quote =
            typeof rawQuote === 'string' && rawQuote.trim().length > 0
              ? rawQuote.trim().slice(0, MAX_SHARE_QUOTE_LENGTH)
              : null;
          const shared = sharedPostMap.get(targetPostId);
          if (
            !shared ||
            !canViewBranch(shared.branchId) ||
            shared.status !== ContentStatus.PUBLISHED
          ) {
            result.set(post.id, {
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
          result.set(post.id, {
            targetPostId: shared.id,
            available: true,
            ...(quote ? { quote } : {}),
            content: shared.content,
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
  ): Promise<Record<string, unknown> | null> {
    if (embedType === PostEmbedType.NORMAL) {
      if (rawPayload !== undefined && rawPayload !== null) {
        throw new BadRequestException('Bài viết thường (NORMAL) không đi kèm embedPayload');
      }
      return null;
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
        return { profileId };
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
        return { eventId };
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
        if (fundBranchId && fundBranchId !== targetBranchId) {
          throw new ForbiddenException(
            'Không thể nhúng đợt vận động quỹ nội bộ chi ra phạm vi Toàn họ hoặc sang chi khác',
          );
        }
        return targetAmount !== undefined ? { campaignId, targetAmount } : { campaignId };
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
          select: { id: true, clanId: true, branchId: true, status: true },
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
        return quote !== undefined ? { targetPostId, quote } : { targetPostId };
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

    return sorted.map((item) => {
      const locked = lockedMap.get(item.mediaId);
      const asset = assetMap.get(item.mediaId);
      if (
        !locked ||
        locked.status === MediaStatus.DELETED ||
        !asset ||
        asset.status === MediaStatus.DELETED
      ) {
        throw new NotFoundException(`Không tìm thấy tệp ảnh đính kèm (${item.mediaId})`);
      }
      if (locked.uploaderId !== user.id) {
        throw new ForbiddenException('Bạn chỉ có thể đính kèm ảnh do chính mình tải lên');
      }
      if (locked.clanId && locked.clanId !== viewer.clanId) {
        throw new ForbiddenException('Không thể đính kèm ảnh thuộc dòng họ khác');
      }
      if (locked.status !== MediaStatus.READY) {
        throw new BadRequestException(
          'Ảnh đính kèm chưa hoàn tất xác nhận tải lên (chưa ở trạng thái READY)',
        );
      }
      if (locked.kind !== MediaKind.IMAGE) {
        throw new BadRequestException('Bài viết chỉ hỗ trợ đính kèm tệp ảnh (IMAGE)');
      }
      if (asset.attachments && asset.attachments.length > 0) {
        throw new ConflictException('Tệp ảnh này đã được đính kèm vào một bài viết khác');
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

  private normalizeModerationReason(
    primary?: string | null,
    fallback?: string | null,
  ): string | null {
    const candidate = primary !== undefined && primary !== null ? primary : fallback;
    if (candidate === undefined || candidate === null) {
      return null;
    }
    if (typeof candidate !== 'string') {
      throw new BadRequestException('Lý do kiểm duyệt phải là chuỗi ký tự');
    }
    const trimmed = candidate.trim();
    if (trimmed.length === 0) {
      return null;
    }
    if (trimmed.length > MAX_MODERATION_REASON_LENGTH) {
      throw new BadRequestException(
        `Lý do kiểm duyệt tối đa ${MAX_MODERATION_REASON_LENGTH} ký tự`,
      );
    }
    return trimmed;
  }

  private buildPostInclude() {
    return {
      branch: { select: { name: true } },
      author: { select: SAFE_AUTHOR_SELECT },
      attachments: {
        orderBy: [
          { sortOrder: 'asc' as const },
          { createdAt: 'asc' as const },
          { id: 'asc' as const },
        ],
        include: { mediaAsset: { select: POST_ATTACHMENT_MEDIA_SELECT } },
      },
      _count: { select: { comments: { where: { status: ContentStatus.PUBLISHED } } } },
    };
  }

  private async hydrateSinglePostView(
    user: AuthUser,
    viewer: {
      clanId: string;
      isClanHead: boolean;
      profile: { id: string; branchId: string | null; fullName: string } | null;
      allowedBranchIds: string[];
    },
    post: Parameters<FeedService['mapPostView']>[0],
    includeReactions = true,
  ): Promise<PostViewDto> {
    const avatarCache = new Map<string, Promise<string | null>>();
    const mediaUrlCache = new Map<string, Promise<MediaAssetUrls | null>>();
    const avatarViewer = {
      user,
      clanId: viewer.clanId,
      isClanHead: viewer.isClanHead,
      viewerBranchId: viewer.profile?.branchId ?? null,
    };
    const [avatarUrl, hydratedEmbeds, reactionSummaries] = await Promise.all([
      this.resolveAuthorAvatarUrl(post.author, avatarViewer, avatarCache),
      this.hydrateEmbedPayloads([post], viewer, avatarCache, avatarViewer),
      includeReactions
        ? this.aggregateReactionsForPosts([post.id], user.id)
        : Promise.resolve(new Map()),
    ]);
    return this.mapPostView(
      post,
      reactionSummaries.get(post.id),
      avatarUrl,
      mediaUrlCache,
      hydratedEmbeds.get(post.id) ?? null,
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

    const official = dto.official ?? false;
    const pinned = dto.pinned ?? false;
    if ((official || pinned) && !this.policy.canManageBranch(user, viewer.clanId, targetBranchId)) {
      throw new ForbiddenException(
        'Chỉ Trưởng họ (phạm vi toàn họ) hoặc Trưởng chi (phạm vi chi quản lý) mới có quyền đăng thông báo chính thức hoặc ghim bài viết',
      );
    }

    const embedType = dto.embedType ?? PostEmbedType.NORMAL;

    const created = await this.prisma.$transaction(async (tx) => {
      const normalizedEmbedPayload = await this.validateAndNormalizeEmbed(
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
          include: this.buildPostInclude(),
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
          pinned,
          official,
          status: ContentStatus.PUBLISHED,
        },
        tx,
      });

      return post;
    });

    return this.hydrateSinglePostView(user, viewer, created, false);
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
    const viewer = await this.resolveViewerContext(user);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);

    if (query.scope === 'TOAN_HO' && query.branchId !== undefined) {
      throw new BadRequestException(
        'Không được truyền branchId khi lọc bảng tin ở phạm vi Toàn họ (TOAN_HO)',
      );
    }

    const normalizedCategory = query.category?.trim()
      ? this.resolveValidatedCategory(query.category)
      : undefined;

    const where: Prisma.PostWhereInput = {
      clanId: viewer.clanId,
      status: ContentStatus.PUBLISHED,
      ...(normalizedCategory ? { category: normalizedCategory } : {}),
      ...(typeof query.official === 'boolean' ? { official: query.official } : {}),
      ...(typeof query.pinned === 'boolean' ? { pinned: query.pinned } : {}),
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
        throw new ForbiddenException('Bạn không có quyền xem bảng tin của chi khác');
      }
      where.branchId = query.branchId;
    } else if (query.scope === 'TOAN_HO') {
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
      where.OR = [
        { branchId: null },
        ...(viewer.allowedBranchIds.length > 0
          ? [{ branchId: { in: viewer.allowedBranchIds } }]
          : []),
      ];
    }

    const rows = await this.prisma.post.findMany({
      where,
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      include: this.buildPostInclude(),
    });

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? (sliced[sliced.length - 1]?.id ?? null) : null;
    const reactionSummaries = await this.aggregateReactionsForPosts(
      sliced.map((row) => row.id),
      user.id,
    );

    const avatarCache = new Map<string, Promise<string | null>>();
    const mediaUrlCache = new Map<string, Promise<MediaAssetUrls | null>>();
    const avatarViewer = {
      user,
      clanId: viewer.clanId,
      isClanHead: viewer.isClanHead,
      viewerBranchId: viewer.profile?.branchId ?? null,
    };
    const hydratedEmbeds = await this.hydrateEmbedPayloads(
      sliced,
      viewer,
      avatarCache,
      avatarViewer,
    );

    const items = await Promise.all(
      sliced.map(async (row) => {
        const avatarUrl = await this.resolveAuthorAvatarUrl(row.author, avatarViewer, avatarCache);
        return this.mapPostView(
          row,
          reactionSummaries.get(row.id),
          avatarUrl,
          mediaUrlCache,
          hydratedEmbeds.get(row.id) ?? null,
        );
      }),
    );

    return {
      items,
      nextCursor,
    };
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

    const viewer = await this.resolveViewerContext(user);
    const reason = this.normalizeModerationReason(dto.reason);

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.post.findUnique({
        where: { id: postId },
        include: this.buildPostInclude(),
      });
      if (!existing || existing.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy bài viết');
      }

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
        include: this.buildPostInclude(),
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
      dto.category !== undefined ? this.resolveValidatedCategory(dto.category) : undefined;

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

    const viewer = await this.resolveViewerContext(user);
    const reason = this.normalizeModerationReason(dto.reason);

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.post.findUnique({
        where: { id: postId },
        include: this.buildPostInclude(),
      });
      if (!existing || existing.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy bài viết');
      }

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
        if (desiredStatus === ContentStatus.DELETED) {
          updateData.pinned = false;
        }
      }

      const saved = await tx.post.update({
        where: { id: postId },
        data: updateData,
        include: this.buildPostInclude(),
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
    const viewer = await this.resolveViewerContext(user);
    const reason = this.normalizeModerationReason(dto?.reason, queryReason);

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

      const isAuthor = existing.authorId === user.id;
      if (
        !this.policy.canModeratePost(user, existing.clanId, existing.branchId, existing.authorId)
      ) {
        throw new ForbiddenException('Bạn không có quyền xóa bài viết này');
      }

      if (existing.status === ContentStatus.DELETED) {
        throw new BadRequestException('Bài viết này đã bị xóa trước đó');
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
  async listPostMedia(user: AuthUser, postId: string): Promise<PostMediaItemDto[]> {
    const viewer = await this.resolveViewerContext(user);
    await this.assertPostInteractable(postId, viewer);

    const attachments = await this.prisma.attachment.findMany({
      where: {
        postId,
        mediaAsset: {
          status: MediaStatus.READY,
          kind: MediaKind.IMAGE,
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
      postWhere.OR = [
        { branchId: null },
        ...(viewer.allowedBranchIds.length > 0
          ? [{ branchId: { in: viewer.allowedBranchIds } }]
          : []),
      ];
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
    await this.assertPostInteractable(postId, viewer);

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

    const publishedIds = sliced
      .filter((row) => (row.status ?? ContentStatus.PUBLISHED) === ContentStatus.PUBLISHED)
      .map((row) => row.id);
    const reactionSummaries = await this.aggregateReactionsForComments(publishedIds, user.id);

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
        return this.mapCommentView(row, reactionSummaries.get(row.id), avatarUrl);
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

    const created = await this.prisma.$transaction(async (tx) => {
      const post = await this.assertPostInteractable(postId, viewer, tx);
      let depth = 0;

      if (parentCommentId) {
        const parent = await tx.comment.findUnique({
          where: { id: parentCommentId },
          select: { id: true, postId: true, depth: true, status: true },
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
      }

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

      return comment;
    });

    const avatarUrl = await this.resolveAuthorAvatarUrl(created.author, {
      user,
      clanId: viewer.clanId,
      isClanHead: viewer.isClanHead,
      viewerBranchId: viewer.profile?.branchId ?? null,
    });
    return this.mapCommentView(created, undefined, avatarUrl);
  }

  /**
   * UC-23 & UC-24 (B3-08): Tác giả sửa nội dung bình luận của chính mình hoặc Trưởng họ/Trưởng chi
   * kiểm duyệt ẩn/khôi phục/xóa mềm bình luận kèm `reason` bắt buộc (ADR-0004). Chặn KTV (`403`).
   */
  async updateComment(
    user: AuthUser,
    commentId: string,
    dto: UpdateCommentDto,
  ): Promise<CommentViewDto> {
    const wantsEditContent = dto.content !== undefined;
    const wantsStatusChange = dto.status !== undefined;

    if (!wantsEditContent && !wantsStatusChange) {
      throw new BadRequestException('Vui lòng cung cấp nội dung hoặc trạng thái cần cập nhật');
    }

    let nextContent: string | undefined;
    if (dto.content !== undefined) {
      const trimmed = typeof dto.content === 'string' ? dto.content.trim() : '';
      if (!trimmed) {
        throw new BadRequestException('Nội dung bình luận không được để trống');
      }
      if (trimmed.length > 2000) {
        throw new BadRequestException('Nội dung bình luận tối đa 2000 ký tự');
      }
      nextContent = trimmed;
    }

    if (
      dto.status !== undefined &&
      dto.status !== ContentStatus.PUBLISHED &&
      dto.status !== ContentStatus.HIDDEN &&
      dto.status !== ContentStatus.DELETED
    ) {
      throw new BadRequestException(
        'Trạng thái bình luận chỉ chấp nhận PUBLISHED, HIDDEN hoặc DELETED',
      );
    }

    const viewer = await this.resolveViewerContext(user);
    const reason = this.normalizeModerationReason(dto.reason);
    const visibleFilter = this.buildVisibleCommentFilter();

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.comment.findUnique({
        where: { id: commentId },
        include: {
          post: { select: { id: true, clanId: true, branchId: true, status: true } },
          author: { select: SAFE_AUTHOR_SELECT },
          _count: {
            select: {
              replies: { where: visibleFilter },
            },
          },
        },
      });
      if (!existing || !existing.post || existing.post.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy bình luận trong dòng họ');
      }

      const isAuthor = existing.authorId === user.id;
      const isScopeManager = this.policy.canManageBranch(
        user,
        existing.post.clanId,
        existing.post.branchId,
      );

      // Kiểm tra quyền TRƯỚC khi kiểm tra trạng thái để tránh rò rỉ trạng thái ngoài phạm vi
      if (wantsEditContent && !isAuthor) {
        throw new ForbiddenException(
          'Chỉ tác giả bình luận mới có quyền chỉnh sửa nội dung bình luận',
        );
      }

      if (wantsStatusChange) {
        if (dto.status === ContentStatus.DELETED) {
          if (
            !this.policy.canModeratePost(
              user,
              existing.post.clanId,
              existing.post.branchId,
              existing.authorId,
            )
          ) {
            throw new ForbiddenException('Bạn không có quyền xóa bình luận này');
          }
        } else if (!isScopeManager) {
          throw new ForbiddenException(
            'Chỉ Trưởng họ (phạm vi toàn họ) hoặc Trưởng chi (phạm vi chi quản lý) mới có quyền ẩn hoặc khôi phục bình luận',
          );
        }
      }

      if (existing.post.status === ContentStatus.DELETED) {
        throw new BadRequestException('Bài viết đã bị xóa, không thể thao tác bình luận');
      }

      if (wantsEditContent && existing.post.status !== ContentStatus.PUBLISHED) {
        throw new BadRequestException('Bài viết đã bị ẩn, không thể chỉnh sửa bình luận');
      }

      if (existing.status === ContentStatus.DELETED) {
        throw new BadRequestException(
          'Bình luận đã bị xóa, không thể chỉnh sửa hoặc thay đổi trạng thái',
        );
      }

      if (wantsEditContent && existing.status !== ContentStatus.PUBLISHED) {
        throw new BadRequestException('Không thể chỉnh sửa nội dung bình luận đã bị ẩn');
      }

      const desiredStatus = dto.status ?? existing.status;
      const statusChanged = desiredStatus !== existing.status;
      const isManagerModeration =
        wantsStatusChange &&
        (dto.status === ContentStatus.HIDDEN ||
          (dto.status === ContentStatus.PUBLISHED && existing.status === ContentStatus.HIDDEN) ||
          (dto.status === ContentStatus.DELETED && !isAuthor));

      if (isManagerModeration && !reason) {
        throw new BadRequestException('Kiểm duyệt bình luận bắt buộc phải nhập lý do');
      }

      const contentChanged = nextContent !== undefined && nextContent !== existing.content;
      if (!contentChanged && !statusChanged) {
        return existing;
      }

      const updateData: Prisma.CommentUpdateInput = {};
      if (contentChanged && nextContent !== undefined) updateData.content = nextContent;
      if (statusChanged) updateData.status = desiredStatus;

      const saved = await tx.comment.update({
        where: { id: commentId },
        data: updateData,
        include: {
          author: { select: SAFE_AUTHOR_SELECT },
          _count: {
            select: {
              replies: { where: visibleFilter },
            },
          },
        },
      });

      const action = statusChanged
        ? desiredStatus === ContentStatus.HIDDEN
          ? 'COMMENT_HIDDEN'
          : desiredStatus === ContentStatus.DELETED
            ? 'COMMENT_DELETED'
            : 'COMMENT_RESTORED'
        : 'COMMENT_UPDATED';

      await this.audit.log({
        actorId: user.id,
        action,
        entityType: 'COMMENT',
        entityId: commentId,
        reason,
        before: {
          clanId: existing.post.clanId,
          branchId: existing.post.branchId,
          postId: existing.postId,
          status: existing.status,
          ...(contentChanged ? { content: existing.content } : {}),
        },
        after: {
          clanId: existing.post.clanId,
          branchId: existing.post.branchId,
          postId: existing.postId,
          status: saved.status,
          ...(contentChanged ? { content: saved.content } : {}),
          ...(statusChanged ? { moderatedByManager: !isAuthor || isManagerModeration } : {}),
        },
        tx,
      });

      return saved;
    });

    const isPublished = (updated.status ?? ContentStatus.PUBLISHED) === ContentStatus.PUBLISHED;
    const [reactionSummaries, avatarUrl] = await Promise.all([
      isPublished
        ? this.aggregateReactionsForComments([updated.id], user.id)
        : Promise.resolve(new Map()),
      isPublished
        ? this.resolveAuthorAvatarUrl(updated.author, {
            user,
            clanId: viewer.clanId,
            isClanHead: viewer.isClanHead,
            viewerBranchId: viewer.profile?.branchId ?? null,
          })
        : Promise.resolve(null),
    ]);
    return this.mapCommentView(updated, reactionSummaries.get(updated.id), avatarUrl);
  }

  private async executeSoftDeleteCommentInTx(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    viewer: { clanId: string; isClanHead: boolean; allowedBranchIds: string[] },
    commentId: string,
    expectedPostId: string | null,
    reason: string | null,
  ): Promise<DeleteCommentResultDto> {
    const visibleFilter = this.buildVisibleCommentFilter();

    let post: { id: string; clanId: string; branchId: string | null; status: ContentStatus };
    let existing: {
      id: string;
      postId: string;
      authorId: string;
      parentCommentId: string | null;
      status: ContentStatus;
      _count?: { replies: number };
      post?: { id: string; clanId: string; branchId: string | null; status: ContentStatus } | null;
    } | null;

    if (expectedPostId) {
      post = await this.assertPostInteractable(expectedPostId, viewer, tx);
      existing = await tx.comment.findUnique({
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
      if (!existing || existing.postId !== expectedPostId) {
        throw new NotFoundException('Không tìm thấy bình luận trong bài viết');
      }
    } else {
      existing = await tx.comment.findUnique({
        where: { id: commentId },
        select: {
          id: true,
          postId: true,
          authorId: true,
          parentCommentId: true,
          status: true,
          post: { select: { id: true, clanId: true, branchId: true, status: true } },
          _count: {
            select: {
              replies: { where: visibleFilter },
            },
          },
        },
      });
      if (!existing || !existing.post || existing.post.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy bình luận trong dòng họ');
      }
      post = existing.post;
    }

    const isAuthor = existing.authorId === user.id;
    const canDelete = this.policy.canModeratePost(
      user,
      post.clanId,
      post.branchId,
      existing.authorId,
    );

    if (!canDelete) {
      throw new ForbiddenException('Bạn không có quyền xóa bình luận này');
    }

    if (!expectedPostId) {
      if (isAuthor && post.status !== ContentStatus.PUBLISHED) {
        throw new BadRequestException(
          'Bài viết đã bị ẩn hoặc đã xóa, không thể thao tác bình luận',
        );
      }
      if (!isAuthor && post.status === ContentStatus.DELETED) {
        throw new BadRequestException('Bài viết đã bị xóa, không thể thao tác bình luận');
      }
    }

    if (existing.status === ContentStatus.DELETED) {
      throw new BadRequestException('Bình luận này đã bị xóa trước đó');
    }

    if (!isAuthor && !reason) {
      throw new BadRequestException('Kiểm duyệt xóa bình luận bắt buộc phải nhập lý do');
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
      reason,
      before: {
        clanId: post.clanId,
        branchId: post.branchId,
        postId: post.id,
        status: existing.status,
        parentCommentId: existing.parentCommentId,
      },
      after: {
        clanId: post.clanId,
        branchId: post.branchId,
        postId: post.id,
        parentCommentId: existing.parentCommentId,
        status: ContentStatus.DELETED,
        moderatedByManager: !isAuthor,
      },
      tx,
    });

    const replyCount = existing._count?.replies ?? 0;
    return {
      id: commentId,
      postId: post.id,
      status: ContentStatus.DELETED,
      preservedChildren: replyCount > 0,
      replyCount,
    };
  }

  /**
   * UC-23 & UC-24 (B3-08): Xóa mềm bình luận trực tiếp theo `commentId` (`DELETE /api/comments/:id`).
   * Giữ cấu trúc cây nhánh nếu còn trả lời con; bắt buộc `reason` khi Trưởng họ/Trưởng chi xóa bình luận người khác.
   */
  async deleteCommentById(
    user: AuthUser,
    commentId: string,
    dto?: ModerateContentDto,
    queryReason?: string,
  ): Promise<DeleteCommentResultDto> {
    const viewer = await this.resolveViewerContext(user);
    const reason = this.normalizeModerationReason(dto?.reason, queryReason);

    return this.prisma.$transaction((tx) =>
      this.executeSoftDeleteCommentInTx(tx, user, viewer, commentId, null, reason),
    );
  }

  /**
   * UC-21 mở rộng / UC-23 / UC-24 (B3-08, B3-14): Xóa mềm bình luận theo cặp `(postId, commentId)`,
   * giữ nguyên cấu trúc cây nhánh con, bắt buộc `reason` nếu kiểm duyệt bình luận người khác và ghi `AuditService.log(...)`.
   */
  async softDeleteComment(
    user: AuthUser,
    postId: string,
    commentId: string,
    dto?: ModerateContentDto,
    queryReason?: string,
  ): Promise<DeleteCommentResultDto> {
    const viewer = await this.resolveViewerContext(user);
    const reason = this.normalizeModerationReason(dto?.reason, queryReason);

    return this.prisma.$transaction((tx) =>
      this.executeSoftDeleteCommentInTx(tx, user, viewer, commentId, postId, reason),
    );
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
        select: { id: true, postId: true, status: true },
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

      if (!desiredKind && !existing) {
        nextReaction = null;
      } else if (!desiredKind || (existing && existing.kind === desiredKind)) {
        const deleted = await tx.commentReaction.deleteMany({
          where: { commentId, accountId: user.id },
        });
        nextReaction = null;
        changed = deleted.count > 0;
      } else {
        await tx.commentReaction.upsert({
          where: { commentId_accountId: { commentId, accountId: user.id } },
          create: { commentId, accountId: user.id, kind: desiredKind },
          update: { kind: desiredKind },
        });
        nextReaction = desiredKind;
        changed = existing?.kind !== desiredKind;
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

      if (!desiredKind && !existing) {
        nextReaction = null;
      } else if (!desiredKind || (existing && existing.kind === desiredKind)) {
        const deleted = await tx.reaction.deleteMany({
          where: { postId, accountId: user.id },
        });
        nextReaction = null;
        changed = deleted.count > 0;
      } else {
        await tx.reaction.upsert({
          where: { postId_accountId: { postId, accountId: user.id } },
          create: { postId, accountId: user.id, kind: desiredKind },
          update: { kind: desiredKind },
        });
        nextReaction = desiredKind;
        changed = existing?.kind !== desiredKind;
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
}
