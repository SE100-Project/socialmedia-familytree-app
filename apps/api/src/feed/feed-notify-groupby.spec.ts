import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ContentStatus, Prisma } from '@prisma/client';
import type { AuditService } from '../audit/audit.service';
import { PolicyService } from '../auth/policy.service';
import { NotificationService } from '../notifications/notification.service';
import {
  buildFeedNotificationContent,
  NOTIFICATION_TYPES,
} from '../notifications/notification.types';
import { filterActivePostViewersInTx } from '../notifications/post-visibility.helper';
import type { PrismaService } from '../prisma/prisma.service';
import { FeedService } from './feed.service';

jest.mock('../notifications/post-visibility.helper', () => ({
  ...jest.requireActual('../notifications/post-visibility.helper'),
  filterActivePostViewersInTx: jest.fn(async (_tx: unknown, _post: unknown, ids: string[]) => {
    return new Set(ids);
  }),
}));

jest.mock('../notifications/notification.service', () => ({
  ...jest.requireActual('../notifications/notification.service'),
  acquireNotificationGroupLocksInTx: jest.fn(async () => undefined),
}));

describe('FeedService notifyCommentCreatedInTx groupBy & Post share index migration (PR 3B)', () => {
  const postId = 'post-1';
  const parentCommentId = 'comment-parent-1';
  const clanId = 'clan-1';

  function createService() {
    const notifications = {
      notifyGroupedInTx: jest.fn(async () => undefined),
    };
    const service = new FeedService(
      {} as PrismaService,
      new PolicyService(),
      {} as AuditService,
      undefined,
      notifications as unknown as NotificationService,
    );
    return { service, notifications };
  }

  it('gộp thành đúng 1 truy vấn tx.comment.groupBy khi có cả COMMENT_REPLIED và POST_COMMENTED', async () => {
    const { service, notifications } = createService();
    const tx = {
      comment: {
        groupBy: jest.fn(async () => [
          { authorId: 'acc-post-author', parentCommentId: null },
          { authorId: 'acc-parent-author', parentCommentId: null },
          { authorId: 'acc-actor-1', parentCommentId: parentCommentId },
          { authorId: 'acc-actor-2', parentCommentId: parentCommentId },
          { authorId: 'acc-actor-3', parentCommentId: 'other-comment' },
          // Trùng authorId trên nhiều reply khác nhau của cùng parent phải được khử trùng lặp
          { authorId: 'acc-actor-1', parentCommentId: 'other-comment' },
        ]),
        findMany: jest.fn(),
      },
    };

    const callNotify = (
      service as unknown as {
        notifyCommentCreatedInTx: (
          txClient: Prisma.TransactionClient,
          params: {
            actorId: string;
            post: { id: string; clanId: string; branchId: string | null; authorId?: string };
            parentComment: { id: string; authorId?: string } | null;
          },
        ) => Promise<void>;
      }
    ).notifyCommentCreatedInTx.bind(service);

    await callNotify(tx as unknown as Prisma.TransactionClient, {
      actorId: 'acc-actor-1',
      post: { id: postId, clanId, branchId: null, authorId: 'acc-post-author' },
      parentComment: { id: parentCommentId, authorId: 'acc-parent-author' },
    });

    expect(tx.comment.groupBy).toHaveBeenCalledTimes(1);
    expect(tx.comment.groupBy).toHaveBeenCalledWith({
      by: ['authorId', 'parentCommentId'],
      where: {
        postId,
        status: ContentStatus.PUBLISHED,
      },
    });
    expect(tx.comment.findMany).not.toHaveBeenCalled();

    expect(notifications.notifyGroupedInTx).toHaveBeenCalledTimes(2);
    // acc-parent-author nhận COMMENT_REPLIED với 2 người (actor-1, actor-2)
    expect(notifications.notifyGroupedInTx).toHaveBeenCalledWith(tx, {
      type: NOTIFICATION_TYPES.COMMENT_REPLIED,
      recipientId: 'acc-parent-author',
      groupKey: parentCommentId,
      refId: postId,
      content: buildFeedNotificationContent(NOTIFICATION_TYPES.COMMENT_REPLIED, 2),
    });
    // acc-post-author nhận POST_COMMENTED với 4 người khác (parent-author, actor-1, actor-2, actor-3)
    expect(notifications.notifyGroupedInTx).toHaveBeenCalledWith(tx, {
      type: NOTIFICATION_TYPES.POST_COMMENTED,
      recipientId: 'acc-post-author',
      groupKey: postId,
      refId: postId,
      content: buildFeedNotificationContent(NOTIFICATION_TYPES.POST_COMMENTED, 4),
    });
  });

  it('lọc hẹp parentCommentId khi chỉ có mục tiêu COMMENT_REPLIED', async () => {
    const { service, notifications } = createService();
    const tx = {
      comment: {
        groupBy: jest.fn(async () => [
          { authorId: 'acc-parent-author', parentCommentId },
          { authorId: 'acc-actor-1', parentCommentId },
        ]),
        findMany: jest.fn(),
      },
    };

    const callNotify = (
      service as unknown as {
        notifyCommentCreatedInTx: (
          txClient: Prisma.TransactionClient,
          params: {
            actorId: string;
            post: { id: string; clanId: string; branchId: string | null; authorId?: string };
            parentComment: { id: string; authorId?: string } | null;
          },
        ) => Promise<void>;
      }
    ).notifyCommentCreatedInTx.bind(service);

    // Tác giả bài cũng là tác giả bình luận cha -> chỉ có 1 target COMMENT_REPLIED
    await callNotify(tx as unknown as Prisma.TransactionClient, {
      actorId: 'acc-actor-1',
      post: { id: postId, clanId, branchId: null, authorId: 'acc-parent-author' },
      parentComment: { id: parentCommentId, authorId: 'acc-parent-author' },
    });

    expect(tx.comment.groupBy).toHaveBeenCalledTimes(1);
    expect(tx.comment.groupBy).toHaveBeenCalledWith({
      by: ['authorId', 'parentCommentId'],
      where: {
        postId,
        status: ContentStatus.PUBLISHED,
        parentCommentId: { in: [parentCommentId] },
      },
    });
    expect(tx.comment.findMany).not.toHaveBeenCalled();
    expect(notifications.notifyGroupedInTx).toHaveBeenCalledTimes(1);
    // Loại trừ chính acc-parent-author nên chỉ còn 1 người thao tác
    expect(notifications.notifyGroupedInTx).toHaveBeenCalledWith(tx, {
      type: NOTIFICATION_TYPES.COMMENT_REPLIED,
      recipientId: 'acc-parent-author',
      groupKey: parentCommentId,
      refId: postId,
      content: buildFeedNotificationContent(NOTIFICATION_TYPES.COMMENT_REPLIED, 1),
    });
  });

  it('bình luận gốc (parentComment = null) chỉ gửi POST_COMMENTED với 1 truy vấn groupBy theo authorId', async () => {
    const { service, notifications } = createService();
    const tx = {
      comment: {
        groupBy: jest.fn(async () => [
          { authorId: 'acc-post-author' },
          { authorId: 'acc-actor-1' },
          { authorId: 'acc-actor-2' },
        ]),
        findMany: jest.fn(),
      },
    };

    const callNotify = (
      service as unknown as {
        notifyCommentCreatedInTx: (
          txClient: Prisma.TransactionClient,
          params: {
            actorId: string;
            post: { id: string; clanId: string; branchId: string | null; authorId?: string };
            parentComment: { id: string; authorId?: string } | null;
          },
        ) => Promise<void>;
      }
    ).notifyCommentCreatedInTx.bind(service);

    await callNotify(tx as unknown as Prisma.TransactionClient, {
      actorId: 'acc-actor-1',
      post: { id: postId, clanId, branchId: null, authorId: 'acc-post-author' },
      parentComment: null,
    });

    expect(tx.comment.groupBy).toHaveBeenCalledTimes(1);
    expect(tx.comment.groupBy).toHaveBeenCalledWith({
      by: ['authorId'],
      where: {
        postId,
        status: ContentStatus.PUBLISHED,
      },
    });
    expect(tx.comment.findMany).not.toHaveBeenCalled();
    expect(notifications.notifyGroupedInTx).toHaveBeenCalledTimes(1);
    expect(notifications.notifyGroupedInTx).toHaveBeenCalledWith(tx, {
      type: NOTIFICATION_TYPES.POST_COMMENTED,
      recipientId: 'acc-post-author',
      groupKey: postId,
      refId: postId,
      content: buildFeedNotificationContent(NOTIFICATION_TYPES.POST_COMMENTED, 2),
    });
  });

  it('bỏ qua thông báo khi không còn người bình luận khác, khi tự bình luận hoặc khi người nhận không đủ quyền xem', async () => {
    const { service, notifications } = createService();
    const callNotify = (
      service as unknown as {
        notifyCommentCreatedInTx: (
          txClient: Prisma.TransactionClient,
          params: {
            actorId: string;
            post: { id: string; clanId: string; branchId: string | null; authorId?: string };
            parentComment: { id: string; authorId?: string } | null;
          },
        ) => Promise<void>;
      }
    ).notifyCommentCreatedInTx.bind(service);

    // 1. Tự bình luận trên bài của mình -> thoát sớm không gọi DB
    const txSelf = { comment: { groupBy: jest.fn() } };
    await callNotify(txSelf as unknown as Prisma.TransactionClient, {
      actorId: 'acc-post-author',
      post: { id: postId, clanId, branchId: null, authorId: 'acc-post-author' },
      parentComment: null,
    });
    expect(txSelf.comment.groupBy).not.toHaveBeenCalled();
    expect(notifications.notifyGroupedInTx).not.toHaveBeenCalled();

    // 2. Người nhận bị lọc quyền xem -> thoát sớm trước khi gọi groupBy
    const mockedFilter = filterActivePostViewersInTx as jest.MockedFunction<
      typeof filterActivePostViewersInTx
    >;
    mockedFilter.mockResolvedValueOnce(new Set());
    const txIneligible = { comment: { groupBy: jest.fn() } };
    await callNotify(txIneligible as unknown as Prisma.TransactionClient, {
      actorId: 'acc-actor-1',
      post: { id: postId, clanId, branchId: 'branch-1', authorId: 'acc-post-author' },
      parentComment: null,
    });
    expect(txIneligible.comment.groupBy).not.toHaveBeenCalled();
    expect(notifications.notifyGroupedInTx).not.toHaveBeenCalled();

    // 3. groupBy chỉ trả về chính recipient (actorCount = 0) -> không gọi notifyGroupedInTx
    const txZero = {
      comment: {
        groupBy: jest.fn(async () => [{ authorId: 'acc-post-author', parentCommentId: null }]),
      },
    };
    await callNotify(txZero as unknown as Prisma.TransactionClient, {
      actorId: 'acc-actor-1',
      post: { id: postId, clanId, branchId: null, authorId: 'acc-post-author' },
      parentComment: null,
    });
    expect(txZero.comment.groupBy).toHaveBeenCalledTimes(1);
    expect(notifications.notifyGroupedInTx).not.toHaveBeenCalled();
  });

  it('migration 20261227150000_add_post_share_target_index tạo partial expression index hợp lệ và khớp literal SQL trong FeedShareService', () => {
    const sqlPath = resolve(
      __dirname,
      '../../prisma/migrations/20261227150000_add_post_share_target_index/migration.sql',
    );
    const sql = readFileSync(sqlPath, 'utf8');
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "Post_clanId_share_targetPostId_published_idx"',
    );
    expect(sql).toContain(`ON "Post" ("clanId", ("embedPayload"->>'targetPostId'))`);
    expect(sql).toContain(`"embedType" = 'SHARE'::"PostEmbedType"`);
    expect(sql).toContain(`"status" = 'PUBLISHED'::"ContentStatus"`);

    // Xác minh truy vấn aggregateShareCountsForPosts và dispatchPostSharedNotification dùng hằng literal
    // khớp predicate của partial index (để PostgreSQL planner luôn dùng index cả trên generic plan).
    const feedShareServiceSrc = readFileSync(resolve(__dirname, './feed-share.service.ts'), 'utf8');
    const publishedLiteralMatches = feedShareServiceSrc.match(
      /"status" = 'PUBLISHED'::"ContentStatus"/g,
    );
    const shareLiteralMatches = feedShareServiceSrc.match(
      /"embedType" = 'SHARE'::"PostEmbedType"/g,
    );
    expect(publishedLiteralMatches?.length).toBeGreaterThanOrEqual(2);
    expect(shareLiteralMatches?.length).toBeGreaterThanOrEqual(2);
  });
});
