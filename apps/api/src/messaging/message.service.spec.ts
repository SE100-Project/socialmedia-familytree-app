import { BadRequestException, ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';
import {
  ConversationMemberRole,
  ConversationType,
  MediaKind,
  MediaStatus,
  MemberStatus,
  MessageType,
  Prisma,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { BlockService } from './block.service';
import { ChatMemberContext } from './chat-member.guard';
import { ConversationService } from './conversation.service';
import { MESSAGE_RATE_LIMIT_MAX } from './messaging.constants';
import { MessageService } from './message.service';

const ctx: ChatMemberContext = {
  accountId: 'acc-1',
  clanId: 'clan-1',
  profileId: 'prof-1',
  branchId: 'branch-1',
  fullName: 'Nguyễn A',
  isClanHead: false,
  headBranchIds: [],
};

function makeDbMessage(overrides: Record<string, unknown> = {}) {
  return {
    id: 'msg-1',
    conversationId: 'conv-1',
    senderId: 'acc-1',
    type: MessageType.TEXT,
    clientMessageId: 'cid-1',
    content: 'Xin chào cả họ',
    replyTo: null,
    callMeta: null,
    recalledAt: null,
    deletedByModAt: null,
    createdAt: new Date('2026-12-30T08:00:00Z'),
    sender: {
      id: 'acc-1',
      displayName: 'Nguyễn A',
      avatarMedia: null,
      profile: { clanId: 'clan-1', fullName: 'Nguyễn A', portraitMedia: null },
    },
    attachments: [],
    reactions: [],
    ...overrides,
  };
}

describe('MessageService', () => {
  const prisma = {
    conversationMember: {
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    conversation: {
      update: jest.fn(),
    },
    message: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    messageReaction: {
      findUnique: jest.fn(),
      create: jest.fn(),
      delete: jest.fn(),
      findMany: jest.fn(),
    },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
  };
  const media = {
    resolvePreferredSignedUrl: jest.fn().mockResolvedValue(null),
    resolveSignedUrls: jest.fn().mockResolvedValue({
      url: 'http://localhost:9000/file',
      thumbnailUrl: null,
      expiresInSeconds: 1800,
    }),
  };
  const conversations = {
    requireActiveMembership: jest.fn(),
  };
  const blocks = {
    getBlockStatus: jest.fn(),
  };
  const audit = {
    log: jest.fn().mockResolvedValue(undefined),
  };
  let service: MessageService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation((cb: (tx: typeof prisma) => unknown) => cb(prisma));
    conversations.requireActiveMembership.mockResolvedValue({
      conv: {
        id: 'conv-1',
        clanId: 'clan-1',
        type: ConversationType.GROUP,
        branchId: null,
        onlyAdminsCanPost: false,
      },
      membership: { id: 'mem-1', role: ConversationMemberRole.MEMBER, leftAt: null },
      role: ConversationMemberRole.MEMBER,
    });
    blocks.getBlockStatus.mockResolvedValue({
      isBlocked: false,
      blockedByMe: false,
      blockedByOther: false,
    });
    service = new MessageService(
      prisma as unknown as PrismaService,
      media as unknown as MediaService,
      conversations as unknown as ConversationService,
      blocks as unknown as BlockService,
      audit as unknown as AuditService,
    );
    service.resetRateLimitForTest();
  });

  it('chặn thành viên thường gửi tin khi phòng bật onlyAdminsCanPost', async () => {
    conversations.requireActiveMembership.mockResolvedValue({
      conv: {
        id: 'conv-clan',
        clanId: 'clan-1',
        type: ConversationType.CLAN,
        branchId: null,
        onlyAdminsCanPost: true,
      },
      membership: { id: 'mem-1', role: ConversationMemberRole.MEMBER, leftAt: null },
      role: ConversationMemberRole.MEMBER,
    });

    await expect(
      service.sendMessage(ctx, 'conv-clan', { content: 'Thử gửi' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('chặn gửi tin DM khi có trạng thái UserBlock', async () => {
    conversations.requireActiveMembership.mockResolvedValue({
      conv: {
        id: 'conv-dm',
        clanId: 'clan-1',
        type: ConversationType.DIRECT,
        branchId: null,
        onlyAdminsCanPost: false,
      },
      membership: { id: 'mem-1', role: ConversationMemberRole.MEMBER, leftAt: null },
      role: ConversationMemberRole.MEMBER,
    });
    prisma.conversationMember.findFirst.mockResolvedValue({ accountId: 'acc-2' });
    blocks.getBlockStatus.mockResolvedValue({
      isBlocked: true,
      blockedByMe: false,
      blockedByOther: true,
    });

    await expect(
      service.sendMessage(ctx, 'conv-dm', { content: 'Alo' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('trả lại tin cũ khi trùng clientMessageId (idempotency)', async () => {
    prisma.message.findFirst.mockResolvedValue(makeDbMessage());

    const res = await service.sendMessage(ctx, 'conv-1', {
      content: 'Xin chào cả họ',
      clientMessageId: 'cid-1',
    });

    expect(res.id).toBe('msg-1');
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('xử lý race condition P2002 khi 2 request cùng gửi trùng clientMessageId', async () => {
    prisma.message.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeDbMessage({ id: 'msg-race' }));
    prisma.$transaction.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '6.19.3',
      }),
    );

    const res = await service.sendMessage(ctx, 'conv-1', {
      content: 'Xin chào cả họ',
      clientMessageId: 'cid-1',
    });

    expect(res.id).toBe('msg-race');
  });

  it('chặn tin nhắn rỗng không có chữ lẫn tệp đính kèm', async () => {
    await expect(
      service.sendMessage(ctx, 'conv-1', { content: '   ' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('gửi tệp tài liệu DOCUMENT hợp lệ và ký URL kèm asAttachment: true', async () => {
    prisma.$queryRaw.mockResolvedValue([
      {
        id: 'doc-1',
        status: MediaStatus.READY,
        kind: MediaKind.DOCUMENT,
        uploaderId: 'acc-1',
        clanId: 'clan-1',
        storageKey: 'clans/clan-1/2026-12/doc-1.pdf',
        thumbnailKey: null,
        isVoucher: false,
      },
    ]);
    prisma.message.create.mockResolvedValue(
      makeDbMessage({
        content: null,
        attachments: [
          {
            id: 'att-1',
            mediaAssetId: 'doc-1',
            sortOrder: 0,
            mediaAsset: {
              id: 'doc-1',
              kind: MediaKind.DOCUMENT,
              status: MediaStatus.READY,
              fileName: 'gia-pha.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 2048,
              width: null,
              height: null,
              durationSec: null,
              storageKey: 'clans/clan-1/2026-12/doc-1.pdf',
              thumbnailKey: null,
            },
          },
        ],
      }),
    );

    const res = await service.sendMessage(ctx, 'conv-1', {
      mediaAssetIds: ['doc-1'],
    });

    expect(res.attachments).toHaveLength(1);
    expect(media.resolveSignedUrls).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'doc-1' }),
      { asAttachment: true, fileName: 'gia-pha.pdf' },
    );
  });

  it('cho phép chủ tin thu hồi và quản trị viên gỡ tin vi phạm', async () => {
    prisma.message.findUnique.mockResolvedValue({
      id: 'msg-1',
      conversationId: 'conv-1',
      senderId: 'acc-1',
      type: MessageType.TEXT,
      recalledAt: null,
      deletedByModAt: null,
    });
    prisma.message.update.mockResolvedValue(makeDbMessage({ recalledAt: new Date() }));

    const recalled = await service.recallOrModerateMessage(ctx, 'msg-1');
    expect(recalled.kind).toBe('RECALLED');
    expect(recalled.message.content).toBe('Tin nhắn đã được thu hồi');

    prisma.message.findUnique.mockResolvedValue({
      id: 'msg-2',
      conversationId: 'conv-1',
      senderId: 'acc-other',
      type: MessageType.TEXT,
      recalledAt: null,
      deletedByModAt: null,
    });
    conversations.requireActiveMembership.mockResolvedValue({
      conv: {
        id: 'conv-1',
        clanId: 'clan-1',
        type: ConversationType.GROUP,
        branchId: null,
        onlyAdminsCanPost: false,
      },
      membership: { id: 'mem-1', role: ConversationMemberRole.ADMIN, leftAt: null },
      role: ConversationMemberRole.ADMIN,
    });
    prisma.message.update.mockResolvedValue(makeDbMessage({ deletedByModAt: new Date() }));

    const moderated = await service.recallOrModerateMessage(ctx, 'msg-2');
    expect(moderated.kind).toBe('MODERATED');
    expect(moderated.message.content).toBe('Tin nhắn đã bị quản trị viên gỡ');
    expect(audit.log).toHaveBeenCalledTimes(1);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 'acc-1',
        action: 'MODERATE_DELETE',
        entityType: 'MESSAGE',
        entityId: 'msg-2',
      }),
    );
  });

  it('giới hạn tần suất gửi tin nhắn (429 CHAT_RATE_LIMITED)', async () => {
    prisma.message.create.mockResolvedValue(makeDbMessage({ clientMessageId: null }));
    for (let i = 0; i < MESSAGE_RATE_LIMIT_MAX; i += 1) {
      await service.sendMessage(ctx, 'conv-1', { content: `tin ${i}` });
    }
    try {
      await service.sendMessage(ctx, 'conv-1', { content: 'quá giới hạn' });
      fail('expected rate limit error');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect((err as HttpException).getResponse()).toMatchObject({ code: 'CHAT_RATE_LIMITED' });
    }
  });

  it('toggleReaction trả actorAccountId, emoji và trạng thái reacted', async () => {
    prisma.message.findUnique.mockResolvedValue({
      id: 'msg-1',
      conversationId: 'conv-1',
      recalledAt: null,
      deletedByModAt: null,
    });
    prisma.messageReaction.findUnique.mockResolvedValue(null);
    prisma.messageReaction.create.mockResolvedValue({ id: 'react-1' });
    prisma.messageReaction.findMany.mockResolvedValue([{ emoji: '👍', accountId: 'acc-1' }]);

    const res = await service.toggleReaction(ctx, 'msg-1', { emoji: '👍' });
    expect(res).toMatchObject({
      messageId: 'msg-1',
      conversationId: 'conv-1',
      actorAccountId: 'acc-1',
      emoji: '👍',
      reacted: true,
    });
  });

  it('ẩn danh BR-13 cho người gửi và replyTo khi hồ sơ ở trạng thái REMOVED trong listMessages và searchMessages', async () => {
    prisma.message.findMany.mockResolvedValueOnce([
      makeDbMessage({
        id: 'msg-removed',
        senderId: 'acc-removed',
        sender: {
          id: 'acc-removed',
          displayName: 'Display Removed',
          avatarMedia: { storageKey: 'avatars/removed.jpg', thumbnailKey: null, status: 'READY' },
          profile: {
            clanId: 'clan-1',
            fullName: 'Nguyễn Đã Gỡ',
            status: MemberStatus.REMOVED,
            portraitMedia: null,
          },
        },
        replyTo: {
          id: 'msg-parent',
          senderId: 'acc-removed',
          content: 'Tin cũ',
          recalledAt: null,
          deletedByModAt: null,
          sender: {
            displayName: 'Display Removed',
            profile: {
              clanId: 'clan-1',
              fullName: 'Nguyễn Đã Gỡ',
              status: MemberStatus.REMOVED,
            },
          },
        },
      }),
    ]);

    const listRes = await service.listMessages(ctx, 'conv-1', {});
    expect(listRes.items[0]).toMatchObject({
      senderName: 'Khuyết danh',
      senderAvatarUrl: null,
      replyTo: expect.objectContaining({
        senderName: 'Khuyết danh',
      }),
    });
    expect(media.resolvePreferredSignedUrl).not.toHaveBeenCalled();

    prisma.message.findMany.mockResolvedValueOnce([
      {
        id: 'msg-removed',
        conversationId: 'conv-1',
        senderId: 'acc-removed',
        content: 'Xin chào',
        createdAt: new Date('2026-12-30T08:00:00Z'),
        conversation: { name: 'Cả họ', type: ConversationType.CLAN },
        sender: {
          displayName: 'Display Removed',
          profile: {
            clanId: 'clan-1',
            fullName: 'Nguyễn Đã Gỡ',
            status: MemberStatus.REMOVED,
          },
        },
      },
    ]);

    const searchRes = await service.searchMessages(ctx, { q: 'chào' });
    expect(searchRes.items[0]).toMatchObject({
      senderName: 'Khuyết danh',
    });
  });
});
