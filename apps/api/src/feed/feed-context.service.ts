import {
  BadRequestException,
  ForbiddenException,
  Injectable,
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
  VisibilityScope,
} from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import {
  canViewerSeeScope,
  DEFAULT_PRIVACY_SCOPES,
  isProfileOwner,
} from '../genealogy/profile-privacy.mapper';
import { MediaAssetUrls, MediaService } from '../media/media.service';
import {
  buildPostVisibilityScope,
  canScopeViewPost,
} from '../notifications/post-visibility.helper';
import { PrismaService } from '../prisma/prisma.service';
import {
  CommentViewDto,
  DEFAULT_POST_CATEGORY,
  MAX_MODERATION_REASON_LENGTH,
  normalizePostCategoryInput,
  POST_CATEGORIES,
  PostAuthorDto,
  PostCategoryDto,
  PostMediaItemDto,
  PostTagViewDto,
  PostViewDto,
  REACTION_KINDS,
  ReactionKindDto,
  resolveCategoryLabel,
  ResolvedMentionDto,
  SHARE_TARGET_TYPES,
  ShareTargetTypeDto,
} from './dto';

export const ANONYMOUS_AUTHOR_NAME = 'Khuyết danh';
export const FALLBACK_AUTHOR_NAME = 'Thành viên gia tộc';
export const DELETED_COMMENT_PLACEHOLDER = 'Bình luận đã bị xóa';
export const HIDDEN_COMMENT_PLACEHOLDER = 'Bình luận đã bị ẩn';
export const MASKED_COMMENT_AUTHOR_NAME = 'Đã ẩn';
export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MENTION_TOKEN_REGEX =
  /@\[[^\]]{1,120}\]\(([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;

export function isSystemGeneratedEmbed(raw: Prisma.JsonValue | null | undefined): boolean {
  return Boolean(
    raw &&
    typeof raw === 'object' &&
    !Array.isArray(raw) &&
    (raw as Record<string, unknown>).systemGenerated === true,
  );
}

export function resolveSafeSystemMemorialContent(params: {
  content: string;
  embedType?: PostEmbedType | null;
  embedPayload?: Prisma.JsonValue | null;
  isProfileRemoved: boolean;
  isCancelled?: boolean;
}): string {
  if (
    params.embedType === PostEmbedType.MEMORIAL &&
    isSystemGeneratedEmbed(params.embedPayload) &&
    params.isProfileRemoved
  ) {
    return params.isCancelled
      ? '[Đã hủy] Lịch giỗ: Ngày giỗ (Khuyết danh)'
      : 'Lịch giỗ: Ngày giỗ (Khuyết danh)';
  }
  return params.content;
}

export function resolveStoredShareTargetType(
  raw: Record<string, unknown> | null,
): ShareTargetTypeDto {
  const declared = raw?.targetType;
  if (
    typeof declared === 'string' &&
    (SHARE_TARGET_TYPES as readonly string[]).includes(declared)
  ) {
    return declared as ShareTargetTypeDto;
  }
  const hasUuid = (field: string) => {
    const val = raw?.[field];
    return typeof val === 'string' && UUID_REGEX.test(val.trim());
  };
  if (hasUuid('targetProfileId')) return 'PROFILE';
  if (hasUuid('targetEventId')) return 'EVENT';
  if (hasUuid('targetCampaignId')) return 'FUNDRAISING';
  return 'POST';
}

export const POST_ATTACHMENT_MEDIA_SELECT = {
  id: true,
  status: true,
  kind: true,
  storageKey: true,
  thumbnailKey: true,
  width: true,
  height: true,
  durationSec: true,
} as const;

export const SAFE_MEDIA_SELECT = {
  storageKey: true,
  thumbnailKey: true,
  status: true,
} as const;

export type DbClient = PrismaService | Prisma.TransactionClient;

export interface PostAttachmentSource {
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

export interface MediaRef {
  storageKey: string;
  thumbnailKey: string | null;
  status: MediaStatus;
}

export interface AuthorSource {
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

export const SAFE_AUTHOR_SELECT = {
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

export interface FeedViewerScope {
  clanId: string;
  isClanHead: boolean;
  allowedBranchIds: string[];
}

export interface FeedViewerContext extends FeedViewerScope {
  profile: { id: string; branchId: string | null; fullName: string } | null;
}

export interface AvatarViewerContext {
  user: AuthUser;
  clanId: string;
  isClanHead: boolean;
  viewerBranchId: string | null;
}

export interface ReactionSummary {
  reactionCount: number;
  reactionCounts: Record<string, number>;
  myReaction: ReactionKindDto | null;
}

export interface PostViewSource {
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
}

export interface CommentViewSource {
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
}

export type MentionHydrator = <T extends { id: string; content: string; branchId?: string | null }>(
  items: readonly T[],
  clanId: string,
  fallbackBranchId?: string | null,
) => Promise<Map<string, { content: string; mentions: ResolvedMentionDto[] }>>;

export interface SinglePostHydrationDeps {
  mapMediaList: (
    attachments?: readonly PostAttachmentSource[],
    mediaUrlCache?: Map<string, Promise<MediaAssetUrls | null>>,
  ) => Promise<PostMediaItemDto[]>;
  hydrateEmbedPayloads: (
    posts: ReadonlyArray<{
      id: string;
      branchId?: string | null;
      embedType?: PostEmbedType;
      embedPayload?: Prisma.JsonValue | null;
    }>,
    viewer: FeedViewerScope,
    avatarCache?: Map<string, Promise<string | null>>,
    avatarViewer?: AvatarViewerContext,
  ) => Promise<Map<string, Record<string, unknown> | null>>;
  aggregateReactionsForPosts: (
    postIds: readonly string[],
    viewerId: string,
  ) => Promise<Map<string, ReactionSummary>>;
  aggregateShareCountsForPosts: (
    postIds: readonly string[],
    viewer: FeedViewerScope,
  ) => Promise<Map<string, number>>;
  hydrateMentionsAndMaskContent: MentionHydrator;
  hydrateApprovedTagsForPosts?: (
    postIds: readonly string[],
    user: AuthUser,
    viewer: FeedViewerContext,
    avatarCache?: Map<string, Promise<string | null>>,
  ) => Promise<Map<string, PostTagViewDto[]> | undefined>;
}

export type SinglePostHydrationOptions =
  | boolean
  | {
      includeReactions?: boolean;
      includeShareCount?: boolean;
      includeTags?: boolean;
      resolvedMentions?: ResolvedMentionDto[];
    };

/**
 * Provider chứa các helper lõi về ngữ cảnh người xem, phân quyền phạm vi bài viết,
 * con trỏ phân trang keyset và ánh xạ view DTO cho toàn bộ module Bảng tin (Feed).
 */
@Injectable()
export class FeedContextService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    @Optional() private readonly media?: MediaService,
  ) {}

  async resolveViewerContext(user: AuthUser): Promise<FeedViewerContext> {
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

  assertCanViewPostScope(
    post: { clanId: string; branchId: string | null },
    viewer: FeedViewerScope,
  ): void {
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
  async assertPostInteractable(
    postId: string,
    viewer: FeedViewerScope,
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

  assertValidReactionKind(desiredKind: ReactionKindDto | null): void {
    if (desiredKind !== null && !(REACTION_KINDS as readonly string[]).includes(desiredKind)) {
      throw new BadRequestException('Loại cảm xúc không hợp lệ (LOVE, LIKE, CARE, JOY)');
    }
  }

  resolveAuthorAvatarUrl(
    author?: AuthorSource | null,
    viewerCtx?: AvatarViewerContext,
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

  mapSafeAuthor(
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
  buildVisibleCommentFilter(): Prisma.CommentWhereInput {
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

  resolveValidatedCategory(rawCategory?: string): PostCategoryDto {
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

  isPrismaUniqueError(err: unknown): boolean {
    return (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code?: string }).code === 'P2002'
    );
  }

  normalizeModerationReason(primary?: string | null, fallback?: string | null): string | null {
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

  encodePostCursor(row: { pinned: boolean; createdAt: Date; id: string }): string {
    const payload = JSON.stringify({
      p: row.pinned ? 1 : 0,
      t: row.createdAt.toISOString(),
      id: row.id,
    });
    return Buffer.from(payload, 'utf8').toString('base64url');
  }

  async resolvePostCursorTuple(
    rawCursor: string,
    viewer: FeedViewerScope,
  ): Promise<{ pinned: boolean; createdAt: Date; id: string }> {
    const trimmed = rawCursor.trim();
    if (!trimmed) {
      throw new BadRequestException('Con trỏ phân trang không hợp lệ');
    }

    // Tương thích ngược: nếu client gửi UUID trực tiếp, xác thực bài tồn tại trong phạm vi xem rồi đổi sang tuple keyset
    if (UUID_REGEX.test(trimmed)) {
      const cursorRow = await this.prisma.post.findUnique({
        where: { id: trimmed },
        select: {
          id: true,
          clanId: true,
          branchId: true,
          status: true,
          pinned: true,
          createdAt: true,
        },
      });
      if (
        !cursorRow ||
        cursorRow.status !== ContentStatus.PUBLISHED ||
        !canScopeViewPost(cursorRow, viewer)
      ) {
        throw new BadRequestException('Con trỏ phân trang không hợp lệ hoặc nằm ngoài phạm vi xem');
      }
      return {
        pinned: cursorRow.pinned,
        createdAt: cursorRow.createdAt,
        id: cursorRow.id,
      };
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

  buildPostKeysetWhere(cursor: {
    pinned: boolean;
    createdAt: Date;
    id: string;
  }): Prisma.PostWhereInput {
    if (cursor.pinned) {
      return {
        OR: [
          {
            pinned: true,
            OR: [
              { createdAt: { lt: cursor.createdAt } },
              { createdAt: cursor.createdAt, id: { lt: cursor.id } },
            ],
          },
          { pinned: false, id: { not: cursor.id } },
        ],
      };
    }
    return {
      pinned: false,
      OR: [
        { createdAt: { lt: cursor.createdAt } },
        { createdAt: cursor.createdAt, id: { lt: cursor.id } },
      ],
    };
  }

  buildPostInclude() {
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

  encodeHomeFeedCursor(row: { pinned: boolean; createdAt: Date; id: string }): string {
    const payload = JSON.stringify({
      p: row.pinned ? 1 : 0,
      t: row.createdAt.toISOString(),
      id: row.id,
    });
    return Buffer.from(payload, 'utf8').toString('base64url');
  }

  decodeHomeFeedCursor(rawCursor: string): {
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

  mapPostView(
    post: PostViewSource,
    reactionSummary: ReactionSummary = { reactionCount: 0, reactionCounts: {}, myReaction: null },
    authorAvatarUrl: string | null = null,
    media: PostMediaItemDto[] = [],
    hydratedEmbedPayload: Record<string, unknown> | null = null,
    shareCount = 0,
    mentions?: ResolvedMentionDto[],
    tags?: PostTagViewDto[],
  ): PostViewDto {
    const author = this.mapSafeAuthor(post.authorId, post.author, authorAvatarUrl);
    const images = media
      .map((item) => item.url ?? item.thumbnailUrl)
      .filter((url): url is string => Boolean(url));

    // BR-13: Nếu bài lịch giỗ hệ thống gắn với hồ sơ sau này bị xóa mềm (REMOVED),
    // che luôn nội dung văn bản để không rò rỉ họ tên thật.
    const safeContent = resolveSafeSystemMemorialContent({
      content: post.content,
      embedType: post.embedType,
      embedPayload: post.embedPayload,
      isProfileRemoved: hydratedEmbedPayload?.isAnonymous === true,
      isCancelled: hydratedEmbedPayload?.cancelled === true,
    });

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
      content: safeContent,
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
      ...(tags !== undefined ? { tags } : {}),
    };
  }

  mapCommentView(
    row: CommentViewSource,
    reactionSummary: ReactionSummary = { reactionCount: 0, reactionCounts: {}, myReaction: null },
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

  async hydrateSinglePostView(
    user: AuthUser,
    viewer: FeedViewerContext,
    post: PostViewSource,
    deps: SinglePostHydrationDeps,
    options: SinglePostHydrationOptions = true,
  ): Promise<PostViewDto> {
    const normalized =
      typeof options === 'boolean'
        ? { includeReactions: options, includeShareCount: options, includeTags: true }
        : {
            includeReactions: options.includeReactions ?? true,
            includeShareCount: options.includeShareCount ?? true,
            includeTags: options.includeTags ?? true,
            resolvedMentions: options.resolvedMentions,
          };

    const avatarCache = new Map<string, Promise<string | null>>();
    const mediaUrlCache = new Map<string, Promise<MediaAssetUrls | null>>();
    const avatarViewer: AvatarViewerContext = {
      user,
      clanId: viewer.clanId,
      isClanHead: viewer.isClanHead,
      viewerBranchId: viewer.profile?.branchId ?? null,
    };
    const [
      avatarUrl,
      hydratedEmbeds,
      reactionSummaries,
      shareCounts,
      mentionHydration,
      media,
      approvedTags,
    ] = await Promise.all([
      this.resolveAuthorAvatarUrl(post.author, avatarViewer, avatarCache),
      deps.hydrateEmbedPayloads([post], viewer, avatarCache, avatarViewer),
      normalized.includeReactions
        ? deps.aggregateReactionsForPosts([post.id], user.id)
        : Promise.resolve(new Map<string, ReactionSummary>()),
      normalized.includeShareCount
        ? deps.aggregateShareCountsForPosts([post.id], viewer)
        : Promise.resolve(new Map<string, number>()),
      deps.hydrateMentionsAndMaskContent([post], viewer.clanId),
      deps.mapMediaList(post.attachments, mediaUrlCache),
      normalized.includeTags && deps.hydrateApprovedTagsForPosts
        ? deps.hydrateApprovedTagsForPosts([post.id], user, viewer, avatarCache)
        : Promise.resolve(undefined),
    ]);

    const mentionData = mentionHydration.get(post.id);
    const mentions =
      normalized.resolvedMentions !== undefined
        ? normalized.resolvedMentions
        : mentionData?.mentions;

    return this.mapPostView(
      mentionData ? { ...post, content: mentionData.content } : post,
      reactionSummaries.get(post.id),
      avatarUrl,
      media,
      hydratedEmbeds.get(post.id) ?? null,
      shareCounts.get(post.id) ?? 0,
      mentions,
      approvedTags?.get(post.id),
    );
  }
}
