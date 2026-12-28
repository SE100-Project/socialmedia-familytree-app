import { ContentStatus, Prisma } from '@prisma/client';
import type { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import type { NotificationService } from '../notifications/notification.service';
import type { PrismaService } from '../prisma/prisma.service';
import { CommentService } from './comment.service';
import { FeedContextService } from './feed-context.service';
import { FeedMentionService } from './feed-mention.service';
import { FeedService } from './feed.service';
import { ReactionService } from './reaction.service';

describe('ReactionService & CommentService delegation (PR 3C-5)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const postId = 'aaaa0000-0000-4000-8000-000000000001';
  const commentId = 'bbbb0000-0000-4000-8000-000000000001';

  const user: AuthUser = {
    id: 'acc-1',
    profileId: 'prof-1',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-1' }],
    roles: [],
  };

  describe('ReactionService aggregation', () => {
    it('gom cảm xúc bài viết và bình luận bằng groupBy, trả Map rỗng khi đầu vào rỗng', async () => {
      const prisma = {
        reaction: {
          groupBy: jest.fn(async () => [
            { postId, kind: 'LOVE', _count: { _all: 2 } },
            { postId, kind: 'LIKE', _count: { _all: 1 } },
          ]),
          findMany: jest.fn(async () => [{ postId, kind: 'LOVE' }]),
        },
        commentReaction: {
          groupBy: jest.fn(async () => [{ commentId, kind: 'CARE', _count: { _all: 3 } }]),
          findMany: jest.fn(async () => [{ commentId, kind: 'CARE' }]),
        },
      };
      const context = new FeedContextService(
        prisma as unknown as PrismaService,
        new PolicyService(),
      );
      const service = new ReactionService(
        prisma as unknown as PrismaService,
        { log: jest.fn() } as unknown as AuditService,
        context,
      );

      expect((await service.aggregateReactionsForPosts([], user.id)).size).toBe(0);
      expect((await service.aggregateReactionsForComments([], user.id)).size).toBe(0);
      expect(prisma.reaction.groupBy).not.toHaveBeenCalled();
      expect(prisma.commentReaction.groupBy).not.toHaveBeenCalled();

      const postMap = await service.aggregateReactionsForPosts([postId], user.id);
      expect(postMap.get(postId)).toEqual({
        reactionCount: 3,
        reactionCounts: { LOVE: 2, LIKE: 1 },
        myReaction: 'LOVE',
      });

      const commentMap = await service.aggregateReactionsForComments([commentId], user.id);
      expect(commentMap.get(commentId)).toEqual({
        reactionCount: 3,
        reactionCounts: { CARE: 3 },
        myReaction: 'CARE',
      });
    });
  });

  describe('FeedService delegation to CommentService & ReactionService', () => {
    it('ủy quyền đầy đủ các method bình luận và cảm xúc sang service được inject', async () => {
      const fakeReaction = {
        putReaction: jest.fn(async () => ({
          postId,
          myReaction: 'LIKE',
          reactionCount: 1,
          reactionCounts: { LIKE: 1 },
        })),
        putCommentReaction: jest.fn(async () => ({
          postId,
          commentId,
          myReaction: 'LOVE',
          reactionCount: 1,
          reactionCounts: { LOVE: 1 },
        })),
      } as unknown as ReactionService;

      const fakeComment = {
        listComments: jest.fn(async () => ({ items: [], nextCursor: null })),
        listCommentReplies: jest.fn(async () => ({ items: [], nextCursor: null })),
        createComment: jest.fn(async () => ({ id: commentId })),
        updateComment: jest.fn(async () => ({ id: commentId })),
        deleteCommentById: jest.fn(async () => ({
          id: commentId,
          postId,
          status: ContentStatus.DELETED,
          preservedChildren: false,
          replyCount: 0,
        })),
        softDeleteComment: jest.fn(async () => ({
          id: commentId,
          postId,
          status: ContentStatus.DELETED,
          preservedChildren: false,
          replyCount: 0,
        })),
      } as unknown as CommentService;

      const feedService = new FeedService(
        {} as PrismaService,
        new PolicyService(),
        {} as AuditService,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        fakeReaction,
        fakeComment,
      );

      await feedService.listComments(user, postId, { limit: 10 });
      await feedService.listCommentReplies(user, postId, commentId, { limit: 5 });
      await feedService.createComment(user, postId, { content: 'Hay quá' });
      await feedService.updateComment(user, commentId, { content: 'Sửa lại' });
      await feedService.deleteCommentById(user, commentId, { reason: 'Vi phạm' });
      await feedService.softDeleteComment(user, postId, commentId, { reason: 'Vi phạm' });
      await feedService.putReaction(user, postId, { kind: 'LIKE' });
      await feedService.putCommentReaction(user, postId, commentId, { kind: 'LOVE' });

      expect(fakeComment.listComments).toHaveBeenCalledWith(user, postId, { limit: 10 });
      expect(fakeComment.listCommentReplies).toHaveBeenCalledWith(user, postId, commentId, {
        limit: 5,
      });
      expect(fakeComment.createComment).toHaveBeenCalledWith(user, postId, { content: 'Hay quá' });
      expect(fakeComment.updateComment).toHaveBeenCalledWith(user, commentId, {
        content: 'Sửa lại',
      });
      expect(fakeComment.deleteCommentById).toHaveBeenCalledWith(
        user,
        commentId,
        { reason: 'Vi phạm' },
        undefined,
      );
      expect(fakeComment.softDeleteComment).toHaveBeenCalledWith(
        user,
        postId,
        commentId,
        { reason: 'Vi phạm' },
        undefined,
      );
      expect(fakeReaction.putReaction).toHaveBeenCalledWith(user, postId, { kind: 'LIKE' });
      expect(fakeReaction.putCommentReaction).toHaveBeenCalledWith(user, postId, commentId, {
        kind: 'LOVE',
      });
    });

    it('CommentService.notifyCommentCreatedInTx thoát sớm khi không có NotificationService', async () => {
      const prisma = {} as PrismaService;
      const policy = new PolicyService();
      const audit = { log: jest.fn() } as unknown as AuditService;
      const context = new FeedContextService(prisma, policy);
      const mention = new FeedMentionService(prisma, context);
      const reactions = new ReactionService(prisma, audit, context);
      const commentService = new CommentService(
        prisma,
        policy,
        audit,
        context,
        mention,
        reactions,
        undefined as unknown as NotificationService,
      );

      const tx = { comment: { groupBy: jest.fn() } } as unknown as Prisma.TransactionClient;
      await commentService.notifyCommentCreatedInTx(tx, {
        actorId: 'acc-1',
        post: {
          id: postId,
          clanId,
          branchId: null,
          status: ContentStatus.PUBLISHED,
          authorId: 'acc-2',
        },
        parentComment: null,
      });
      expect(tx.comment.groupBy).not.toHaveBeenCalled();
    });
  });
});
