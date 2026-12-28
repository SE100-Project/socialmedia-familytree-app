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
  buildVisiblePostsBranchFilter,
  filterActivePostViewersInTx,
  PostVisibilityTarget,
} from '../notifications/post-visibility.helper';
import { PrismaService } from '../prisma/prisma.service';
import {
  CommentReactionResultDto,
  CommentViewDto,
  CreateCommentDto,
  CreatePostDto,
  DEFAULT_POST_CATEGORY,
  DeleteCommentResultDto,
  DeletePostResultDto,
  ListAlbumQueryDto,
  ListCommentRepliesQueryDto,
  ListCommentsQueryDto,
  ListHomeFeedQueryDto,
  ListPostsQueryDto,
  MAX_COMMENT_DEPTH,
  MAX_MENTIONS_PER_CONTENT,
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
  REACTION_KINDS,
  ReactionKindDto,
  ReactionResultDto,
  ResolvedMentionDto,
  SHARE_TARGET_TYPES,
  ShareTargetDto,
  ShareTargetTypeDto,
  UpdateCommentDto,
  UpdatePostDto,
} from './dto';
import {
  ANONYMOUS_AUTHOR_NAME,
  DbClient,
  FeedContextService,
  FeedViewerContext,
  MENTION_TOKEN_REGEX,
  POST_ATTACHMENT_MEDIA_SELECT,
  PostViewSource,
  SAFE_AUTHOR_SELECT,
  SAFE_MEDIA_SELECT,
  SinglePostHydrationOptions,
  UUID_REGEX,
} from './feed-context.service';
import { FeedEmbedService } from './feed-embed.service';
import { FeedMediaService } from './feed-media.service';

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
 * - Hỗ trợ nhiều ảnh đính kèm (B1-13 `MediaAsset`), album ảnh theo phạm vi quyền và 5 loại nội dung nhúng (`embedType`).
 * - Hỗ trợ bình luận trả lời lồng nhau (tối đa 2 cấp), xóa mềm giữ cấu trúc cây nhánh và cảm xúc trên bình luận.
 * - Lọc tác giả an toàn: không bao giờ trả SĐT/mã tài khoản làm tên tác giả; hồ sơ `REMOVED` hiển thị `"Khuyết danh"`.
 */
@Injectable()
export class FeedService {
  private readonly logger = new Logger(FeedService.name);
  private readonly feedContext: FeedContextService;
  private readonly feedMedia: FeedMediaService;
  private readonly feedEmbed: FeedEmbedService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    @Optional() private readonly media?: MediaService,
    @Optional() private readonly notifications?: NotificationService,
    @Optional() feedContext?: FeedContextService,
    @Optional() feedMedia?: FeedMediaService,
    @Optional() feedEmbed?: FeedEmbedService,
  ) {
    this.feedContext = feedContext ?? new FeedContextService(prisma, policy, media);
    this.feedMedia = feedMedia ?? new FeedMediaService(prisma, this.feedContext, media);
    this.feedEmbed = feedEmbed ?? new FeedEmbedService(prisma, this.feedContext);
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
          AND "status" = 'PUBLISHED'::"ContentStatus"
          AND "embedType" = 'SHARE'::"PostEmbedType"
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

  private extractMentionProfileIds(
    content: string,
    explicitProfileIds?: readonly string[],
  ): string[] {
    const collected: string[] = [];
    const seen = new Set<string>();

    const addId = (raw: string) => {
      const trimmed = raw.trim().toLowerCase();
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
      const tokenId = match[1]?.toLowerCase();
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

    const byId = new Map(profiles.map((p) => [p.id.toLowerCase(), p]));
    const resolved: ResolvedMentionDto[] = [];
    const seenAccountIds = new Set<string>();

    for (const profileId of candidateProfileIds) {
      const profile = byId.get(profileId.toLowerCase());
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
        const pid = match[1]?.toLowerCase();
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
    const profileMap = new Map(profiles.map((p) => [p.id.toLowerCase(), p]));

    for (const item of items) {
      const ids = itemProfileIds.get(item.id);
      if (!ids) continue;

      const postBranchId = item.branchId !== undefined ? item.branchId : fallbackBranchId;
      const mentions: ResolvedMentionDto[] = [];
      const seenAccounts = new Set<string>();

      const sanitizedContent = item.content.replace(
        new RegExp(MENTION_TOKEN_REGEX.source, 'gi'),
        (_fullMatch, profileId: string) => {
          const profile = profileMap.get(profileId.toLowerCase());
          if (!profile || profile.status === MemberStatus.REMOVED) {
            return `@${ANONYMOUS_AUTHOR_NAME}`;
          }
          const linkedAccount = profile.account ?? profile.accountProfileLink?.account ?? null;
          const activeRoles = linkedAccount?.roles ?? [];
          // BR-13: chỉ che `@Khuyết danh` nếu hồ sơ bị `REMOVED` hoặc nằm ngoài phạm vi chi của bài viết.
          // Thành viên đã qua đời (`DECEASED`) hoặc tài khoản đang bị khóa (`LOCKED`) vẫn giữ nguyên tên hiển thị
          // trong phạm vi hợp lệ; chỉ yêu cầu `AccountStatus.ACTIVE` cho mảng `mentions` / gửi thông báo.
          const isInPostScope = this.canProfileAccountViewPostScope(
            profile.branchId ?? null,
            clanId,
            postBranchId,
            activeRoles,
          );
          if (!isInPostScope) {
            return `@${ANONYMOUS_AUTHOR_NAME}`;
          }
          if (
            linkedAccount &&
            linkedAccount.status === AccountStatus.ACTIVE &&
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
            AND "status" = 'PUBLISHED'::"ContentStatus"
            AND "embedType" = 'SHARE'::"PostEmbedType"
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
            this.hydrateMentionsAndMaskContent.bind(this),
            avatarCache,
            avatarViewer,
          ),
        aggregateReactionsForPosts: (postIds, viewerId) =>
          this.aggregateReactionsForPosts(postIds, viewerId),
        aggregateShareCountsForPosts: (postIds, scope) =>
          this.aggregateShareCountsForPosts(postIds, scope),
        hydrateMentionsAndMaskContent: this.hydrateMentionsAndMaskContent.bind(this),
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
    const mentionCandidateIds = this.extractMentionProfileIds(content, dto.mentionedProfileIds);
    const resolvedMentions = await this.resolveAllowedMentions(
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

    return this.hydrateSinglePostView(user, viewer, created, {
      includeReactions: false,
      includeShareCount: false,
      resolvedMentions,
    });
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
        this.feedContext.assertCanViewPostScope(sharedPost, viewer);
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
          select: { id: true, clanId: true, branchId: true, status: true },
        });
        if (!profile || profile.clanId !== viewer.clanId) {
          throw new NotFoundException('Không tìm thấy hồ sơ thành viên trong dòng họ để chia sẻ');
        }
        if (
          profile.branchId &&
          !viewer.isClanHead &&
          !viewer.allowedBranchIds.includes(profile.branchId)
        ) {
          throw new ForbiddenException('Bạn không có quyền chia sẻ hồ sơ của chi khác');
        }
        if (profile.status === MemberStatus.REMOVED) {
          throw new BadRequestException('Không thể chia sẻ hồ sơ đã xóa mềm (Khuyết danh)');
        }
        if (profile.branchId && profile.branchId !== targetBranchId) {
          throw new ForbiddenException(
            'Không thể chia sẻ hồ sơ nội bộ chi ra phạm vi Toàn họ hoặc sang chi khác',
          );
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

    const viewer = await this.feedContext.resolveViewerContext(user);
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
      ? this.feedContext.resolveValidatedCategory(dto.category)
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
      this.feedEmbed.hydrateEmbedPayloads(
        sliced,
        viewer,
        this.hydrateMentionsAndMaskContent.bind(this),
        avatarCache,
        avatarViewer,
      ),
      this.hydrateMentionsAndMaskContent(sliced, viewer.clanId),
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
      this.feedEmbed.hydrateEmbedPayloads(
        sliced,
        viewer,
        this.hydrateMentionsAndMaskContent.bind(this),
        avatarCache,
        avatarViewer,
      ),
      this.hydrateMentionsAndMaskContent(sliced, viewer.clanId),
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
  async listMentionCandidates(
    user: AuthUser,
    query: MentionCandidatesQueryDto = {},
  ): Promise<MentionCandidateDto[]> {
    const viewer = await this.feedContext.resolveViewerContext(user);
    const limit = Math.min(Math.max(query.limit ?? 10, 1), 20);
    let targetBranchId: string | null = null;

    if (query.postId) {
      const post = await this.feedContext.assertPostInteractable(query.postId, viewer);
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
      const avatarUrl = await this.feedContext.resolveAuthorAvatarUrl(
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
    const viewer = await this.feedContext.resolveViewerContext(user);
    const post = await this.feedContext.assertPostInteractable(postId, viewer);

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

    const visibleFilter = this.feedContext.buildVisibleCommentFilter();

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
          ? await this.feedContext.resolveAuthorAvatarUrl(row.author, avatarViewer, avatarCache)
          : null;
        const mentionData = isPublished ? mentionHydration.get(row.id) : undefined;
        return this.feedContext.mapCommentView(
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
    const viewer = await this.feedContext.resolveViewerContext(user);
    const content = dto.content?.trim() ?? '';
    if (!content) {
      throw new BadRequestException('Nội dung bình luận không được để trống');
    }

    const parentCommentId = dto.parentCommentId ?? null;
    const mentionCandidateIds = this.extractMentionProfileIds(content, dto.mentionedProfileIds);

    const {
      comment: created,
      resolvedMentions,
      postBranchId,
    } = await this.prisma.$transaction(async (tx) => {
      const post = await this.feedContext.assertPostInteractable(postId, viewer, tx);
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

      return { comment, resolvedMentions: resolvedInTx, postBranchId: post.branchId };
    });

    await this.dispatchMentionNotifications(user.id, resolvedMentions, {
      postId,
      groupKey: created.id,
    });

    const [avatarUrl, mentionHydration] = await Promise.all([
      this.feedContext.resolveAuthorAvatarUrl(created.author, {
        user,
        clanId: viewer.clanId,
        isClanHead: viewer.isClanHead,
        viewerBranchId: viewer.profile?.branchId ?? null,
      }),
      this.hydrateMentionsAndMaskContent([created], viewer.clanId, postBranchId).catch((err) => {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `Không thể hydrate token nhắc tên sau khi tạo bình luận (${created.id}): ${message}`,
        );
        return new Map<string, { content: string; mentions: ResolvedMentionDto[] }>();
      }),
    ]);

    const hydrated = mentionHydration.get(created.id);
    const resolvedByProfileId = new Map(
      resolvedMentions.map((m) => [m.profileId.toLowerCase(), m]),
    );
    const finalContent = hydrated
      ? hydrated.content
      : created.content.replace(
          new RegExp(MENTION_TOKEN_REGEX.source, 'gi'),
          (_fullMatch, profileId: string) => {
            const resolved = resolvedByProfileId.get(profileId.toLowerCase());
            return resolved
              ? `@[${resolved.fullName}](${resolved.profileId})`
              : `@${ANONYMOUS_AUTHOR_NAME}`;
          },
        );
    return this.feedContext.mapCommentView(
      finalContent !== created.content ? { ...created, content: finalContent } : created,
      undefined,
      avatarUrl,
      resolvedMentions,
    );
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

    if (wantsEditContent && wantsStatusChange) {
      throw new BadRequestException(
        'Không thể gộp sửa nội dung và thay đổi trạng thái kiểm duyệt bình luận trong cùng một yêu cầu',
      );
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

    const viewer = await this.feedContext.resolveViewerContext(user);
    const reason = this.feedContext.normalizeModerationReason(dto.reason);
    const visibleFilter = this.feedContext.buildVisibleCommentFilter();

    const { comment: updated, postBranchId } = await this.prisma.$transaction(async (tx) => {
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
      this.feedContext.assertCanViewPostScope(existing.post, viewer);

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

      if (existing.post.status === ContentStatus.HIDDEN && !isScopeManager) {
        throw new BadRequestException('Bài viết đã bị ẩn, không thể thao tác bình luận');
      }

      if (wantsEditContent && existing.post.status !== ContentStatus.PUBLISHED) {
        throw new BadRequestException('Bài viết đã bị ẩn, không thể chỉnh sửa bình luận');
      }

      if (existing.status === ContentStatus.DELETED) {
        throw new BadRequestException(
          'Bình luận đã bị xóa, không thể chỉnh sửa hoặc thay đổi trạng thái',
        );
      }

      if (
        wantsStatusChange &&
        dto.status === ContentStatus.DELETED &&
        existing.status === ContentStatus.HIDDEN &&
        !isScopeManager
      ) {
        throw new BadRequestException(
          'Bình luận đang bị quản lý ẩn để kiểm duyệt, tác giả không thể tự xóa',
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
        return { comment: existing, postBranchId: existing.post.branchId };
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

      return { comment: saved, postBranchId: existing.post.branchId };
    });

    const isPublished = (updated.status ?? ContentStatus.PUBLISHED) === ContentStatus.PUBLISHED;
    const [reactionSummaries, avatarUrl, mentionHydration] = await Promise.all([
      isPublished
        ? this.aggregateReactionsForComments([updated.id], user.id)
        : Promise.resolve(new Map()),
      isPublished
        ? this.feedContext.resolveAuthorAvatarUrl(updated.author, {
            user,
            clanId: viewer.clanId,
            isClanHead: viewer.isClanHead,
            viewerBranchId: viewer.profile?.branchId ?? null,
          })
        : Promise.resolve(null),
      isPublished
        ? this.hydrateMentionsAndMaskContent([updated], viewer.clanId, postBranchId)
        : Promise.resolve(new Map()),
    ]);
    const mentionData = isPublished ? mentionHydration.get(updated.id) : undefined;
    return this.feedContext.mapCommentView(
      mentionData ? { ...updated, content: mentionData.content } : updated,
      reactionSummaries.get(updated.id),
      avatarUrl,
      mentionData?.mentions,
    );
  }

  private async executeSoftDeleteCommentInTx(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    viewer: { clanId: string; isClanHead: boolean; allowedBranchIds: string[] },
    commentId: string,
    expectedPostId: string | null,
    reason: string | null,
  ): Promise<DeleteCommentResultDto> {
    const visibleFilter = this.feedContext.buildVisibleCommentFilter();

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
      const foundPost = await tx.post.findUnique({
        where: { id: expectedPostId },
        select: { id: true, clanId: true, branchId: true, status: true },
      });
      if (!foundPost || foundPost.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy bài viết');
      }
      this.feedContext.assertCanViewPostScope(foundPost, viewer);
      post = foundPost;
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
      this.feedContext.assertCanViewPostScope(existing.post, viewer);
      post = existing.post;
    }

    const isAuthor = existing.authorId === user.id;
    const isScopeManager = this.policy.canManageBranch(user, post.clanId, post.branchId);
    const canDelete = this.policy.canModeratePost(
      user,
      post.clanId,
      post.branchId,
      existing.authorId,
    );

    if (!canDelete) {
      throw new ForbiddenException('Bạn không có quyền xóa bình luận này');
    }

    if (post.status === ContentStatus.DELETED) {
      throw new BadRequestException('Bài viết đã bị xóa, không thể thao tác bình luận');
    }

    if (post.status === ContentStatus.HIDDEN && !isScopeManager) {
      throw new BadRequestException('Bài viết đã bị ẩn, không thể thao tác bình luận');
    }

    if (existing.status === ContentStatus.DELETED) {
      throw new BadRequestException('Bình luận này đã bị xóa trước đó');
    }

    if (existing.status === ContentStatus.HIDDEN && !isScopeManager) {
      throw new BadRequestException(
        'Bình luận đang bị quản lý ẩn để kiểm duyệt, tác giả không thể tự xóa',
      );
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
    const viewer = await this.feedContext.resolveViewerContext(user);
    const reason = this.feedContext.normalizeModerationReason(dto?.reason, queryReason);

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
    const viewer = await this.feedContext.resolveViewerContext(user);
    const reason = this.feedContext.normalizeModerationReason(dto?.reason, queryReason);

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
    this.feedContext.assertValidReactionKind(desiredKind);

    const viewer = await this.feedContext.resolveViewerContext(user);

    return this.prisma.$transaction(async (tx) => {
      const post = await this.feedContext.assertPostInteractable(postId, viewer, tx);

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
    this.feedContext.assertValidReactionKind(desiredKind);

    const viewer = await this.feedContext.resolveViewerContext(user);

    return this.prisma.$transaction(async (tx) => {
      const post = await this.feedContext.assertPostInteractable(postId, viewer, tx);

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

    const hasPostCommentedTarget = activeTargets.some(
      (t) => t.type === NOTIFICATION_TYPES.POST_COMMENTED,
    );
    const replyParentIds = activeTargets
      .filter((t) => t.type === NOTIFICATION_TYPES.COMMENT_REPLIED)
      .map((t) => t.groupKey);

    const postCommentActorIds = new Set<string>();
    const replyActorsByParent = new Map<string, Set<string>>();

    if (hasPostCommentedTarget && replyParentIds.length === 0) {
      const postCommentActors = await tx.comment.groupBy({
        by: ['authorId'],
        where: {
          postId: params.post.id,
          status: ContentStatus.PUBLISHED,
        },
      });
      for (const row of postCommentActors) {
        postCommentActorIds.add(row.authorId);
      }
    } else {
      const groupedActors = await tx.comment.groupBy({
        by: ['authorId', 'parentCommentId'],
        where: {
          postId: params.post.id,
          status: ContentStatus.PUBLISHED,
          ...(!hasPostCommentedTarget ? { parentCommentId: { in: replyParentIds } } : {}),
        },
      });

      for (const row of groupedActors) {
        if (hasPostCommentedTarget) {
          postCommentActorIds.add(row.authorId);
        }
        if (row.parentCommentId) {
          let actors = replyActorsByParent.get(row.parentCommentId);
          if (!actors) {
            actors = new Set<string>();
            replyActorsByParent.set(row.parentCommentId, actors);
          }
          actors.add(row.authorId);
        }
      }
    }

    for (const target of activeTargets) {
      const actorSet =
        target.type === NOTIFICATION_TYPES.COMMENT_REPLIED
          ? replyActorsByParent.get(target.groupKey)
          : postCommentActorIds;

      const actorCount = actorSet
        ? actorSet.size - (actorSet.has(target.recipientId) ? 1 : 0)
        : 0;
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
