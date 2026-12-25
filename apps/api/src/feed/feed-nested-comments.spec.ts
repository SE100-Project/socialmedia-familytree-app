import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { ContentStatus, MemberStatus, RoleType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCommentDto, ListCommentsQueryDto, MAX_COMMENT_DEPTH } from './dto';
import { FeedController } from './feed.controller';
import { FeedService } from './feed.service';

interface InMemoryComment {
  id: string;
  postId: string;
  authorId: string;
  parentCommentId: string | null;
  depth: number;
  content: string;
  status: ContentStatus;
  createdAt: Date;
  updatedAt: Date;
  author: {
    id: string;
    displayName: string | null;
    profile: {
      id: string;
      fullName: string;
      status: MemberStatus;
      branchId: string | null;
      generation: number | null;
    } | null;
  };
}

interface InMemoryCommentReaction {
  id: string;
  commentId: string;
  accountId: string;
  kind: string;
  createdAt: Date;
}

describe('FeedService Nested Comments, Soft-Delete & Comment Reactions (B3-14 / UC-21 mở rộng)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const branchB = '33333333-3333-4333-8333-333333333333';
  const postPublicId = '44444444-4444-4444-8444-444444444441';
  const postBranchAId = '44444444-4444-4444-8444-444444444442';
  const postBranchBId = '44444444-4444-4444-8444-444444444443';
  const postHiddenId = '44444444-4444-4444-8444-444444444444';
  const postDeletedId = '44444444-4444-4444-8444-444444444445';

  const memberA: AuthUser = {
    id: 'acc-member-a',
    profileId: 'prof-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-a' }],
    roles: [],
  };

  const memberA2: AuthUser = {
    id: 'acc-member-a2',
    profileId: 'prof-a2',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-a2' }],
    roles: [],
  };

  const branchHeadA: AuthUser = {
    id: 'acc-branch-head-a',
    profileId: 'prof-bh-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-bh-a' }],
    roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchA }],
  };

  const clanHead: AuthUser = {
    id: 'acc-clan-head',
    profileId: 'prof-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  function makeStatefulHarness() {
    let seq = 1;
    let tick = new Date('2026-12-20T10:00:00.000Z').getTime();
    const nextUuid = () => `55550000-0000-4000-8000-${String(seq++).padStart(12, '0')}`;
    const nextDate = () => new Date((tick += 1000));

    const posts = new Map<
      string,
      { id: string; clanId: string; branchId: string | null; status: ContentStatus }
    >([
      [postPublicId, { id: postPublicId, clanId, branchId: null, status: ContentStatus.PUBLISHED }],
      [
        postBranchAId,
        { id: postBranchAId, clanId, branchId: branchA, status: ContentStatus.PUBLISHED },
      ],
      [
        postBranchBId,
        { id: postBranchBId, clanId, branchId: branchB, status: ContentStatus.PUBLISHED },
      ],
      [postHiddenId, { id: postHiddenId, clanId, branchId: null, status: ContentStatus.HIDDEN }],
      [
        postDeletedId,
        { id: postDeletedId, clanId, branchId: branchA, status: ContentStatus.DELETED },
      ],
    ]);

    const comments: InMemoryComment[] = [];
    const commentReactions: InMemoryCommentReaction[] = [];

    const hasPublishedDescendant = (commentId: string): boolean => {
      const directReplies = comments.filter((c) => c.parentCommentId === commentId);
      return directReplies.some(
        (child) => child.status === ContentStatus.PUBLISHED || hasPublishedDescendant(child.id),
      );
    };

    const isVisibleInTree = (comment: InMemoryComment): boolean =>
      comment.status === ContentStatus.PUBLISHED || hasPublishedDescendant(comment.id);

    const visibleReplyCount = (commentId: string): number =>
      comments.filter((c) => c.parentCommentId === commentId && isVisibleInTree(c)).length;

    const authorOf = (accountId: string) => ({
      id: accountId,
      displayName: `Người dùng ${accountId}`,
      profile: {
        id: `prof-${accountId}`,
        fullName:
          accountId === memberA.id
            ? 'Nguyễn Văn An'
            : accountId === memberA2.id
              ? 'Nguyễn Thị Bình'
              : 'Trưởng họ Nguyễn',
        status: MemberStatus.ALIVE,
        branchId: branchA,
        generation: 4,
      },
    });

    const prisma: any = {
      memberProfile: {
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          branchId: branchA,
          fullName: 'Nguyễn Văn An',
        })),
      },
      post: {
        findUnique: jest.fn(
          async ({ where }: { where: { id: string } }) => posts.get(where.id) ?? null,
        ),
      },
      comment: {
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
          const found = comments.find((c) => c.id === where.id);
          if (!found) return null;
          return {
            ...found,
            _count: { replies: visibleReplyCount(found.id) },
          };
        }),
        create: jest.fn(async ({ data }: { data: any }) => {
          const now = nextDate();
          const row: InMemoryComment = {
            id: nextUuid(),
            postId: data.postId,
            authorId: data.authorId,
            parentCommentId: data.parentCommentId ?? null,
            depth: data.depth ?? 0,
            content: data.content,
            status: data.status ?? ContentStatus.PUBLISHED,
            createdAt: now,
            updatedAt: now,
            author: authorOf(data.authorId),
          };
          comments.push(row);
          return { ...row, _count: { replies: 0 } };
        }),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: any }) => {
          const idx = comments.findIndex((c) => c.id === where.id);
          if (idx === -1) throw new Error('Comment not found');
          comments[idx] = { ...comments[idx], ...data, updatedAt: nextDate() };
          return { ...comments[idx] };
        }),
        findMany: jest.fn(async (args: any) => {
          let rows = comments.filter((c) => {
            if (args?.where?.postId && c.postId !== args.where.postId) return false;
            if ('parentCommentId' in (args?.where ?? {})) {
              if (c.parentCommentId !== args.where.parentCommentId) return false;
            }
            if (args?.where?.AND) {
              if (!isVisibleInTree(c)) return false;
            }
            return true;
          });

          rows = [...rows].sort((a, b) => {
            const td = a.createdAt.getTime() - b.createdAt.getTime();
            return td !== 0 ? td : a.id.localeCompare(b.id);
          });

          if (args?.cursor?.id) {
            const idx = rows.findIndex((r) => r.id === args.cursor.id);
            rows = idx >= 0 ? rows.slice(idx + (args.skip ?? 0)) : [];
          }
          if (args?.take !== undefined) {
            rows = rows.slice(0, args.take);
          }

          return rows.map((row) => ({
            ...row,
            _count: { replies: visibleReplyCount(row.id) },
          }));
        }),
      },
      commentReaction: {
        findUnique: jest.fn(
          async ({
            where,
          }: {
            where: { commentId_accountId: { commentId: string; accountId: string } };
          }) =>
            commentReactions.find(
              (r) =>
                r.commentId === where.commentId_accountId.commentId &&
                r.accountId === where.commentId_accountId.accountId,
            ) ?? null,
        ),
        createMany: jest.fn(async ({ data }: any) => {
          const fresh = data.filter(
            (row: any) =>
              !commentReactions.some(
                (r) => r.commentId === row.commentId && r.accountId === row.accountId,
              ),
          );
          for (const row of fresh) {
            commentReactions.push({ id: nextUuid(), ...row, createdAt: nextDate() });
          }
          return { count: fresh.length };
        }),
        updateMany: jest.fn(async ({ where, data }: any) => {
          const rows = commentReactions.filter(
            (r) =>
              r.commentId === where.commentId &&
              r.accountId === where.accountId &&
              r.kind !== where.kind.not,
          );
          for (const row of rows) row.kind = data.kind;
          return { count: rows.length };
        }),
        deleteMany: jest.fn(async ({ where }: any) => {
          let count = 0;
          for (let i = commentReactions.length - 1; i >= 0; i--) {
            const r = commentReactions[i];
            if (r.commentId === where.commentId && r.accountId === where.accountId) {
              commentReactions.splice(i, 1);
              count++;
            }
          }
          return { count };
        }),
        groupBy: jest.fn(async ({ where }: any) => {
          const filter = where?.commentId;
          const targetIds =
            typeof filter === 'string' ? new Set([filter]) : new Set(filter?.in ?? []);
          const counts = new Map<string, { commentId: string; kind: string; count: number }>();
          for (const r of commentReactions) {
            if (targetIds.size > 0 && !targetIds.has(r.commentId)) continue;
            const key = `${r.commentId}:${r.kind}`;
            const cur = counts.get(key);
            if (cur) cur.count += 1;
            else counts.set(key, { commentId: r.commentId, kind: r.kind, count: 1 });
          }
          return Array.from(counts.values()).map((entry) => ({
            commentId: entry.commentId,
            kind: entry.kind,
            _count: { _all: entry.count },
          }));
        }),
        findMany: jest.fn(async ({ where }: any) => {
          const targetIds = new Set(where?.commentId?.in ?? []);
          return commentReactions
            .filter(
              (r) =>
                (targetIds.size === 0 || targetIds.has(r.commentId)) &&
                (!where?.accountId || r.accountId === where.accountId),
            )
            .map((r) => ({ commentId: r.commentId, kind: r.kind }));
        }),
      },
    };
    prisma.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma));

    const audit = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const service = new FeedService(prisma as unknown as PrismaService, new PolicyService(), audit);
    const controller = new FeedController(service);

    return { service, controller, prisma, audit, comments, commentReactions };
  }

  // ───────────────────────── Bình luận lồng nhau, giới hạn độ sâu & phân trang cursor ─────────────────────────

  describe('Bình luận trả lời lồng nhau (parentCommentId, depth <= 2, cursor & replyCount)', () => {
    it('hỗ trợ bình luận lồng nhau tối đa 2 cấp (0 -> 1 -> 2), chặn cấp 3, đếm replyCount và phân trang cursor theo bài & theo nhánh', async () => {
      const { service, controller, audit } = makeStatefulHarness();

      // Tạo 3 bình luận gốc (depth = 0)
      const root1 = await controller.createComment(memberA, postPublicId, {
        content: 'Bình luận gốc 1',
      });
      const root2 = await controller.createComment(memberA2, postPublicId, {
        content: 'Bình luận gốc 2',
      });
      const root3 = await controller.createComment(clanHead, postPublicId, {
        content: 'Bình luận gốc 3',
      });

      expect(root1.depth).toBe(0);
      expect(root1.parentCommentId).toBeNull();

      // Tạo 3 trả lời cấp 1 dưới root1
      const reply1a = await service.createComment(memberA2, postPublicId, {
        content: 'Trả lời 1A',
        parentCommentId: root1.id,
      });
      const reply1b = await service.createComment(clanHead, postPublicId, {
        content: 'Trả lời 1B',
        parentCommentId: root1.id,
      });
      const reply1c = await service.createComment(memberA, postPublicId, {
        content: 'Trả lời 1C',
        parentCommentId: root1.id,
      });
      expect(reply1a.depth).toBe(1);
      expect(reply1a.parentCommentId).toBe(root1.id);

      // Tạo trả lời cấp 2 dưới reply1a (depth = 2 = MAX_COMMENT_DEPTH)
      const reply2 = await service.createComment(memberA, postPublicId, {
        content: 'Trả lời cấp 2',
        parentCommentId: reply1a.id,
      });
      expect(reply2.depth).toBe(MAX_COMMENT_DEPTH);

      // Cố gắng trả lời cấp 3 dưới reply2 -> chặn 400
      await expect(
        service.createComment(memberA2, postPublicId, {
          content: 'Vượt độ sâu tối đa',
          parentCommentId: reply2.id,
        }),
      ).rejects.toThrow(BadRequestException);

      // Phân trang cursor cấp gốc theo bài (limit = 2)
      const rootPage1 = await controller.listComments(memberA, postPublicId, { limit: 2 });
      expect(rootPage1.items.map((c) => c.id)).toEqual([root1.id, root2.id]);
      expect(rootPage1.items[0].replyCount).toBe(3);
      expect(rootPage1.items[1].replyCount).toBe(0);
      expect(rootPage1.nextCursor).toBe(root2.id);

      const rootPage2 = await controller.listComments(memberA, postPublicId, {
        limit: 2,
        cursor: rootPage1.nextCursor!,
      });
      expect(rootPage2.items.map((c) => c.id)).toEqual([root3.id]);
      expect(rootPage2.nextCursor).toBeNull();

      // Phân trang cursor theo nhánh trả lời của root1 (limit = 2)
      const replyPage1 = await controller.listCommentReplies(memberA, postPublicId, root1.id, {
        limit: 2,
      });
      expect(replyPage1.items.map((c) => c.id)).toEqual([reply1a.id, reply1b.id]);
      expect(replyPage1.items[0].replyCount).toBe(1);
      expect(replyPage1.nextCursor).toBe(reply1b.id);

      const replyPage2 = await controller.listCommentReplies(memberA, postPublicId, root1.id, {
        limit: 2,
        cursor: replyPage1.nextCursor!,
      });
      expect(replyPage2.items.map((c) => c.id)).toEqual([reply1c.id]);
      expect(replyPage2.nextCursor).toBeNull();

      // Ghi audit cho các bình luận vừa tạo
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: memberA.id,
          action: 'COMMENT_CREATED',
          entityType: 'COMMENT',
          entityId: reply2.id,
          after: expect.objectContaining({
            clanId,
            postId: postPublicId,
            parentCommentId: reply1a.id,
            depth: 2,
          }),
        }),
      );
    });

    it('chặn trả lời bình luận thuộc bài khác (404), bài ẩn/xóa (400) hoặc bài chi khác (403)', async () => {
      const { service } = makeStatefulHarness();

      const otherPostComment = await service.createComment(memberA, postBranchAId, {
        content: 'Bình luận ở bài Chi A',
      });

      await expect(
        service.createComment(memberA, postPublicId, {
          content: 'Trả lời chéo bài viết',
          parentCommentId: otherPostComment.id,
        }),
      ).rejects.toThrow(NotFoundException);

      await expect(
        service.createComment(memberA, postHiddenId, { content: 'Vào bài ẩn' }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createComment(memberA, postDeletedId, { content: 'Vào bài xóa' }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createComment(memberA, postBranchBId, { content: 'Vào bài chi B' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  // ───────────────────────── Cảm xúc trên bình luận ─────────────────────────

  describe('PUT /api/posts/:id/comments/:commentId/reaction — cảm xúc bình luận', () => {
    it('thả mới, đổi loại, bấm lặp để gỡ (toggle), đếm chính xác nhiều người dùng và ghi audit (bỏ qua no-op)', async () => {
      const { service, controller, audit } = makeStatefulHarness();

      const c1 = await service.createComment(memberA, postPublicId, {
        content: 'Chúc mừng gia đình!',
      });
      (audit.log as jest.Mock).mockClear();

      // Loại cảm xúc không hợp lệ (gọi trực tiếp service ngoài ValidationPipe) -> 400
      await expect(
        service.putCommentReaction(memberA, postPublicId, c1.id, {
          kind: 'ANGRY' as never,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.putReaction(memberA, postPublicId, {
          kind: 'ANGRY' as never,
        }),
      ).rejects.toThrow(BadRequestException);

      // No-op: gửi kind: null khi chưa thả cảm xúc -> không ghi audit
      const noop = await controller.putCommentReaction(memberA, postPublicId, c1.id, {
        kind: null,
      });
      expect(noop).toEqual({
        postId: postPublicId,
        commentId: c1.id,
        myReaction: null,
        reactionCount: 0,
        reactionCounts: {},
      });
      expect(audit.log).not.toHaveBeenCalled();

      // Member A thả LIKE
      const r1 = await controller.putCommentReaction(memberA, postPublicId, c1.id, {
        kind: 'LIKE',
      });
      expect(r1).toEqual({
        postId: postPublicId,
        commentId: c1.id,
        myReaction: 'LIKE',
        reactionCount: 1,
        reactionCounts: { LIKE: 1 },
      });

      // Member A2 thả LOVE -> tổng 2 (LIKE: 1, LOVE: 1)
      const r2 = await service.putCommentReaction(memberA2, postPublicId, c1.id, {
        kind: 'LOVE',
      });
      expect(r2).toEqual({
        postId: postPublicId,
        commentId: c1.id,
        myReaction: 'LOVE',
        reactionCount: 2,
        reactionCounts: { LIKE: 1, LOVE: 1 },
      });

      // Member A đổi từ LIKE -> LOVE -> tổng vẫn 2 (LOVE: 2)
      const r3 = await service.putCommentReaction(memberA, postPublicId, c1.id, {
        kind: 'LOVE',
      });
      expect(r3).toEqual({
        postId: postPublicId,
        commentId: c1.id,
        myReaction: 'LOVE',
        reactionCount: 2,
        reactionCounts: { LOVE: 2 },
      });

      // Member A bấm lặp LOVE -> gỡ cảm xúc (toggle off) -> tổng còn 1 (LOVE: 1)
      const r4 = await service.putCommentReaction(memberA, postPublicId, c1.id, {
        kind: 'LOVE',
      });
      expect(r4).toEqual({
        postId: postPublicId,
        commentId: c1.id,
        myReaction: null,
        reactionCount: 1,
        reactionCounts: { LOVE: 1 },
      });

      // Danh sách bình luận phản ánh đúng reactionCount & myReaction theo từng người xem
      const listForA2 = await service.listComments(memberA2, postPublicId, {});
      expect(listForA2.items[0]).toMatchObject({
        id: c1.id,
        reactionCount: 1,
        reactionCounts: { LOVE: 1 },
        myReaction: 'LOVE',
      });

      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: memberA.id,
          action: 'COMMENT_REACTION_UPDATED',
          entityType: 'COMMENT',
          entityId: c1.id,
          before: { kind: 'LOVE' },
          after: expect.objectContaining({
            clanId,
            postId: postPublicId,
            commentId: c1.id,
            kind: null,
          }),
        }),
      );
    });
  });

  // ───────────────────────── Xóa mềm giữ cấu trúc cây nhánh & chặn tương tác ─────────────────────────

  describe('DELETE /api/posts/:id/comments/:commentId — xóa mềm giữ cấu trúc cây & chặn tương tác', () => {
    it('xóa mềm bình luận cha có con: giữ khung ẩn nội dung, bảo toàn nhánh con, chặn trả lời/thả cảm xúc vào bình luận đã xóa và ghi audit', async () => {
      const { service, controller, audit, comments } = makeStatefulHarness();

      const parent = await service.createComment(memberA, postBranchAId, {
        content: 'Nội dung gốc nhạy cảm sẽ bị che khi xóa',
      });
      const child = await service.createComment(memberA2, postBranchAId, {
        content: 'Trả lời con vẫn phải hiển thị',
        parentCommentId: parent.id,
      });
      const leaf = await service.createComment(memberA, postBranchAId, {
        content: 'Bình luận lá không có con',
      });

      // Member A2 không có quyền xóa bình luận của Member A -> 403
      await expect(service.softDeleteComment(memberA2, postBranchAId, parent.id)).rejects.toThrow(
        ForbiddenException,
      );

      // Trưởng chi A xóa bình luận của người khác nhưng bỏ trống reason -> 400 (ADR-0004 UC-23)
      await expect(
        controller.softDeleteComment(branchHeadA, postBranchAId, parent.id),
      ).rejects.toThrow(BadRequestException);

      // Trưởng chi A xóa mềm bình luận cha (có 1 con) kèm lý do -> thành công & preservedChildren = true
      const delParent = await controller.softDeleteComment(branchHeadA, postBranchAId, parent.id, {
        reason: 'Nội dung không phù hợp quy ước chi',
      });
      expect(delParent).toEqual({
        id: parent.id,
        postId: postBranchAId,
        status: ContentStatus.DELETED,
        preservedChildren: true,
        replyCount: 1,
      });

      // Xóa mềm bình luận lá (không có con) -> preservedChildren = false
      const delLeaf = await service.softDeleteComment(memberA, postBranchAId, leaf.id);
      expect(delLeaf.preservedChildren).toBe(false);

      // Liệt kê bình luận gốc: parent còn dạng khung che nội dung + ẩn authorId/avatar để không đứt nhánh con; leaf biến mất hẳn
      const listed = await service.listComments(memberA2, postBranchAId, {});
      expect(listed.items).toHaveLength(1);
      expect(listed.items[0]).toMatchObject({
        id: parent.id,
        status: ContentStatus.DELETED,
        isDeleted: true,
        authorId: null,
        authorName: 'Đã ẩn',
        authorAvatarUrl: null,
        author: {
          id: null,
          profileId: null,
          displayName: 'Đã ẩn',
          isAnonymous: true,
          avatarUrl: null,
        },
        content: 'Bình luận đã bị xóa',
        replyCount: 1,
        reactionCount: 0,
      });
      expect(JSON.stringify(listed)).not.toContain('Nội dung gốc nhạy cảm');
      expect(JSON.stringify(listed)).not.toContain(memberA.id);

      // Nhánh con vẫn đọc bình thường
      const replies = await service.listCommentReplies(memberA2, postBranchAId, parent.id, {});
      expect(replies.items).toHaveLength(1);
      expect(replies.items[0]).toMatchObject({
        id: child.id,
        content: 'Trả lời con vẫn phải hiển thị',
      });

      // Chặn trả lời hoặc thả cảm xúc vào bình luận đã xóa mềm (400)
      await expect(
        service.createComment(memberA2, postBranchAId, {
          content: 'Thử trả lời bình luận đã xóa',
          parentCommentId: parent.id,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.putCommentReaction(memberA2, postBranchAId, parent.id, { kind: 'LIKE' }),
      ).rejects.toThrow(BadRequestException);

      // Chặn trả lời hoặc thả cảm xúc vào bình luận đã ẩn (HIDDEN) (400)
      const childRow = comments.find((c) => c.id === child.id)!;
      childRow.status = ContentStatus.HIDDEN;
      await expect(
        service.createComment(memberA, postBranchAId, {
          content: 'Trả lời bình luận bị ẩn',
          parentCommentId: child.id,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.putCommentReaction(memberA, postBranchAId, child.id, { kind: 'LOVE' }),
      ).rejects.toThrow(BadRequestException);

      // Ghi audit cho xóa mềm
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: branchHeadA.id,
          action: 'COMMENT_DELETED',
          entityType: 'COMMENT',
          entityId: parent.id,
          before: expect.objectContaining({ status: ContentStatus.PUBLISHED }),
          after: expect.objectContaining({
            clanId,
            branchId: branchA,
            postId: postBranchAId,
            status: ContentStatus.DELETED,
          }),
        }),
      );
    });

    it('ValidationPipe xác thực CreateCommentDto (parentCommentId UUID) và ListCommentsQueryDto', async () => {
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      const validDto = (await pipe.transform(
        {
          content: '  Xin chúc mừng  ',
          parentCommentId: '55550000-0000-4000-8000-000000000001',
        },
        { type: 'body', metatype: CreateCommentDto },
      )) as CreateCommentDto;
      expect(validDto).toMatchObject({
        content: 'Xin chúc mừng',
        parentCommentId: '55550000-0000-4000-8000-000000000001',
      });

      await expect(
        pipe.transform(
          { content: 'Test', parentCommentId: 'not-a-uuid' },
          { type: 'body', metatype: CreateCommentDto },
        ),
      ).rejects.toThrow(BadRequestException);

      const validQuery = (await pipe.transform(
        { parentCommentId: '55550000-0000-4000-8000-000000000001', limit: '15' },
        { type: 'query', metatype: ListCommentsQueryDto },
      )) as ListCommentsQueryDto;
      expect(validQuery.limit).toBe(15);
    });
  });
});
