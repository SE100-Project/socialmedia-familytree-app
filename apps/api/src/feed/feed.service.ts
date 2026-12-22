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
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PaginatedResult } from '../common/pagination.dto';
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
  ListAlbumQueryDto,
  ListCommentRepliesQueryDto,
  ListCommentsQueryDto,
  ListPostsQueryDto,
  MAX_COMMENT_DEPTH,
  MAX_POST_MEDIA_ITEMS,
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
} from './dto';

export {
  AlbumMediaItemDto,
  CommentReactionResultDto,
  CommentViewDto,
  DeleteCommentResultDto,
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
    fullName: string;
    status?: MemberStatus;
    branchId?: string | null;
    generation?: number | null;
    portraitMedia?: MediaRef | null;
  } | null;
}

const SAFE_AUTHOR_SELECT = {
  id: true,
  displayName: true,
  avatarMedia: { select: SAFE_MEDIA_SELECT },
  profile: {
    select: {
      id: true,
      fullName: true,
      status: true,
      branchId: true,
      generation: true,
      portraitMedia: { select: SAFE_MEDIA_SELECT },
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
    cache?: Map<string, Promise<string | null>>,
  ): Promise<string | null> {
    if (!this.media || !author) return Promise.resolve(null);
    if (author.profile?.status === MemberStatus.REMOVED) return Promise.resolve(null);

    const chosen =
      (author.avatarMedia?.status === MediaStatus.READY ? author.avatarMedia : null) ??
      (author.profile?.portraitMedia?.status === MediaStatus.READY
        ? author.profile.portraitMedia
        : null);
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
  ): Promise<PostViewDto> {
    const author = this.mapSafeAuthor(post.authorId, post.author, authorAvatarUrl);
    const media = await this.mapPostMediaList(post.attachments, mediaUrlCache);
    const images = media
      .map((item) => item.url ?? item.thumbnailUrl)
      .filter((url): url is string => Boolean(url));

    const embedPayload =
      post.embedPayload &&
      typeof post.embedPayload === 'object' &&
      !Array.isArray(post.embedPayload)
        ? (post.embedPayload as Record<string, unknown>)
        : null;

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
      embedPayload,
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
        return { ...rawPayload, profileId };
      }

      case PostEmbedType.EVENT: {
        const eventId = this.assertUuidField(rawPayload, 'eventId', 'ID sự kiện dòng họ');
        return { ...rawPayload, eventId };
      }

      case PostEmbedType.FUNDRAISING: {
        const campaignId = this.assertUuidField(rawPayload, 'campaignId', 'ID đợt vận động quỹ');
        if (rawPayload.targetAmount !== undefined && rawPayload.targetAmount !== null) {
          if (
            typeof rawPayload.targetAmount !== 'number' ||
            !Number.isFinite(rawPayload.targetAmount) ||
            rawPayload.targetAmount <= 0
          ) {
            throw new BadRequestException('embedPayload.targetAmount phải là số dương hợp lệ');
          }
        }
        return { ...rawPayload, campaignId };
      }

      case PostEmbedType.SHARE: {
        const targetPostId = this.assertUuidField(
          rawPayload,
          'targetPostId',
          'ID bài viết được chia sẻ',
        );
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
        return { ...rawPayload, targetPostId };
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

      return post;
    });

    const avatarUrl = await this.resolveAuthorAvatarUrl(created.author);
    return this.mapPostView(created, undefined, avatarUrl);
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
    const reactionSummaries = await this.aggregateReactionsForPosts(
      sliced.map((row) => row.id),
      user.id,
    );

    const avatarCache = new Map<string, Promise<string | null>>();
    const mediaUrlCache = new Map<string, Promise<MediaAssetUrls | null>>();

    const items = await Promise.all(
      sliced.map(async (row) => {
        const avatarUrl = await this.resolveAuthorAvatarUrl(row.author, avatarCache);
        return this.mapPostView(row, reactionSummaries.get(row.id), avatarUrl, mediaUrlCache);
      }),
    );

    return {
      items,
      nextCursor,
    };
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

    const items = (
      await Promise.all(
        sliced.map(async (row): Promise<AlbumMediaItemDto | null> => {
          if (!row.post) return null;
          const [mediaItem, avatarUrl] = await Promise.all([
            this.mapPostMediaItem(row, mediaUrlCache),
            this.resolveAuthorAvatarUrl(row.post.author, avatarCache),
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
    const items = await Promise.all(
      sliced.map(async (row) => {
        const isPublished = (row.status ?? ContentStatus.PUBLISHED) === ContentStatus.PUBLISHED;
        const avatarUrl = isPublished
          ? await this.resolveAuthorAvatarUrl(row.author, avatarCache)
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

    const avatarUrl = await this.resolveAuthorAvatarUrl(created.author);
    return this.mapCommentView(created, undefined, avatarUrl);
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
