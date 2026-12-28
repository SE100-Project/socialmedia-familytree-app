import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AtSign,
  Bell,
  Calendar,
  CheckCheck,
  ChevronRight,
  FileEdit,
  Heart,
  LifeBuoy,
  Mail,
  MessageSquare,
  Share2,
  UserPlus,
  Wallet,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMe } from '../../lib/me';
import {
  formatNotificationDateTime,
  formatNotificationRelativeTime,
  getNotificationCategory,
  getNotificationInvalidationKeys,
  getNotificationVisualKind,
  NOTIFICATION_QUERY_KEYS,
  notificationsApi,
  resolveNotificationTarget,
  syncAllNotificationsReadInCache,
  syncNotificationReadInCache,
  type NotificationCategory,
  type NotificationItem,
} from '../../lib/notifications-api';
import {
  NOTIFICATION_FALLBACK_POLL_MS,
  useRealtimeNotifications,
} from '../../lib/use-realtime-notifications';
import { Button } from '../ui';
import { useOptionalToast } from '../ui/Toast';

export function NotificationCategoryIcon({
  category,
  type,
  size = 16,
}: {
  category: NotificationCategory;
  type?: string;
  size?: number;
}) {
  const kind = type ? getNotificationVisualKind(type) : category;
  switch (kind) {
    case 'join':
      return <UserPlus size={size} aria-hidden="true" />;
    case 'invitation':
      return <Mail size={size} aria-hidden="true" />;
    case 'genealogy':
      return <FileEdit size={size} aria-hidden="true" />;
    case 'event':
      return <Calendar size={size} aria-hidden="true" />;
    case 'contribution':
      return <Wallet size={size} aria-hidden="true" />;
    case 'support':
      return <LifeBuoy size={size} aria-hidden="true" />;
    case 'reaction':
      return <Heart size={size} aria-hidden="true" />;
    case 'mention':
      return <AtSign size={size} aria-hidden="true" />;
    case 'share':
      return <Share2 size={size} aria-hidden="true" />;
    case 'comment':
    case 'feed':
      return <MessageSquare size={size} aria-hidden="true" />;
    default:
      return <Bell size={size} aria-hidden="true" />;
  }
}

export function NotificationBell() {
  const { user, refreshMe } = useMe();
  const toast = useOptionalToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const popoverId = useId();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inFlightReadIdsRef = useRef<Set<string>>(new Set());

  const userId = user?.id;
  const realtime = useRealtimeNotifications(userId);

  const unreadQuery = useQuery({
    queryKey: NOTIFICATION_QUERY_KEYS.unreadCount(userId),
    queryFn: () => notificationsApi.unreadCount(),
    enabled: Boolean(userId),
    refetchInterval: realtime.isPollingFallback ? NOTIFICATION_FALLBACK_POLL_MS : false,
    refetchOnWindowFocus: true,
    staleTime: 30_000,
  });

  const previewQuery = useQuery({
    queryKey: NOTIFICATION_QUERY_KEYS.preview(userId),
    queryFn: () => notificationsApi.list({ limit: 8 }),
    enabled: open && Boolean(userId),
    staleTime: 15_000,
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => notificationsApi.markAsRead(id),
    onMutate: (id) => {
      inFlightReadIdsRef.current.add(id);
      syncNotificationReadInCache(queryClient, userId, id);
    },
    onError: () => {
      toast?.show('error', 'Không thể đánh dấu thông báo đã đọc.');
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: NOTIFICATION_QUERY_KEYS.unreadCount(userId) }),
        queryClient.invalidateQueries({ queryKey: NOTIFICATION_QUERY_KEYS.preview(userId) }),
        queryClient.invalidateQueries({ queryKey: NOTIFICATION_QUERY_KEYS.lists(userId) }),
      ]);
    },
    onSettled: (_data, _err, id) => {
      inFlightReadIdsRef.current.delete(id);
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () => notificationsApi.markAllAsRead(),
    onSuccess: (res) => {
      syncAllNotificationsReadInCache(queryClient, userId);
      if (res.updated > 0) {
        toast?.show('success', `Đã đánh dấu ${res.updated} thông báo là đã đọc.`);
      }
    },
    onError: () => {
      toast?.show('error', 'Không thể đánh dấu tất cả là đã đọc.');
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: NOTIFICATION_QUERY_KEYS.unreadCount(userId) }),
        queryClient.invalidateQueries({ queryKey: NOTIFICATION_QUERY_KEYS.preview(userId) }),
        queryClient.invalidateQueries({ queryKey: NOTIFICATION_QUERY_KEYS.lists(userId) }),
      ]);
    },
  });

  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (!userId) return null;

  const unreadCount = unreadQuery.data?.count ?? 0;
  const badgeText = unreadCount > 99 ? '99+' : String(unreadCount);
  const triggerLabel =
    unreadCount > 0 ? `Thông báo (${unreadCount} chưa đọc)` : 'Thông báo';
  const items = previewQuery.data?.items ?? [];

  async function handleSelectItem(item: NotificationItem) {
    const target = resolveNotificationTarget(item, user);
    if (!item.read && !inFlightReadIdsRef.current.has(item.id)) {
      try {
        await markReadMutation.mutateAsync(item.id);
      } catch {
        // Đã xử lý rollback và thông báo lỗi trong onError.
      }
    }
    if (target?.shouldRefreshMe) {
      await refreshMe();
    }
    setOpen(false);
    if (target) {
      const keys = getNotificationInvalidationKeys(target.to);
      for (const queryKey of keys) {
        void queryClient.invalidateQueries({ queryKey });
      }
      navigate(target.to);
    }
  }

  const liveStatusText = unreadQuery.isSuccess
    ? unreadCount > 0
      ? `Bạn có ${unreadCount} thông báo chưa đọc`
      : 'Không có thông báo chưa đọc'
    : '';

  return (
    <div className="notif-bell-wrap" ref={wrapRef}>
      <span className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {liveStatusText}
      </span>
      <button
        ref={triggerRef}
        type="button"
        className="app-icon-btn notif-bell-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-label={triggerLabel}
        title={triggerLabel}
        onClick={() => setOpen((prev) => !prev)}
      >
        <Bell size={18} aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="notif-badge" aria-hidden="true">
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <>
          <div
            className="notif-popover-backdrop"
            aria-hidden="true"
            onClick={() => setOpen(false)}
          />
          <div
            id={popoverId}
            role="dialog"
            aria-label="Thông báo gần đây"
            className="notif-popover"
          >
            <div className="notif-popover-head">
              <div className="notif-popover-title-wrap">
                <h2 className="notif-popover-title">Thông báo</h2>
                {unreadCount > 0 && (
                  <span className="badge badge-brand">{badgeText} chưa đọc</span>
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={unreadCount === 0 || markAllMutation.isPending}
                onClick={() => markAllMutation.mutate()}
              >
                <CheckCheck size={14} aria-hidden="true" />
                <span>Đọc tất cả</span>
              </Button>
            </div>

            <div className="notif-popover-body">
              {previewQuery.isLoading ? (
                <div
                  className="notif-skeleton-list"
                  aria-busy="true"
                  aria-label="Đang tải thông báo"
                >
                  {[0, 1, 2].map((idx) => (
                    <div key={idx} className="notif-skeleton-item">
                      <span className="notif-skeleton-circle" aria-hidden="true" />
                      <div className="notif-skeleton-lines" aria-hidden="true">
                        <span className="notif-skeleton-line notif-skeleton-line--long" />
                        <span className="notif-skeleton-line notif-skeleton-line--short" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : previewQuery.isError ? (
                <div className="notif-state-box">
                  <span>Không tải được thông báo.</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void previewQuery.refetch()}
                  >
                    Thử lại
                  </Button>
                </div>
              ) : items.length === 0 ? (
                <div className="notif-state-box">
                  <Bell size={20} aria-hidden="true" className="muted-text" />
                  <span>Chưa có thông báo nào</span>
                </div>
              ) : (
                <ul className="notif-popover-list">
                  {items.map((item) => {
                    const meta = getNotificationCategory(item.type);
                    const target = resolveNotificationTarget(item, user);
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          className={`notif-popover-item${item.read ? '' : ' notif-item--unread'}`}
                          onClick={() => void handleSelectItem(item)}
                        >
                          <span
                            className={`notif-item-icon notif-item-icon--${meta.category}`}
                          >
                            <NotificationCategoryIcon
                              category={meta.category}
                              type={item.type}
                              size={15}
                            />
                          </span>
                          <span className="notif-item-body">
                            <span className="notif-item-content">{item.content}</span>
                            <span
                              className="notif-item-meta"
                              title={formatNotificationDateTime(item.createdAt)}
                            >
                              <span>{meta.label}</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatNotificationRelativeTime(item.createdAt)}</span>
                            </span>
                          </span>
                          <span className="notif-item-trailing">
                            {!item.read && (
                              <span className="notif-item-dot" aria-label="Chưa đọc" />
                            )}
                            {target && (
                              <ChevronRight
                                size={15}
                                aria-hidden="true"
                                className="notif-item-chevron"
                              />
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="notif-popover-foot">
              <Link
                to="/notifications"
                className="notif-popover-all-link"
                onClick={() => setOpen(false)}
              >
                Xem tất cả thông báo
              </Link>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
