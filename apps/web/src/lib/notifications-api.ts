import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { api } from './api';
import { getManagedBranchIds, isClanHead, isTechSupport, type Me } from './me';

export interface NotificationItem {
  id: string;
  type: string;
  content: string;
  refType: string | null;
  refId: string | null;
  read: boolean;
  createdAt: string;
}

export interface NotificationListResponse {
  items: NotificationItem[];
  nextCursor: string | null;
}

export interface UnreadCountResponse {
  count: number;
}

export interface ReadAllNotificationsResponse {
  updated: number;
}

export type NotificationFilter = 'all' | 'unread';

export interface NotificationStreamSignal {
  unreadCount: number;
  latestAt: string | null;
}

export type NotificationStreamStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'polling';

export class NotificationStreamError extends Error {
  status: number;

  constructor(status: number, message?: string) {
    super(message ?? `Stream error ${status}`);
    this.name = 'NotificationStreamError';
    this.status = status;
  }
}

export type NotificationCategory =
  | 'join'
  | 'invitation'
  | 'genealogy'
  | 'event'
  | 'contribution'
  | 'support'
  | 'feed'
  | 'general';

export interface NotificationCategoryMeta {
  category: NotificationCategory;
  label: string;
}

export interface NotificationTarget {
  to: string;
  label: string;
  shouldRefreshMe?: boolean;
}

export const NOTIFICATION_QUERY_KEYS = {
  all: ['notifications'] as const,
  unreadCount: (userId?: string) => ['notifications', 'unread-count', userId ?? 'anon'] as const,
  preview: (userId?: string) => ['notifications', 'preview', userId ?? 'anon'] as const,
  lists: (userId?: string) => ['notifications', 'list', userId ?? 'anon'] as const,
  list: (userId: string | undefined, filter: NotificationFilter) =>
    ['notifications', 'list', userId ?? 'anon', filter] as const,
};

export const notificationsApi = {
  list(params?: {
    unread?: boolean;
    cursor?: string;
    limit?: number;
  }): Promise<NotificationListResponse> {
    const search = new URLSearchParams();
    if (params?.unread === true) search.set('unread', 'true');
    if (params?.cursor) search.set('cursor', params.cursor);
    if (params?.limit) search.set('limit', String(params.limit));
    const qs = search.toString();
    return api<NotificationListResponse>(`/notifications${qs ? `?${qs}` : ''}`);
  },

  async unreadCount(): Promise<UnreadCountResponse> {
    const res = await api<Partial<UnreadCountResponse>>('/notifications/unread-count');
    const count =
      typeof res?.count === 'number' && Number.isFinite(res.count) && res.count >= 0
        ? Math.floor(res.count)
        : 0;
    return { count };
  },

  markAsRead(id: string): Promise<NotificationItem> {
    return api<NotificationItem>(`/notifications/${encodeURIComponent(id)}/read`, {
      method: 'PATCH',
    });
  },

  markAllAsRead(): Promise<ReadAllNotificationsResponse> {
    return api<ReadAllNotificationsResponse>('/notifications/read-all', {
      method: 'POST',
    });
  },
};

export type NotificationVisualKind =
  | 'join'
  | 'invitation'
  | 'genealogy'
  | 'event'
  | 'contribution'
  | 'support'
  | 'reaction'
  | 'mention'
  | 'share'
  | 'comment'
  | 'general';

export type NotificationTimeGroupKey = 'today' | 'this_week' | 'earlier';

export interface NotificationTimeGroup {
  key: NotificationTimeGroupKey;
  label: string;
  items: NotificationItem[];
}

export function getNotificationVisualKind(type: string): NotificationVisualKind {
  if (type === 'POST_REACTED' || type === 'COMMENT_REACTED') return 'reaction';
  if (type === 'POST_MENTIONED' || type === 'COMMENT_MENTIONED') return 'mention';
  if (type === 'POST_SHARED') return 'share';
  if (type === 'POST_COMMENTED' || type === 'COMMENT_REPLIED') return 'comment';
  if (type.startsWith('JOIN_REQUEST_')) return 'join';
  if (type.startsWith('INVITATION_')) return 'invitation';
  if (type.startsWith('PROFILE_REQUEST_')) return 'genealogy';
  if (type.startsWith('EVENT_')) return 'event';
  if (type.startsWith('CONTRIBUTION_')) return 'contribution';
  if (type.startsWith('SUPPORT_TICKET_')) return 'support';
  if (type.startsWith('POST_') || type.startsWith('COMMENT_')) return 'comment';
  return 'general';
}

export function getNotificationCategory(type: string): NotificationCategoryMeta {
  if (type === 'POST_REACTED' || type === 'COMMENT_REACTED') {
    return { category: 'feed', label: 'Cảm xúc' };
  }
  if (type === 'POST_MENTIONED' || type === 'COMMENT_MENTIONED') {
    return { category: 'feed', label: 'Nhắc tên' };
  }
  if (type === 'POST_SHARED') {
    return { category: 'feed', label: 'Chia sẻ' };
  }
  if (type === 'POST_COMMENTED' || type === 'COMMENT_REPLIED') {
    return { category: 'feed', label: 'Bình luận' };
  }
  if (type.startsWith('JOIN_REQUEST_')) {
    return { category: 'join', label: 'Gia nhập' };
  }
  if (type.startsWith('INVITATION_')) {
    return { category: 'invitation', label: 'Lời mời' };
  }
  if (type.startsWith('PROFILE_REQUEST_')) {
    return { category: 'genealogy', label: 'Phả hệ' };
  }
  if (type.startsWith('EVENT_')) {
    return { category: 'event', label: 'Sự kiện' };
  }
  if (type.startsWith('CONTRIBUTION_')) {
    return { category: 'contribution', label: 'Đóng góp' };
  }
  if (type.startsWith('SUPPORT_TICKET_')) {
    return { category: 'support', label: 'Hỗ trợ' };
  }
  if (type.startsWith('POST_') || type.startsWith('COMMENT_')) {
    return { category: 'feed', label: 'Bảng tin' };
  }
  return { category: 'general', label: 'Hệ thống' };
}

export function groupNotificationsByTime(
  items: NotificationItem[],
  now: Date = new Date(),
): NotificationTimeGroup[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const msPerDay = 24 * 60 * 60 * 1000;

  const today: NotificationItem[] = [];
  const thisWeek: NotificationItem[] = [];
  const earlier: NotificationItem[] = [];

  for (const item of items) {
    const date = new Date(item.createdAt);
    if (Number.isNaN(date.getTime())) {
      earlier.push(item);
      continue;
    }
    const startOfItemDay = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const diffDays = Math.floor((startOfToday - startOfItemDay) / msPerDay);
    if (diffDays <= 0) {
      today.push(item);
    } else if (diffDays < 7) {
      thisWeek.push(item);
    } else {
      earlier.push(item);
    }
  }

  const groups: NotificationTimeGroup[] = [];
  if (today.length > 0) groups.push({ key: 'today', label: 'Hôm nay', items: today });
  if (thisWeek.length > 0) groups.push({ key: 'this_week', label: 'Tuần này', items: thisWeek });
  if (earlier.length > 0) groups.push({ key: 'earlier', label: 'Trước đó', items: earlier });
  return groups;
}

function getEventTarget(eventId?: string | null): NotificationTarget {
  return eventId
    ? { to: `/calendar/events/${encodeURIComponent(eventId)}`, label: 'Xem sự kiện' }
    : { to: '/calendar', label: 'Xem lịch họ' };
}

export function resolveNotificationTarget(
  item: Pick<NotificationItem, 'type' | 'refType'> & { refId?: string | null },
  user: Me | null,
): NotificationTarget | null {
  const hasProfile = Boolean(user?.profileId);
  const canReview = isClanHead(user) || getManagedBranchIds(user).length > 0;
  const techSupport = isTechSupport(user);

  switch (item.type) {
    case 'JOIN_REQUEST_CREATED':
    case 'JOIN_REQUEST_ESCALATED':
      return hasProfile && canReview
        ? { to: '/join-requests?tab=requests', label: 'Mở hộp duyệt gia nhập' }
        : null;
    case 'JOIN_REQUEST_APPROVED':
      return hasProfile
        ? { to: '/', label: 'Mở bảng tin' }
        : { to: '/', label: 'Cập nhật trạng thái', shouldRefreshMe: true };
    case 'JOIN_REQUEST_REJECTED':
      return !hasProfile
        ? { to: '/onboarding', label: 'Xem trạng thái gia nhập' }
        : { to: '/', label: 'Mở bảng tin' };
    case 'INVITATION_RECEIVED':
      return !hasProfile
        ? { to: '/onboarding', label: 'Xem lời mời gia nhập' }
        : null;
    case 'INVITATION_ACCEPTED':
    case 'INVITATION_DECLINED':
      return hasProfile && canReview
        ? { to: '/join-requests?tab=invite', label: 'Xem danh sách lời mời' }
        : null;
    case 'PROFILE_REQUEST_CREATED':
    case 'PROFILE_REQUEST_ESCALATED':
      return hasProfile
        ? {
            to: canReview ? '/update-requests?tab=inbox' : '/update-requests?tab=mine',
            label: 'Xem đề nghị phả hệ',
          }
        : null;
    case 'PROFILE_REQUEST_APPROVED':
    case 'PROFILE_REQUEST_REJECTED':
      return hasProfile
        ? { to: '/update-requests?tab=mine', label: 'Xem đề nghị của tôi' }
        : null;
    case 'SUPPORT_TICKET_CREATED': {
      const idQuery = item.refId ? `&ticketId=${encodeURIComponent(item.refId)}` : '';
      if (hasProfile && canReview) {
        return { to: `/support?scope=managed${idQuery}`, label: 'Xác nhận phiếu hỗ trợ' };
      }
      if (techSupport) {
        return { to: `/support?scope=technical${idQuery}`, label: 'Mở phiếu hỗ trợ' };
      }
      return hasProfile
        ? { to: `/support?scope=mine${idQuery}`, label: 'Xem phiếu hỗ trợ' }
        : null;
    }
    case 'SUPPORT_TICKET_CONFIRMED':
    case 'SUPPORT_TICKET_SUPPLEMENTED': {
      const idQuery = item.refId ? `&ticketId=${encodeURIComponent(item.refId)}` : '';
      if (techSupport) {
        return { to: `/support?scope=technical${idQuery}`, label: 'Xử lý phiếu hỗ trợ' };
      }
      return hasProfile
        ? { to: `/support?scope=mine${idQuery}`, label: 'Xem phiếu hỗ trợ' }
        : null;
    }
    case 'SUPPORT_TICKET_NEEDS_FURTHER':
    case 'SUPPORT_TICKET_RESOLVED':
    case 'SUPPORT_TICKET_REJECTED': {
      const idQuery = item.refId ? `&ticketId=${encodeURIComponent(item.refId)}` : '';
      if (hasProfile) {
        return { to: `/support?scope=mine${idQuery}`, label: 'Xem phiếu hỗ trợ' };
      }
      return techSupport
        ? { to: `/support?scope=technical${idQuery}`, label: 'Xem phiếu hỗ trợ' }
        : null;
    }
    case 'CLAN_HEAD_TRANSFERRED':
      return hasProfile
        ? { to: '/', label: 'Cập nhật quyền mới', shouldRefreshMe: true }
        : techSupport
          ? { to: '/tech/succession', label: 'Xem kế nhiệm Trưởng họ', shouldRefreshMe: true }
          : null;
    case 'CONTRIBUTION_CREATED': {
      if (!hasProfile) return null;
      const scope = canReview ? 'managed' : 'mine';
      const idQuery = item.refId ? `&contributionId=${encodeURIComponent(item.refId)}` : '';
      return {
        to: `/funds?tab=contributions&scope=${scope}${idQuery}`,
        label: canReview ? 'Đối chiếu đóng góp' : 'Xem đóng góp',
      };
    }
    case 'CONTRIBUTION_APPROVED':
    case 'CONTRIBUTION_REJECTED': {
      if (!hasProfile) return null;
      const idQuery = item.refId ? `&contributionId=${encodeURIComponent(item.refId)}` : '';
      return {
        to: `/funds?tab=contributions&scope=mine${idQuery}`,
        label: 'Xem kết quả đóng góp',
      };
    }
    case 'EVENT_REMINDER':
    case 'EVENT_CANCELLED':
    case 'EVENT_RESCHEDULED':
      return hasProfile ? getEventTarget(item.refId) : null;
    case 'POST_COMMENTED':
    case 'COMMENT_REPLIED':
    case 'POST_REACTED':
    case 'COMMENT_REACTED':
    case 'POST_MENTIONED':
    case 'COMMENT_MENTIONED':
    case 'POST_SHARED':
      return hasProfile ? { to: '/', label: 'Xem bảng tin' } : null;
    default:
      if (item.refType === 'SUPPORT_TICKET') {
        const idQuery = item.refId ? `&ticketId=${encodeURIComponent(item.refId)}` : '';
        if (techSupport) {
          return { to: `/support?scope=technical${idQuery}`, label: 'Mở phiếu hỗ trợ' };
        }
        if (hasProfile) {
          return {
            to: `/support?scope=${canReview ? 'managed' : 'mine'}${idQuery}`,
            label: 'Xem phiếu hỗ trợ',
          };
        }
      }
      if (item.refType === 'ROLE_ASSIGNMENT' && (hasProfile || techSupport)) {
        return {
          to: hasProfile ? '/' : '/tech',
          label: 'Cập nhật vai trò',
          shouldRefreshMe: true,
        };
      }
      if (item.refType === 'CONTRIBUTION_REQUEST' && hasProfile) {
        const idQuery = item.refId ? `&contributionId=${encodeURIComponent(item.refId)}` : '';
        return {
          to: `/funds?tab=contributions&scope=${canReview ? 'managed' : 'mine'}${idQuery}`,
          label: 'Xem đóng góp',
        };
      }
      if (item.refType === 'EVENT' && hasProfile) return getEventTarget(item.refId);
      if (item.refType === 'POST' && hasProfile) {
        return { to: '/', label: 'Xem bảng tin' };
      }
      return null;
  }
}

/**
 * Xác định các query key cần làm mới khi người dùng bấm mở một thông báo,
 * đảm bảo không hiển thị dữ liệu cũ do `staleTime` mặc định.
 */
export function getNotificationInvalidationKeys(targetPath: string): readonly (readonly unknown[])[] {
  const pathname = targetPath.split('?')[0]?.split('#')[0] ?? targetPath;
  if (pathname === '/calendar' || pathname.startsWith('/calendar/')) return [['events']];
  switch (pathname) {
    case '/join-requests':
      return [['join-requests']];
    case '/update-requests':
      return [['profile-update-requests'], ['profile-update-request']];
    case '/support':
      return [['support-tickets']];
    case '/funds':
      return [['funds']];
    case '/profiles':
      return [['profiles'], ['profile-detail']];
    case '/relationships':
      return [['relationships']];
    case '/tree':
      return [['family-tree'], ['tree-unplaced']];
    case '/branches':
      return [['branches']];
    case '/tech/succession':
      return [['succession']];
    case '/':
      return [['feed']];
    default:
      return [];
  }
}

export function formatNotificationDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatNotificationRelativeTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;

  const diffSeconds = Math.floor((now.getTime() - date.getTime()) / 1000);
  if (diffSeconds < 60) return 'Vừa xong';

  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes} phút trước`;

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours} giờ trước`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays} ngày trước`;

  return formatNotificationDateTime(iso);
}

export function syncNotificationReadInCache(
  queryClient: QueryClient,
  userId: string | undefined,
  notificationId: string,
  wasUnread?: boolean,
): void {
  let detectedUnread = false;

  queryClient.setQueryData<NotificationListResponse>(
    NOTIFICATION_QUERY_KEYS.preview(userId),
    (old) => {
      if (!old) return old;
      let changed = false;
      const items = old.items.map((item) => {
        if (item.id === notificationId && !item.read) {
          changed = true;
          detectedUnread = true;
          return { ...item, read: true };
        }
        return item;
      });
      return changed ? { ...old, items } : old;
    },
  );

  queryClient.setQueryData<InfiniteData<NotificationListResponse>>(
    NOTIFICATION_QUERY_KEYS.list(userId, 'all'),
    (old) => {
      if (!old) return old;
      let changed = false;
      const pages = old.pages.map((page) => {
        let pageChanged = false;
        const items = page.items.map((item) => {
          if (item.id === notificationId && !item.read) {
            pageChanged = true;
            changed = true;
            detectedUnread = true;
            return { ...item, read: true };
          }
          return item;
        });
        return pageChanged ? { ...page, items } : page;
      });
      return changed ? { ...old, pages } : old;
    },
  );

  queryClient.setQueryData<InfiniteData<NotificationListResponse>>(
    NOTIFICATION_QUERY_KEYS.list(userId, 'unread'),
    (old) => {
      if (!old) return old;
      let changed = false;
      const pages = old.pages.map((page) => {
        const items = page.items.filter((item) => item.id !== notificationId);
        if (items.length !== page.items.length) {
          changed = true;
          detectedUnread = true;
          return { ...page, items };
        }
        return page;
      });
      return changed ? { ...old, pages } : old;
    },
  );

  const shouldDecrement = wasUnread ?? detectedUnread;
  if (shouldDecrement) {
    queryClient.setQueryData<UnreadCountResponse>(
      NOTIFICATION_QUERY_KEYS.unreadCount(userId),
      (old) => ({
        count: Math.max(0, (old?.count ?? 0) - 1),
      }),
    );
  }
}

export function syncAllNotificationsReadInCache(
  queryClient: QueryClient,
  userId: string | undefined,
): void {
  queryClient.setQueryData<UnreadCountResponse>(NOTIFICATION_QUERY_KEYS.unreadCount(userId), {
    count: 0,
  });

  queryClient.setQueryData<NotificationListResponse>(
    NOTIFICATION_QUERY_KEYS.preview(userId),
    (old) => {
      if (!old) return old;
      return {
        ...old,
        items: old.items.map((item) => (item.read ? item : { ...item, read: true })),
      };
    },
  );

  queryClient.setQueryData<InfiniteData<NotificationListResponse>>(
    NOTIFICATION_QUERY_KEYS.list(userId, 'all'),
    (old) => {
      if (!old) return old;
      return {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          items: page.items.map((item) => (item.read ? item : { ...item, read: true })),
        })),
      };
    },
  );

  queryClient.setQueryData<InfiniteData<NotificationListResponse>>(
    NOTIFICATION_QUERY_KEYS.list(userId, 'unread'),
    (old) => {
      if (!old) return old;
      return {
        pages: [{ items: [], nextCursor: null }],
        pageParams: [undefined],
      };
    },
  );
}

/**
 * Bỏ trùng thông báo theo `id` (giữ bản xuất hiện trước — mới nhất),
 * tránh lặp dòng khi thông báo gộp được đưa lên đầu lúc người dùng đang cuộn.
 */
export function dedupeNotificationsById(items: NotificationItem[]): NotificationItem[] {
  const seen = new Set<string>();
  const result: NotificationItem[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

/**
 * Tách các khung SSE hoàn chỉnh khỏi bộ đệm văn bản.
 * Hỗ trợ cả dấu xuống dòng LF (`\n\n`) và CRLF (`\r\n\r\n`), bỏ qua dòng comment `: ping`.
 */
export function parseNotificationSseBuffer(buffer: string): {
  signals: NotificationStreamSignal[];
  rest: string;
  retryMs?: number;
} {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const signals: NotificationStreamSignal[] = [];
  let retryMs: number | undefined;

  let cursor = 0;
  let sepIndex = normalized.indexOf('\n\n', cursor);
  while (sepIndex !== -1) {
    const rawFrame = normalized.slice(cursor, sepIndex);
    cursor = sepIndex + 2;

    let eventName = 'message';
    const dataLines: string[] = [];

    for (const rawLine of rawFrame.split('\n')) {
      if (!rawLine || rawLine.startsWith(':')) continue;
      const colonIdx = rawLine.indexOf(':');
      const field = colonIdx === -1 ? rawLine : rawLine.slice(0, colonIdx);
      const rawValue = colonIdx === -1 ? '' : rawLine.slice(colonIdx + 1);
      const value = rawValue.startsWith(' ') ? rawValue.slice(1) : rawValue;

      if (field === 'event') {
        eventName = value.trim();
      } else if (field === 'data') {
        dataLines.push(value);
      } else if (field === 'retry') {
        const parsedRetry = Number(value.trim());
        if (Number.isFinite(parsedRetry) && parsedRetry > 0) {
          retryMs = Math.floor(parsedRetry);
        }
      }
    }

    if (eventName === 'notifications' && dataLines.length > 0) {
      try {
        const parsed = JSON.parse(dataLines.join('\n')) as Partial<NotificationStreamSignal>;
        const unreadCount =
          typeof parsed.unreadCount === 'number' &&
          Number.isFinite(parsed.unreadCount) &&
          parsed.unreadCount >= 0
            ? Math.floor(parsed.unreadCount)
            : null;
        const latestAt =
          parsed.latestAt === null || typeof parsed.latestAt === 'string'
            ? parsed.latestAt
            : null;
        if (unreadCount !== null) {
          signals.push({ unreadCount, latestAt });
        }
      } catch {
        // Bỏ qua khung JSON lỗi để không làm gãy luồng SSE.
      }
    }

    sepIndex = normalized.indexOf('\n\n', cursor);
  }

  return {
    signals,
    rest: normalized.slice(cursor),
    retryMs,
  };
}

/**
 * Mở và đọc luồng SSE `GET /api/notifications/stream` bằng `fetch` kèm header `Authorization`.
 */
export async function readNotificationStream(
  token: string,
  signal: AbortSignal,
  callbacks: {
    onOpen?: () => void;
    onSignal: (data: NotificationStreamSignal) => void;
    onRetryHint?: (retryMs: number) => void;
  },
): Promise<void> {
  const res = await fetch('/api/notifications/stream', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'text/event-stream',
      'Cache-Control': 'no-cache',
    },
    signal,
  });

  if (!res.ok) {
    throw new NotificationStreamError(res.status);
  }
  const contentType = res.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.includes('text/event-stream')) {
    throw new NotificationStreamError(502, 'Phản hồi không phải luồng thông báo hợp lệ');
  }
  if (!res.body) {
    throw new NotificationStreamError(502, 'Luồng thông báo không có dữ liệu');
  }

  callbacks.onOpen?.();

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        if (buffer) {
          const parsed = parseNotificationSseBuffer(buffer);
          if (parsed.retryMs) callbacks.onRetryHint?.(parsed.retryMs);
          for (const sig of parsed.signals) callbacks.onSignal(sig);
        }
        return;
      }

      buffer += decoder.decode(value, { stream: true });
      const parsed = parseNotificationSseBuffer(buffer);
      buffer = parsed.rest;
      if (parsed.retryMs) callbacks.onRetryHint?.(parsed.retryMs);
      for (const sig of parsed.signals) callbacks.onSignal(sig);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* bỏ qua nếu reader đã đóng */
    }
  }
}
