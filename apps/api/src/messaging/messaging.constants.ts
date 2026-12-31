export const ALLOWED_REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;
export type AllowedReactionEmoji = (typeof ALLOWED_REACTION_EMOJIS)[number];

export const MAX_MESSAGE_ATTACHMENTS = 10;
export const MAX_MESSAGE_CONTENT_LENGTH = 4000;
export const MAX_GROUP_NAME_LENGTH = 100;
export const MAX_GROUP_INITIAL_MEMBERS = 100;

export const MESSAGE_RATE_LIMIT_WINDOW_MS = 10_000;
export const MESSAGE_RATE_LIMIT_MAX = 20;

export const DEFAULT_CONVERSATION_LIMIT = 20;
export const DEFAULT_MESSAGE_LIMIT = 30;
export const DEFAULT_SEARCH_LIMIT = 20;
export const MAX_PAGE_LIMIT = 100;

export const RECALLED_MESSAGE_PLACEHOLDER = 'Tin nhắn đã được thu hồi';
export const MODERATED_MESSAGE_PLACEHOLDER = 'Tin nhắn đã bị quản trị viên gỡ';

export interface CursorPayload {
  createdAt: string;
  id: string;
}

export function encodeCursor(createdAt: Date | null, id: string): string {
  const payload: CursorPayload = {
    createdAt: (createdAt ?? new Date(0)).toISOString(),
    id,
  };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeCursor(cursor?: string): { createdAt: Date; id: string } | null {
  if (!cursor) return null;
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed = JSON.parse(raw) as Partial<CursorPayload>;
    if (typeof parsed.createdAt !== 'string' || typeof parsed.id !== 'string' || !parsed.id) {
      return null;
    }
    const date = new Date(parsed.createdAt);
    if (Number.isNaN(date.getTime())) return null;
    return { createdAt: date, id: parsed.id };
  } catch {
    return null;
  }
}

export function buildDirectKey(clanId: string, accountA: string, accountB: string): string {
  const [first, second] = [accountA, accountB].sort();
  return `${clanId}:${first}:${second}`;
}
