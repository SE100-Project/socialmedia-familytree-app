import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ContentStatus, Prisma } from '@prisma/client';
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
  FeedGroupedNotificationType,
  NOTIFICATION_TYPES,
} from '../notifications/notification.types';
import {
  filterActivePostViewersInTx,
  PostVisibilityTarget,
} from '../notifications/post-visibility.helper';
import { PrismaService } from '../prisma/prisma.service';
import {
  CommentViewDto,
  CreateCommentDto,
  DeleteCommentResultDto,
  ListCommentRepliesQueryDto,
  ListCommentsQueryDto,
  MAX_COMMENT_DEPTH,
  ModerateContentDto,
  PaginatedCommentsResponseDto,
  ResolvedMentionDto,
  UpdateCommentDto,
} from './dto';
import {
  ANONYMOUS_AUTHOR_NAME,
  FeedContextService,
  FeedViewerScope,
  MENTION_TOKEN_REGEX,
  SAFE_AUTHOR_SELECT,
} from './feed-context.service';
import { FeedMentionService } from './feed-mention.service';
import { ReactionService } from './reaction.service';

/**
 * Provider chuyên trách toàn bộ nghiệp vụ bình luận (UC-21, UC-23, UC-24 / B3-05, B3-08, B3-14):
 * - Bình luận gốc và trả lời lồng nhau (giới hạn `MAX_COMMENT_DEPTH = 2`).
 * - Chỉnh sửa, kiểm duyệt ẩn/khôi phục và xóa mềm giữ nguyên cấu trúc cây nhánh con kèm `AuditLog`.
 * - Thông báo gộp `POST_COMMENTED` / `COMMENT_REPLIED` dùng 1 truy vấn `groupBy` (PR 3B).
 */
@Injectable()
export class CommentService {
  private readonly logger = new Logger(CommentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    private readonly context: FeedContextService,
    private readonly mention: FeedMentionService,
    private readonly reactions: ReactionService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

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
    const viewer = await this.context.resolveViewerContext(user);
    const post = await this.context.assertPostInteractable(postId, viewer);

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

    const visibleFilter = this.context.buildVisibleCommentFilter();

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
      this.reactions.aggregateReactionsForComments(publishedIds, user.id),
      this.mention.hydrateMentionsAndMaskContent(publishedRows, viewer.clanId, post.branchId),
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
          ? await this.context.resolveAuthorAvatarUrl(row.author, avatarViewer, avatarCache)
          : null;
        const mentionData = isPublished ? mentionHydration.get(row.id) : undefined;
        return this.context.mapCommentView(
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
    const viewer = await this.context.resolveViewerContext(user);
    const content = dto.content?.trim() ?? '';
    if (!content) {
      throw new BadRequestException('Nội dung bình luận không được để trống');
    }

    const parentCommentId = dto.parentCommentId ?? null;
    const mentionCandidateIds = this.mention.extractMentionProfileIds(
      content,
      dto.mentionedProfileIds,
    );

    const {
      comment: created,
      resolvedMentions,
      postBranchId,
    } = await this.prisma.$transaction(async (tx) => {
      const post = await this.context.assertPostInteractable(postId, viewer, tx);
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
      const resolvedInTx = await this.mention.resolveAllowedMentions(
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

    await this.mention.dispatchMentionNotifications(user.id, resolvedMentions, {
      postId,
      groupKey: created.id,
    });

    const [avatarUrl, mentionHydration] = await Promise.all([
      this.context.resolveAuthorAvatarUrl(created.author, {
        user,
        clanId: viewer.clanId,
        isClanHead: viewer.isClanHead,
        viewerBranchId: viewer.profile?.branchId ?? null,
      }),
      this.mention
        .hydrateMentionsAndMaskContent([created], viewer.clanId, postBranchId)
        .catch((err) => {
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
    return this.context.mapCommentView(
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

    const viewer = await this.context.resolveViewerContext(user);
    const reason = this.context.normalizeModerationReason(dto.reason);
    const visibleFilter = this.context.buildVisibleCommentFilter();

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
      this.context.assertCanViewPostScope(existing.post, viewer);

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
        ? this.reactions.aggregateReactionsForComments([updated.id], user.id)
        : Promise.resolve(new Map()),
      isPublished
        ? this.context.resolveAuthorAvatarUrl(updated.author, {
            user,
            clanId: viewer.clanId,
            isClanHead: viewer.isClanHead,
            viewerBranchId: viewer.profile?.branchId ?? null,
          })
        : Promise.resolve(null),
      isPublished
        ? this.mention.hydrateMentionsAndMaskContent([updated], viewer.clanId, postBranchId)
        : Promise.resolve(new Map()),
    ]);
    const mentionData = isPublished ? mentionHydration.get(updated.id) : undefined;
    return this.context.mapCommentView(
      mentionData ? { ...updated, content: mentionData.content } : updated,
      reactionSummaries.get(updated.id),
      avatarUrl,
      mentionData?.mentions,
    );
  }

  async executeSoftDeleteCommentInTx(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    viewer: FeedViewerScope,
    commentId: string,
    expectedPostId: string | null,
    reason: string | null,
  ): Promise<DeleteCommentResultDto> {
    const visibleFilter = this.context.buildVisibleCommentFilter();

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
      this.context.assertCanViewPostScope(foundPost, viewer);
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
      this.context.assertCanViewPostScope(existing.post, viewer);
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
    const viewer = await this.context.resolveViewerContext(user);
    const reason = this.context.normalizeModerationReason(dto?.reason, queryReason);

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
    const viewer = await this.context.resolveViewerContext(user);
    const reason = this.context.normalizeModerationReason(dto?.reason, queryReason);

    return this.prisma.$transaction((tx) =>
      this.executeSoftDeleteCommentInTx(tx, user, viewer, commentId, postId, reason),
    );
  }

  /**
   * Thông báo gộp khi bình luận / trả lời bài viết (B1-20 / UC-27 mở rộng + PR 3B):
   * - Bình luận gốc: báo tác giả bài (`POST_COMMENTED`).
   * - Trả lời: báo tác giả bình luận cha (`COMMENT_REPLIED`, ưu tiên nếu trùng tác giả bài)
   *   và tác giả bài (`POST_COMMENTED`).
   * - Không tự báo; chỉ gửi người nhận ACTIVE còn quyền xem bài.
   * - Lấy khóa `pg_advisory_xact_lock` theo thứ tự sắp xếp của `dedupeKey` TRƯỚC khi đếm từ DB
   *   bằng đúng 1 truy vấn `groupBy` để hai hành động đồng thời không đếm thiếu và không tạo deadlock.
   */
  async notifyCommentCreatedInTx(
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

      const actorCount = actorSet ? actorSet.size - (actorSet.has(target.recipientId) ? 1 : 0) : 0;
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
}
