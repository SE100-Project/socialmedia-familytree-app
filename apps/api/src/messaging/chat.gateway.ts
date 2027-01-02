import { HttpException, Logger, OnModuleDestroy, Optional } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { AccountStatus, CallEndReason, CallKind } from '@prisma/client';
import type { Server, Socket } from 'socket.io';
import { AccessTokenPayload, isCurrentSession } from '../auth/access-token';
import { AuthUser } from '../auth/auth.guard';
import { TokenRevocationService } from '../auth/token-revocation.service';
import { CallRegistryService } from '../calling/call-registry.service';
import type { CallEndNotification } from '../calling/call.types';
import { PrismaService } from '../prisma/prisma.service';
import { ChatMemberContext, resolveChatMember } from './chat-member.guard';
import { ConversationSyncService } from './conversation-sync.service';
import { ConversationService } from './conversation.service';
import { MessageService, MessageView } from './message.service';
import { MAX_MESSAGE_ATTACHMENTS, MAX_MESSAGE_CONTENT_LENGTH } from './messaging.constants';
import { PresenceService } from './presence.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPING_THROTTLE_MS = 2000;

export interface ChatSocketData {
  authUser?: AuthUser;
  chatMember?: ChatMemberContext;
  token?: string;
  tokenExpMs?: number;
  sessionVersion?: number;
}

interface WsAckError {
  ok: false;
  code: string;
  message: string;
}

interface VerifiedSession {
  authUser: AuthUser;
  chatMember: ChatMemberContext;
  token: string;
  tokenExpMs: number;
  sessionVersion: number;
}

function userRoom(accountId: string): string {
  return `user:${accountId}`;
}

function clanRoom(clanId: string): string {
  return `clan:${clanId}`;
}

function convRoom(conversationId: string): string {
  return `conv:${conversationId}`;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

function extractErrorAck(err: unknown): WsAckError {
  if (err instanceof HttpException) {
    const res = err.getResponse();
    if (typeof res === 'object' && res !== null) {
      const obj = res as { code?: unknown; message?: unknown };
      const message = Array.isArray(obj.message)
        ? obj.message.join('; ')
        : typeof obj.message === 'string'
          ? obj.message
          : err.message;
      const code = typeof obj.code === 'string' ? obj.code : 'CHAT_ERROR';
      return { ok: false, code, message };
    }
    return { ok: false, code: 'CHAT_ERROR', message: err.message };
  }
  return { ok: false, code: 'INTERNAL_ERROR', message: 'Không thể xử lý yêu cầu lúc này' };
}

const MAX_TIMEOUT_MS = 2_147_483_647;

@WebSocketGateway({ namespace: '/chat' })
export class ChatGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  @WebSocketServer()
  server?: Server;

  private readonly logger = new Logger(ChatGateway.name);
  private readonly lastTypingAt = new Map<string, number>();
  private readonly tokenExpiryTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly presence: PresenceService,
    private readonly conversations: ConversationService,
    private readonly messages: MessageService,
    @Optional() private readonly tokenRevocation?: TokenRevocationService,
    @Optional() private readonly calls?: CallRegistryService,
    @Optional() private readonly conversationSync?: ConversationSyncService,
  ) {
    this.conversationSync?.registerGateway(this);
  }

  afterInit(server: Server): void {
    server.use((client, next) => {
      void (async () => {
        const rawToken = client.handshake?.auth?.token;
        const token = typeof rawToken === 'string' ? rawToken.trim() : '';
        if (!token) {
          next(new Error('UNAUTHORIZED'));
          return;
        }
        try {
          const verified = await this.verifyAndLoadSession(token);
          if (!this.presence.canRegisterSocket(verified.chatMember.accountId)) {
            next(new Error('TOO_MANY_CONNECTIONS'));
            return;
          }
          const data = client.data as ChatSocketData;
          data.authUser = verified.authUser;
          data.chatMember = verified.chatMember;
          data.token = verified.token;
          data.tokenExpMs = verified.tokenExpMs;
          data.sessionVersion = verified.sessionVersion;
          next();
        } catch {
          next(new Error('UNAUTHORIZED'));
        }
      })();
    });
  }

  async handleConnection(client: Socket): Promise<void> {
    const data = client.data as ChatSocketData;
    let verified: VerifiedSession | null =
      data.authUser &&
      data.chatMember &&
      data.token !== undefined &&
      data.tokenExpMs !== undefined &&
      data.sessionVersion !== undefined
        ? {
            authUser: data.authUser,
            chatMember: data.chatMember,
            token: data.token,
            tokenExpMs: data.tokenExpMs,
            sessionVersion: data.sessionVersion,
          }
        : null;

    if (!verified) {
      // Fallback cho unit test gọi trực tiếp handleConnection (không qua middleware namespace)
      const rawToken = client.handshake?.auth?.token;
      const token = typeof rawToken === 'string' ? rawToken.trim() : '';
      if (!token) {
        this.rejectSocket(client, 'UNAUTHORIZED', 'Thiếu token xác thực');
        return;
      }
      try {
        verified = await this.verifyAndLoadSession(token);
      } catch {
        this.rejectSocket(client, 'UNAUTHORIZED', 'Phiên kết nối không hợp lệ');
        return;
      }
      if (!this.presence.canRegisterSocket(verified.chatMember.accountId)) {
        this.rejectSocket(client, 'TOO_MANY_CONNECTIONS', 'Vượt quá giới hạn kết nối đồng thời');
        return;
      }
      data.authUser = verified.authUser;
      data.chatMember = verified.chatMember;
      data.token = verified.token;
      data.tokenExpMs = verified.tokenExpMs;
      data.sessionVersion = verified.sessionVersion;
    }

    const isStillConnected = () => (client as { connected?: boolean }).connected !== false;

    const { chatMember } = verified;
    if (!isStillConnected()) {
      return;
    }
    if (!this.scheduleTokenExpiry(client, verified.tokenExpMs)) {
      return;
    }

    try {
      await client.join(userRoom(chatMember.accountId));
      await client.join(clanRoom(chatMember.clanId));

      const memberships = await this.prisma.conversationMember.findMany({
        where: {
          accountId: chatMember.accountId,
          leftAt: null,
          conversation: { clanId: chatMember.clanId, archivedAt: null },
        },
        select: { conversationId: true },
      });
      for (const m of memberships) {
        await client.join(convRoom(m.conversationId));
      }
    } catch (err) {
      this.logger.warn(
        `Lỗi nạp phòng chat cho tài khoản ${chatMember.accountId}: ${(err as Error).message}`,
      );
      this.rejectSocket(client, 'INTERNAL_ERROR', 'Không thể khởi tạo phiên kết nối');
      return;
    }

    if (!isStillConnected()) {
      return;
    }

    const { becameOnline } = this.presence.registerSocket(
      chatMember.clanId,
      chatMember.accountId,
      client.id,
    );
    if (becameOnline) {
      client.to(clanRoom(chatMember.clanId)).emit('presence:update', {
        accountId: chatMember.accountId,
        isOnline: true,
      });
    }

    const resumed = this.calls?.rebindAccountSocket(chatMember.accountId, client.id);
    if (resumed && this.server) {
      const payload = {
        callId: resumed.callId,
        conversationId: resumed.conversationId,
        state: resumed.state,
        rejoinedAccountId: chatMember.accountId,
      };
      client.emit('call:resumed', payload);
      const peerSocketId =
        resumed.callerId === chatMember.accountId
          ? resumed.calleeSocketId
          : resumed.callerSocketId;
      if (peerSocketId) {
        this.server.to(peerSocketId).emit('call:resumed', payload);
      }
    }
  }

  onModuleDestroy(): void {
    for (const timer of this.tokenExpiryTimers.values()) {
      clearTimeout(timer);
    }
    this.tokenExpiryTimers.clear();
  }

  handleDisconnect(client: Socket): void {
    this.clearTokenExpiryTimer(client.id);
    this.calls?.handleSocketDisconnect(client.id, (event) => this.broadcastCallEnded(event));

    const data = client.data as ChatSocketData;
    const accountId = data.chatMember?.accountId;
    if (!accountId) return;

    const { becameOffline, lastSeenAt, clanId } = this.presence.unregisterSocket(
      accountId,
      client.id,
    );
    if (becameOffline) {
      this.clearTypingThrottleForAccount(accountId);
      if (clanId && this.server) {
        this.server.to(clanRoom(clanId)).emit('presence:update', {
          accountId,
          isOnline: false,
          lastSeenAt: lastSeenAt?.toISOString() ?? null,
        });
      }
    }
  }

  @SubscribeMessage('auth:refresh')
  async handleAuthRefresh(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<{ ok: true } | WsAckError> {
    const current = (client.data as ChatSocketData).chatMember;
    if (!current) {
      this.rejectSocket(client, 'UNAUTHORIZED', 'Phiên kết nối không hợp lệ');
      return { ok: false, code: 'UNAUTHORIZED', message: 'Phiên kết nối không hợp lệ' };
    }

    const token =
      typeof payload === 'object' && payload !== null && typeof (payload as { token?: unknown }).token === 'string'
        ? (payload as { token: string }).token.trim()
        : '';
    if (!token) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Thiếu token làm mới' };
    }

    try {
      const verified = await this.verifyAndLoadSession(token);
      if (verified.chatMember.accountId !== current.accountId) {
        this.rejectSocket(client, 'UNAUTHORIZED', 'Token làm mới không khớp tài khoản hiện tại');
        return {
          ok: false,
          code: 'UNAUTHORIZED',
          message: 'Token làm mới không khớp tài khoản hiện tại',
        };
      }
      const data = client.data as ChatSocketData;
      data.authUser = verified.authUser;
      data.chatMember = verified.chatMember;
      data.token = verified.token;
      data.tokenExpMs = verified.tokenExpMs;
      data.sessionVersion = verified.sessionVersion;
      if (!this.scheduleTokenExpiry(client, verified.tokenExpMs)) {
        return {
          ok: false,
          code: 'TOKEN_EXPIRED',
          message: 'Phiên đăng nhập đã hết hạn',
        };
      }
      return { ok: true };
    } catch {
      this.rejectSocket(client, 'UNAUTHORIZED', 'Token làm mới không hợp lệ hoặc đã hết hạn');
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Token làm mới không hợp lệ hoặc đã hết hạn',
      };
    }
  }

  @SubscribeMessage('message:send')
  async handleMessageSend(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<{ ok: true; message: MessageView } | WsAckError> {
    const ctx = await this.assertFreshSession(client);
    if (!ctx) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Phiên đăng nhập không còn hiệu lực' };
    }

    if (typeof payload !== 'object' || payload === null) {
      return { ok: false, code: 'CHAT_INVALID_PAYLOAD', message: 'Dữ liệu tin nhắn không hợp lệ' };
    }

    const raw = payload as Record<string, unknown>;
    if (!isUuid(raw.conversationId)) {
      return { ok: false, code: 'CHAT_INVALID_PAYLOAD', message: 'Mã hội thoại không hợp lệ' };
    }

    if (typeof raw.content === 'string' && raw.content.length > MAX_MESSAGE_CONTENT_LENGTH) {
      return {
        ok: false,
        code: 'CHAT_CONTENT_TOO_LONG',
        message: `Nội dung tin nhắn không được vượt quá ${MAX_MESSAGE_CONTENT_LENGTH} ký tự`,
      };
    }
    const content = typeof raw.content === 'string' ? raw.content : undefined;
    const replyToId = isUuid(raw.replyToId) ? raw.replyToId : undefined;
    const clientMessageId =
      typeof raw.clientMessageId === 'string' ? raw.clientMessageId.slice(0, 120) : undefined;

    let mediaAssetIds: string[] | undefined;
    if (Array.isArray(raw.mediaAssetIds)) {
      const validIds = raw.mediaAssetIds.filter(isUuid);
      if (validIds.length !== raw.mediaAssetIds.length || validIds.length > MAX_MESSAGE_ATTACHMENTS) {
        return { ok: false, code: 'CHAT_MEDIA_INVALID', message: 'Danh sách tệp đính kèm không hợp lệ' };
      }
      mediaAssetIds = validIds;
    }

    try {
      const message = await this.messages.sendMessage(ctx, raw.conversationId, {
        content,
        replyToId,
        mediaAssetIds,
        clientMessageId,
      });
      this.emitMessageNew(raw.conversationId, message);
      return { ok: true, message };
    } catch (err) {
      return extractErrorAck(err);
    }
  }

  @SubscribeMessage('conversation:read')
  async handleConversationRead(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<
    | { ok: true; lastReadAt: Date; lastReadMsgId: string | null; totalUnreadCount: number }
    | WsAckError
  > {
    const ctx = await this.assertFreshSession(client);
    if (!ctx) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Phiên đăng nhập không còn hiệu lực' };
    }

    const raw = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : null;
    if (!raw || !isUuid(raw.conversationId)) {
      return { ok: false, code: 'CHAT_INVALID_PAYLOAD', message: 'Mã hội thoại không hợp lệ' };
    }

    const lastReadMessageId = isUuid(raw.lastReadMessageId) ? raw.lastReadMessageId : undefined;
    try {
      const result = await this.conversations.markRead(ctx, raw.conversationId, {
        lastReadMessageId,
      });
      this.emitConversationRead(raw.conversationId, ctx.accountId, {
        conversationId: raw.conversationId,
        accountId: ctx.accountId,
        lastReadAt: result.lastReadAt,
        lastReadMsgId: result.lastReadMsgId,
      });
      this.server?.to(userRoom(ctx.accountId)).emit('unread:update', {
        totalUnreadCount: result.totalUnreadCount,
      });
      return {
        ok: true,
        lastReadAt: result.lastReadAt,
        lastReadMsgId: result.lastReadMsgId,
        totalUnreadCount: result.totalUnreadCount,
      };
    } catch (err) {
      return extractErrorAck(err);
    }
  }

  @SubscribeMessage('typing:start')
  handleTypingStart(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): void {
    const ctx = this.assertAuthenticated(client);
    if (!ctx) return;

    const conversationId =
      typeof payload === 'object' && payload !== null
        ? (payload as { conversationId?: unknown }).conversationId
        : undefined;
    if (!isUuid(conversationId) || !client.rooms.has(convRoom(conversationId))) {
      return;
    }

    const key = `${ctx.accountId}:${conversationId}`;
    const now = Date.now();
    const prev = this.lastTypingAt.get(key) ?? 0;
    if (now - prev < TYPING_THROTTLE_MS) {
      return;
    }
    this.lastTypingAt.set(key, now);

    client.to(convRoom(conversationId)).emit('typing:update', {
      conversationId,
      accountId: ctx.accountId,
      displayName: ctx.fullName,
      isTyping: true,
    });
  }

  @SubscribeMessage('typing:stop')
  handleTypingStop(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): void {
    const ctx = this.assertAuthenticated(client);
    if (!ctx) return;

    const conversationId =
      typeof payload === 'object' && payload !== null
        ? (payload as { conversationId?: unknown }).conversationId
        : undefined;
    if (!isUuid(conversationId) || !client.rooms.has(convRoom(conversationId))) {
      return;
    }

    this.lastTypingAt.delete(`${ctx.accountId}:${conversationId}`);
    client.to(convRoom(conversationId)).emit('typing:update', {
      conversationId,
      accountId: ctx.accountId,
      displayName: ctx.fullName,
      isTyping: false,
    });
  }

  // ───────── Signaling Gọi thoại / Video 1–1 (WebRTC P2P) ─────────

  @SubscribeMessage('call:invite')
  async handleCallInvite(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ) {
    const ctx = await this.assertFreshSession(client);
    if (!ctx) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Phiên đăng nhập không còn hiệu lực' };
    }
    if (!this.calls) {
      return { ok: false, code: 'CALL_UNAVAILABLE', message: 'Dịch vụ gọi điện chưa sẵn sàng' };
    }
    const raw = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : null;
    if (!raw || !isUuid(raw.conversationId) || !isUuid(raw.calleeId)) {
      return { ok: false, code: 'CALL_INVALID_PAYLOAD', message: 'Thông tin cuộc gọi không hợp lệ' };
    }
    const kind: CallKind = raw.kind === 'VIDEO' ? CallKind.VIDEO : CallKind.AUDIO;

    try {
      const result = await this.calls.initiateCall({
        ctx,
        conversationId: raw.conversationId,
        calleeId: raw.calleeId,
        callerSocketId: client.id,
        kind,
        onTimeout: (event) => this.broadcastCallEnded(event),
      });

      if (result.busy) {
        if (result.callLogMessage) {
          this.server?.to(convRoom(raw.conversationId)).emit('message:new', {
            message: result.callLogMessage,
          });
        }
        client.emit('call:busy', { callId: result.callId, conversationId: raw.conversationId });
        return { ok: false, code: 'CALL_BUSY', message: 'Người nhận đang ở trong cuộc gọi khác' };
      }

      const { session } = result;
      const calleeOnline = this.presence.isOnline(raw.calleeId);
      const callerInfo = await this.loadCallerPreview(ctx);

      this.server?.to(userRoom(raw.calleeId)).emit('call:incoming', {
        callId: session.callId,
        conversationId: session.conversationId,
        kind: session.kind,
        caller: callerInfo,
        expiresAt: session.expiresAt.toISOString(),
      });
      client.emit('call:ringing', { callId: session.callId, calleeOnline });
      return { ok: true, callId: session.callId, calleeOnline };
    } catch (err) {
      const ack = extractErrorAck(err);
      client.emit('call:error', { code: ack.code, message: ack.message });
      return ack;
    }
  }

  @SubscribeMessage('call:accept')
  async handleCallAccept(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ) {
    const ctx = await this.assertFreshSession(client);
    if (!ctx || !this.calls) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Phiên đăng nhập không còn hiệu lực' };
    }
    const callId = typeof payload === 'object' && payload !== null ? (payload as { callId?: unknown }).callId : undefined;
    if (!isUuid(callId)) {
      return { ok: false, code: 'CALL_INVALID_PAYLOAD', message: 'Mã cuộc gọi không hợp lệ' };
    }
    try {
      const session = this.calls.acceptCall(callId, ctx.accountId, client.id, (event) =>
        this.broadcastCallEnded(event),
      );
      client.to(userRoom(ctx.accountId)).emit('call:handled', { callId });
      this.server?.to(session.callerSocketId).emit('call:accepted', {
        callId,
        byAccountId: ctx.accountId,
      });
      return { ok: true, callId };
    } catch (err) {
      return extractErrorAck(err);
    }
  }

  @SubscribeMessage('call:reject')
  async handleCallReject(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ) {
    return this.handleCallTerminateEvent(client, payload, CallEndReason.REJECTED);
  }

  @SubscribeMessage('call:cancel')
  async handleCallCancel(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ) {
    return this.handleCallTerminateEvent(client, payload, CallEndReason.CANCELLED);
  }

  @SubscribeMessage('call:end')
  async handleCallEnd(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ) {
    return this.handleCallTerminateEvent(client, payload);
  }

  @SubscribeMessage('call:resume')
  handleCallResume(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ) {
    const ctx = this.assertAuthenticated(client);
    if (!ctx || !this.calls) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Phiên kết nối không hợp lệ' };
    }
    const callId =
      typeof payload === 'object' && payload !== null
        ? (payload as { callId?: unknown }).callId
        : undefined;
    if (!isUuid(callId)) {
      return { ok: false, code: 'CALL_INVALID_PAYLOAD', message: 'Mã cuộc gọi không hợp lệ' };
    }
    const resumed = this.calls.rebindAccountSocket(ctx.accountId, client.id, callId);
    if (!resumed) {
      return { ok: false, code: 'CALL_NOT_FOUND', message: 'Cuộc gọi không tồn tại hoặc đã kết thúc' };
    }
    const body = {
      callId: resumed.callId,
      conversationId: resumed.conversationId,
      state: resumed.state,
      rejoinedAccountId: ctx.accountId,
    };
    client.emit('call:resumed', body);
    const peerSocketId =
      resumed.callerId === ctx.accountId ? resumed.calleeSocketId : resumed.callerSocketId;
    if (peerSocketId && this.server) {
      this.server.to(peerSocketId).emit('call:resumed', body);
    }
    return { ok: true, callId: resumed.callId, state: resumed.state };
  }

  @SubscribeMessage('call:offer')
  handleCallOffer(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): void {
    this.relayCallSignal(client, 'call:offer', payload);
  }

  @SubscribeMessage('call:answer')
  handleCallAnswer(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): void {
    const ctx = this.assertAuthenticated(client);
    const callId = typeof payload === 'object' && payload !== null ? (payload as { callId?: unknown }).callId : undefined;
    if (ctx && isUuid(callId)) {
      this.calls?.markActive(callId, ctx.accountId, (event) => this.broadcastCallEnded(event));
    }
    this.relayCallSignal(client, 'call:answer', payload);
  }

  @SubscribeMessage('call:ice-candidate')
  handleCallIceCandidate(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): void {
    this.relayCallSignal(client, 'call:ice-candidate', payload);
  }

  private async handleCallTerminateEvent(
    client: Socket,
    payload: unknown,
    reasonOverride?: CallEndReason,
  ) {
    const ctx = this.assertAuthenticated(client);
    if (!ctx || !this.calls) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Phiên kết nối không hợp lệ' };
    }
    const callId = typeof payload === 'object' && payload !== null ? (payload as { callId?: unknown }).callId : undefined;
    if (!isUuid(callId)) {
      return { ok: false, code: 'CALL_INVALID_PAYLOAD', message: 'Mã cuộc gọi không hợp lệ' };
    }
    try {
      const event = await this.calls.terminateCall(callId, ctx.accountId, reasonOverride);
      this.broadcastCallEnded(event);
      return { ok: true, reason: event.reason, durationSec: event.durationSec };
    } catch (err) {
      return extractErrorAck(err);
    }
  }

  private relayCallSignal(client: Socket, event: string, payload: unknown): void {
    if (!this.calls || !this.server) return;
    const raw = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : null;
    if (!raw || !isUuid(raw.callId)) return;
    const peerSocketId = this.calls.getRelayPeerSocketId(raw.callId, client.id);
    if (!peerSocketId) return;
    this.server.to(peerSocketId).emit(event, payload);
  }

  private broadcastCallEnded(event: CallEndNotification): void {
    if (!this.server) return;
    const body = {
      callId: event.callId,
      conversationId: event.conversationId,
      reason: event.reason,
      durationSec: event.durationSec,
    };
    this.server.to(userRoom(event.callerId)).emit('call:ended', body);
    this.server.to(userRoom(event.calleeId)).emit('call:ended', body);
    if (event.callLogMessage) {
      this.server.to(convRoom(event.conversationId)).emit('message:new', {
        message: event.callLogMessage,
      });
    }
  }

  private async loadCallerPreview(ctx: ChatMemberContext) {
    return {
      accountId: ctx.accountId,
      fullName: ctx.fullName,
      avatarUrl: null as string | null,
      generation: null as number | null,
      branchName: null as string | null,
    };
  }

  // ───────── Public Broadcast & Room Sync Helpers ─────────

  emitMessageNew(conversationId: string, message: MessageView): void {
    if (!this.server) return;
    this.server.to(convRoom(conversationId)).emit('message:new', { message });
  }

  emitMessageRecalled(
    conversationId: string,
    payload: {
      conversationId: string;
      messageId: string;
      kind: 'RECALLED' | 'MODERATED';
      recalledAt: Date | null;
      deletedByModAt: Date | null;
    },
  ): void {
    if (!this.server) return;
    this.server.to(convRoom(conversationId)).emit('message:recalled', payload);
  }

  emitMessageReaction(
    conversationId: string,
    payload: {
      conversationId: string;
      messageId: string;
      actorAccountId: string;
      emoji: string;
      reacted: boolean;
      reactions: Array<{ emoji: string; count: number }>;
    },
  ): void {
    if (!this.server) return;
    this.server.to(convRoom(conversationId)).emit('message:reaction', {
      conversationId: payload.conversationId,
      messageId: payload.messageId,
      actorAccountId: payload.actorAccountId,
      emoji: payload.emoji,
      reacted: payload.reacted,
      reactions: payload.reactions.map(({ emoji, count }) => ({ emoji, count })),
    });
  }

  emitConversationRead(
    conversationId: string,
    _accountId: string,
    payload: {
      conversationId: string;
      accountId: string;
      lastReadAt: Date;
      lastReadMsgId: string | null;
    },
  ): void {
    if (!this.server) return;
    this.server.to(convRoom(conversationId)).emit('conversation:read', payload);
  }

  joinUserSocketsToConversation(accountId: string, conversationId: string): void {
    if (!this.server) return;
    this.server.in(userRoom(accountId)).socketsJoin(convRoom(conversationId));
  }

  leaveUserSocketsFromConversation(accountId: string, conversationId: string): void {
    if (!this.server) return;
    this.server.in(userRoom(accountId)).socketsLeave(convRoom(conversationId));
  }

  evictConversationRoom(conversationId: string): void {
    if (!this.server) return;
    this.server.socketsLeave(convRoom(conversationId));
  }

  disconnectAccountSockets(
    accountId: string,
    code = 'UNAUTHORIZED',
    message = 'Phiên kết nối không còn hiệu lực',
  ): void {
    if (!this.server) return;
    this.server.to(userRoom(accountId)).emit('auth:error', { code, message });
    this.server.in(userRoom(accountId)).disconnectSockets(true);
  }

  // ───────── Internal Auth Helpers ─────────

  private clearTokenExpiryTimer(socketId: string): void {
    const timer = this.tokenExpiryTimers.get(socketId);
    if (timer) {
      clearTimeout(timer);
      this.tokenExpiryTimers.delete(socketId);
    }
  }

  private scheduleTokenExpiry(client: Socket, tokenExpMs: number): boolean {
    this.clearTokenExpiryTimer(client.id);
    if (!tokenExpMs || tokenExpMs <= 0) {
      return true;
    }
    const remaining = tokenExpMs - Date.now();
    if (remaining <= 0) {
      this.rejectSocket(client, 'TOKEN_EXPIRED', 'Phiên đăng nhập đã hết hạn');
      return false;
    }
    const delay = Math.min(remaining, MAX_TIMEOUT_MS);
    const timer = setTimeout(() => {
      if (tokenExpMs - Date.now() > 0) {
        this.scheduleTokenExpiry(client, tokenExpMs);
        return;
      }
      this.tokenExpiryTimers.delete(client.id);
      this.rejectSocket(client, 'TOKEN_EXPIRED', 'Phiên đăng nhập đã hết hạn');
    }, delay);
    timer.unref?.();
    this.tokenExpiryTimers.set(client.id, timer);
    return true;
  }

  private async assertFreshSession(client: Socket): Promise<ChatMemberContext | null> {
    const cached = this.assertAuthenticated(client);
    if (!cached) return null;

    const data = client.data as ChatSocketData;
    try {
      if (this.tokenRevocation && data.token && (await this.tokenRevocation.isRevoked(data.token))) {
        throw new Error('Token revoked');
      }
      const refreshed = await this.loadActiveSessionByAccountId(
        cached.accountId,
        data.sessionVersion ?? 0,
      );
      data.authUser = refreshed.authUser;
      data.chatMember = refreshed.chatMember;
      return refreshed.chatMember;
    } catch {
      this.rejectSocket(client, 'UNAUTHORIZED', 'Phiên đăng nhập đã bị thu hồi hoặc không còn hiệu lực');
      return null;
    }
  }

  private assertAuthenticated(client: Socket): ChatMemberContext | null {
    const data = client.data as ChatSocketData;
    if (!data.chatMember) {
      this.rejectSocket(client, 'UNAUTHORIZED', 'Phiên kết nối không hợp lệ');
      return null;
    }
    if (data.tokenExpMs && Date.now() >= data.tokenExpMs) {
      this.rejectSocket(client, 'TOKEN_EXPIRED', 'Phiên đăng nhập đã hết hạn');
      return null;
    }
    return data.chatMember;
  }

  private rejectSocket(client: Socket, code: string, message: string): void {
    client.emit('auth:error', { code, message });
    client.disconnect(true);
  }

  private clearTypingThrottleForAccount(accountId: string): void {
    const prefix = `${accountId}:`;
    for (const key of this.lastTypingAt.keys()) {
      if (key.startsWith(prefix)) {
        this.lastTypingAt.delete(key);
      }
    }
  }

  private async verifyAndLoadSession(token: string): Promise<VerifiedSession> {
    const payload = await this.jwt.verifyAsync<AccessTokenPayload & { exp?: number }>(token);
    if (!payload.sub) {
      throw new Error('Missing sub claim');
    }

    if (this.tokenRevocation && (await this.tokenRevocation.isRevoked(token))) {
      throw new Error('Token revoked');
    }

    const loaded = await this.loadActiveSessionByAccountId(payload.sub, payload.sv ?? 0);
    const tokenExpMs = typeof payload.exp === 'number' ? payload.exp * 1000 : 0;

    return {
      ...loaded,
      token,
      tokenExpMs,
    };
  }

  private async loadActiveSessionByAccountId(
    accountId: string,
    expectedSessionVersion: number,
  ): Promise<{ authUser: AuthUser; chatMember: ChatMemberContext; sessionVersion: number }> {
    const acc = await this.prisma.account.findUnique({
      where: { id: accountId },
      select: {
        id: true,
        accountCode: true,
        displayName: true,
        phone: true,
        email: true,
        status: true,
        gender: true,
        birthDate: true,
        sessionVersion: true,
        profile: { select: { id: true, clanId: true, fullName: true } },
        accountProfileLinks: { select: { clanId: true, profileId: true } },
        roles: {
          where: { OR: [{ validTo: null }, { validTo: { gt: new Date() } }] },
          select: { type: true, clanId: true, branchId: true },
        },
      },
    });

    if (!acc || acc.status !== AccountStatus.ACTIVE) {
      throw new Error('Account inactive');
    }
    if (!isCurrentSession({ sv: expectedSessionVersion }, acc)) {
      throw new Error('Session version mismatch');
    }

    const primaryLink = acc.accountProfileLinks[0];
    const authUser: AuthUser = {
      id: acc.id,
      accountCode: acc.accountCode,
      displayName: acc.profile?.fullName ?? acc.displayName ?? null,
      phone: acc.phone,
      email: acc.email,
      status: acc.status,
      personalInfo: {
        displayName: acc.displayName ?? null,
        gender: acc.gender ?? null,
        birthDate: acc.birthDate ?? null,
      },
      profileId: acc.profile?.id ?? primaryLink?.profileId ?? null,
      clanId: acc.profile?.clanId ?? primaryLink?.clanId ?? acc.roles[0]?.clanId ?? null,
      profileLinks: acc.accountProfileLinks.map((l) => ({
        clanId: l.clanId,
        profileId: l.profileId,
      })),
      roles: acc.roles.map((r) => ({ type: r.type, clanId: r.clanId, branchId: r.branchId })),
    };

    const chatMember = await resolveChatMember(this.prisma, authUser);
    return { authUser, chatMember, sessionVersion: acc.sessionVersion ?? 0 };
  }
}
