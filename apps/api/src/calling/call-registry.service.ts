import { randomUUID } from 'node:crypto';
import { ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy } from '@nestjs/common';
import { CallEndReason, CallKind, ConversationType, MessageType, Prisma } from '@prisma/client';
import { ChatMemberContext } from '../messaging/chat-member.guard';
import { PrismaService } from '../prisma/prisma.service';
import type { ActiveCallSession, CallEndNotification, CallLogMeta } from './call.types';

export const DEFAULT_CALL_RING_TIMEOUT_MS = 45_000;
export const CALL_CONNECTING_TIMEOUT_MS = 30_000;
export const CALL_MAX_DURATION_MS = 4 * 60 * 60 * 1000;
export const CALL_DISCONNECT_GRACE_MS = 10_000;
export const CALL_INVITE_RATE_LIMIT = 5;
export const CALL_INVITE_RATE_WINDOW_MS = 60_000;

@Injectable()
export class CallRegistryService implements OnModuleDestroy {
  private readonly logger = new Logger(CallRegistryService.name);
  private readonly sessionsById = new Map<string, ActiveCallSession>();
  private readonly activeCallIdByAccount = new Map<string, string>();
  private readonly activeCallIdBySocket = new Map<string, string>();
  private readonly inviteTimestampsByAccount = new Map<string, number[]>();

  constructor(private readonly prisma: PrismaService) {}

  onModuleDestroy(): void {
    for (const session of this.sessionsById.values()) {
      this.clearTimers(session);
    }
    this.sessionsById.clear();
    this.activeCallIdByAccount.clear();
    this.activeCallIdBySocket.clear();
    this.inviteTimestampsByAccount.clear();
  }

  getRingTimeoutMs(): number {
    const raw = Number(process.env.CALL_RING_TIMEOUT_MS);
    return Number.isFinite(raw) && raw >= 5_000 && raw <= 120_000
      ? raw
      : DEFAULT_CALL_RING_TIMEOUT_MS;
  }

  async initiateCall(params: {
    ctx: ChatMemberContext;
    conversationId: string;
    calleeId: string;
    callerSocketId: string;
    kind: CallKind;
    onTimeout: (event: CallEndNotification) => void;
  }): Promise<
    | { busy: true; callId: string; callLogMessage: Record<string, unknown> | null }
    | { busy: false; session: ActiveCallSession }
  > {
    const { ctx, conversationId, calleeId, callerSocketId, kind, onTimeout } = params;
    if (calleeId === ctx.accountId) {
      throw new ForbiddenException({
        code: 'CALL_FORBIDDEN',
        message: 'Không thể tự gọi cho chính mình',
      });
    }

    this.assertInviteRateLimit(ctx.accountId);

    const conv = await this.prisma.conversation.findFirst({
      where: {
        id: conversationId,
        clanId: ctx.clanId,
        type: ConversationType.DIRECT,
        archivedAt: null,
        members: {
          every: { leftAt: null },
        },
      },
      select: {
        id: true,
        members: {
          where: { leftAt: null },
          select: { accountId: true },
        },
      },
    });
    const memberIds = new Set(conv?.members.map((m) => m.accountId) ?? []);
    if (!conv || !memberIds.has(ctx.accountId) || !memberIds.has(calleeId)) {
      throw new ForbiddenException({
        code: 'CALL_FORBIDDEN',
        message: 'Chỉ có thể gọi 1–1 trong hội thoại trực tiếp hợp lệ cùng dòng họ',
      });
    }

    const blocked = await this.prisma.userBlock.findFirst({
      where: {
        clanId: ctx.clanId,
        OR: [
          { blockerId: ctx.accountId, blockedId: calleeId },
          { blockerId: calleeId, blockedId: ctx.accountId },
        ],
      },
      select: { id: true },
    });
    if (blocked) {
      throw new ForbiddenException({
        code: 'CALL_BLOCKED',
        message: 'Không thể gửi tin nhắn hoặc gọi cho người dùng này',
      });
    }

    if (
      this.activeCallIdByAccount.has(ctx.accountId) ||
      this.activeCallIdByAccount.has(calleeId)
    ) {
      const busyCallId = randomUUID();
      const callLogMessage = await this.persistCallLog({
        conversationId,
        callerId: ctx.accountId,
        calleeId,
        callId: busyCallId,
        kind,
        status: CallEndReason.BUSY,
        durationSec: 0,
      });
      return { busy: true, callId: busyCallId, callLogMessage };
    }

    const callId = randomUUID();
    const ringTimeoutMs = this.getRingTimeoutMs();
    const now = new Date();
    const session: ActiveCallSession = {
      callId,
      clanId: ctx.clanId,
      conversationId,
      kind,
      callerId: ctx.accountId,
      calleeId,
      callerSocketId,
      calleeSocketId: null,
      state: 'RINGING',
      startedAt: now,
      answeredAt: null,
      expiresAt: new Date(now.getTime() + ringTimeoutMs),
      ringTimer: null,
      connectingTimer: null,
      maxDurationTimer: null,
      callerDisconnectTimer: null,
      calleeDisconnectTimer: null,
    };

    session.ringTimer = setTimeout(() => {
      void this.handleRingTimeout(callId, onTimeout);
    }, ringTimeoutMs);
    session.ringTimer.unref?.();

    this.sessionsById.set(callId, session);
    this.activeCallIdByAccount.set(ctx.accountId, callId);
    this.activeCallIdByAccount.set(calleeId, callId);
    this.activeCallIdBySocket.set(callerSocketId, callId);

    return { busy: false, session };
  }

  acceptCall(
    callId: string,
    calleeId: string,
    calleeSocketId: string,
    onTimeout?: (event: CallEndNotification) => void,
  ): ActiveCallSession {
    const session = this.sessionsById.get(callId);
    if (!session || session.state !== 'RINGING') {
      throw new NotFoundException({
        code: 'CALL_NOT_FOUND',
        message: 'Cuộc gọi không tồn tại hoặc đã kết thúc',
      });
    }
    if (session.calleeId !== calleeId) {
      throw new ForbiddenException({
        code: 'CALL_FORBIDDEN',
        message: 'Bạn không phải người nhận cuộc gọi này',
      });
    }
    if (session.ringTimer) {
      clearTimeout(session.ringTimer);
      session.ringTimer = null;
    }
    session.calleeSocketId = calleeSocketId;
    session.state = 'CONNECTING';
    this.activeCallIdBySocket.set(calleeSocketId, callId);

    if (onTimeout) {
      if (session.connectingTimer) {
        clearTimeout(session.connectingTimer);
      }
      session.connectingTimer = setTimeout(() => {
        void this.handleConnectingTimeout(callId, onTimeout);
      }, CALL_CONNECTING_TIMEOUT_MS);
      session.connectingTimer.unref?.();
    }

    return session;
  }

  markActive(
    callId: string,
    accountId: string,
    onTimeout?: (event: CallEndNotification) => void,
  ): ActiveCallSession | null {
    const session = this.sessionsById.get(callId);
    if (!session) return null;
    if (session.callerId !== accountId && session.calleeId !== accountId) return null;
    if (session.connectingTimer) {
      clearTimeout(session.connectingTimer);
      session.connectingTimer = null;
    }
    if (session.state === 'CONNECTING') {
      session.state = 'ACTIVE';
      session.answeredAt = new Date();
    }
    if (onTimeout && !session.maxDurationTimer) {
      session.maxDurationTimer = setTimeout(() => {
        void this.handleMaxDurationTimeout(callId, onTimeout);
      }, CALL_MAX_DURATION_MS);
      session.maxDurationTimer.unref?.();
    }
    return session;
  }

  rebindAccountSocket(
    accountId: string,
    newSocketId: string,
    explicitCallId?: string,
  ): ActiveCallSession | null {
    const callId = this.activeCallIdByAccount.get(accountId);
    if (!callId) return null;
    if (explicitCallId && explicitCallId !== callId) return null;
    const session = this.sessionsById.get(callId);
    if (!session || session.state === 'ENDED') return null;

    if (session.callerId === accountId) {
      const hasDisconnected = session.callerDisconnectTimer !== null;
      const isSameSocket = session.callerSocketId === newSocketId;
      // Không để tab mới mở cướp cuộc gọi khi socket đang gọi vẫn còn sống
      if (!hasDisconnected && !explicitCallId && !isSameSocket) {
        return null;
      }
      if (session.callerDisconnectTimer) {
        clearTimeout(session.callerDisconnectTimer);
        session.callerDisconnectTimer = null;
      }
      if (!isSameSocket) {
        if (this.activeCallIdBySocket.get(session.callerSocketId) === callId) {
          this.activeCallIdBySocket.delete(session.callerSocketId);
        }
        session.callerSocketId = newSocketId;
      }
      this.activeCallIdBySocket.set(newSocketId, callId);
      return session;
    }

    if (session.calleeId === accountId) {
      const hasDisconnected = session.calleeDisconnectTimer !== null;
      const isSameSocket = session.calleeSocketId === newSocketId;
      if (!hasDisconnected && !explicitCallId && !isSameSocket) {
        return null;
      }
      if (session.calleeDisconnectTimer) {
        clearTimeout(session.calleeDisconnectTimer);
        session.calleeDisconnectTimer = null;
      }
      if (session.calleeSocketId && !isSameSocket) {
        if (this.activeCallIdBySocket.get(session.calleeSocketId) === callId) {
          this.activeCallIdBySocket.delete(session.calleeSocketId);
        }
      }
      session.calleeSocketId = newSocketId;
      this.activeCallIdBySocket.set(newSocketId, callId);
      return session;
    }

    return null;
  }

  getRelayPeerSocketId(callId: string, senderSocketId: string): string | null {
    const session = this.sessionsById.get(callId);
    if (!session) return null;
    if (session.callerSocketId === senderSocketId) return session.calleeSocketId;
    if (session.calleeSocketId === senderSocketId) return session.callerSocketId;
    return null;
  }

  getSession(callId: string): ActiveCallSession | null {
    return this.sessionsById.get(callId) ?? null;
  }

  async terminateCall(
    callId: string,
    actorAccountId: string,
    reasonOverride?: CallEndReason,
  ): Promise<CallEndNotification & { session: ActiveCallSession }> {
    const session = this.sessionsById.get(callId);
    if (!session) {
      throw new NotFoundException({
        code: 'CALL_NOT_FOUND',
        message: 'Cuộc gọi không tồn tại hoặc đã kết thúc',
      });
    }
    if (session.callerId !== actorAccountId && session.calleeId !== actorAccountId) {
      throw new ForbiddenException({
        code: 'CALL_FORBIDDEN',
        message: 'Bạn không tham gia cuộc gọi này',
      });
    }

    const durationSec = session.answeredAt
      ? Math.max(0, Math.round((Date.now() - session.answeredAt.getTime()) / 1000))
      : 0;
    const reason =
      reasonOverride ??
      (session.answeredAt
        ? CallEndReason.COMPLETED
        : actorAccountId === session.callerId
          ? CallEndReason.CANCELLED
          : CallEndReason.REJECTED);

    this.releaseSession(session);

    const callLogMessage = await this.persistCallLog({
      conversationId: session.conversationId,
      callerId: session.callerId,
      calleeId: session.calleeId,
      callId: session.callId,
      kind: session.kind,
      status: reason,
      durationSec,
    });

    return {
      session,
      callId: session.callId,
      conversationId: session.conversationId,
      callerId: session.callerId,
      calleeId: session.calleeId,
      reason,
      durationSec,
      callLogMessage,
    };
  }

  handleSocketDisconnect(
    socketId: string,
    onEnded: (event: CallEndNotification) => void,
  ): void {
    const callId = this.activeCallIdBySocket.get(socketId);
    if (!callId) return;
    const session = this.sessionsById.get(callId);
    if (!session) {
      this.activeCallIdBySocket.delete(socketId);
      return;
    }

    const isCaller = session.callerSocketId === socketId;
    const timerKey: 'callerDisconnectTimer' | 'calleeDisconnectTimer' = isCaller
      ? 'callerDisconnectTimer'
      : 'calleeDisconnectTimer';

    if (session[timerKey]) {
      clearTimeout(session[timerKey]);
    }

    session[timerKey] = setTimeout(() => {
      void (async () => {
        const current = this.sessionsById.get(callId);
        if (!current) return;
        const reason = current.answeredAt
          ? CallEndReason.COMPLETED
          : current.state === 'RINGING' && isCaller
            ? CallEndReason.CANCELLED
            : CallEndReason.FAILED;
        const durationSec = current.answeredAt
          ? Math.max(0, Math.round((Date.now() - current.answeredAt.getTime()) / 1000))
          : 0;
        const callLogMessage = await this.safeReleaseAndLog(current, reason, durationSec);
        onEnded({
          callId: current.callId,
          conversationId: current.conversationId,
          callerId: current.callerId,
          calleeId: current.calleeId,
          reason,
          durationSec,
          callLogMessage,
        });
      })();
    }, CALL_DISCONNECT_GRACE_MS);
    session[timerKey].unref?.();
  }

  private async handleRingTimeout(
    callId: string,
    onTimeout: (event: CallEndNotification) => void,
  ): Promise<void> {
    const session = this.sessionsById.get(callId);
    if (!session || session.state !== 'RINGING') return;
    const callLogMessage = await this.safeReleaseAndLog(session, CallEndReason.MISSED, 0);
    onTimeout({
      callId: session.callId,
      conversationId: session.conversationId,
      callerId: session.callerId,
      calleeId: session.calleeId,
      reason: CallEndReason.MISSED,
      durationSec: 0,
      callLogMessage,
    });
  }

  private async handleConnectingTimeout(
    callId: string,
    onTimeout: (event: CallEndNotification) => void,
  ): Promise<void> {
    const session = this.sessionsById.get(callId);
    if (!session || session.state !== 'CONNECTING') return;
    const callLogMessage = await this.safeReleaseAndLog(session, CallEndReason.FAILED, 0);
    onTimeout({
      callId: session.callId,
      conversationId: session.conversationId,
      callerId: session.callerId,
      calleeId: session.calleeId,
      reason: CallEndReason.FAILED,
      durationSec: 0,
      callLogMessage,
    });
  }

  private async handleMaxDurationTimeout(
    callId: string,
    onTimeout: (event: CallEndNotification) => void,
  ): Promise<void> {
    const session = this.sessionsById.get(callId);
    if (!session || session.state === 'ENDED') return;
    const durationSec = session.answeredAt
      ? Math.max(0, Math.round((Date.now() - session.answeredAt.getTime()) / 1000))
      : 0;
    const callLogMessage = await this.safeReleaseAndLog(
      session,
      CallEndReason.COMPLETED,
      durationSec,
    );
    onTimeout({
      callId: session.callId,
      conversationId: session.conversationId,
      callerId: session.callerId,
      calleeId: session.calleeId,
      reason: CallEndReason.COMPLETED,
      durationSec,
      callLogMessage,
    });
  }

  private assertInviteRateLimit(accountId: string): void {
    const now = Date.now();
    const cutoff = now - CALL_INVITE_RATE_WINDOW_MS;
    if (this.inviteTimestampsByAccount.size >= 500) {
      for (const [key, timestamps] of this.inviteTimestampsByAccount) {
        const fresh = timestamps.filter((ts) => ts > cutoff);
        if (fresh.length === 0) {
          this.inviteTimestampsByAccount.delete(key);
        } else if (fresh.length !== timestamps.length) {
          this.inviteTimestampsByAccount.set(key, fresh);
        }
      }
    }
    const recent = (this.inviteTimestampsByAccount.get(accountId) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= CALL_INVITE_RATE_LIMIT) {
      this.inviteTimestampsByAccount.set(accountId, recent);
      throw new ForbiddenException({
        code: 'CALL_RATE_LIMITED',
        message: 'Bạn gọi quá nhiều lần liên tiếp, vui lòng thử lại sau',
      });
    }
    recent.push(now);
    this.inviteTimestampsByAccount.set(accountId, recent);
  }

  private async safeReleaseAndLog(
    session: ActiveCallSession,
    status: CallEndReason,
    durationSec: number,
  ): Promise<Record<string, unknown> | null> {
    this.releaseSession(session);
    try {
      return await this.persistCallLog({
        conversationId: session.conversationId,
        callerId: session.callerId,
        calleeId: session.calleeId,
        callId: session.callId,
        kind: session.kind,
        status,
        durationSec,
      });
    } catch (err) {
      this.logger.warn(
        `Không thể ghi nhật ký cuộc gọi ${session.callId} (${status}): ${(err as Error).message}`,
      );
      return null;
    }
  }

  private releaseSession(session: ActiveCallSession): void {
    this.clearTimers(session);
    session.state = 'ENDED';
    this.sessionsById.delete(session.callId);
    if (this.activeCallIdByAccount.get(session.callerId) === session.callId) {
      this.activeCallIdByAccount.delete(session.callerId);
    }
    if (this.activeCallIdByAccount.get(session.calleeId) === session.callId) {
      this.activeCallIdByAccount.delete(session.calleeId);
    }
    if (this.activeCallIdBySocket.get(session.callerSocketId) === session.callId) {
      this.activeCallIdBySocket.delete(session.callerSocketId);
    }
    if (session.calleeSocketId && this.activeCallIdBySocket.get(session.calleeSocketId) === session.callId) {
      this.activeCallIdBySocket.delete(session.calleeSocketId);
    }
  }

  private clearTimers(session: ActiveCallSession): void {
    if (session.ringTimer) {
      clearTimeout(session.ringTimer);
      session.ringTimer = null;
    }
    if (session.connectingTimer) {
      clearTimeout(session.connectingTimer);
      session.connectingTimer = null;
    }
    if (session.maxDurationTimer) {
      clearTimeout(session.maxDurationTimer);
      session.maxDurationTimer = null;
    }
    if (session.callerDisconnectTimer) {
      clearTimeout(session.callerDisconnectTimer);
      session.callerDisconnectTimer = null;
    }
    if (session.calleeDisconnectTimer) {
      clearTimeout(session.calleeDisconnectTimer);
      session.calleeDisconnectTimer = null;
    }
  }

  private async persistCallLog(meta: CallLogMeta & { conversationId: string }) {
    const callMeta: Prisma.InputJsonObject = {
      callId: meta.callId,
      kind: meta.kind,
      status: meta.status,
      durationSec: meta.durationSec,
      callerId: meta.callerId,
      calleeId: meta.calleeId,
    };
    const msg = await this.prisma.message.create({
      data: {
        conversationId: meta.conversationId,
        senderId: meta.callerId,
        type: MessageType.CALL_LOG,
        content: null,
        callMeta,
      },
      include: {
        sender: {
          select: {
            id: true,
            displayName: true,
            profile: { select: { clanId: true, fullName: true } },
          },
        },
      },
    });
    await this.prisma.conversation.update({
      where: { id: meta.conversationId },
      data: { lastMessageId: msg.id, lastMessageAt: msg.createdAt },
    });
    return {
      id: msg.id,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      senderName: msg.sender?.profile?.fullName ?? msg.sender?.displayName ?? null,
      senderAvatarUrl: null,
      type: msg.type,
      clientMessageId: null,
      content: null,
      replyTo: null,
      callMeta,
      attachments: [],
      reactions: [],
      recalledAt: null,
      deletedByModAt: null,
      createdAt: msg.createdAt,
    };
  }
}
