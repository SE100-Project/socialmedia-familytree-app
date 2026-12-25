import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { api } from './api';
import { getManagedBranchIds, isClanHead, type Me } from './me';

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

export type NotificationCategory =
  | 'join'
  | 'invitation'
  | 'genealogy'
  | 'event'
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

export function getNotificationCategory(type: string): NotificationCategoryMeta {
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
  if (type.startsWith('POST_') || type.startsWith('COMMENT_')) {
    return { category: 'feed', label: 'Bảng tin' };
  }
  return { category: 'general', label: 'Hệ thống' };
}

export function resolveNotificationTarget(
  item: Pick<NotificationItem, 'type' | 'refType'>,
  user: Me | null,
): NotificationTarget | null {
  const hasProfile = Boolean(user?.profileId);
  const canReview = isClanHead(user) || getManagedBranchIds(user).length > 0;

  switch (item.type) {
    case 'JOIN_REQUEST_CREATED':
      return hasProfile && canReview
        ? { to: '/join-requests?tab=requests', label: 'Mở hộp duyệt gia nhập' }
        : null;
    case 'JOIN_REQUEST_APPROVED':
      return hasProfile
        ? { to: '/', label: 'Mở bảng tin' }
        : { to: '/onboarding', label: 'Cập nhật trạng thái', shouldRefreshMe: true };
    case 'JOIN_REQUEST_REJECTED':
      return !hasProfile
        ? { to: '/onboarding', label: 'Xem trạng thái gia nhập' }
        : { to: '/', label: 'Mở bảng tin' };
    case 'INVITATION_RECEIVED':
      if (!hasProfile) {
        return { to: '/onboarding', label: 'Xem lời mời gia nhập' };
      }
      return canReview ? { to: '/join-requests?tab=invite', label: 'Xem lời mời' } : null;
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
    case 'EVENT_REMINDER':
    case 'EVENT_CANCELLED':
    case 'EVENT_RESCHEDULED':
    case 'POST_COMMENTED':
    case 'COMMENT_REPLIED':
    case 'POST_REACTED':
    case 'COMMENT_REACTED':
    case 'POST_MENTIONED':
    case 'POST_SHARED':
      return hasProfile ? { to: '/', label: 'Xem bảng tin' } : null;
    default:
      if ((item.refType === 'EVENT' || item.refType === 'POST') && hasProfile) {
        return { to: '/', label: 'Xem bảng tin' };
      }
      return null;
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
        ...old,
        pages: old.pages.map((page) => ({ ...page, items: [] })),
      };
    },
  );
}
