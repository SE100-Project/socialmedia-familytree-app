import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ContentStatus, MemberStatus, PostEmbedType, Prisma, RoleType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PaginatedResult } from '../common/pagination.dto';
import { PrismaService } from '../prisma/prisma.service';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  AlbumMediaItemDto,
  CreateCommentDto,
  CreatePostDto,
  CreatePostMediaItemDto,
  ListAlbumMediaQueryDto,
  ListPostsQueryDto,
  MAX_IMAGE_SIZE_BYTES,
  MAX_POST_MEDIA_COUNT,
  POST_EMBED_TYPES,
  PostEmbedTypeDto,
  PostMediaItemDto,
  PostScopeDto,
  PostViewDto,
  PutReactionDto,
  ReactionKindDto,
} from './dto';
import {
  DefaultFeedMediaStorage,
  FEED_MEDIA_STORAGE,
  FeedMediaStoragePort,
} from './feed-media-storage.port';

export { PostViewDto, PostMediaItemDto, AlbumMediaItemDto } from './dto';

export interface CommentViewDto {
  id: string;
  postId: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

export interface ReactionResultDto {
  postId: string;
  myReaction: ReactionKindDto | null;
  reactionCount: number;
  reactionCounts: Record<string, number>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_SHARE_URL_REGEX = /^https?:\/\/[^\s"'<>]+$/i;
const MAX_EMBED_PAYLOAD_BYTES = 16 * 1024;

type AuthorRelation = {
  displayName?: string | null;
  accountCode?: string | null;
  profile?: { fullName: string; status?: MemberStatus } | null;
} | null;

type AttachmentRecord = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  sortOrder?: number;
  caption?: string | null;
  thumbnailUrl?: string | null;
  createdAt: Date;
};

@Injectable()
export class FeedService {
  private readonly storage: FeedMediaStoragePort;

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    @Optional() @Inject(FEED_MEDIA_STORAGE) storage?: FeedMediaStoragePort,
  ) {
    this.storage = storage ?? new DefaultFeedMediaStorage();
  }

  private async resolveViewerContext(user: AuthUser) {
    const clanId = user.clanId ?? user.profileLinks?.[0]?.clanId ?? null;
    if (!clanId) {
      throw new ForbiddenException('Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ');
    }
    this.policy.assertMember(user, clanId);

    const profileId =
      user.profileId ?? user.profileLinks?.find((l) => l.clanId === clanId)?.profileId ?? null;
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

  private resolveAuthorName(author?: AuthorRelation): string {
    if (author?.profile?.status === MemberStatus.REMOVED) {
      return 'Khuyết danh';
    }
    return (
      author?.profile?.fullName ??
      author?.displayName ??
      author?.accountCode ??
      'Thành viên gia tộc'
    );
  }

  private readonly safeAuthorSelect = {
    displayName: true,
    accountCode: true,
    profile: { select: { fullName: true, status: true } },
  } as const;

  private readonly mediaAttachmentSelect = {
    id: true,
    fileName: true,
    mimeType: true,
    sizeBytes: true,
    storageKey: true,
    sortOrder: true,
    caption: true,
    thumbnailUrl: true,
    createdAt: true,
  } as const;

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

  private async assertPostReadableForMedia(
    postId: string,
    viewer: { clanId: string; isClanHead: boolean; allowedBranchIds: string[] },
  ) {
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      select: { id: true, clanId: true, branchId: true, status: true },
    });
    if (!post || post.clanId !== viewer.clanId || post.status !== ContentStatus.PUBLISHED) {
      throw new NotFoundException('Không tìm thấy bài viết hoặc bài viết đã bị ẩn/xóa');
    }
    this.assertCanViewPostScope(post, viewer);
    return post;
  }

  private async assertPostInteractable(
    postId: string,
    viewer: { clanId: string; isClanHead: boolean; allowedBranchIds: string[] },
  ) {
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      select: { id: true, clanId: true, branchId: true, status: true },
    });
    if (!post || post.clanId !== viewer.clanId) {
      throw new NotFoundException('Không tìm thấy bài viết');
    }
    if (post.status !== ContentStatus.PUBLISHED) {
      throw new BadRequestException('Bài viết đã bị ẩn hoặc đã xóa, không thể tương tác');
    }
    this.assertCanViewPostScope(post, viewer);
    return post;
  }

  private buildReactionSummary(
    reactions: { accountId: string; kind: string }[],
    viewerId: string,
  ): {
    reactionCount: number;
    reactionCounts: Record<string, number>;
    myReaction: ReactionKindDto | null;
  } {
    const reactionCounts: Record<string, number> = {};
    let myReaction: ReactionKindDto | null = null;
    for (const r of reactions) {
      reactionCounts[r.kind] = (reactionCounts[r.kind] ?? 0) + 1;
      if (r.accountId === viewerId) {
        myReaction = r.kind as ReactionKindDto;
      }
    }
    return {
      reactionCount: reactions.length,
      reactionCounts,
      myReaction,
    };
  }

  private readOptionalString(
    payload: Record<string, unknown>,
    key: string,
    maxLength: number,
  ): string | undefined {
    const raw = payload[key];
    if (raw === undefined || raw === null) {
      return undefined;
    }
    if (typeof raw !== 'string') {
      throw new BadRequestException(`embedPayload.${key} phải là chuỗi ký tự`);
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      return undefined;
    }
    if (trimmed.length > maxLength) {
      throw new BadRequestException(`embedPayload.${key} tối đa ${maxLength} ký tự`);
    }
    return trimmed;
  }

  private readRequiredUuid(payload: Record<string, unknown>, key: string): string {
    const raw = payload[key];
    if (typeof raw !== 'string' || !UUID_REGEX.test(raw.trim())) {
      throw new BadRequestException(`embedPayload.${key} bắt buộc phải là UUID hợp lệ`);
    }
    return raw.trim();
  }

  private validateAndNormalizeEmbed(
    embedTypeRaw?: PostEmbedTypeDto,
    embedPayloadRaw?: Record<string, unknown> | null,
  ): { embedType: PostEmbedType; embedPayload: Record<string, unknown> | null } {
    const embedType = (embedTypeRaw ?? 'NORMAL') as PostEmbedTypeDto;
    if (!POST_EMBED_TYPES.includes(embedType)) {
      throw new BadRequestException(
        'embedType chỉ chấp nhận NORMAL, MEMORIAL, EVENT, FUNDRAISING hoặc SHARE',
      );
    }

    if (embedPayloadRaw !== undefined && embedPayloadRaw !== null) {
      if (typeof embedPayloadRaw !== 'object' || Array.isArray(embedPayloadRaw)) {
        throw new BadRequestException('embedPayload phải là object JSON hợp lệ');
      }
      const serializedSize = Buffer.byteLength(JSON.stringify(embedPayloadRaw), 'utf8');
      if (serializedSize > MAX_EMBED_PAYLOAD_BYTES) {
        throw new BadRequestException('embedPayload vượt quá giới hạn dung lượng cho phép (16KB)');
      }
    }

    if (embedType === 'NORMAL') {
      if (embedPayloadRaw && Object.keys(embedPayloadRaw).length > 0) {
        throw new BadRequestException('Bài viết loại NORMAL không được truyền embedPayload');
      }
      return { embedType: PostEmbedType.NORMAL, embedPayload: null };
    }

    if (!embedPayloadRaw || Object.keys(embedPayloadRaw).length === 0) {
      throw new BadRequestException(`Bài viết loại ${embedType} bắt buộc phải kèm embedPayload`);
    }

    switch (embedType) {
      case 'MEMORIAL': {
        const profileId = this.readRequiredUuid(embedPayloadRaw, 'profileId');
        const fullName = this.readOptionalString(embedPayloadRaw, 'fullName', 200);
        const anniversaryDate = this.readOptionalString(embedPayloadRaw, 'anniversaryDate', 64);
        const lunarDate = this.readOptionalString(embedPayloadRaw, 'lunarDate', 64);
        const note = this.readOptionalString(embedPayloadRaw, 'note', 500);
        return {
          embedType: PostEmbedType.MEMORIAL,
          embedPayload: {
            profileId,
            ...(fullName ? { fullName } : {}),
            ...(anniversaryDate ? { anniversaryDate } : {}),
            ...(lunarDate ? { lunarDate } : {}),
            ...(note ? { note } : {}),
          },
        };
      }
      case 'EVENT': {
        const eventId = this.readRequiredUuid(embedPayloadRaw, 'eventId');
        const title = this.readOptionalString(embedPayloadRaw, 'title', 200);
        const startDate = this.readOptionalString(embedPayloadRaw, 'startDate', 64);
        const location = this.readOptionalString(embedPayloadRaw, 'location', 255);
        return {
          embedType: PostEmbedType.EVENT,
          embedPayload: {
            eventId,
            ...(title ? { title } : {}),
            ...(startDate ? { startDate } : {}),
            ...(location ? { location } : {}),
          },
        };
      }
      case 'FUNDRAISING': {
        const campaignId = this.readRequiredUuid(embedPayloadRaw, 'campaignId');
        const title = this.readOptionalString(embedPayloadRaw, 'title', 200);
        const fundIdRaw = embedPayloadRaw.fundId;
        let fundId: string | undefined;
        if (fundIdRaw !== undefined && fundIdRaw !== null) {
          if (typeof fundIdRaw !== 'string' || !UUID_REGEX.test(fundIdRaw.trim())) {
            throw new BadRequestException('embedPayload.fundId phải là UUID hợp lệ');
          }
          fundId = fundIdRaw.trim();
        }
        const targetAmountRaw = embedPayloadRaw.targetAmount;
        let targetAmount: number | undefined;
        if (targetAmountRaw !== undefined && targetAmountRaw !== null) {
          if (
            typeof targetAmountRaw !== 'number' ||
            !Number.isFinite(targetAmountRaw) ||
            targetAmountRaw < 0
          ) {
            throw new BadRequestException('embedPayload.targetAmount phải là số không âm hợp lệ');
          }
          targetAmount = targetAmountRaw;
        }
        return {
          embedType: PostEmbedType.FUNDRAISING,
          embedPayload: {
            campaignId,
            ...(title ? { title } : {}),
            ...(fundId ? { fundId } : {}),
            ...(targetAmount !== undefined ? { targetAmount } : {}),
          },
        };
      }
      case 'SHARE': {
        const sharedPostIdRaw = embedPayloadRaw.sharedPostId;
        const urlRaw = embedPayloadRaw.url;
        let sharedPostId: string | undefined;
        let url: string | undefined;

        if (sharedPostIdRaw !== undefined && sharedPostIdRaw !== null) {
          if (typeof sharedPostIdRaw !== 'string' || !UUID_REGEX.test(sharedPostIdRaw.trim())) {
            throw new BadRequestException('embedPayload.sharedPostId phải là UUID hợp lệ');
          }
          sharedPostId = sharedPostIdRaw.trim();
        }
        if (urlRaw !== undefined && urlRaw !== null) {
          if (
            typeof urlRaw !== 'string' ||
            urlRaw.trim().length > 1024 ||
            !SAFE_SHARE_URL_REGEX.test(urlRaw.trim())
          ) {
            throw new BadRequestException(
              'embedPayload.url phải là đường dẫn http(s) hợp lệ (tối đa 1024 ký tự)',
            );
          }
          url = urlRaw.trim();
        }
        if (!sharedPostId && !url) {
          throw new BadRequestException(
            'Bài viết loại SHARE phải có embedPayload.sharedPostId hoặc embedPayload.url',
          );
        }
        const title = this.readOptionalString(embedPayloadRaw, 'title', 200);
        const excerpt = this.readOptionalString(embedPayloadRaw, 'excerpt', 500);
        return {
          embedType: PostEmbedType.SHARE,
          embedPayload: {
            ...(sharedPostId ? { sharedPostId } : {}),
            ...(url ? { url } : {}),
            ...(title ? { title } : {}),
            ...(excerpt ? { excerpt } : {}),
          },
        };
      }
    }
  }

  private normalizeCreateMediaItems(media?: CreatePostMediaItemDto[]) {
    if (!media || media.length === 0) {
      return [];
    }
    if (media.length > MAX_POST_MEDIA_COUNT) {
      throw new BadRequestException(`Mỗi bài viết chỉ đính kèm tối đa ${MAX_POST_MEDIA_COUNT} ảnh`);
    }

    const normalized = media.map((item, index) => {
      const fileName = item.fileName?.trim();
      if (!fileName || fileName.length > 255) {
        throw new BadRequestException('Tên tệp ảnh không hợp lệ (1..255 ký tự)');
      }
      if (!ALLOWED_IMAGE_MIME_TYPES.includes(item.mimeType)) {
        throw new BadRequestException(
          'Định dạng ảnh không được hỗ trợ (chỉ chấp nhận JPEG, PNG, WebP, GIF)',
        );
      }
      if (
        !Number.isInteger(item.sizeBytes) ||
        item.sizeBytes <= 0 ||
        item.sizeBytes > MAX_IMAGE_SIZE_BYTES
      ) {
        throw new BadRequestException('Dung lượng mỗi ảnh phải từ 1 byte đến tối đa 10MB');
      }

      const storageKey = this.storage.validateStorageKey(item.storageKey);
      const explicitThumb =
        item.thumbnailUrl !== undefined && item.thumbnailUrl !== null
          ? this.storage.validateThumbnailUrl(item.thumbnailUrl)
          : null;
      const thumbnailUrl = this.storage.resolveThumbnailUrl(storageKey, explicitThumb);

      const sortOrder = item.sortOrder ?? index;
      if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 1000) {
        throw new BadRequestException('sortOrder phải là số nguyên trong khoảng 0..1000');
      }

      const caption = item.caption?.trim() || null;
      if (caption && caption.length > 500) {
        throw new BadRequestException('Chú thích ảnh tối đa 500 ký tự');
      }

      return {
        fileName,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        storageKey,
        sortOrder,
        caption,
        thumbnailUrl,
        originalIndex: index,
      };
    });

    return normalized
      .sort((a, b) => a.sortOrder - b.sortOrder || a.originalIndex - b.originalIndex)
      .map(({ originalIndex: _originalIndex, ...rest }) => rest);
  }

  private mapMediaItem(attachment: AttachmentRecord): PostMediaItemDto {
    return {
      id: attachment.id,
      fileName: attachment.fileName,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
      storageKey: attachment.storageKey,
      url: this.storage.resolveMediaUrl(attachment.storageKey),
      thumbnailUrl: this.storage.resolveThumbnailUrl(
        attachment.storageKey,
        attachment.thumbnailUrl,
      ),
      sortOrder: attachment.sortOrder ?? 0,
      caption: attachment.caption ?? null,
      createdAt: attachment.createdAt.toISOString(),
    };
  }

  private mapPostView(
    post: {
      id: string;
      clanId: string;
      branchId: string | null;
      category: string;
      authorId: string;
      content: string;
      embedType?: PostEmbedType | null;
      embedPayload?: Prisma.JsonValue | null;
      pinned: boolean;
      official: boolean;
      createdAt: Date;
      branch?: { name: string } | null;
      author?: AuthorRelation;
      attachments?: AttachmentRecord[];
      reactions?: { accountId: string; kind: string }[];
      _count?: { comments: number };
    },
    viewerId: string,
  ): PostViewDto {
    const authorName = this.resolveAuthorName(post.author);
    const summary = this.buildReactionSummary(post.reactions ?? [], viewerId);
    const media = [...(post.attachments ?? [])]
      .sort(
        (a, b) =>
          (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
          a.createdAt.getTime() - b.createdAt.getTime() ||
          a.id.localeCompare(b.id),
      )
      .map((item) => this.mapMediaItem(item));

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
      authorId: post.authorId,
      authorName,
      content: post.content,
      embedType: (post.embedType ?? PostEmbedType.NORMAL) as PostEmbedTypeDto,
      embedPayload,
      media,
      images: media.map((m) => m.url),
      pinned: post.pinned,
      official: post.official,
      createdAt: post.createdAt.toISOString(),
      reactionCount: summary.reactionCount,
      reactionCounts: summary.reactionCounts,
      myReaction: summary.myReaction,
      commentCount: post._count?.comments ?? 0,
    };
  }

  /**
   * UC-19 (B3-04, B3-13): Đăng bài mới hỗ trợ nhiều ảnh (sortOrder, caption, thumbnailUrl)
   * và hợp đồng nội dung nhúng (embedType, embedPayload). Bài xuất bản ngay (BR-07).
   */
  async createPost(user: AuthUser, dto: CreatePostDto): Promise<PostViewDto> {
    const viewer = await this.resolveViewerContext(user);
    const content = dto.content.trim();
    if (!content) {
      throw new BadRequestException('Nội dung bài viết không được để trống');
    }

    const scope: PostScopeDto = dto.scope ?? 'TOAN_HO';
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
      if (!viewer.isClanHead && !viewer.allowedBranchIds.includes(targetBranchId)) {
        throw new ForbiddenException('Bạn không có quyền đăng bài vào chi phái khác');
      }
    }

    const { embedType, embedPayload } = this.validateAndNormalizeEmbed(
      dto.embedType,
      dto.embedPayload,
    );
    const normalizedMedia = this.normalizeCreateMediaItems(dto.media);
    const category = dto.category?.trim() || 'CHUNG';

    const created = await this.prisma.post.create({
      data: {
        clanId: viewer.clanId,
        branchId: targetBranchId,
        authorId: user.id,
        category,
        content,
        embedType,
        ...(embedPayload !== null ? { embedPayload: embedPayload as Prisma.InputJsonValue } : {}),
        status: ContentStatus.PUBLISHED,
        ...(normalizedMedia.length > 0
          ? {
              attachments: {
                create: normalizedMedia,
              },
            }
          : {}),
      },
      include: {
        branch: { select: { name: true } },
        author: { select: this.safeAuthorSelect },
        attachments: {
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          select: this.mediaAttachmentSelect,
        },
        reactions: { select: { accountId: true, kind: true } },
        _count: { select: { comments: { where: { status: ContentStatus.PUBLISHED } } } },
      },
    });

    await this.audit.log({
      actorId: user.id,
      action: 'POST_CREATED',
      entityType: 'Post',
      entityId: created.id,
      after: {
        clanId: viewer.clanId,
        branchId: targetBranchId,
        category,
        embedType,
        mediaCount: normalizedMedia.length,
      },
    });

    return this.mapPostView(created, user.id);
  }

  /**
   * UC-20 (B3-04, B3-13): Xem bảng tin phân trang con trỏ, ẩn bài HIDDEN/DELETED,
   * lọc chặt theo phạm vi chi và kèm danh sách ảnh + nội dung nhúng.
   */
  async listPosts(user: AuthUser, query: ListPostsQueryDto): Promise<PaginatedResult<PostViewDto>> {
    const viewer = await this.resolveViewerContext(user);
    const limit = query.limit ?? 20;

    const where: Prisma.PostWhereInput = {
      clanId: viewer.clanId,
      status: ContentStatus.PUBLISHED,
      ...(query.category?.trim() ? { category: query.category.trim() } : {}),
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
        author: { select: this.safeAuthorSelect },
        attachments: {
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          select: this.mediaAttachmentSelect,
        },
        reactions: { select: { accountId: true, kind: true } },
        _count: { select: { comments: { where: { status: ContentStatus.PUBLISHED } } } },
      },
    });

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? (sliced[sliced.length - 1]?.id ?? null) : null;

    return {
      items: sliced.map((row) => this.mapPostView(row, user.id)),
      nextCursor,
    };
  }

  /**
   * UC-19 mở rộng (B3-13): Lấy album ảnh dòng họ / chi theo phạm vi quyền (TOAN_HO / TRONG_CHI),
   * tự động loại bỏ ảnh thuộc bài viết đã ẩn (HIDDEN) hoặc đã xóa (DELETED).
   */
  async listAlbumMedia(
    user: AuthUser,
    query: ListAlbumMediaQueryDto,
  ): Promise<PaginatedResult<AlbumMediaItemDto>> {
    const viewer = await this.resolveViewerContext(user);
    const limit = query.limit ?? 24;

    if (query.scope === 'TOAN_HO' && query.branchId) {
      throw new BadRequestException('Không thể truyền branchId khi lọc phạm vi TOAN_HO');
    }

    const postWhere: Prisma.PostWhereInput = {
      clanId: viewer.clanId,
      status: ContentStatus.PUBLISHED,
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
        throw new ForbiddenException('Bạn không có quyền xem album ảnh của chi phái khác');
      }
      postWhere.branchId = query.branchId;
    } else if (query.scope === 'TOAN_HO') {
      postWhere.branchId = null;
    } else if (query.scope === 'TRONG_CHI') {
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
        mimeType: { startsWith: 'image/' },
        post: postWhere,
      },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { sortOrder: 'asc' }, { id: 'desc' }],
      select: {
        ...this.mediaAttachmentSelect,
        postId: true,
        post: {
          select: {
            id: true,
            branchId: true,
            category: true,
            authorId: true,
            createdAt: true,
            branch: { select: { name: true } },
            author: { select: this.safeAuthorSelect },
          },
        },
      },
    });

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? (sliced[sliced.length - 1]?.id ?? null) : null;

    return {
      items: sliced
        .filter((row) => row.post !== null)
        .map((row) => ({
          ...this.mapMediaItem(row),
          postId: row.post!.id,
          postScope: row.post!.branchId ? 'TRONG_CHI' : 'TOAN_HO',
          branchId: row.post!.branchId,
          branchName: row.post!.branch?.name ?? null,
          postCategory: row.post!.category,
          authorId: row.post!.authorId,
          authorName: this.resolveAuthorName(row.post!.author),
          postCreatedAt: row.post!.createdAt.toISOString(),
        })),
      nextCursor,
    };
  }

  /**
   * UC-19 mở rộng (B3-13): Lấy danh sách ảnh của một bài viết (chặn truy cập ngoài phạm vi hoặc bài ẩn/xóa).
   */
  async listPostMedia(user: AuthUser, postId: string): Promise<PostMediaItemDto[]> {
    const viewer = await this.resolveViewerContext(user);
    await this.assertPostReadableForMedia(postId, viewer);

    const rows = await this.prisma.attachment.findMany({
      where: { postId, mimeType: { startsWith: 'image/' } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: this.mediaAttachmentSelect,
    });

    return rows.map((row) => this.mapMediaItem(row));
  }

  /**
   * UC-19 mở rộng (B3-13): Lấy chi tiết một ảnh trong bài viết (chặn truy cập ngoài phạm vi, sai bài hoặc bài ẩn/xóa).
   */
  async getPostMediaById(
    user: AuthUser,
    postId: string,
    mediaId: string,
  ): Promise<PostMediaItemDto> {
    const viewer = await this.resolveViewerContext(user);
    await this.assertPostReadableForMedia(postId, viewer);

    const attachment = await this.prisma.attachment.findFirst({
      where: { id: mediaId, postId, mimeType: { startsWith: 'image/' } },
      select: this.mediaAttachmentSelect,
    });
    if (!attachment) {
      throw new NotFoundException('Không tìm thấy ảnh thuộc bài viết này');
    }

    return this.mapMediaItem(attachment);
  }

  /**
   * UC-21 (B3-05): Lấy danh sách bình luận công khai của một bài viết.
   */
  async listComments(user: AuthUser, postId: string): Promise<CommentViewDto[]> {
    const viewer = await this.resolveViewerContext(user);
    await this.assertPostInteractable(postId, viewer);

    const rows = await this.prisma.comment.findMany({
      where: { postId, status: ContentStatus.PUBLISHED },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: {
        author: { select: this.safeAuthorSelect },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      postId: row.postId,
      authorId: row.authorId,
      authorName: this.resolveAuthorName(row.author),
      content: row.content,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  /**
   * UC-21 (B3-05): Thêm bình luận vào bài viết (kiểm lại trạng thái PUBLISHED và quyền phạm vi trước khi lưu).
   */
  async createComment(
    user: AuthUser,
    postId: string,
    dto: CreateCommentDto,
  ): Promise<CommentViewDto> {
    const viewer = await this.resolveViewerContext(user);
    await this.assertPostInteractable(postId, viewer);

    const content = dto.content.trim();
    if (!content) {
      throw new BadRequestException('Nội dung bình luận không được để trống');
    }

    const created = await this.prisma.comment.create({
      data: {
        postId,
        authorId: user.id,
        content,
        status: ContentStatus.PUBLISHED,
      },
      include: {
        author: { select: this.safeAuthorSelect },
      },
    });

    return {
      id: created.id,
      postId: created.postId,
      authorId: created.authorId,
      authorName: this.resolveAuthorName(created.author),
      content: created.content,
      createdAt: created.createdAt.toISOString(),
    };
  }

  /**
   * UC-21 (B3-05): Thả / đổi / gỡ cảm xúc (mỗi tài khoản tối đa 1 cảm xúc cho mỗi bài).
   */
  async putReaction(
    user: AuthUser,
    postId: string,
    dto: PutReactionDto,
  ): Promise<ReactionResultDto> {
    const viewer = await this.resolveViewerContext(user);
    await this.assertPostInteractable(postId, viewer);

    const existing = await this.prisma.reaction.findUnique({
      where: { postId_accountId: { postId, accountId: user.id } },
    });

    const desiredKind = dto.kind ?? null;

    if (!desiredKind || (existing && existing.kind === desiredKind)) {
      if (existing) {
        await this.prisma.reaction
          .delete({ where: { postId_accountId: { postId, accountId: user.id } } })
          .catch((err: { code?: string }) => {
            if (err?.code !== 'P2025') throw err;
          });
      }
    } else {
      await this.prisma.reaction.upsert({
        where: { postId_accountId: { postId, accountId: user.id } },
        create: { postId, accountId: user.id, kind: desiredKind },
        update: { kind: desiredKind },
      });
    }

    const allReactions = await this.prisma.reaction.findMany({
      where: { postId },
      select: { accountId: true, kind: true },
    });

    const summary = this.buildReactionSummary(allReactions, user.id);
    return {
      postId,
      ...summary,
    };
  }
}
