import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConversationMemberRole, ConversationType, MemberStatus } from '@prisma/client';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { BlockService } from './block.service';
import { ChatMemberContext } from './chat-member.guard';
import { ConversationSyncService } from './conversation-sync.service';
import { ConversationService } from './conversation.service';

const ctx: ChatMemberContext = {
  accountId: 'acc-1',
  clanId: 'clan-1',
  profileId: 'prof-1',
  branchId: 'branch-1',
  fullName: 'Nguyễn A',
  isClanHead: false,
  headBranchIds: [],
};

describe('ConversationService', () => {
  const prisma = {
    conversation: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    conversationMember: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
    },
    memberProfile: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    message: {
      count: jest.fn().mockResolvedValue(0),
      findFirst: jest.fn(),
    },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(),
  };
  const media = {
    resolvePreferredSignedUrl: jest.fn().mockResolvedValue(null),
  };
  const sync = {
    ensureAllClanRoomsForMember: jest.fn().mockResolvedValue(undefined),
  };
  const blocks = {
    getBlockStatus: jest.fn().mockResolvedValue({
      isBlocked: false,
      blockedByMe: false,
      blockedByOther: false,
    }),
  };
  let service: ConversationService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.$transaction.mockImplementation((cb: (tx: typeof prisma) => unknown) => cb(prisma));
    service = new ConversationService(
      prisma as unknown as PrismaService,
      media as unknown as MediaService,
      sync as unknown as ConversationSyncService,
      blocks as unknown as BlockService,
    );
  });

  it('từ chối tự tạo phòng 1-1 với chính mình', async () => {
    await expect(
      service.openOrCreateDirect(ctx, { targetAccountId: 'acc-1' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('chặn tạo phòng 1-1 với thành viên khác dòng họ', async () => {
    prisma.memberProfile.findMany.mockResolvedValue([]);
    await expect(
      service.openOrCreateDirect(ctx, { targetAccountId: 'acc-other' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('quy đổi targetProfileId sang accountId hợp lệ phía server khi mở DM', async () => {
    prisma.memberProfile.findFirst.mockResolvedValueOnce({ accountId: 'acc-2' });
    prisma.memberProfile.findMany.mockResolvedValueOnce([{ accountId: 'acc-2' }]);
    prisma.conversation.findUnique.mockResolvedValueOnce(null);
    prisma.conversation.create.mockResolvedValueOnce({ id: 'conv-dm' });
    prisma.conversation.findFirst.mockResolvedValueOnce({
      id: 'conv-dm',
      clanId: 'clan-1',
      type: ConversationType.DIRECT,
      name: null,
      branchId: null,
      onlyAdminsCanPost: false,
      avatarMedia: null,
      lastMessageAt: null,
      createdAt: new Date(),
      members: [
        {
          accountId: 'acc-1',
          role: ConversationMemberRole.MEMBER,
          mutedUntil: null,
          lastReadAt: null,
          lastReadMsgId: null,
          account: { id: 'acc-1', displayName: 'Nguyễn A', avatarMedia: null, profile: null },
        },
        {
          accountId: 'acc-2',
          role: ConversationMemberRole.MEMBER,
          mutedUntil: null,
          lastReadAt: null,
          lastReadMsgId: null,
          account: { id: 'acc-2', displayName: 'Nguyễn B', avatarMedia: null, profile: null },
        },
      ],
      messages: [],
    });

    const detail = await service.openOrCreateDirect(ctx, { targetProfileId: 'prof-2' });
    expect(detail.id).toBe('conv-dm');
    expect(prisma.memberProfile.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'prof-2', clanId: 'clan-1' }),
      }),
    );
  });

  it('chặn người không phải thành viên xem chi tiết hội thoại', async () => {
    prisma.conversation.findFirst.mockResolvedValue({
      id: 'conv-1',
      clanId: 'clan-1',
      type: ConversationType.GROUP,
      name: 'Nhóm test',
      branchId: null,
      onlyAdminsCanPost: false,
      avatarMedia: null,
      lastMessageAt: null,
      createdAt: new Date(),
      members: [],
      messages: [],
    });

    await expect(service.getConversationDetail(ctx, 'conv-1')).rejects.toThrow(ForbiddenException);
  });

  it('chặn thành viên thường bật onlyAdminsCanPost', async () => {
    prisma.conversation.findFirst.mockResolvedValue({
      id: 'conv-1',
      clanId: 'clan-1',
      type: ConversationType.GROUP,
      branchId: null,
      onlyAdminsCanPost: false,
    });
    prisma.conversationMember.findUnique.mockResolvedValue({
      id: 'mem-1',
      role: ConversationMemberRole.MEMBER,
      leftAt: null,
      lastReadAt: null,
      lastReadMsgId: null,
    });

    await expect(
      service.updateConversation(ctx, 'conv-1', { onlyAdminsCanPost: true }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('chặn quản trị viên gắn ảnh của người khác làm ảnh đại diện nhóm', async () => {
    prisma.conversation.findFirst.mockResolvedValue({
      id: 'conv-1',
      clanId: 'clan-1',
      type: ConversationType.GROUP,
      branchId: null,
      onlyAdminsCanPost: false,
    });
    prisma.conversationMember.findUnique.mockResolvedValue({
      id: 'mem-1',
      role: ConversationMemberRole.OWNER,
      leftAt: null,
      lastReadAt: null,
      lastReadMsgId: null,
    });
    prisma.$queryRaw.mockResolvedValue([
      {
        id: 'img-other',
        status: 'READY',
        kind: 'IMAGE',
        uploaderId: 'acc-other',
        clanId: 'clan-1',
        storageKey: 'clans/clan-1/other.jpg',
        thumbnailKey: null,
        isVoucher: false,
      },
    ]);

    await expect(
      service.updateConversation(ctx, 'conv-1', { avatarMediaId: 'img-other' }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.conversation.update).not.toHaveBeenCalled();
  });

  it('phân trang cursor không bỏ sót phòng có lastMessageAt = null khi cursor có lastMessageAt != null', async () => {
    prisma.conversation.findMany.mockResolvedValue([]);
    const nonNullCursor = Buffer.from(
      JSON.stringify({ createdAt: '2026-12-30T08:00:00.000Z', id: '00000000-0000-0000-0000-000000000001' }),
    ).toString('base64url');

    await service.listConversations(ctx, { cursor: nonNullCursor });
    expect(prisma.conversation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { lastMessageAt: { lt: new Date('2026-12-30T08:00:00.000Z') } },
            {
              lastMessageAt: new Date('2026-12-30T08:00:00.000Z'),
              id: { lt: '00000000-0000-0000-0000-000000000001' },
            },
            { lastMessageAt: null },
          ],
        }),
      }),
    );

    const nullCursor = Buffer.from(
      JSON.stringify({ createdAt: new Date(0).toISOString(), id: '99999999-9999-9999-9999-999999999999' }),
    ).toString('base64url');

    await service.listConversations(ctx, { cursor: nullCursor });
    expect(prisma.conversation.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          lastMessageAt: null,
          id: { lt: '99999999-9999-9999-9999-999999999999' },
        }),
      }),
    );
  });

  it('reset role về MEMBER khi thêm lại thành viên từng rời nhóm, không hạ quyền thành viên đang ở trong nhóm', async () => {
    prisma.conversation.findFirst.mockResolvedValue({
      id: 'conv-grp',
      clanId: 'clan-1',
      type: ConversationType.GROUP,
      name: 'Nhóm test',
      branchId: null,
      onlyAdminsCanPost: false,
      avatarMedia: null,
      lastMessageAt: null,
      createdAt: new Date(),
      members: [
        {
          accountId: 'acc-1',
          role: ConversationMemberRole.OWNER,
          leftAt: null,
          lastReadAt: null,
          lastReadMsgId: null,
          account: { id: 'acc-1', displayName: 'Owner', avatarMedia: null, profile: null },
        },
      ],
      messages: [],
    });
    prisma.conversationMember.findUnique
      .mockResolvedValueOnce({ id: 'mem-1', role: ConversationMemberRole.OWNER, leftAt: null, lastReadAt: null, lastReadMsgId: null })
      .mockResolvedValueOnce({ id: 'mem-2', role: ConversationMemberRole.OWNER, leftAt: new Date(), lastReadAt: null, lastReadMsgId: null })
      .mockResolvedValueOnce({ id: 'mem-3', role: ConversationMemberRole.ADMIN, leftAt: null, lastReadAt: null, lastReadMsgId: null })
      .mockResolvedValueOnce(null);
    prisma.memberProfile.findMany.mockResolvedValue([
      { accountId: 'acc-2' },
      { accountId: 'acc-3' },
      { accountId: 'acc-4' },
    ]);

    await service.addMembers(ctx, 'conv-grp', { accountIds: ['acc-2', 'acc-3', 'acc-4'] });

    expect(prisma.conversationMember.update).toHaveBeenCalledWith({
      where: { conversationId_accountId: { conversationId: 'conv-grp', accountId: 'acc-2' } },
      data: { leftAt: null, role: ConversationMemberRole.MEMBER },
    });
    expect(prisma.conversationMember.update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        where: { conversationId_accountId: { conversationId: 'conv-grp', accountId: 'acc-3' } },
      }),
    );
    expect(prisma.conversationMember.create).toHaveBeenCalledWith({
      data: { conversationId: 'conv-grp', accountId: 'acc-4', role: ConversationMemberRole.MEMBER },
    });
  });

  it('markRead giữ nguyên lastReadAt khi client báo đã đọc tin cũ hơn', async () => {
    const newerReadAt = new Date('2026-12-30T10:00:00.000Z');
    const olderMsgAt = new Date('2026-12-30T08:00:00.000Z');
    prisma.conversation.findFirst.mockResolvedValue({
      id: 'conv-1',
      clanId: 'clan-1',
      type: ConversationType.GROUP,
      branchId: null,
      onlyAdminsCanPost: false,
    });
    prisma.conversationMember.findUnique.mockResolvedValue({
      id: 'mem-1',
      role: ConversationMemberRole.MEMBER,
      leftAt: null,
      lastReadAt: newerReadAt,
      lastReadMsgId: 'msg-new',
    });
    prisma.message.findFirst.mockResolvedValue({ id: 'msg-old', createdAt: olderMsgAt });
    prisma.message.count.mockResolvedValue(0);

    const res = await service.markRead(ctx, 'conv-1', { lastReadMessageId: 'msg-old' });

    expect(prisma.conversationMember.update).not.toHaveBeenCalled();
    expect(res.lastReadAt).toEqual(newerReadAt);
    expect(res.lastReadMsgId).toBe('msg-new');
    expect(res.unreadCount).toBe(0);
  });

  it('ẩn danh BR-13 cho thành viên có hồ sơ MemberStatus.REMOVED trong chi tiết hội thoại', async () => {
    prisma.conversation.findFirst.mockResolvedValue({
      id: 'conv-dm-removed',
      clanId: 'clan-1',
      type: ConversationType.DIRECT,
      name: null,
      branchId: null,
      onlyAdminsCanPost: false,
      avatarMedia: null,
      lastMessageAt: null,
      createdAt: new Date(),
      members: [
        {
          accountId: 'acc-1',
          role: ConversationMemberRole.MEMBER,
          mutedUntil: null,
          lastReadAt: null,
          lastReadMsgId: null,
          account: { id: 'acc-1', displayName: 'Nguyễn A', avatarMedia: null, profile: null },
        },
        {
          accountId: 'acc-removed',
          role: ConversationMemberRole.MEMBER,
          mutedUntil: null,
          lastReadAt: null,
          lastReadMsgId: null,
          account: {
            id: 'acc-removed',
            displayName: 'Tên thật đã bị gỡ',
            avatarMedia: { storageKey: 'avatars/removed.jpg', thumbnailKey: null, status: 'READY' },
            profile: {
              id: 'prof-removed',
              clanId: 'clan-1',
              fullName: 'Nguyễn Đã Gỡ',
              generation: 3,
              status: MemberStatus.REMOVED,
              branch: { id: 'b-1', name: 'Chi Trưởng' },
              portraitMedia: null,
            },
          },
        },
      ],
      messages: [],
    });

    const detail = await service.getConversationDetail(ctx, 'conv-dm-removed');
    expect(detail.peer).toMatchObject({
      accountId: 'acc-removed',
      fullName: 'Khuyết danh',
      avatarUrl: null,
      generation: null,
      branchName: null,
      isOnline: false,
    });
    expect(detail.name).toBe('Khuyết danh');
    expect(media.resolvePreferredSignedUrl).not.toHaveBeenCalledWith(
      expect.objectContaining({ storageKey: 'avatars/removed.jpg' }),
      'thumb',
    );
  });

  it('listConversations gọi $queryRaw đúng 1 lần (không gọi message.count), chỉ hydrate peer cho phòng DIRECT và dùng _count.members', async () => {
    const now = new Date('2026-12-30T10:00:00.000Z');
    prisma.conversation.findMany.mockResolvedValueOnce([
      {
        id: 'conv-group',
        clanId: 'clan-1',
        type: ConversationType.GROUP,
        name: 'Nhóm họ',
        branchId: null,
        onlyAdminsCanPost: false,
        avatarMedia: null,
        lastMessageAt: now,
        createdAt: now,
        members: [
          {
            accountId: 'acc-1',
            role: ConversationMemberRole.ADMIN,
            mutedUntil: null,
            lastReadAt: null,
            lastReadMsgId: null,
          },
        ],
        _count: { members: 42 },
        messages: [],
      },
      {
        id: 'conv-direct',
        clanId: 'clan-1',
        type: ConversationType.DIRECT,
        name: null,
        branchId: null,
        onlyAdminsCanPost: false,
        avatarMedia: null,
        lastMessageAt: now,
        createdAt: now,
        members: [
          {
            accountId: 'acc-1',
            role: ConversationMemberRole.MEMBER,
            mutedUntil: null,
            lastReadAt: null,
            lastReadMsgId: null,
          },
        ],
        _count: { members: 2 },
        messages: [],
      },
    ]);
    prisma.$queryRaw.mockResolvedValueOnce([
      { conversationId: 'conv-group', unreadCount: 3 },
      { conversationId: 'conv-direct', unreadCount: 2 },
      { conversationId: 'conv-other-page', unreadCount: 5 },
    ]);
    prisma.conversationMember.findMany.mockResolvedValueOnce([
      {
        conversationId: 'conv-direct',
        accountId: 'acc-2',
        account: { id: 'acc-2', displayName: 'Nguyễn B', avatarMedia: null, profile: null },
      },
    ]);

    const res = await service.listConversations(ctx, { limit: 20 });

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.message.count).not.toHaveBeenCalled();
    expect(prisma.conversationMember.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.conversationMember.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          conversationId: { in: ['conv-direct'] },
          accountId: { not: 'acc-1' },
          leftAt: null,
        },
      }),
    );
    expect(res.totalUnreadCount).toBe(10);
    expect(res.items).toHaveLength(2);
    expect(res.items[0]).toMatchObject({
      id: 'conv-group',
      memberCount: 42,
      unreadCount: 3,
      peer: null,
    });
    expect(res.items[1]).toMatchObject({
      id: 'conv-direct',
      name: 'Nguyễn B',
      memberCount: 2,
      unreadCount: 2,
      peer: expect.objectContaining({ accountId: 'acc-2', fullName: 'Nguyễn B' }),
    });
  });

  it('listConversations không gọi conversationMember.findMany khi không có phòng DIRECT', async () => {
    const now = new Date('2026-12-30T10:00:00.000Z');
    prisma.conversation.findMany.mockResolvedValueOnce([
      {
        id: 'conv-clan',
        clanId: 'clan-1',
        type: ConversationType.CLAN,
        name: 'Phòng toàn họ',
        branchId: null,
        onlyAdminsCanPost: false,
        avatarMedia: null,
        lastMessageAt: now,
        createdAt: now,
        members: [
          {
            accountId: 'acc-1',
            role: ConversationMemberRole.MEMBER,
            mutedUntil: null,
            lastReadAt: null,
            lastReadMsgId: null,
          },
        ],
        _count: { members: 120 },
        messages: [],
      },
    ]);
    prisma.$queryRaw.mockResolvedValueOnce([]);

    const res = await service.listConversations(ctx, {});

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.message.count).not.toHaveBeenCalled();
    expect(prisma.conversationMember.findMany).not.toHaveBeenCalled();
    expect(res.items[0]).toMatchObject({ id: 'conv-clan', memberCount: 120, unreadCount: 0 });
    expect(res.totalUnreadCount).toBe(0);
  });

  it('getUnreadCount tổng hợp từ 1 truy vấn $queryRaw duy nhất', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([
      { conversationId: 'conv-1', unreadCount: 4 },
      { conversationId: 'conv-2', unreadCount: 0 },
      { conversationId: 'conv-3', unreadCount: 7 },
    ]);

    const res = await service.getUnreadCount(ctx);

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.conversationMember.findMany).not.toHaveBeenCalled();
    expect(prisma.message.count).not.toHaveBeenCalled();
    expect(res).toEqual({ unreadConversations: 2, unreadMessages: 11 });
  });
});
