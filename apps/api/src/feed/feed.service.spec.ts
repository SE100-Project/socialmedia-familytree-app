import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ContentStatus, RoleType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { FeedService } from './feed.service';

describe('FeedService (B3-04 & B3-05 / UC-19, 20, 21)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const branchB = '33333333-3333-4333-8333-333333333333';
  const postId = '44444444-4444-4444-8444-444444444444';

  const memberBranchA: AuthUser = {
    id: 'acc-member-a',
    profileId: 'prof-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-a' }],
    roles: [],
  };

  function makeService(mocks?: {
    profileBranchId?: string | null;
    postRecord?: Record<string, unknown> | null;
    existingReaction?: { kind: string } | null;
    reactionsAfter?: { accountId: string; kind: string }[];
    listPostsRows?: unknown[];
  }) {
    const prisma = {
      memberProfile: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'prof-a',
          branchId: mocks?.profileBranchId === undefined ? branchA : mocks.profileBranchId,
          fullName: 'Nguyễn Văn A',
        }),
      },
      branch: {
        findUnique: jest.fn().mockImplementation(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          clanId,
        })),
      },
      post: {
        create: jest
          .fn()
          .mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
            id: postId,
            clanId: data.clanId,
            branchId: data.branchId ?? null,
            authorId: data.authorId,
            category: data.category,
            content: data.content,
            pinned: false,
            official: false,
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-16T00:00:00.000Z'),
            branch: data.branchId ? { name: 'Chi Trưởng' } : null,
            author: {
              phone: '0901000003',
              accountCode: 'ACC03',
              profile: { fullName: 'Nguyễn Văn A' },
            },
            reactions: [],
            _count: { comments: 0 },
          })),
        findMany: jest.fn().mockResolvedValue(mocks?.listPostsRows ?? []),
        findUnique: jest.fn().mockResolvedValue(mocks?.postRecord ?? null),
      },
      comment: {
        create: jest
          .fn()
          .mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
            id: 'comment-1',
            postId: data.postId,
            authorId: data.authorId,
            content: data.content,
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-16T00:05:00.000Z'),
            author: {
              phone: '0901000003',
              accountCode: 'ACC03',
              profile: { fullName: 'Nguyễn Văn A' },
            },
          })),
        findMany: jest.fn().mockResolvedValue([]),
      },
      reaction: {
        findUnique: jest.fn().mockResolvedValue(mocks?.existingReaction ?? null),
        upsert: jest.fn().mockResolvedValue({}),
        delete: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: mocks?.existingReaction ? 1 : 0 }),
        groupBy: jest.fn().mockImplementation(async () => {
          const counts = new Map<string, number>();
          for (const r of mocks?.reactionsAfter ?? []) {
            counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1);
          }
          return Array.from(counts.entries()).map(([kind, count]) => ({
            kind,
            _count: { _all: count },
          }));
        }),
        findMany: jest.fn().mockResolvedValue(mocks?.reactionsAfter ?? []),
      },
    };
    (prisma as Record<string, unknown>).$transaction = jest.fn(
      async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma),
    );
    const typedPrisma = prisma as unknown as PrismaService;

    const audit = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const service = new FeedService(typedPrisma, new PolicyService(), audit);
    return { service, prisma: typedPrisma, audit };
  }

  it('đăng bài toàn họ xuất bản ngay (BR-07) và ghi audit', async () => {
    const { service, audit } = makeService();
    const created = await service.createPost(memberBranchA, {
      content: 'Chúc mừng năm mới cả gia tộc!',
      scope: 'TOAN_HO',
    });

    expect(created.scope).toBe('TOAN_HO');
    expect(created.branchId).toBeNull();
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'POST_CREATED', entityType: 'POST' }),
    );
  });

  it('chặn thành viên chi A đăng bài vào chi B (403)', async () => {
    const { service } = makeService({ profileBranchId: branchA });
    await expect(
      service.createPost(memberBranchA, {
        content: 'Đăng nhầm sang chi khác',
        scope: 'TRONG_CHI',
        branchId: branchB,
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('listPosts lọc bài HIDDEN/DELETED và chỉ lấy phạm vi toàn họ + chi của người xem', async () => {
    const { service, prisma } = makeService({ listPostsRows: [] });
    await service.listPosts(memberBranchA, { limit: 10 });

    const callArg = (prisma.post.findMany as jest.Mock).mock.calls[0][0];
    expect(callArg.where.status).toBe(ContentStatus.PUBLISHED);
    expect(callArg.where.OR).toEqual([{ branchId: null }, { branchId: { in: [branchA] } }]);
  });

  it('không cho bình luận vào bài viết đã ẩn hoặc đã xóa', async () => {
    const { service } = makeService({
      postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.HIDDEN },
    });

    await expect(
      service.createComment(memberBranchA, postId, { content: 'Thử bình luận bài ẩn' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('chặn bình luận bài của chi khác (403)', async () => {
    const { service } = makeService({
      profileBranchId: branchA,
      postRecord: { id: postId, clanId, branchId: branchB, status: ContentStatus.PUBLISHED },
    });

    await expect(
      service.createComment(memberBranchA, postId, { content: 'Thử bình luận chi khác' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('putReaction tạo mới, đổi loại cảm xúc và gỡ cảm xúc khi bấm lặp (mỗi tài khoản 1 cảm xúc)', async () => {
    const { service, prisma } = makeService({
      postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
      existingReaction: null,
      reactionsAfter: [{ accountId: memberBranchA.id, kind: 'LOVE' }],
    });

    const first = await service.putReaction(memberBranchA, postId, { kind: 'LOVE' });
    expect(prisma.reaction.upsert).toHaveBeenCalledTimes(1);
    expect(first.myReaction).toBe('LOVE');
    expect(first.reactionCount).toBe(1);

    const toggleOff = makeService({
      postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
      existingReaction: { kind: 'LOVE' },
      reactionsAfter: [],
    });
    const removed = await toggleOff.service.putReaction(memberBranchA, postId, { kind: 'LOVE' });
    expect(toggleOff.prisma.reaction.deleteMany).toHaveBeenCalledTimes(1);
    expect(removed.myReaction).toBeNull();
    expect(removed.reactionCount).toBe(0);
  });

  it('Trưởng họ xem được mọi bài viết các chi trong dòng họ', async () => {
    const clanHead: AuthUser = {
      id: 'acc-head',
      profileId: 'prof-head',
      clanId,
      profileLinks: [{ clanId, profileId: 'prof-head' }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
    };
    const { service, prisma } = makeService({ listPostsRows: [] });
    await service.listPosts(clanHead, { scope: 'ALL' });

    const callArg = (prisma.post.findMany as jest.Mock).mock.calls[0][0];
    expect(callArg.where.OR).toBeUndefined();
    expect(callArg.where.clanId).toBe(clanId);
  });
});
