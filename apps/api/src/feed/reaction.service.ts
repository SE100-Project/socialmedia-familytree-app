import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ContentStatus, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import {
  acquireNotificationGroupLocksInTx,
  buildGroupedNotificationDedupeKey,
  NotificationService,
} from '../notifications/notification.service';
import {
  buildFeedNotificationContent,
  NOTIFICATION_TYPES,
  REACTION_RERAISE_COOLDOWN_MS,
} from '../notifications/notification.types';
import {
  filterActivePostViewersInTx,
  PostVisibilityTarget,
} from '../notifications/post-visibility.helper';
import { PrismaService } from '../prisma/prisma.service';
import {
  CommentReactionResultDto,
  PutReactionDto,
  ReactionKindDto,
  ReactionResultDto,
} from './dto';
import { DbClient, FeedContextService, ReactionSummary } from './feed-context.service';

/**
 * Provider chuyên trách cảm xúc trên bài viết và bình luận (UC-21 / B3-05, B3-14):
 * - Gom tổng hợp cảm xúc bằng `groupBy` theo lô cho bài viết và bình luận.
 * - Thả / đổi / gỡ cảm xúc trong transaction, ghi `AuditLog` khi có thay đổi và đẩy thông báo gộp
 *   `POST_REACTED` / `COMMENT_REACTED` (có cooldown 10 phút cho dòng đã đọc).
 */
@Injectable()
export class ReactionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly context: FeedContextService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  async aggregateReactionsForPosts(
    postIds: readonly string[],
    viewerId: string,
  ): Promise<Map<string, ReactionSummary>> {
    const summaryByPostId = new Map<string, ReactionSummary>();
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

  async aggregateReactionsForComments(
    commentIds: readonly string[],
    viewerId: string,
    db: DbClient = this.prisma,
  ): Promise<Map<string, ReactionSummary>> {
    const summaryByCommentId = new Map<string, ReactionSummary>();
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
    this.context.assertValidReactionKind(desiredKind);

    const viewer = await this.context.resolveViewerContext(user);

    return this.prisma.$transaction(async (tx) => {
      const post = await this.context.assertPostInteractable(postId, viewer, tx);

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
    this.context.assertValidReactionKind(desiredKind);

    const viewer = await this.context.resolveViewerContext(user);

    return this.prisma.$transaction(async (tx) => {
      const post = await this.context.assertPostInteractable(postId, viewer, tx);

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
   * Thông báo gộp khi có cảm xúc mới trên bài viết (B1-20 / UC-27 mở rộng):
   * - Chỉ gọi khi trước đó người thao tác chưa thả cảm xúc; đổi/bỏ cảm xúc không gọi.
   * - Áp dụng cooldown 10 phút cho dòng đã đọc (`REACTION_RERAISE_COOLDOWN_MS`).
   */
  async notifyPostReactedInTx(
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
  async notifyCommentReactedInTx(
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
