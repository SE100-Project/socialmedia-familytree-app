import type { CallEndReason, CallKind } from '@prisma/client';

export type CallState = 'RINGING' | 'CONNECTING' | 'ACTIVE' | 'ENDED';

export interface CallLogMeta {
  callId: string;
  kind: CallKind;
  status: CallEndReason;
  durationSec: number;
  callerId: string;
  calleeId: string;
}

export interface ActiveCallSession {
  callId: string;
  clanId: string;
  conversationId: string;
  kind: CallKind;
  callerId: string;
  calleeId: string;
  callerSocketId: string;
  calleeSocketId: string | null;
  state: CallState;
  startedAt: Date;
  answeredAt: Date | null;
  expiresAt: Date;
  ringTimer: NodeJS.Timeout | null;
  connectingTimer: NodeJS.Timeout | null;
  maxDurationTimer: NodeJS.Timeout | null;
  callerDisconnectTimer: NodeJS.Timeout | null;
  calleeDisconnectTimer: NodeJS.Timeout | null;
}

export interface CallEndNotification {
  callId: string;
  conversationId: string;
  callerId: string;
  calleeId: string;
  reason: CallEndReason;
  durationSec: number;
  callLogMessage: Record<string, unknown> | null;
}
