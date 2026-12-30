import { api } from './api';
import type { MediaKind } from './media-api';

export type ConversationType = 'DIRECT' | 'CLAN' | 'BRANCH' | 'GROUP';
export type ConversationMemberRole = 'OWNER' | 'ADMIN' | 'MEMBER';
export type MessageType = 'TEXT' | 'SYSTEM' | 'CALL_LOG';

export const CHAT_REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

export interface BlockStatus {
  isBlocked: boolean;
  blockedByMe: boolean;
  blockedByOther: boolean;
}

export interface ChatMemberView {
  accountId: string;
  fullName: string;
  avatarUrl: string | null;
  generation: number | null;
  branchName: string | null;
  role?: ConversationMemberRole;
  lastReadAt?: string | null;
  lastReadMsgId?: string | null;
  isOnline?: boolean;
}

export interface ConversationLastMessagePreview {
  id: string;
  type: MessageType | string;
  senderId: string | null;
  content: string | null;
  hasAttachments: boolean;
  recalledAt: string | null;
  deletedByModAt: string | null;
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  clanId: string;
  type: ConversationType;
  name: string | null;
  avatarUrl: string | null;
  branchId: string | null;
  onlyAdminsCanPost: boolean;
  myRole: ConversationMemberRole;
  mutedUntil: string | null;
  lastReadAt: string | null;
  lastReadMsgId: string | null;
  unreadCount: number;
  memberCount: number;
  peer: ChatMemberView | null;
  lastMessage: ConversationLastMessagePreview | null;
  lastMessageAt: string | null;
  createdAt: string;
}

export interface ConversationDetail extends ConversationSummary {
  members: ChatMemberView[];
  blockStatus: BlockStatus | null;
}

export interface MessageAttachmentView {
  id: string;
  mediaAssetId: string;
  kind: MediaKind;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  url: string;
  thumbnailUrl: string | null;
  sortOrder: number;
}

export interface MessageReactionSummary {
  emoji: string;
  count: number;
  reactedByMe: boolean;
}

export interface MessageReplyPreview {
  id: string;
  senderId: string | null;
  senderName: string | null;
  content: string | null;
  recalled: boolean;
}

export interface MessageView {
  id: string;
  conversationId: string;
  senderId: string | null;
  senderName: string | null;
  senderAvatarUrl: string | null;
  type: MessageType;
  clientMessageId: string | null;
  content: string | null;
  replyTo: MessageReplyPreview | null;
  callMeta: Record<string, unknown> | null;
  attachments: MessageAttachmentView[];
  reactions: MessageReactionSummary[];
  recalledAt: string | null;
  deletedByModAt: string | null;
  createdAt: string;
}

export interface MessageSearchHit {
  messageId: string;
  conversationId: string;
  conversationName: string | null;
  conversationType: ConversationType;
  senderId: string | null;
  senderName: string | null;
  snippet: string;
  createdAt: string;
}

export interface BlockedUserView {
  accountId: string;
  fullName: string;
  avatarUrl: string | null;
  branchName: string | null;
  blockedAt: string;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const messagingApi = {
  listConversations(params: { cursor?: string; limit?: number; type?: ConversationType } = {}) {
    return api<{
      items: ConversationSummary[];
      nextCursor: string | null;
      totalUnreadCount: number;
    }>(`/messages/conversations${buildQuery(params)}`);
  },

  getUnreadCount() {
    return api<{ unreadConversations: number; unreadMessages: number }>('/messages/unread-count');
  },

  openDirectConversation(
    target: { targetAccountId: string } | { targetProfileId: string },
  ) {
    return api<ConversationDetail>('/messages/conversations/direct', {
      method: 'POST',
      body: JSON.stringify(target),
    });
  },

  createGroupConversation(payload: { name: string; memberAccountIds: string[] }) {
    return api<ConversationDetail>('/messages/conversations/group', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getConversationDetail(conversationId: string) {
    return api<ConversationDetail>(`/messages/conversations/${encodeURIComponent(conversationId)}`);
  },

  updateConversation(
    conversationId: string,
    payload: { name?: string; avatarMediaId?: string | null; onlyAdminsCanPost?: boolean },
  ) {
    return api<ConversationDetail>(
      `/messages/conversations/${encodeURIComponent(conversationId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    );
  },

  addConversationMembers(conversationId: string, accountIds: string[]) {
    return api<ConversationDetail>(
      `/messages/conversations/${encodeURIComponent(conversationId)}/members`,
      { method: 'POST', body: JSON.stringify({ accountIds }) },
    );
  },

  updateConversationMemberRole(
    conversationId: string,
    accountId: string,
    role: ConversationMemberRole,
  ) {
    return api<{ ok: true }>(
      `/messages/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(accountId)}`,
      { method: 'PATCH', body: JSON.stringify({ role }) },
    );
  },

  removeOrLeaveConversationMember(conversationId: string, accountId: string) {
    return api<{ ok: true }>(
      `/messages/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(accountId)}`,
      { method: 'DELETE' },
    );
  },

  archiveGroupConversation(conversationId: string) {
    return api<{ ok: true }>(
      `/messages/conversations/${encodeURIComponent(conversationId)}`,
      { method: 'DELETE' },
    );
  },

  markConversationRead(conversationId: string, lastReadMessageId?: string) {
    return api<{
      lastReadAt: string;
      lastReadMsgId: string | null;
      unreadCount: number;
      totalUnreadCount: number;
    }>(`/messages/conversations/${encodeURIComponent(conversationId)}/read`, {
      method: 'POST',
      body: JSON.stringify(lastReadMessageId ? { lastReadMessageId } : {}),
    });
  },

  muteConversation(conversationId: string, mutedUntil: string | null) {
    return api<{ mutedUntil: string | null }>(
      `/messages/conversations/${encodeURIComponent(conversationId)}/mute`,
      { method: 'PATCH', body: JSON.stringify({ mutedUntil }) },
    );
  },

  searchChatMembers(q = '', limit = 20) {
    return api<{ items: ChatMemberView[] }>(
      `/messages/members${buildQuery({ q: q.trim() || undefined, limit })}`,
    );
  },

  listMessages(
    conversationId: string,
    params: { cursor?: string; limit?: number; aroundMessageId?: string } = {},
  ) {
    return api<{ items: MessageView[]; nextCursor: string | null; prevCursor: string | null }>(
      `/messages/conversations/${encodeURIComponent(conversationId)}/messages${buildQuery(params)}`,
    );
  },

  sendMessage(
    conversationId: string,
    payload: {
      content?: string;
      replyToId?: string;
      mediaAssetIds?: string[];
      clientMessageId?: string;
    },
  ) {
    return api<MessageView>(
      `/messages/conversations/${encodeURIComponent(conversationId)}/messages`,
      { method: 'POST', body: JSON.stringify(payload) },
    );
  },

  recallOrModerateMessage(messageId: string) {
    return api<MessageView>(`/messages/${encodeURIComponent(messageId)}`, {
      method: 'DELETE',
    });
  },

  toggleMessageReaction(messageId: string, emoji: string) {
    return api<{ messageId: string; reactions: MessageReactionSummary[] }>(
      `/messages/${encodeURIComponent(messageId)}/reactions`,
      { method: 'PUT', body: JSON.stringify({ emoji }) },
    );
  },

  searchMessages(params: { q: string; conversationId?: string; cursor?: string; limit?: number }) {
    return api<{ items: MessageSearchHit[]; nextCursor: string | null }>(
      `/messages/search${buildQuery(params)}`,
    );
  },

  listBlockedUsers() {
    return api<{ items: BlockedUserView[] }>('/messages/blocks');
  },

  blockUser(accountId: string) {
    return api<{ blocked: true }>(`/messages/blocks/${encodeURIComponent(accountId)}`, {
      method: 'POST',
    });
  },

  unblockUser(accountId: string) {
    return api<{ blocked: false }>(`/messages/blocks/${encodeURIComponent(accountId)}`, {
      method: 'DELETE',
    });
  },
};
