import { ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AccountStatus, MemberStatus, RoleType } from '@prisma/client';
import type { Server, Socket } from 'socket.io';
import { TokenRevocationService } from '../auth/token-revocation.service';
import { PrismaService } from '../prisma/prisma.service';
import { ChatGateway } from './chat.gateway';
import { ConversationService } from './conversation.service';
import { MessageService } from './message.service';
import { MAX_SOCKETS_PER_USER, PresenceService } from './presence.service';

const CONV_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_CONV_ID = '22222222-2222-4222-8222-222222222222';

function makeMockSocket(overrides: {
  id?: string;
  token?: string;
  queryToken?: string;
  rooms?: string[];
  data?: Record<string, unknown>;
} = {}) {
  const joined: string[] = [...(overrides.rooms ?? [])];
  const rooms = new Set<string>(joined);
  const toEmit = jest.fn();
  const socket = {
    id: overrides.id ?? 'sock-1',
    handshake: {
      auth: overrides.token !== undefined ? { token: overrides.token } : {},
      query: overrides.queryToken !== undefined ? { token: overrides.queryToken } : {},
    },
    data: overrides.data ?? {},
    rooms,
    join: jest.fn(async (room: string) => {
      rooms.add(room);
    }),
    emit: jest.fn(),
    disconnect: jest.fn(),
    to: jest.fn(() => ({ emit: toEmit })),
  };
  return { socket: socket as unknown as Socket, raw: socket, toEmit };
}

function makeMockServer() {
  const roomEmit = jest.fn();
  const socketsJoin = jest.fn();
  const socketsLeave = jest.fn();
  const disconnectSockets = jest.fn();
    const server = {
    to: jest.fn(() => ({ emit: roomEmit })),
    in: jest.fn(() => ({ socketsJoin, socketsLeave, disconnectSockets })),
    socketsLeave,
  };
  return { server: server as unknown as Server, raw: server, roomEmit, socketsJoin, socketsLeave, disconnectSockets };
}

function makeAccountRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'acc-1',
    accountCode: 'ACC00001',
    displayName: 'Nguyễn A',
    phone: '0901000001',
    email: null,
    status: AccountStatus.ACTIVE,
    gender: null,
    birthDate: null,
    sessionVersion: 2,
    profile: { id: 'prof-1', clanId: 'clan-1', fullName: 'Nguyễn A' },
    accountProfileLinks: [{ clanId: 'clan-1', profileId: 'prof-1' }],
    roles: [],
    ...overrides,
  };
}

describe('ChatGateway (Security & Realtime)', () => {
  let jwt: { verifyAsync: jest.Mock };
  let prisma: {
    account: { findUnique: jest.Mock };
    memberProfile: { findFirst: jest.Mock };
    conversationMember: { findMany: jest.Mock };
  };
  let presence: PresenceService;
  let conversations: { markRead: jest.Mock };
  let messages: { sendMessage: jest.Mock };
  let tokenRevocation: { isRevoked: jest.Mock };
  let gateway: ChatGateway;
  let mockServer: ReturnType<typeof makeMockServer>;

  beforeEach(() => {
    jwt = {
      verifyAsync: jest.fn().mockResolvedValue({
        sub: 'acc-1',
        sv: 2,
        exp: Math.floor(Date.now() / 1000) + 900,
      }),
    };
    prisma = {
      account: { findUnique: jest.fn().mockResolvedValue(makeAccountRow()) },
      memberProfile: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'prof-1',
          clanId: 'clan-1',
          branchId: 'branch-1',
          fullName: 'Nguyễn A',
          status: MemberStatus.ALIVE,
        }),
      },
      conversationMember: {
        findMany: jest.fn().mockResolvedValue([{ conversationId: CONV_ID }]),
      },
    };
    presence = new PresenceService();
    conversations = { markRead: jest.fn() };
    messages = { sendMessage: jest.fn() };
    tokenRevocation = { isRevoked: jest.fn().mockResolvedValue(false) };

    gateway = new ChatGateway(
      jwt as unknown as JwtService,
      prisma as unknown as PrismaService,
      presence,
      conversations as unknown as ConversationService,
      messages as unknown as MessageService,
      tokenRevocation as unknown as TokenRevocationService,
    );
    mockServer = makeMockServer();
    gateway.server = mockServer.server;
  });

  describe('handleConnection security', () => {
    it('từ chối khi thiếu token hoặc chỉ gửi token trên query string', async () => {
      const noToken = makeMockSocket();
      await gateway.handleConnection(noToken.socket);
      expect(noToken.raw.disconnect).toHaveBeenCalledWith(true);

      const queryOnly = makeMockSocket({ queryToken: 'valid-looking-token' });
      await gateway.handleConnection(queryOnly.socket);
      expect(queryOnly.raw.disconnect).toHaveBeenCalledWith(true);
      expect(jwt.verifyAsync).not.toHaveBeenCalled();
    });

    it('từ chối khi token đã bị thu hồi, sai JWT, khóa tài khoản hoặc lệch sessionVersion', async () => {
      tokenRevocation.isRevoked.mockResolvedValueOnce(true);
      const revoked = makeMockSocket({ token: 'revoked-tok' });
      await gateway.handleConnection(revoked.socket);
      expect(revoked.raw.disconnect).toHaveBeenCalledWith(true);

      jwt.verifyAsync.mockRejectedValueOnce(new Error('invalid signature'));
      const badJwt = makeMockSocket({ token: 'bad-tok' });
      await gateway.handleConnection(badJwt.socket);
      expect(badJwt.raw.disconnect).toHaveBeenCalledWith(true);

      prisma.account.findUnique.mockResolvedValueOnce(
        makeAccountRow({ status: AccountStatus.LOCKED }),
      );
      const locked = makeMockSocket({ token: 'tok' });
      await gateway.handleConnection(locked.socket);
      expect(locked.raw.disconnect).toHaveBeenCalledWith(true);

      jwt.verifyAsync.mockResolvedValueOnce({ sub: 'acc-1', sv: 1 });
      const oldSession = makeMockSocket({ token: 'old-sv' });
      await gateway.handleConnection(oldSession.socket);
      expect(oldSession.raw.disconnect).toHaveBeenCalledWith(true);
    });

    it('từ chối kỹ thuật viên thuần không có hồ sơ dòng họ hoặc hồ sơ REMOVED', async () => {
      prisma.account.findUnique.mockResolvedValueOnce(
        makeAccountRow({
          profile: null,
          accountProfileLinks: [],
          roles: [{ type: RoleType.TECH_SUPPORT, clanId: 'clan-1', branchId: null }],
        }),
      );
      const tech = makeMockSocket({ token: 'tech-tok' });
      await gateway.handleConnection(tech.socket);
      expect(tech.raw.disconnect).toHaveBeenCalledWith(true);

      prisma.memberProfile.findFirst.mockResolvedValueOnce(null);
      const removed = makeMockSocket({ token: 'removed-tok' });
      await gateway.handleConnection(removed.socket);
      expect(removed.raw.disconnect).toHaveBeenCalledWith(true);
    });

    it('từ chối khi vượt quá giới hạn MAX_SOCKETS_PER_USER kết nối đồng thời', async () => {
      for (let i = 0; i < MAX_SOCKETS_PER_USER; i += 1) {
        presence.registerSocket('clan-1', 'acc-1', `existing-${i}`);
      }
      const extra = makeMockSocket({ id: 'extra', token: 'tok' });
      await gateway.handleConnection(extra.socket);
      expect(extra.raw.emit).toHaveBeenCalledWith(
        'auth:error',
        expect.objectContaining({ code: 'TOO_MANY_CONNECTIONS' }),
      );
      expect(extra.raw.disconnect).toHaveBeenCalledWith(true);
    });

    it('kết nối hợp lệ: join đúng rooms và phát presence:update khi tab đầu online', async () => {
      const tab1 = makeMockSocket({ id: 't1', token: 'valid-tok' });
      await gateway.handleConnection(tab1.socket);

      expect(tab1.raw.rooms.has('user:acc-1')).toBe(true);
      expect(tab1.raw.rooms.has('clan:clan-1')).toBe(true);
      expect(tab1.raw.rooms.has(`conv:${CONV_ID}`)).toBe(true);
      expect(tab1.toEmit).toHaveBeenCalledWith('presence:update', {
        accountId: 'acc-1',
        isOnline: true,
      });

      const tab2 = makeMockSocket({ id: 't2', token: 'valid-tok' });
      await gateway.handleConnection(tab2.socket);
      expect(tab2.toEmit).not.toHaveBeenCalled();

      gateway.handleDisconnect(tab1.socket);
      expect(mockServer.roomEmit).not.toHaveBeenCalledWith(
        'presence:update',
        expect.objectContaining({ isOnline: false }),
      );

      gateway.handleDisconnect(tab2.socket);
      expect(mockServer.roomEmit).toHaveBeenCalledWith(
        'presence:update',
        expect.objectContaining({
          accountId: 'acc-1',
          isOnline: false,
          lastSeenAt: expect.any(String),
        }),
      );
    });
  });

  describe('events & room authorization', () => {
    async function connectValidSocket(id = 'sock-1') {
      const s = makeMockSocket({ id, token: 'valid-tok' });
      await gateway.handleConnection(s.socket);
      return s;
    }

    it('message:send trả ACK thành công, broadcast message:new, và trả lỗi có mã khi bị chặn', async () => {
      const client = await connectValidSocket();
      const createdMsg = { id: 'msg-1', conversationId: CONV_ID, content: 'Chào cả họ' };
      messages.sendMessage.mockResolvedValueOnce(createdMsg);

      const okAck = await gateway.handleMessageSend(client.socket, {
        conversationId: CONV_ID,
        content: 'Chào cả họ',
      });
      expect(okAck).toEqual({ ok: true, message: createdMsg });
      expect(mockServer.raw.to).toHaveBeenCalledWith(`conv:${CONV_ID}`);
      expect(mockServer.roomEmit).toHaveBeenCalledWith('message:new', { message: createdMsg });

      messages.sendMessage.mockRejectedValueOnce(
        new ForbiddenException({
          code: 'CHAT_BLOCKED',
          message: 'Không thể gửi tin nhắn hoặc gọi cho người dùng này',
        }),
      );
      const errAck = await gateway.handleMessageSend(client.socket, {
        conversationId: CONV_ID,
        content: 'Bị chặn',
      });
      expect(errAck).toEqual({
        ok: false,
        code: 'CHAT_BLOCKED',
        message: 'Không thể gửi tin nhắn hoặc gọi cho người dùng này',
      });

      // Tài khoản bị khóa hoặc đổi mật khẩu (sessionVersion đổi) khi socket đang mở -> chặn & ngắt kết nối ngay (NFR-02)
      prisma.account.findUnique.mockResolvedValueOnce(
        makeAccountRow({ status: AccountStatus.LOCKED }),
      );
      const lockedAck = await gateway.handleMessageSend(client.socket, {
        conversationId: CONV_ID,
        content: 'Sau khi bị khóa',
      });
      expect(lockedAck).toMatchObject({ ok: false, code: 'UNAUTHORIZED' });
      expect(client.raw.disconnect).toHaveBeenCalledWith(true);
    });

    it('typing:start chặn giả mạo vào phòng chưa join và rate-limit 2 giây', async () => {
      const client = await connectValidSocket();

      // Chưa join OTHER_CONV_ID -> không được broadcast
      gateway.handleTypingStart(client.socket, { conversationId: OTHER_CONV_ID });
      expect(client.toEmit).not.toHaveBeenCalledWith('typing:update', expect.anything());

      // Đã join CONV_ID -> lần 1 phát, lần 2 liên tiếp bị chặn bởi throttle 2s
      gateway.handleTypingStart(client.socket, { conversationId: CONV_ID });
      gateway.handleTypingStart(client.socket, { conversationId: CONV_ID });
      expect(client.toEmit).toHaveBeenCalledTimes(2); // 1 presence:update + 1 typing:update
      expect(client.toEmit).toHaveBeenLastCalledWith('typing:update', {
        conversationId: CONV_ID,
        accountId: 'acc-1',
        displayName: 'Nguyễn A',
        isTyping: true,
      });
    });

    it('auth:refresh chặn đổi sang token của tài khoản khác và chấp nhận token hợp lệ cùng tài khoản', async () => {
      const client = await connectValidSocket();

      const validRefresh = await gateway.handleAuthRefresh(client.socket, { token: 'new-tok' });
      expect(validRefresh).toEqual({ ok: true });

      jwt.verifyAsync.mockResolvedValueOnce({
        sub: 'acc-2',
        sv: 1,
        exp: Math.floor(Date.now() / 1000) + 900,
      });
      prisma.account.findUnique.mockResolvedValueOnce(
        makeAccountRow({
          id: 'acc-2',
          sessionVersion: 1,
          profile: { id: 'prof-2', clanId: 'clan-1', fullName: 'Nguyễn B' },
        }),
      );
      prisma.memberProfile.findFirst.mockResolvedValueOnce({
        id: 'prof-2',
        clanId: 'clan-1',
        branchId: 'branch-1',
        fullName: 'Nguyễn B',
        status: MemberStatus.ALIVE,
      });

      const swapAttempt = await gateway.handleAuthRefresh(client.socket, { token: 'acc-2-tok' });
      expect(swapAttempt).toMatchObject({ ok: false, code: 'UNAUTHORIZED' });
      expect(client.raw.disconnect).toHaveBeenCalledWith(true);
    });

    it('evict user sockets khỏi room ngay khi rời/bị mời ra hoặc giải tán nhóm', () => {
      gateway.leaveUserSocketsFromConversation('acc-1', CONV_ID);
      expect(mockServer.raw.in).toHaveBeenCalledWith('user:acc-1');
      expect(mockServer.socketsLeave).toHaveBeenCalledWith(`conv:${CONV_ID}`);

      gateway.evictConversationRoom(CONV_ID);
      expect(mockServer.raw.socketsLeave).toHaveBeenCalledWith(`conv:${CONV_ID}`);

      gateway.disconnectAccountSockets('acc-1', 'ACCOUNT_REMOVED', 'Bị gỡ hồ sơ');
      expect(mockServer.raw.to).toHaveBeenCalledWith('user:acc-1');
      expect(mockServer.disconnectSockets).toHaveBeenCalledWith(true);
    });

    it('message:send từ chối tin dài quá 4000 ký tự thay vì tự cắt', async () => {
      const client = await connectValidSocket();
      const ack = await gateway.handleMessageSend(client.socket, {
        conversationId: CONV_ID,
        content: 'a'.repeat(4001),
      });
      expect(ack).toMatchObject({ ok: false, code: 'CHAT_CONTENT_TOO_LONG' });
      expect(messages.sendMessage).not.toHaveBeenCalled();
    });

    it('emitMessageReaction không phát reactedByMe cho cả phòng', () => {
      gateway.emitMessageReaction(CONV_ID, {
        conversationId: CONV_ID,
        messageId: 'msg-1',
        actorAccountId: 'acc-1',
        emoji: '👍',
        reacted: true,
        reactions: [{ emoji: '👍', count: 2 }],
      });
      expect(mockServer.roomEmit).toHaveBeenCalledWith('message:reaction', {
        conversationId: CONV_ID,
        messageId: 'msg-1',
        actorAccountId: 'acc-1',
        emoji: '👍',
        reacted: true,
        reactions: [{ emoji: '👍', count: 2 }],
      });
    });

    it('chủ động ngắt socket ngay khi token hết hạn', async () => {
      jest.useFakeTimers();
      try {
        jwt.verifyAsync.mockResolvedValueOnce({
          sub: 'acc-1',
          sv: 2,
          exp: Math.floor(Date.now() / 1000) + 5,
        });
        const client = makeMockSocket({ id: 'exp-sock', token: 'short-tok' });
        await gateway.handleConnection(client.socket);
        expect(client.raw.disconnect).not.toHaveBeenCalled();

        jest.advanceTimersByTime(5_100);
        expect(client.raw.emit).toHaveBeenCalledWith(
          'auth:error',
          expect.objectContaining({ code: 'TOKEN_EXPIRED' }),
        );
        expect(client.raw.disconnect).toHaveBeenCalledWith(true);
      } finally {
        gateway.onModuleDestroy();
        jest.useRealTimers();
      }
    });

    it('không truy vấn bảng thu hồi token khi JWT sai chữ ký', async () => {
      jwt.verifyAsync.mockRejectedValueOnce(new Error('invalid signature'));
      const badJwt = makeMockSocket({ id: 'bad-jwt', token: 'garbage.jwt' });

      await gateway.handleConnection(badJwt.socket);

      expect(badJwt.raw.disconnect).toHaveBeenCalledWith(true);
      expect(tokenRevocation.isRevoked).not.toHaveBeenCalled();
    });

    it('ngắt socket đang mở ngay khi token bị thu hồi giữa phiên (assertFreshSession)', async () => {
      const client = await connectValidSocket();
      tokenRevocation.isRevoked.mockResolvedValueOnce(true);

      const ack = await gateway.handleMessageSend(client.socket, {
        conversationId: CONV_ID,
        content: 'Tin nhắn sau khi đã đăng xuất',
      });

      expect(ack).toMatchObject({ ok: false, code: 'UNAUTHORIZED' });
      expect(client.raw.emit).toHaveBeenCalledWith(
        'auth:error',
        expect.objectContaining({ code: 'UNAUTHORIZED' }),
      );
      expect(client.raw.disconnect).toHaveBeenCalledWith(true);
      expect(messages.sendMessage).not.toHaveBeenCalled();
    });
  });
});
