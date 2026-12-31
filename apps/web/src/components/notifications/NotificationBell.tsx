import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AtSign,
  Bell,
  Calendar,
  FileEdit,
  Heart,
  LifeBuoy,
  Mail,
  MessageSquare,
  Share2,
  UserPlus,
  Wallet,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useLanguage, useT } from '../../lib/i18n';
import { formatRelativeSentence } from '../../lib/i18n/relative-time';
import { useMe } from '../../lib/me';
import {
  formatNotificationDateTime,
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
  type NotificationListResponse,
} from '../../lib/notifications-api';
import { usePopover } from '../../lib/use-popover';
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
  const t = useT();
  const lang = useLanguage();
  const { open, close, toggle, popoverId, wrapRef, triggerRef } = usePopover();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const panelRef = useRef<HTMLDivElement>(null);
  const inFlightReadIdsRef = useRef<Set<string>>(new Set());

  const userId = user?.id;
  const unreadListQueryKey = [...NOTIFICATION_QUERY_KEYS.list(userId, 'unread'), 'bell'] as const;
  const realtime = useRealtimeNotifications(userId);

  useEffect(() => {
    if (open) {
      panelRef.current?.focus({ preventScroll: true });
    } else {
      setFilter('all');
    }
  }, [open]);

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

  const unreadListQuery = useQuery({
    queryKey: unreadListQueryKey,
    queryFn: () => notificationsApi.list({ unread: true, limit: 8 }),
    enabled: open && filter === 'unread' && Boolean(userId),
    staleTime: 0,
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => notificationsApi.markAsRead(id),
    onMutate: (id) => {
      inFlightReadIdsRef.current.add(id);
      syncNotificationReadInCache(queryClient, userId, id);
      queryClient.setQueryData<NotificationListResponse>(unreadListQueryKey, (old) =>
        old ? { ...old, items: old.items.filter((item) => item.id !== id) } : old,
      );
    },
    onError: () => {
      toast?.show('error', t('Không thể đánh dấu thông báo đã đọc.'));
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
      queryClient.setQueryData<NotificationListResponse>(unreadListQueryKey, {
        items: [],
        nextCursor: null,
      });
      void queryClient.invalidateQueries({ queryKey: unreadListQueryKey });
      if (res.updated > 0) {
        toast?.show('success', t('Đã đánh dấu {count} thông báo là đã đọc.', { count: res.updated }));
      }
    },
    onError: () => {
      toast?.show('error', t('Không thể đánh dấu tất cả là đã đọc.'));
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: NOTIFICATION_QUERY_KEYS.unreadCount(userId) }),
        queryClient.invalidateQueries({ queryKey: NOTIFICATION_QUERY_KEYS.preview(userId) }),
        queryClient.invalidateQueries({ queryKey: NOTIFICATION_QUERY_KEYS.lists(userId) }),
      ]);
    },
  });

  if (!userId) return null;

  const unreadCount = unreadQuery.data?.count ?? 0;
  const badgeText = unreadCount > 99 ? '99+' : String(unreadCount);
  const triggerLabel =
    unreadCount > 0 ? t('Thông báo ({count} chưa đọc)', { count: unreadCount }) : t('Thông báo');
  const activeQuery = filter === 'unread' ? unreadListQuery : previewQuery;
  const items = activeQuery.data?.items ?? [];
  const unreadItems = items.filter((item) => !item.read);
  const readItems = filter === 'all' ? items.filter((item) => item.read) : [];
  const markAllButton =
    unreadCount > 0 ? (
      <button
        type="button"
        className="notif-mark-all-btn"
        disabled={markAllMutation.isPending}
        onClick={() => markAllMutation.mutate()}
      >
        {t('Đánh dấu đã đọc hết')}
      </button>
    ) : null;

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
    close();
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
      ? t('Bạn có {count} thông báo chưa đọc', { count: unreadCount })
      : t('Không có thông báo chưa đọc')
    : '';

  function renderItem(item: NotificationItem) {
    const meta = getNotificationCategory(item.type);
    return (
      <li key={item.id}>
        <button
          type="button"
          className={`notif-panel-item${item.read ? '' : ' notif-item--unread'}`}
          onClick={() => void handleSelectItem(item)}
        >
          <span className={`notif-item-icon notif-item-icon--${meta.category} notif-panel-icon`}>
            <NotificationCategoryIcon category={meta.category} type={item.type} size={22} />
          </span>
          <span className="notif-item-body">
            <span className="notif-panel-content">{item.content}</span>
            <span className="notif-panel-time" title={formatNotificationDateTime(item.createdAt)}>
              {formatRelativeSentence(t, lang, item.createdAt)}
            </span>
          </span>
          {!item.read && <span className="notif-panel-dot" aria-label={t('Chưa đọc')} />}
        </button>
      </li>
    );
  }

  return (
    <div className="notif-bell-wrap" ref={wrapRef}>
      <span className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {liveStatusText}
      </span>
      <button
        ref={triggerRef}
        type="button"
        className="topbar-icon-btn notif-bell-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-label={triggerLabel}
        title={triggerLabel}
        onClick={toggle}
      >
        <Bell size={22} aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="notif-badge" aria-hidden="true">
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <div
          ref={panelRef}
          id={popoverId}
          role="dialog"
          aria-label={t('Thông báo gần đây')}
          tabIndex={-1}
          className="notif-popover notif-panel"
        >
          <div className="notif-panel-head">
            <h2 className="notif-panel-title">{t('Thông báo')}</h2>
            <div className="notif-filter-row">
              <button
                type="button"
                className="notif-filter-pill"
                aria-pressed={filter === 'all'}
                onClick={() => setFilter('all')}
              >
                {t('Tất cả')}
              </button>
              <button
                type="button"
                className="notif-filter-pill"
                aria-pressed={filter === 'unread'}
                onClick={() => setFilter('unread')}
              >
                {unreadCount > 0 ? t('Chưa đọc {count}', { count: badgeText }) : t('Chưa đọc')}
              </button>
            </div>
          </div>

          <div className="notif-panel-body">
            {activeQuery.isLoading ? (
              <div
                className="notif-skeleton-list"
                aria-busy="true"
                aria-label={t('Đang tải thông báo')}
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
            ) : activeQuery.isError ? (
              <div className="notif-state-box">
                <span>{t('Không tải được thông báo.')}</span>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void activeQuery.refetch()}
                >
                  {t('Thử lại')}
                </Button>
              </div>
            ) : filter === 'unread' && unreadItems.length === 0 ? (
              <div className="notif-state-box">
                <Bell size={20} aria-hidden="true" className="muted-text" />
                <span>{t('Không có thông báo chưa đọc')}</span>
              </div>
            ) : items.length === 0 ? (
              <div className="notif-state-box">
                <Bell size={20} aria-hidden="true" className="muted-text" />
                <span>{t('Chưa có thông báo nào')}</span>
              </div>
            ) : (
              <>
                {unreadItems.length > 0 && (
                  <section className="notif-panel-group">
                    <div className="notif-panel-group-head">
                      <h3 className="notif-panel-group-title">{t('Mới')}</h3>
                      {markAllButton}
                    </div>
                    <ul className="notif-panel-list">{unreadItems.map(renderItem)}</ul>
                  </section>
                )}

                {readItems.length > 0 && (
                  <section className="notif-panel-group">
                    <div className="notif-panel-group-head">
                      <h3 className="notif-panel-group-title">{t('Trước đó')}</h3>
                      {unreadItems.length === 0 && markAllButton}
                    </div>
                    <ul className="notif-panel-list">{readItems.map(renderItem)}</ul>
                  </section>
                )}
              </>
            )}
          </div>

          <Link to="/notifications" className="notif-panel-all-link" onClick={() => close()}>
            {t('Xem tất cả thông báo')}
          </Link>
        </div>
      )}
    </div>
  );
}
