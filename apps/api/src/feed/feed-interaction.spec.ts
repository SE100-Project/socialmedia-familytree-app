import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ContentStatus, MemberStatus, RoleType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { FeedService } from './feed.service';

describe('FeedService — Tương tác bình luận & cảm xúc (B3-05 / UC-21)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const otherClanId = '99999999-9999-4999-8999-999999999999';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const branchB = '33333333-3333-4333-8333-333333333333';
  const postId = '44444444-4444-4444-8444-444444444444';
  const commentId1 = '55555555-5555-4555-8555-555555555551';
  const commentId2 = '55555555-5555-4555-8555-555555555552';

  const memberBranchA: AuthUser = {
    id: 'acc-member-a',
    profileId: 'prof-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-a' }],
    roles: [],
  };

  const unlinkedAccount: AuthUser = {
    id: 'acc-unlinked',
    profileId: null,
    clanId: null,
    profileLinks: [],
    roles: [],
  };

  const clanHead: AuthUser = {
    id: 'acc-head',
    profileId: 'prof-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  function createHarness(options?: {
    profileBranchId?: string | null;
    postRecord?: {
      id: string;
      clanId: string;
      branchId: string | null;
      status: ContentStatus;
    } | null;
    commentsInDb?: Array<{
      id: string;
      postId: string;
      authorId: string;
      content: string;
      status: ContentStatus;
      createdAt: Date;
      author?: {
        displayName?: string | null;
        accountCode?: string | null;
        profile?: { fullName: string; status?: MemberStatus } | null;
      } | null;
    }>;
    initialReactions?: Array<{ postId: string; accountId: string; kind: string }>;
  }) {
    // Lưu cảm xúc in-memory theo khóa duy nhất (postId, accountId) để xác minh không bao giờ tạo trùng bản ghi
    const reactionStore = new Map<string, { postId: string; accountId: string; kind: string }>();
    for (const r of options?.initialReactions ?? []) {
      reactionStore.set(`${r.postId}:${r.accountId}`, { ...r });
    }

    const prisma = {
      memberProfile: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'prof-a',
          branchId: options?.profileBranchId === undefined ? branchA : options.profileBranchId,
          fullName: 'Nguyễn Văn A',
        }),
      },
      post: {
        findUnique: jest.fn().mockResolvedValue(options?.postRecord ?? null),
      },
      comment: {
        create: jest
          .fn()
          .mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
            id: commentId1,
            postId: data.postId,
            authorId: data.authorId,
            content: data.content,
            status: data.status ?? ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-19T12:00:00.000Z'),
            author: {
              displayName: 'Nguyễn Văn A',
              accountCode: 'ACC03',
              profile: { fullName: 'Nguyễn Văn A', status: MemberStatus.ALIVE },
            },
          })),
        findMany: jest.fn().mockResolvedValue(options?.commentsInDb ?? []),
      },
      reaction: {
        findUnique: jest
          .fn()
          .mockImplementation(
            async ({
              where,
            }: {
              where: { postId_accountId: { postId: string; accountId: string } };
            }) => {
              const { postId: pid, accountId } = where.postId_accountId;
              return reactionStore.get(`${pid}:${accountId}`) ?? null;
            },
          ),
        upsert: jest
          .fn()
          .mockImplementation(
            async ({
              where,
              create,
              update,
            }: {
              where: { postId_accountId: { postId: string; accountId: string } };
              create: { postId: string; accountId: string; kind: string };
              update: { kind: string };
            }) => {
              const key = `${where.postId_accountId.postId}:${where.postId_accountId.accountId}`;
              const existing = reactionStore.get(key);
              const record = existing
                ? { ...existing, kind: update.kind }
                : { postId: create.postId, accountId: create.accountId, kind: create.kind };
              reactionStore.set(key, record);
              return record;
            },
          ),
        delete: jest
          .fn()
          .mockImplementation(
            async ({
              where,
            }: {
              where: { postId_accountId: { postId: string; accountId: string } };
            }) => {
              const key = `${where.postId_accountId.postId}:${where.postId_accountId.accountId}`;
              const existing = reactionStore.get(key);
              if (!existing) {
                const err = new Error('Record not found') as Error & { code?: string };
                err.code = 'P2025';
                throw err;
              }
              reactionStore.delete(key);
              return existing;
            },
          ),
        findMany: jest.fn().mockImplementation(async ({ where }: { where: { postId: string } }) =>
          Array.from(reactionStore.values())
            .filter((r) => r.postId === where.postId)
            .map(({ accountId, kind }) => ({ accountId, kind })),
        ),
      },
    } as unknown as PrismaService;

    const audit = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const service = new FeedService(prisma, new PolicyService(), audit);
    return { service, prisma, audit, reactionStore };
  }

  describe('Kiểm tra quyền truy cập bài viết (assertMember, clanId, phạm vi chi, trạng thái PUBLISHED)', () => {
    it('chặn tài khoản chưa liên kết hồ sơ thành viên (403) khi bình luận, xem bình luận và thả cảm xúc', async () => {
      const { service } = createHarness({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
      });

      await expect(service.listComments(unlinkedAccount, postId)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.createComment(unlinkedAccount, postId, { content: 'Xin chào' }),
      ).rejects.toThrow(ForbiddenException);
      await expect(service.putReaction(unlinkedAccount, postId, { kind: 'LIKE' })).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('không bình luận, xem bình luận hoặc thả cảm xúc được vào bài viết đã ẩn (HIDDEN)', async () => {
      const { service, prisma } = createHarness({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.HIDDEN },
      });

      await expect(
        service.createComment(memberBranchA, postId, { content: 'Thử bình luận bài đã ẩn' }),
      ).rejects.toThrow(BadRequestException);
      await expect(service.listComments(memberBranchA, postId)).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.putReaction(memberBranchA, postId, { kind: 'LOVE' })).rejects.toThrow(
        BadRequestException,
      );

      expect(prisma.comment.create).not.toHaveBeenCalled();
      expect(prisma.reaction.upsert).not.toHaveBeenCalled();
    });

    it('không bình luận hoặc thả cảm xúc được vào bài viết đã xóa (DELETED)', async () => {
      const { service } = createHarness({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.DELETED },
      });

      await expect(
        service.createComment(memberBranchA, postId, { content: 'Thử bình luận bài đã xóa' }),
      ).rejects.toThrow(BadRequestException);
      await expect(service.putReaction(memberBranchA, postId, { kind: 'CARE' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('chặn thành viên chi A bình luận/xem bình luận/thả cảm xúc vào bài viết của chi B (403)', async () => {
      const { service, prisma } = createHarness({
        profileBranchId: branchA,
        postRecord: { id: postId, clanId, branchId: branchB, status: ContentStatus.PUBLISHED },
      });

      await expect(service.listComments(memberBranchA, postId)).rejects.toThrow(ForbiddenException);
      await expect(
        service.createComment(memberBranchA, postId, { content: 'Xem trộm chi B' }),
      ).rejects.toThrow(ForbiddenException);
      await expect(service.putReaction(memberBranchA, postId, { kind: 'LIKE' })).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.comment.create).not.toHaveBeenCalled();
    });

    it('trả về 404 nếu bài viết không tồn tại hoặc thuộc dòng họ khác', async () => {
      const otherClan = createHarness({
        postRecord: {
          id: postId,
          clanId: otherClanId,
          branchId: null,
          status: ContentStatus.PUBLISHED,
        },
      });
      await expect(
        otherClan.service.createComment(memberBranchA, postId, { content: 'Khác dòng họ' }),
      ).rejects.toThrow(NotFoundException);

      const missingPost = createHarness({ postRecord: null });
      await expect(
        missingPost.service.putReaction(memberBranchA, postId, { kind: 'LIKE' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('Trưởng họ tương tác bình luận và cảm xúc được trên bài viết của mọi chi trong họ', async () => {
      const { service } = createHarness({
        profileBranchId: branchA,
        postRecord: { id: postId, clanId, branchId: branchB, status: ContentStatus.PUBLISHED },
      });

      const comment = await service.createComment(clanHead, postId, {
        content: 'Trưởng họ ghi nhận ý kiến chi B',
      });
      expect(comment.postId).toBe(postId);

      const reaction = await service.putReaction(clanHead, postId, { kind: 'CARE' });
      expect(reaction.myReaction).toBe('CARE');
      expect(reaction.reactionCount).toBe(1);
    });
  });

  describe('POST & GET /api/posts/:id/comments', () => {
    it('từ chối bình luận rỗng / toàn khoảng trắng (400)', async () => {
      const { service, prisma } = createHarness({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
      });

      await expect(
        service.createComment(memberBranchA, postId, { content: '    \n\t  ' }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.comment.create).not.toHaveBeenCalled();
    });

    it('tạo bình luận PUBLISHED thành công, trả về thông tin người bình luận và ghi audit', async () => {
      const { service, prisma, audit } = createHarness({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
      });

      const created = await service.createComment(memberBranchA, postId, {
        content: '  Chúc mừng gia đình mình!  ',
      });

      expect(prisma.post.findUnique).toHaveBeenCalledTimes(1);
      expect(prisma.comment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            postId,
            authorId: memberBranchA.id,
            content: 'Chúc mừng gia đình mình!',
            status: ContentStatus.PUBLISHED,
          }),
        }),
      );
      expect(created).toEqual(
        expect.objectContaining({
          id: commentId1,
          postId,
          authorId: memberBranchA.id,
          authorName: 'Nguyễn Văn A',
          content: 'Chúc mừng gia đình mình!',
          status: ContentStatus.PUBLISHED,
        }),
      );
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: memberBranchA.id,
          action: 'COMMENT_CREATED',
          entityType: 'Comment',
          entityId: commentId1,
          after: { postId, status: ContentStatus.PUBLISHED },
        }),
      );
    });

    it('listComments chỉ lấy bình luận PUBLISHED, hỗ trợ phân trang cursor và che tên hồ sơ REMOVED', async () => {
      const { service, prisma } = createHarness({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
        commentsInDb: [
          {
            id: commentId1,
            postId,
            authorId: 'acc-removed',
            content: 'Bình luận của hồ sơ đã xóa mềm',
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-19T12:00:00.000Z'),
            author: {
              displayName: 'Tên Thật',
              accountCode: 'ACC99',
              profile: { fullName: 'Tên Thật', status: MemberStatus.REMOVED },
            },
          },
          {
            id: commentId2,
            postId,
            authorId: memberBranchA.id,
            content: 'Bình luận thứ 2',
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-19T12:01:00.000Z'),
            author: {
              displayName: 'Nguyễn Văn A',
              accountCode: 'ACC03',
              profile: { fullName: 'Nguyễn Văn A', status: MemberStatus.ALIVE },
            },
          },
        ],
      });

      const page = await service.listComments(memberBranchA, postId, {
        limit: 1,
        cursor: commentId1,
      });

      const findManyArg = (prisma.comment.findMany as jest.Mock).mock.calls[0][0];
      expect(findManyArg.where).toEqual({ postId, status: ContentStatus.PUBLISHED });
      expect(findManyArg.take).toBe(2);
      expect(findManyArg.cursor).toEqual({ id: commentId1 });
      expect(findManyArg.skip).toBe(1);

      expect(page.items).toHaveLength(1);
      expect(page.items[0].authorName).toBe('Khuyết danh');
      expect(page.nextCursor).toBe(commentId1);
    });
  });

  describe('PUT /api/posts/:id/reaction', () => {
    it('từ chối loại cảm xúc không hợp lệ (400)', async () => {
      const { service, prisma } = createHarness({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
      });

      await expect(
        service.putReaction(memberBranchA, postId, { kind: 'ANGRY' as never }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.reaction.upsert).not.toHaveBeenCalled();
    });

    it('đổi cảm xúc trên cùng 1 bài viết không tạo trùng bản ghi (mỗi tài khoản tối đa 1 cảm xúc)', async () => {
      const { service, prisma, audit, reactionStore } = createHarness({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
      });

      // Lần 1: thả LIKE
      const first = await service.putReaction(memberBranchA, postId, { kind: 'LIKE' });
      expect(first).toEqual({
        postId,
        myReaction: 'LIKE',
        reactionCount: 1,
        reactionCounts: { LIKE: 1 },
      });
      expect(reactionStore.size).toBe(1);

      // Lần 2: đổi từ LIKE sang LOVE -> cập nhật cùng 1 bản ghi, không tạo trùng
      const switched = await service.putReaction(memberBranchA, postId, { kind: 'LOVE' });
      expect(switched).toEqual({
        postId,
        myReaction: 'LOVE',
        reactionCount: 1,
        reactionCounts: { LOVE: 1 },
      });
      expect(reactionStore.size).toBe(1);
      expect(prisma.reaction.upsert).toHaveBeenCalledTimes(2);

      // Lần 3: bấm lặp LOVE -> gỡ cảm xúc (toggle off)
      const toggledOff = await service.putReaction(memberBranchA, postId, { kind: 'LOVE' });
      expect(toggledOff).toEqual({
        postId,
        myReaction: null,
        reactionCount: 0,
        reactionCounts: {},
      });
      expect(reactionStore.size).toBe(0);

      // Lần 4: thả JOY rồi truyền kind: null để gỡ cảm xúc
      await service.putReaction(memberBranchA, postId, { kind: 'JOY' });
      expect(reactionStore.size).toBe(1);
      const cleared = await service.putReaction(memberBranchA, postId, { kind: null });
      expect(cleared.myReaction).toBeNull();
      expect(cleared.reactionCount).toBe(0);
      expect(reactionStore.size).toBe(0);

      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: memberBranchA.id,
          action: 'POST_REACTION_UPDATED',
          entityType: 'Post',
          entityId: postId,
        }),
      );
    });
  });
});
