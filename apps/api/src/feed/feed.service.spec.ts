import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ContentStatus, MemberStatus, PostEmbedType, RoleType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { FeedService } from './feed.service';

describe('FeedService (B3-04, B3-05, B3-13, B3-14 / UC-19, 20, 21)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const branchB = '33333333-3333-4333-8333-333333333333';
  const postId = '44444444-4444-4444-8444-444444444444';
  const mediaId1 = '55555555-5555-4555-8555-555555555551';
  const mediaId2 = '55555555-5555-4555-8555-555555555552';
  const targetUuid = '66666666-6666-4666-8666-666666666666';
  const rootCommentId = '77777777-7777-4777-8777-777777777771';
  const reply1CommentId = '77777777-7777-4777-8777-777777777772';
  const reply2CommentId = '77777777-7777-4777-8777-777777777773';

  const memberBranchA: AuthUser = {
    id: 'acc-member-a',
    profileId: 'prof-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-a' }],
    roles: [],
  };

  const otherMemberBranchA: AuthUser = {
    id: 'acc-member-a2',
    profileId: 'prof-a2',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-a2' }],
    roles: [],
  };

  const clanHead: AuthUser = {
    id: 'acc-head',
    profileId: 'prof-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  function makeService(mocks?: {
    profileBranchId?: string | null;
    postRecord?: Record<string, unknown> | null;
    existingReaction?: { kind: string } | null;
    reactionsAfter?: { accountId: string; kind: string }[];
    listPostsRows?: unknown[];
    attachmentFindManyRows?: unknown[];
    attachmentFindFirstRow?: Record<string, unknown> | null;
    branchLookup?: Record<string, { id: string; clanId: string } | null>;
    commentFindUniqueRecord?: Record<string, unknown> | null;
    commentFindManyRows?: unknown[];
    existingCommentReaction?: { kind: string } | null;
    commentReactionsAfter?: { accountId: string; kind: string }[];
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
        findUnique: jest.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
          if (mocks?.branchLookup && where.id in mocks.branchLookup) {
            return mocks.branchLookup[where.id];
          }
          return { id: where.id, clanId };
        }),
      },
      post: {
        create: jest
          .fn()
          .mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
            const createdAttachments = (
              (data.attachments as { create?: Record<string, unknown>[] } | undefined)?.create ?? []
            ).map((item, idx) => ({
              id: `55555555-5555-4555-8555-55555555555${idx + 1}`,
              fileName: item.fileName,
              mimeType: item.mimeType,
              sizeBytes: item.sizeBytes,
              storageKey: item.storageKey,
              sortOrder: item.sortOrder,
              caption: item.caption ?? null,
              thumbnailUrl: item.thumbnailUrl ?? null,
              createdAt: new Date(`2026-12-16T00:00:0${idx}.000Z`),
            }));

            return {
              id: postId,
              clanId: data.clanId,
              branchId: data.branchId ?? null,
              authorId: data.authorId,
              category: data.category,
              content: data.content,
              embedType: data.embedType ?? PostEmbedType.NORMAL,
              embedPayload: data.embedPayload ?? null,
              pinned: false,
              official: false,
              status: ContentStatus.PUBLISHED,
              createdAt: new Date('2026-12-16T00:00:00.000Z'),
              branch: data.branchId ? { name: 'Chi Trưởng' } : null,
              author: {
                displayName: 'Nguyễn Văn A',
                accountCode: 'ACC03',
                profile: { fullName: 'Nguyễn Văn A', status: MemberStatus.ALIVE },
              },
              attachments: createdAttachments,
              reactions: [],
              _count: { comments: 0 },
            };
          }),
        findMany: jest.fn().mockResolvedValue(mocks?.listPostsRows ?? []),
        findUnique: jest.fn().mockResolvedValue(mocks?.postRecord ?? null),
      },
      attachment: {
        findMany: jest.fn().mockResolvedValue(mocks?.attachmentFindManyRows ?? []),
        findFirst: jest.fn().mockResolvedValue(mocks?.attachmentFindFirstRow ?? null),
      },
      comment: {
        create: jest
          .fn()
          .mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
            id: data.parentCommentId ? reply1CommentId : rootCommentId,
            postId: data.postId,
            parentCommentId: data.parentCommentId ?? null,
            depth: data.depth ?? 0,
            authorId: data.authorId,
            content: data.content,
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-16T00:05:00.000Z'),
            author: {
              displayName: 'Nguyễn Văn A',
              accountCode: 'ACC03',
              profile: { fullName: 'Nguyễn Văn A', status: MemberStatus.ALIVE },
            },
            reactions: [],
            _count: { replies: 0 },
          })),
        findUnique: jest.fn().mockResolvedValue(mocks?.commentFindUniqueRecord ?? null),
        findMany: jest.fn().mockResolvedValue(mocks?.commentFindManyRows ?? []),
        update: jest
          .fn()
          .mockImplementation(
            async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({
              id: where.id,
              ...data,
            }),
          ),
      },
      reaction: {
        findUnique: jest.fn().mockResolvedValue(mocks?.existingReaction ?? null),
        upsert: jest.fn().mockResolvedValue({}),
        delete: jest.fn().mockResolvedValue({}),
        findMany: jest.fn().mockResolvedValue(mocks?.reactionsAfter ?? []),
      },
      commentReaction: {
        findUnique: jest.fn().mockResolvedValue(mocks?.existingCommentReaction ?? null),
        upsert: jest.fn().mockResolvedValue({}),
        delete: jest.fn().mockResolvedValue({}),
        findMany: jest.fn().mockResolvedValue(mocks?.commentReactionsAfter ?? []),
      },
    } as unknown as PrismaService;

    const audit = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const service = new FeedService(prisma, new PolicyService(), audit);
    return { service, prisma, audit };
  }

  it('đăng bài toàn họ xuất bản ngay (BR-07) và ghi audit', async () => {
    const { service, audit } = makeService();
    const created = await service.createPost(memberBranchA, {
      content: 'Chúc mừng năm mới cả gia tộc!',
      scope: 'TOAN_HO',
    });

    expect(created.scope).toBe('TOAN_HO');
    expect(created.branchId).toBeNull();
    expect(created.embedType).toBe('NORMAL');
    expect(created.embedPayload).toBeNull();
    expect(created.media).toEqual([]);
    expect(created.images).toEqual([]);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'POST_CREATED',
        entityType: 'Post',
        after: expect.objectContaining({ embedType: PostEmbedType.NORMAL, mediaCount: 0 }),
      }),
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
    const { service, prisma, audit } = makeService({
      postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
      existingReaction: null,
      reactionsAfter: [{ accountId: memberBranchA.id, kind: 'LOVE' }],
    });

    const first = await service.putReaction(memberBranchA, postId, { kind: 'LOVE' });
    expect(prisma.reaction.upsert).toHaveBeenCalledTimes(1);
    expect(first.myReaction).toBe('LOVE');
    expect(first.reactionCount).toBe(1);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'POST_REACTION_UPDATED', entityType: 'Post' }),
    );

    const toggleOff = makeService({
      postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
      existingReaction: { kind: 'LOVE' },
      reactionsAfter: [],
    });
    const removed = await toggleOff.service.putReaction(memberBranchA, postId, { kind: 'LOVE' });
    expect(toggleOff.prisma.reaction.delete).toHaveBeenCalledTimes(1);
    expect(removed.myReaction).toBeNull();
    expect(removed.reactionCount).toBe(0);
  });

  it('Trưởng họ xem được mọi bài viết các chi trong dòng họ', async () => {
    const { service, prisma } = makeService({ listPostsRows: [] });
    await service.listPosts(clanHead, { scope: 'ALL' });

    const callArg = (prisma.post.findMany as jest.Mock).mock.calls[0][0];
    expect(callArg.where.OR).toBeUndefined();
    expect(callArg.where.clanId).toBe(clanId);
  });

  describe('B3-13: Bài viết nhiều ảnh, album và hợp đồng nội dung nhúng', () => {
    it('đăng bài kèm nhiều ảnh có sortOrder, caption, thumbnailUrl và sắp xếp đúng thứ tự', async () => {
      const { service, prisma, audit } = makeService();
      const created = await service.createPost(memberBranchA, {
        content: 'Ảnh lễ giỗ tổ năm 2026',
        scope: 'TOAN_HO',
        media: [
          {
            fileName: 'anh-2.webp',
            mimeType: 'image/webp',
            sizeBytes: 120000,
            storageKey: 'clans/c1/posts/anh-2.webp',
            sortOrder: 2,
            caption: 'Chụp tập thể trước sân',
          },
          {
            fileName: 'anh-1.jpg',
            mimeType: 'image/jpeg',
            sizeBytes: 98000,
            storageKey: 'clans/c1/posts/anh-1.jpg',
            sortOrder: 0,
            caption: 'Dâng hương từ đường',
            thumbnailUrl: '/api/storage/objects/clans/c1/posts/anh-1-thumb.webp',
          },
        ],
      });

      const createCall = (prisma.post.create as jest.Mock).mock.calls[0][0];
      expect(createCall.data.attachments.create).toHaveLength(2);
      expect(createCall.data.attachments.create[0].fileName).toBe('anh-1.jpg');
      expect(createCall.data.attachments.create[0].sortOrder).toBe(0);
      expect(createCall.data.attachments.create[1].fileName).toBe('anh-2.webp');
      expect(createCall.data.attachments.create[1].sortOrder).toBe(2);

      expect(created.media).toHaveLength(2);
      expect(created.media[0]).toEqual(
        expect.objectContaining({
          fileName: 'anh-1.jpg',
          sortOrder: 0,
          caption: 'Dâng hương từ đường',
          url: '/api/storage/objects/clans/c1/posts/anh-1.jpg',
          thumbnailUrl: '/api/storage/objects/clans/c1/posts/anh-1-thumb.webp',
        }),
      );
      expect(created.media[1].thumbnailUrl).toBe(
        '/api/storage/objects/clans/c1/posts/anh-2.webp?variant=thumbnail',
      );
      expect(created.images).toEqual([
        '/api/storage/objects/clans/c1/posts/anh-1.jpg',
        '/api/storage/objects/clans/c1/posts/anh-2.webp',
      ]);
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'POST_CREATED',
          after: expect.objectContaining({ mediaCount: 2 }),
        }),
      );
    });

    it('chặn ảnh có storageKey traversal hoặc MIME không hợp lệ (400)', async () => {
      const { service } = makeService();

      await expect(
        service.createPost(memberBranchA, {
          content: 'Ảnh chứa path traversal',
          media: [
            {
              fileName: 'evil.jpg',
              mimeType: 'image/jpeg',
              sizeBytes: 1024,
              storageKey: '../../etc/passwd',
            },
          ],
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createPost(memberBranchA, {
          content: 'Ảnh sai định dạng MIME',
          media: [
            {
              fileName: 'script.svg',
              mimeType: 'image/svg+xml' as never,
              sizeBytes: 1024,
              storageKey: 'clans/c1/script.svg',
            },
          ],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('hỗ trợ đầy đủ 4 loại embedPayload hợp lệ (MEMORIAL, EVENT, FUNDRAISING, SHARE)', async () => {
      const { service } = makeService();

      const memorial = await service.createPost(memberBranchA, {
        content: 'Tưởng nhớ cụ tổ',
        embedType: 'MEMORIAL',
        embedPayload: {
          profileId: targetUuid,
          fullName: 'Cụ Nguyễn Văn Tổ',
          lunarDate: '15/03 ÂL',
        },
      });
      expect(memorial.embedType).toBe('MEMORIAL');
      expect(memorial.embedPayload).toEqual({
        profileId: targetUuid,
        fullName: 'Cụ Nguyễn Văn Tổ',
        lunarDate: '15/03 ÂL',
      });

      const eventPost = await service.createPost(memberBranchA, {
        content: 'Thông báo họp họ thường niên',
        embedType: 'EVENT',
        embedPayload: {
          eventId: targetUuid,
          title: 'Họp họ 2026',
          location: 'Từ đường chi Trưởng',
        },
      });
      expect(eventPost.embedType).toBe('EVENT');
      expect(eventPost.embedPayload).toEqual({
        eventId: targetUuid,
        title: 'Họp họ 2026',
        location: 'Từ đường chi Trưởng',
      });

      const fundraising = await service.createPost(memberBranchA, {
        content: 'Kêu gọi quỹ khuyến học',
        embedType: 'FUNDRAISING',
        embedPayload: {
          campaignId: targetUuid,
          title: 'Quỹ khuyến học 2026',
          targetAmount: 50000000,
        },
      });
      expect(fundraising.embedType).toBe('FUNDRAISING');
      expect(fundraising.embedPayload).toEqual({
        campaignId: targetUuid,
        title: 'Quỹ khuyến học 2026',
        targetAmount: 50000000,
      });

      const share = await service.createPost(memberBranchA, {
        content: 'Chia sẻ bài viết hay',
        embedType: 'SHARE',
        embedPayload: { sharedPostId: targetUuid, title: 'Bài gốc' },
      });
      expect(share.embedType).toBe('SHARE');
      expect(share.embedPayload).toEqual({ sharedPostId: targetUuid, title: 'Bài gốc' });
    });

    it('chặn embedPayload sai hợp đồng (NORMAL có payload, thiếu trường bắt buộc, url độc hại)', async () => {
      const { service } = makeService();

      await expect(
        service.createPost(memberBranchA, {
          content: 'Bài thường nhưng truyền embedPayload',
          embedType: 'NORMAL',
          embedPayload: { extra: true },
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createPost(memberBranchA, {
          content: 'Bài MEMORIAL thiếu profileId',
          embedType: 'MEMORIAL',
          embedPayload: { fullName: 'Thiếu UUID' },
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createPost(memberBranchA, {
          content: 'Bài SHARE dùng javascript URL',
          embedType: 'SHARE',
          embedPayload: { url: 'javascript:alert(1)' },
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('listAlbumMedia lọc chặt theo phạm vi chi và loại bỏ bài HIDDEN/DELETED', async () => {
      const { service, prisma } = makeService({
        attachmentFindManyRows: [
          {
            id: mediaId1,
            fileName: 'ho-gia-pha.jpg',
            mimeType: 'image/jpeg',
            sizeBytes: 42000,
            storageKey: 'clans/c1/ho-gia-pha.jpg',
            sortOrder: 0,
            caption: 'Ảnh toàn họ',
            thumbnailUrl: null,
            createdAt: new Date('2026-12-16T01:00:00.000Z'),
            postId,
            post: {
              id: postId,
              branchId: null,
              category: 'Kỷ niệm gia đình',
              authorId: memberBranchA.id,
              createdAt: new Date('2026-12-16T01:00:00.000Z'),
              branch: null,
              author: {
                displayName: 'Nguyễn Văn A',
                accountCode: 'ACC03',
                profile: { fullName: 'Nguyễn Văn A', status: MemberStatus.ALIVE },
              },
            },
          },
        ],
      });

      const res = await service.listAlbumMedia(memberBranchA, { scope: 'ALL', limit: 12 });
      const callArg = (prisma.attachment.findMany as jest.Mock).mock.calls[0][0];

      expect(callArg.where.post.clanId).toBe(clanId);
      expect(callArg.where.post.status).toBe(ContentStatus.PUBLISHED);
      expect(callArg.where.post.OR).toEqual([{ branchId: null }, { branchId: { in: [branchA] } }]);
      expect(res.items).toHaveLength(1);
      expect(res.items[0]).toEqual(
        expect.objectContaining({
          id: mediaId1,
          postId,
          postScope: 'TOAN_HO',
          authorName: 'Nguyễn Văn A',
          thumbnailUrl: '/api/storage/objects/clans/c1/ho-gia-pha.jpg?variant=thumbnail',
        }),
      );
      expect(res.nextCursor).toBeNull();
    });

    it('chặn thành viên chi A xem album của chi B (403), nhưng Trưởng họ xem được', async () => {
      const { service } = makeService({ profileBranchId: branchA });
      await expect(
        service.listAlbumMedia(memberBranchA, { scope: 'TRONG_CHI', branchId: branchB }),
      ).rejects.toThrow(ForbiddenException);

      const headCtx = makeService({ attachmentFindManyRows: [] });
      await headCtx.service.listAlbumMedia(clanHead, { scope: 'TRONG_CHI', branchId: branchB });
      const headArg = (headCtx.prisma.attachment.findMany as jest.Mock).mock.calls[0][0];
      expect(headArg.where.post.branchId).toBe(branchB);
      expect(headArg.where.post.status).toBe(ContentStatus.PUBLISHED);
    });

    it('chặn truy cập danh sách ảnh / chi tiết ảnh của bài viết chi khác (403) hoặc bài đã ẩn/xóa (404)', async () => {
      const otherBranch = makeService({
        profileBranchId: branchA,
        postRecord: { id: postId, clanId, branchId: branchB, status: ContentStatus.PUBLISHED },
      });
      await expect(otherBranch.service.listPostMedia(memberBranchA, postId)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        otherBranch.service.getPostMediaById(memberBranchA, postId, mediaId1),
      ).rejects.toThrow(ForbiddenException);

      const hiddenPost = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.HIDDEN },
      });
      await expect(hiddenPost.service.listPostMedia(memberBranchA, postId)).rejects.toThrow(
        NotFoundException,
      );
      await expect(
        hiddenPost.service.getPostMediaById(memberBranchA, postId, mediaId1),
      ).rejects.toThrow(NotFoundException);

      const deletedPost = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.DELETED },
      });
      await expect(
        deletedPost.service.getPostMediaById(memberBranchA, postId, mediaId2),
      ).rejects.toThrow(NotFoundException);
    });

    it('che tên tác giả thành "Khuyết danh" nếu hồ sơ đã bị xóa mềm (REMOVED)', async () => {
      const { service } = makeService({
        listPostsRows: [
          {
            id: postId,
            clanId,
            branchId: null,
            category: 'CHUNG',
            authorId: 'acc-removed',
            content: 'Bài viết cũ',
            embedType: PostEmbedType.NORMAL,
            embedPayload: null,
            pinned: false,
            official: false,
            createdAt: new Date('2026-12-15T00:00:00.000Z'),
            branch: null,
            author: {
              displayName: 'Tên Thật',
              accountCode: 'ACC99',
              profile: { fullName: 'Tên Thật', status: MemberStatus.REMOVED },
            },
            attachments: [],
            reactions: [],
            _count: { comments: 0 },
          },
        ],
      });

      const res = await service.listPosts(memberBranchA, { limit: 10 });
      expect(res.items[0].authorName).toBe('Khuyết danh');
    });
  });

  describe('B3-14: Bình luận trả lời lồng nhau, xóa mềm giữ cây và cảm xúc bình luận', () => {
    it('tạo bình luận trả lời theo parentCommentId tăng depth chính xác và ghi audit', async () => {
      const { service, prisma, audit } = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
        commentFindUniqueRecord: {
          id: rootCommentId,
          postId,
          status: ContentStatus.PUBLISHED,
          depth: 0,
        },
      });

      const reply = await service.createComment(memberBranchA, postId, {
        content: 'Cảm ơn chú nhiều ạ!',
        parentCommentId: rootCommentId,
      });

      expect(prisma.comment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            postId,
            parentCommentId: rootCommentId,
            depth: 1,
          }),
        }),
      );
      expect(reply.parentCommentId).toBe(rootCommentId);
      expect(reply.depth).toBe(1);
      expect(reply.isDeleted).toBe(false);
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'COMMENT_CREATED',
          entityType: 'Comment',
          after: { postId, parentCommentId: rootCommentId, depth: 1 },
        }),
      );
    });

    it('chặn trả lời vượt quá giới hạn độ sâu tối đa (depth >= 2 -> 400)', async () => {
      const { service } = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
        commentFindUniqueRecord: {
          id: reply2CommentId,
          postId,
          status: ContentStatus.PUBLISHED,
          depth: 2,
        },
      });

      await expect(
        service.createComment(memberBranchA, postId, {
          content: 'Trả lời cấp 3 vượt giới hạn',
          parentCommentId: reply2CommentId,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('chặn trả lời nếu bình luận cha đã ẩn (HIDDEN) hoặc đã xóa (DELETED)', async () => {
      const hiddenParent = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
        commentFindUniqueRecord: {
          id: rootCommentId,
          postId,
          status: ContentStatus.HIDDEN,
          depth: 0,
        },
      });
      await expect(
        hiddenParent.service.createComment(memberBranchA, postId, {
          content: 'Trả lời bình luận ẩn',
          parentCommentId: rootCommentId,
        }),
      ).rejects.toThrow(BadRequestException);

      const deletedParent = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
        commentFindUniqueRecord: {
          id: rootCommentId,
          postId,
          status: ContentStatus.DELETED,
          depth: 0,
        },
      });
      await expect(
        deletedParent.service.createComment(memberBranchA, postId, {
          content: 'Trả lời bình luận đã xóa',
          parentCommentId: rootCommentId,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('phân trang cursor cho danh sách bình luận gốc, trả lời nhánh và che bình luận xóa mềm còn nhánh con', async () => {
      const { service, prisma } = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
        commentFindManyRows: [
          {
            id: rootCommentId,
            postId,
            parentCommentId: null,
            depth: 0,
            authorId: 'acc-deleted-author',
            content: 'Nội dung cũ nhạy cảm',
            status: ContentStatus.DELETED,
            createdAt: new Date('2026-12-16T00:05:00.000Z'),
            author: {
              displayName: 'Tác giả đã xóa bình luận',
              accountCode: 'ACC05',
              profile: { fullName: 'Tác giả đã xóa bình luận', status: MemberStatus.ALIVE },
            },
            reactions: [{ accountId: memberBranchA.id, kind: 'LIKE' }],
            _count: { replies: 2 },
          },
          {
            id: reply1CommentId,
            postId,
            parentCommentId: null,
            depth: 0,
            authorId: memberBranchA.id,
            content: 'Bình luận bình thường thứ 2',
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-16T00:06:00.000Z'),
            author: {
              displayName: 'Nguyễn Văn A',
              accountCode: 'ACC03',
              profile: { fullName: 'Nguyễn Văn A', status: MemberStatus.ALIVE },
            },
            reactions: [{ accountId: memberBranchA.id, kind: 'LOVE' }],
            _count: { replies: 0 },
          },
        ],
      });

      const page = await service.listComments(memberBranchA, postId, { limit: 1 });
      const callArg = (prisma.comment.findMany as jest.Mock).mock.calls[0][0];

      expect(callArg.where.parentCommentId).toBeNull();
      expect(callArg.take).toBe(2);
      expect(page.items).toHaveLength(1);
      expect(page.nextCursor).toBe(rootCommentId);
      expect(page.items[0]).toEqual(
        expect.objectContaining({
          id: rootCommentId,
          isDeleted: true,
          authorId: null,
          authorName: 'Ẩn danh',
          content: 'Bình luận đã bị xóa',
          replyCount: 2,
          reactionCount: 0,
          myReaction: null,
        }),
      );

      // Đọc nhánh trả lời của bình luận cha đã xóa mềm (vẫn cho phép vì còn replies)
      const repliesCtx = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
        commentFindUniqueRecord: {
          id: rootCommentId,
          postId,
          status: ContentStatus.DELETED,
          _count: { replies: 2 },
        },
        commentFindManyRows: [
          {
            id: reply1CommentId,
            postId,
            parentCommentId: rootCommentId,
            depth: 1,
            authorId: memberBranchA.id,
            content: 'Trả lời vẫn được giữ nguyên',
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-16T00:07:00.000Z'),
            author: {
              displayName: 'Nguyễn Văn A',
              accountCode: 'ACC03',
              profile: { fullName: 'Nguyễn Văn A', status: MemberStatus.ALIVE },
            },
            reactions: [{ accountId: memberBranchA.id, kind: 'CARE' }],
            _count: { replies: 1 },
          },
        ],
      });

      const repliesPage = await repliesCtx.service.listCommentReplies(
        memberBranchA,
        postId,
        rootCommentId,
        { limit: 10 },
      );
      expect(repliesPage.items).toHaveLength(1);
      expect(repliesPage.items[0]).toEqual(
        expect.objectContaining({
          id: reply1CommentId,
          parentCommentId: rootCommentId,
          depth: 1,
          replyCount: 1,
          reactionCount: 1,
          reactionCounts: { CARE: 1 },
          myReaction: 'CARE',
        }),
      );
      expect(repliesPage.nextCursor).toBeNull();
    });

    it('putCommentReaction tạo mới, đổi loại cảm xúc, bấm lặp gỡ cảm xúc và ghi audit', async () => {
      const createCtx = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
        commentFindUniqueRecord: { id: rootCommentId, postId, status: ContentStatus.PUBLISHED },
        existingCommentReaction: null,
        commentReactionsAfter: [{ accountId: memberBranchA.id, kind: 'LIKE' }],
      });
      const created = await createCtx.service.putCommentReaction(
        memberBranchA,
        postId,
        rootCommentId,
        { kind: 'LIKE' },
      );
      expect(createCtx.prisma.commentReaction.upsert).toHaveBeenCalledTimes(1);
      expect(created).toEqual({
        postId,
        commentId: rootCommentId,
        myReaction: 'LIKE',
        reactionCount: 1,
        reactionCounts: { LIKE: 1 },
      });
      expect(createCtx.audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'COMMENT_REACTION_UPDATED',
          entityType: 'Comment',
          entityId: rootCommentId,
          before: { kind: null },
          after: { postId, kind: 'LIKE' },
        }),
      );

      // Đổi loại cảm xúc LIKE -> LOVE
      const switchCtx = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
        commentFindUniqueRecord: { id: rootCommentId, postId, status: ContentStatus.PUBLISHED },
        existingCommentReaction: { kind: 'LIKE' },
        commentReactionsAfter: [{ accountId: memberBranchA.id, kind: 'LOVE' }],
      });
      const switched = await switchCtx.service.putCommentReaction(
        memberBranchA,
        postId,
        rootCommentId,
        { kind: 'LOVE' },
      );
      expect(switchCtx.prisma.commentReaction.upsert).toHaveBeenCalledTimes(1);
      expect(switched.myReaction).toBe('LOVE');
      expect(switched.reactionCounts).toEqual({ LOVE: 1 });

      // Bấm lặp LOVE -> gỡ cảm xúc
      const toggleOffCtx = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
        commentFindUniqueRecord: { id: rootCommentId, postId, status: ContentStatus.PUBLISHED },
        existingCommentReaction: { kind: 'LOVE' },
        commentReactionsAfter: [],
      });
      const removed = await toggleOffCtx.service.putCommentReaction(
        memberBranchA,
        postId,
        rootCommentId,
        { kind: 'LOVE' },
      );
      expect(toggleOffCtx.prisma.commentReaction.delete).toHaveBeenCalledTimes(1);
      expect(removed.myReaction).toBeNull();
      expect(removed.reactionCount).toBe(0);
      expect(removed.reactionCounts).toEqual({});
    });

    it('chặn thả cảm xúc vào bình luận đã ẩn/xóa hoặc bài viết đã ẩn/xóa', async () => {
      const deletedCommentCtx = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
        commentFindUniqueRecord: { id: rootCommentId, postId, status: ContentStatus.DELETED },
      });
      await expect(
        deletedCommentCtx.service.putCommentReaction(memberBranchA, postId, rootCommentId, {
          kind: 'LIKE',
        }),
      ).rejects.toThrow(BadRequestException);

      const hiddenPostCtx = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.HIDDEN },
      });
      await expect(
        hiddenPostCtx.service.putCommentReaction(memberBranchA, postId, rootCommentId, {
          kind: 'LIKE',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('xóa mềm bình luận giữ cấu trúc cây khi còn nhánh con, chặn người không có quyền (403) và ghi audit', async () => {
      const ownerCtx = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
        commentFindUniqueRecord: {
          id: rootCommentId,
          postId,
          authorId: memberBranchA.id,
          status: ContentStatus.PUBLISHED,
          _count: { replies: 3 },
        },
      });
      const deleted = await ownerCtx.service.deleteComment(memberBranchA, postId, rootCommentId);
      expect(ownerCtx.prisma.comment.update).toHaveBeenCalledWith({
        where: { id: rootCommentId },
        data: { status: ContentStatus.DELETED },
      });
      expect(deleted).toEqual({
        id: rootCommentId,
        postId,
        status: 'DELETED',
        preservedInTree: true,
      });
      expect(ownerCtx.audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'COMMENT_DELETED',
          entityType: 'Comment',
          entityId: rootCommentId,
          after: expect.objectContaining({ status: ContentStatus.DELETED, preservedInTree: true }),
        }),
      );

      // Thành viên khác không được phép xóa
      const strangerCtx = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
        commentFindUniqueRecord: {
          id: rootCommentId,
          postId,
          authorId: memberBranchA.id,
          status: ContentStatus.PUBLISHED,
          _count: { replies: 0 },
        },
      });
      await expect(
        strangerCtx.service.deleteComment(otherMemberBranchA, postId, rootCommentId),
      ).rejects.toThrow(ForbiddenException);

      // Trưởng họ xóa được bình luận của thành viên
      const headCtx = makeService({
        postRecord: { id: postId, clanId, branchId: null, status: ContentStatus.PUBLISHED },
        commentFindUniqueRecord: {
          id: rootCommentId,
          postId,
          authorId: memberBranchA.id,
          status: ContentStatus.PUBLISHED,
          _count: { replies: 0 },
        },
      });
      const headDeleted = await headCtx.service.deleteComment(clanHead, postId, rootCommentId);
      expect(headDeleted.preservedInTree).toBe(false);
    });
  });
});
