import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ContentStatus, MemberStatus, PostEmbedType, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import {
  acquireNotificationGroupLocksInTx,
  buildGroupedNotificationDedupeKey,
  NotificationService,
} from '../notifications/notification.service';
import {
  buildFeedNotificationContent,
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
} from '../notifications/notification.types';
import {
  filterActivePostViewersInTx,
  PostVisibilityTarget,
} from '../notifications/post-visibility.helper';
import { PrismaService } from '../prisma/prisma.service';
import {
  DEFAULT_POST_CATEGORY,
  PostScopeDto,
  PostViewDto,
  SHARE_TARGET_TYPES,
  ShareTargetDto,
  ShareTargetTypeDto,
} from './dto';
import {
  FeedContextService,
  FeedViewerScope,
  POST_ATTACHMENT_MEDIA_SELECT,
  resolveStoredShareTargetType as resolveStoredShareTargetTypeHelper,
  SAFE_AUTHOR_SELECT,
  UUID_REGEX,
} from './feed-context.service';
import { FeedEmbedService } from './feed-embed.service';
import { FeedMediaService } from './feed-media.service';
import { FeedMentionService } from './feed-mention.service';

/**
 * Provider chuyên trách toàn bộ nghiệp vụ chia sẻ bài viết & đối tượng (`POST`, `PROFILE`, `EVENT`, `FUNDRAISING`)
 * vào bảng tin (B3-15):
 * - Đếm tổng hợp lượt chia sẻ bài viết trực tiếp ở PostgreSQL tận dụng partial expression index (PR 3B).
 * - Xác thực đối tượng chia sẻ và chặn nới rộng phạm vi nội bộ chi (`TRONG_CHI` → `TOAN_HO` / chi khác).
 * - Tạo bài chia sẻ, ghi `AuditLog`, đẩy thông báo gộp `POST_SHARED` và `POST_MENTIONED`.
 */
@Injectable()
export class FeedShareService {
  private readonly logger = new Logger(FeedShareService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    private readonly context: FeedContextService,
    private readonly media: FeedMediaService,
    private readonly embed: FeedEmbedService,
    private readonly mention: FeedMentionService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  resolveStoredShareTargetType(raw: Record<string, unknown> | null): ShareTargetTypeDto {
    return resolveStoredShareTargetTypeHelper(raw);
  }

  /**
   * B3-15 + PR 3B: Gom đếm số lượt chia sẻ đang hiển thị (`PUBLISHED`, `embedType = SHARE`) trực tiếp ở PostgreSQL
   * bằng `GROUP BY ("embedPayload"->>'targetPostId')` theo đúng phạm vi xem của người gọi.
   * Giữ hằng literal `'PUBLISHED'::"ContentStatus"` và `'SHARE'::"PostEmbedType"` để PostgreSQL planner
   * luôn khớp partial expression index `Post_clanId_share_targetPostId_published_idx`.
   */
  async aggregateShareCountsForPosts(
    postIds: readonly string[],
    viewer: FeedViewerScope,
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

  /**
   * B3-15 + PR #59 + PR 3B: Gửi thông báo gộp `POST_SHARED` cho tác giả bài viết gốc sau khi chia sẻ thành công.
   * Cô lập lỗi để không làm hỏng transaction tạo bài chia sẻ.
   */
  async dispatchPostSharedNotification(params: {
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

  async validateShareTargetInTx(
    targetType: ShareTargetTypeDto,
    targetId: string,
    viewer: FeedViewerScope,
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
        this.context.assertCanViewPostScope(sharedPost, viewer);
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

    const viewer = await this.context.resolveViewerContext(user);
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
      ? this.context.resolveValidatedCategory(dto.category)
      : dto.targetType === 'FUNDRAISING'
        ? 'KHUYEN_HOC_THANH_TICH'
        : DEFAULT_POST_CATEGORY;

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
      this.mention.dispatchMentionNotifications(user.id, resolvedMentions, {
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

    return this.context.hydrateSinglePostView(
      user,
      viewer,
      created,
      {
        mapMediaList: (attachments, mediaUrlCache) =>
          this.media.mapPostMediaList(attachments, mediaUrlCache),
        hydrateEmbedPayloads: (posts, scopeViewer, avatarCache, avatarViewer) =>
          this.embed.hydrateEmbedPayloads(
            posts,
            scopeViewer,
            this.mention.hydrateMentionsAndMaskContent.bind(this.mention),
            avatarCache,
            avatarViewer,
          ),
        aggregateReactionsForPosts: () => Promise.resolve(new Map()),
        aggregateShareCountsForPosts: () => Promise.resolve(new Map()),
        hydrateMentionsAndMaskContent: this.mention.hydrateMentionsAndMaskContent.bind(
          this.mention,
        ),
      },
      {
        includeReactions: false,
        includeShareCount: false,
        resolvedMentions,
      },
    );
  }
}
