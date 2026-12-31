import {
  AccountStatus,
  ConversationMemberRole,
  ConversationType,
  MemberStatus,
  RoleType,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ConversationSyncService } from './conversation-sync.service';

describe('ConversationSyncService', () => {
  const prisma = {
    clan: { findUnique: jest.fn() },
    branch: { findFirst: jest.fn() },
    memberProfile: { findFirst: jest.fn() },
    account: { findUnique: jest.fn() },
    conversation: {
      createMany: jest.fn(),
      updateMany: jest.fn(),
      upsert: jest.fn(),
      findUnique: jest.fn(),
    },
    conversationMember: {
      upsert: jest.fn(),
      update: jest.fn(),
      findMany: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const gateway = {
    joinUserSocketsToConversation: jest.fn(),
    leaveUserSocketsFromConversation: jest.fn(),
    disconnectAccountSockets: jest.fn(),
  };
  let service: ConversationSyncService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.conversationMember.findMany.mockResolvedValue([]);
    service = new ConversationSyncService(prisma as unknown as PrismaService);
    service.registerGateway(gateway);
  });

  it('đồng bộ thành viên vào phòng CLAN và BRANCH, gán ADMIN cho BRANCH_HEAD và rời chi cũ', async () => {
    prisma.memberProfile.findFirst.mockResolvedValue({
      id: 'prof-1',
      branchId: 'branch-new',
      status: MemberStatus.ALIVE,
    });
    prisma.account.findUnique.mockResolvedValue({
      id: 'acc-1',
      status: AccountStatus.ACTIVE,
      roles: [{ type: RoleType.BRANCH_HEAD, branchId: 'branch-new' }],
    });
    prisma.clan.findUnique.mockResolvedValue({ id: 'clan-1', name: 'Nguyễn Văn' });
    prisma.branch.findFirst.mockResolvedValue({ id: 'branch-new', name: 'Chi Hai' });
    prisma.conversation.createMany.mockResolvedValue({ count: 1 });
    prisma.conversation.findUnique
      .mockResolvedValueOnce({ id: 'conv-clan' })
      .mockResolvedValueOnce({ id: 'conv-branch-new' });
    prisma.conversationMember.findMany.mockResolvedValueOnce([{ conversationId: 'conv-branch-old' }]);

    await service.syncAccountAutoRooms('acc-1', 'clan-1');

    expect(gateway.joinUserSocketsToConversation).toHaveBeenCalledWith('acc-1', 'conv-clan');
    expect(gateway.joinUserSocketsToConversation).toHaveBeenCalledWith('acc-1', 'conv-branch-new');
    expect(gateway.leaveUserSocketsFromConversation).toHaveBeenCalledWith('acc-1', 'conv-branch-old');

    expect(prisma.conversationMember.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          conversationId: 'conv-clan',
          role: ConversationMemberRole.MEMBER,
        }),
      }),
    );
    expect(prisma.conversationMember.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          conversationId: 'conv-branch-new',
          role: ConversationMemberRole.ADMIN,
        }),
      }),
    );
    expect(prisma.conversationMember.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          accountId: 'acc-1',
          conversation: expect.objectContaining({
            clanId: 'clan-1',
            type: ConversationType.BRANCH,
            id: { notIn: ['conv-branch-new'] },
          }),
        }),
      }),
    );
  });

  it('gỡ khỏi phòng tự động khi hồ sơ bị REMOVED hoặc tài khoản bị khóa', async () => {
    prisma.memberProfile.findFirst.mockResolvedValue({
      id: 'prof-1',
      branchId: 'branch-1',
      status: MemberStatus.REMOVED,
    });
    prisma.account.findUnique.mockResolvedValue({
      id: 'acc-1',
      status: AccountStatus.ACTIVE,
      roles: [],
    });
    prisma.conversationMember.findMany.mockResolvedValueOnce([
      { conversationId: 'conv-clan' },
      { conversationId: 'conv-branch-1' },
    ]);

    await service.syncAccountAutoRooms('acc-1', 'clan-1');

    expect(prisma.conversationMember.upsert).not.toHaveBeenCalled();
    expect(gateway.leaveUserSocketsFromConversation).toHaveBeenCalledWith('acc-1', 'conv-clan');
    expect(gateway.leaveUserSocketsFromConversation).toHaveBeenCalledWith('acc-1', 'conv-branch-1');
    expect(gateway.disconnectAccountSockets).toHaveBeenCalledWith(
      'acc-1',
      'ACCOUNT_REMOVED',
      expect.any(String),
    );
    expect(prisma.conversationMember.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          accountId: 'acc-1',
          leftAt: null,
          conversation: {
            clanId: 'clan-1',
            type: { in: [ConversationType.CLAN, ConversationType.BRANCH] },
          },
        }),
      }),
    );
  });

  it('dùng createMany skipDuplicates khi mở hộp thư đồng thời để không làm hỏng PostgreSQL transaction', async () => {
    prisma.clan.findUnique.mockResolvedValue({ id: 'clan-1', name: 'Nguyễn Văn' });
    prisma.conversation.createMany.mockResolvedValueOnce({ count: 0 });
    prisma.conversation.findUnique.mockResolvedValueOnce({ id: 'conv-clan-existing' });

    const room = await service.ensureClanRoom('clan-1');
    expect(prisma.conversation.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
    expect(room).toEqual({ id: 'conv-clan-existing' });
  });
});
