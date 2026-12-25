import 'reflect-metadata';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ContentStatus, MemberStatus, RoleType } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCommentDto } from './dto';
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
        id?: string;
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

    const prismaObj: Record<string, unknown> = {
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
              id: String(data.authorId),
              displayName: 'Nguyễn Văn A',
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
        createMany: jest.fn(
          async ({ data }: { data: Array<{ postId: string; accountId: string; kind: string }> }) => {
            const fresh = data.filter((r) => !reactionStore.has(`${r.postId}:${r.accountId}`));
            for (const r of fresh) reactionStore.set(`${r.postId}:${r.accountId}`, { ...r });
            return { count: fresh.length };
          },
        ),
        updateMany: jest.fn(
          async ({
            where,
            data,
          }: {
            where: { postId: string; accountId: string; kind: { not: string } };
            data: { kind: string };
          }) => {
            const key = `${where.postId}:${where.accountId}`;
            const existing = reactionStore.get(key);
            if (!existing || existing.kind === where.kind.not) return { count: 0 };
            reactionStore.set(key, { ...existing, kind: data.kind });
            return { count: 1 };
          },
        ),
        deleteMany: jest
          .fn()
          .mockImplementation(
            async ({ where }: { where: { postId: string; accountId: string; kind?: string } }) => {
              const key = `${where.postId}:${where.accountId}`;
              const existing = reactionStore.get(key);
              if (!existing || (where.kind !== undefined && existing.kind !== where.kind)) {
                return { count: 0 };
              }
              reactionStore.delete(key);
              return { count: 1 };
            },
          ),
        groupBy: jest.fn().mockImplementation(async ({ where }: { where: { postId: string } }) => {
          const counts = new Map<string, number>();
          for (const r of reactionStore.values()) {
            if (r.postId !== where.postId) continue;
            counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1);
          }
          return Array.from(counts.entries()).map(([kind, count]) => ({
            kind,
            _count: { _all: count },
          }));
        }),
        findMany: jest.fn(),
      },
      commentReaction: {
        groupBy: jest.fn().mockResolvedValue([]),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    prismaObj.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb(prismaObj),
    );
    const prisma = prismaObj as unknown as PrismaService;

    const audit = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const service = new FeedService(prisma, new PolicyService(), audit);
    return { service, prisma, audit, reactionStore };
  }

  describe('Kiểm tra quyền truy cập bài viết (assertMember, clanId, phạm vi chi trước trạng thái PUBLISHED)', () => {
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
      expect(prisma.reaction.createMany).not.toHaveBeenCalled();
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

    it('kiểm tra phạm vi chi TRƯỚC trạng thái bài viết: bài HIDDEN/DELETED của chi B vẫn trả 403 (không lộ trạng thái bài chi khác)', async () => {
      const { service, prisma } = createHarness({
        profileBranchId: branchA,
        postRecord: { id: postId, clanId, branchId: branchB, status: ContentStatus.HIDDEN },
      });

      await expect(service.listComments(memberBranchA, postId)).rejects.toThrow(ForbiddenException);
      await expect(
        service.createComment(memberBranchA, postId, { content: 'Dò trạng thái bài chi B' }),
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
    it('CreateCommentDto tự trim khoảng trắng và từ chối bình luận rỗng (400)', async () => {
      const validDto = plainToInstance(CreateCommentDto, { content: '   Xin chào gia tộc!   ' });
      expect(await validate(validDto)).toHaveLength(0);
      expect(validDto.content).toBe('Xin chào gia tộc!');

      const emptyDto = plainToInstance(CreateCommentDto, { content: '   \n\t  ' });
      expect((await validate(emptyDto)).length).toBeGreaterThan(0);

      const { service, prisma } = createHarness({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
      });
      await expect(
        service.createComment(memberBranchA, postId, { content: '    \n\t  ' }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.comment.create).not.toHaveBeenCalled();
    });

    it('tạo bình luận PUBLISHED trong cùng transaction, ghi audit với entityType=COMMENT', async () => {
      const { service, prisma, audit } = createHarness({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
      });

      const created = await service.createComment(memberBranchA, postId, {
        content: '  Chúc mừng gia đình mình!  ',
      });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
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
          entityType: 'COMMENT',
          entityId: commentId1,
          after: expect.objectContaining({ postId, status: ContentStatus.PUBLISHED }),
        }),
      );
    });

    it('listComments kẹp trần limit phòng thủ, phân trang cursor, che REMOVED và không lộ accountCode hay trả chuỗi rỗng', async () => {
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
            authorId: 'acc-blank-name',
            content: 'Bình luận tên rỗng',
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-19T12:01:00.000Z'),
            author: {
              displayName: '   ',
              accountCode: 'ACC-SECRET-CODE',
              profile: { fullName: '', status: MemberStatus.ALIVE },
            },
          },
        ],
      });

      const page = await service.listComments(memberBranchA, postId, {
        limit: 1,
        cursor: commentId1,
      });

      const findManyArg = (prisma.comment.findMany as jest.Mock).mock.calls[0][0];
      expect(findManyArg.where).toMatchObject({
        postId,
        parentCommentId: null,
        AND: [
          expect.objectContaining({
            OR: expect.arrayContaining([{ status: ContentStatus.PUBLISHED }]),
          }),
        ],
      });
      expect(findManyArg.take).toBe(2);
      expect(findManyArg.cursor).toEqual({ id: commentId1 });
      expect(findManyArg.skip).toBe(1);
      expect(findManyArg.include.author.select.accountCode).toBeUndefined();

      expect(page.items).toHaveLength(1);
      expect(page.items[0].authorName).toBe('Khuyết danh');
      expect(page.nextCursor).toBe(commentId1);

      // Kiểm tra kẹp limit quá lớn về 50 (take = 51) và fallback chuỗi rỗng về 'Thành viên gia tộc' (không lộ accountCode)
      const fullPage = await service.listComments(memberBranchA, postId, { limit: 999 });
      const secondArg = (prisma.comment.findMany as jest.Mock).mock.calls[1][0];
      expect(secondArg.take).toBe(51);
      expect(fullPage.items[1].authorName).toBe('Thành viên gia tộc');
      expect(JSON.stringify(fullPage)).not.toContain('ACC-SECRET-CODE');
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
      expect(prisma.reaction.createMany).not.toHaveBeenCalled();
    });

    it('dùng reaction.groupBy, không tạo trùng khi đổi cảm xúc và không ghi rác audit khi gỡ no-op', async () => {
      const { service, prisma, audit, reactionStore } = createHarness({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
      });

      // No-op: gửi kind: null khi chưa từng thả cảm xúc -> không ghi DB, không ghi rác AuditLog
      const noop = await service.putReaction(memberBranchA, postId, { kind: null });
      expect(noop).toEqual({
        postId,
        myReaction: null,
        reactionCount: 0,
        reactionCounts: {},
      });
      expect(prisma.reaction.createMany).not.toHaveBeenCalled();
      expect(prisma.reaction.deleteMany).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();

      // Lần 1: thả LIKE
      const first = await service.putReaction(memberBranchA, postId, { kind: 'LIKE' });
      expect(first).toEqual({
        postId,
        myReaction: 'LIKE',
        reactionCount: 1,
        reactionCounts: { LIKE: 1 },
      });
      expect(reactionStore.size).toBe(1);
      expect(prisma.reaction.groupBy).toHaveBeenCalled();
      expect(prisma.reaction.findMany).not.toHaveBeenCalled();

      // Lần 2: đổi từ LIKE sang LOVE -> cập nhật cùng 1 bản ghi, không tạo trùng
      const switched = await service.putReaction(memberBranchA, postId, { kind: 'LOVE' });
      expect(switched).toEqual({
        postId,
        myReaction: 'LOVE',
        reactionCount: 1,
        reactionCounts: { LOVE: 1 },
      });
      expect(reactionStore.size).toBe(1);
      expect(prisma.reaction.updateMany).toHaveBeenCalledTimes(1);

      // Lần 3: bấm lặp LOVE -> gỡ cảm xúc nguyên tử bằng deleteMany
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
          entityType: 'POST',
          entityId: postId,
        }),
      );
    });
  });
});
