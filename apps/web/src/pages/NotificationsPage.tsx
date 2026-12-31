import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { Check, CheckCheck, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FeedEmptyState } from '../components/feed/FeedStates';
import { NotificationCategoryIcon } from '../components/notifications/NotificationBell';
import '../components/notifications/notifications-page.css';
import { Button, Spinner, Tabs, tabPanelProps, useToast } from '../components/ui';
import { useLanguage, useT } from '../lib/i18n';
import { formatFullDateTime, formatRelativeSentence } from '../lib/i18n/relative-time';
import { useMe } from '../lib/me';
import {
  dedupeNotificationsById,
  getNotificationCategory,
  getNotificationInvalidationKeys,
  groupNotificationsByTime,
  NOTIFICATION_QUERY_KEYS,
  notificationsApi,
  resolveNotificationTarget,
  syncAllNotificationsReadInCache,
  syncNotificationReadInCache,
  type NotificationFilter,
  type NotificationItem,
} from '../lib/notifications-api';

const PAGE_LIMIT = 20;

export function NotificationsPage() {
  const t = useT();
  const lang = useLanguage();
  const { user, refreshMe } = useMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const inFlightReadIdsRef = useRef<Set<string>>(new Set());

  const userId = user?.id;

  const unreadQuery = useQuery({
    queryKey: NOTIFICATION_QUERY_KEYS.unreadCount(userId),
    queryFn: () => notificationsApi.unreadCount(),
    enabled: Boolean(userId),
    staleTime: 30_000,
  });

  const listQuery = useInfiniteQuery({
    queryKey: NOTIFICATION_QUERY_KEYS.list(userId, filter),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      notificationsApi.list({
        unread: filter === 'unread' ? true : undefined,
        cursor: pageParam,
        limit: PAGE_LIMIT,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: Boolean(userId),
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => notificationsApi.markAsRead(id),
    onMutate: (id) => {
      inFlightReadIdsRef.current.add(id);
      syncNotificationReadInCache(queryClient, userId, id);
    },
    onError: () => {
      toast.show('error', t('Không thể đánh dấu thông báo đã đọc.'));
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
        toast.show('success', t('Đã đánh dấu {count} thông báo là đã đọc.', { count: res.updated }));
      }
    },
    onError: () => {
      toast.show('error', t('Không thể đánh dấu tất cả là đã đọc.'));
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: NOTIFICATION_QUERY_KEYS.unreadCount(userId) }),
        queryClient.invalidateQueries({ queryKey: NOTIFICATION_QUERY_KEYS.preview(userId) }),
        queryClient.invalidateQueries({ queryKey: NOTIFICATION_QUERY_KEYS.lists(userId) }),
      ]);
    },
  });

  const items = useMemo(
    () => dedupeNotificationsById(listQuery.data?.pages.flatMap((page) => page.items) ?? []),
    [listQuery.data],
  );
  const groupedItems = useMemo(() => groupNotificationsByTime(items), [items]);

  const unreadCount = unreadQuery.data?.count ?? 0;

  useEffect(() => {
    if (
      filter === 'unread' &&
      items.length === 0 &&
      listQuery.hasNextPage &&
      !listQuery.isLoading &&
      !listQuery.isFetchingNextPage &&
      !listQuery.isFetchNextPageError
    ) {
      void listQuery.fetchNextPage();
    }
  }, [
    filter,
    items.length,
    listQuery.hasNextPage,
    listQuery.isLoading,
    listQuery.isFetchingNextPage,
    listQuery.isFetchNextPageError,
    listQuery.fetchNextPage,
  ]);

  async function handleRefresh() {
    await Promise.all([unreadQuery.refetch(), listQuery.refetch()]);
  }

  async function handleOpenNotification(item: NotificationItem) {
    const target = resolveNotificationTarget(item, user);
    if (!item.read && !inFlightReadIdsRef.current.has(item.id)) {
      try {
        await markReadMutation.mutateAsync(item.id);
      } catch {
        // Đã xử lý trong onError.
      }
    }
    if (target?.shouldRefreshMe) {
      await refreshMe();
    }
    if (target) {
      const keys = getNotificationInvalidationKeys(target.to);
      for (const queryKey of keys) {
        void queryClient.invalidateQueries({ queryKey });
      }
      navigate(target.to);
    }
  }

  function handleMarkReadOnly(id: string) {
    if (inFlightReadIdsRef.current.has(id)) return;
    markReadMutation.mutate(id);
  }

  const tabs = [
    { id: 'all' as NotificationFilter, label: t('Tất cả') },
    {
      id: 'unread' as NotificationFilter,
      label: unreadCount > 0 ? t('Chưa đọc {count}', { count: unreadCount }) : t('Chưa đọc'),
    },
  ];

  return (
    <div className="np-page">
      <header className="np-head">
        <h1 className="np-title">{t('Thông báo')}</h1>
        <div className="np-head-actions">
          <button
            type="button"
            className="np-icon-btn"
            aria-label={t('Làm mới')}
            title={t('Làm mới')}
            disabled={listQuery.isFetching || unreadQuery.isFetching}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw size={20} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="np-icon-btn"
            aria-label={t('Đánh dấu tất cả đã đọc')}
            title={t('Đánh dấu tất cả đã đọc')}
            disabled={unreadCount === 0 || markAllMutation.isPending}
            onClick={() => markAllMutation.mutate()}
          >
            <CheckCheck size={20} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="np-tabs">
        <Tabs<NotificationFilter>
          idPrefix="notifications"
          label={t('Lọc thông báo')}
          tabs={tabs}
          value={filter}
          onChange={setFilter}
        />
      </div>

      <div {...tabPanelProps('notifications', filter)}>
        {listQuery.isLoading ||
        (items.length === 0 &&
          (listQuery.isFetchingNextPage ||
            (listQuery.hasNextPage && !listQuery.isFetchNextPageError))) ? (
          <div
            className="np-skeleton-list"
            aria-busy="true"
            aria-label={t('Đang tải thông báo')}
          >
            {[0, 1, 2, 3, 4].map((idx) => (
              <div key={idx} className="np-skeleton-row" aria-hidden="true">
                <span className="np-skeleton-circle" />
                <div className="np-skeleton-lines">
                  <span className="np-skeleton-bar np-skeleton-bar--long" />
                  <span className="np-skeleton-bar np-skeleton-bar--short" />
                </div>
              </div>
            ))}
          </div>
        ) : (listQuery.isError || (listQuery.hasNextPage && listQuery.isFetchNextPageError)) &&
          items.length === 0 ? (
          <div className="np-error-card" role="alert">
            <h2 className="np-error-title">{t('Không thể tải thông báo')}</h2>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                void (listQuery.hasNextPage ? listQuery.fetchNextPage() : listQuery.refetch())
              }
            >
              {t('Thử lại')}
            </Button>
          </div>
        ) : items.length === 0 ? (
          filter === 'unread' ? (
            <FeedEmptyState
              title={t('Bạn đã đọc hết mọi thông báo')}
              actionLabel={t('Xem tất cả thông báo')}
              onAction={() => setFilter('all')}
            />
          ) : (
            <FeedEmptyState
              title={t('Chưa có thông báo nào')}
              actionLabel={user?.profileId ? t('Về bảng tin') : undefined}
              actionTo={user?.profileId ? '/' : undefined}
            />
          )
        ) : (
          <div className="np-groups">
            {groupedItems.map((group) => (
              <section
                key={group.key}
                className="np-group"
                aria-labelledby={`notif-group-${group.key}`}
              >
                <h2 id={`notif-group-${group.key}`} className="np-group-title">
                  {t(group.label)}
                </h2>
                <ul className="np-list">
                  {group.items.map((item) => {
                    const meta = getNotificationCategory(item.type);
                    return (
                      <li
                        key={item.id}
                        className={`np-item${item.read ? '' : ' np-item--unread'}`}
                      >
                        <button
                          type="button"
                          className="np-item-main"
                          onClick={() => void handleOpenNotification(item)}
                        >
                          <span className="np-item-icon">
                            <NotificationCategoryIcon
                              category={meta.category}
                              type={item.type}
                              size={18}
                            />
                          </span>
                          <span className="np-item-body">
                            <span className="np-item-content">{item.content}</span>
                            <time
                              className="np-item-time"
                              dateTime={item.createdAt}
                              title={formatFullDateTime(lang, item.createdAt)}
                            >
                              {formatRelativeSentence(t, lang, item.createdAt)}
                            </time>
                          </span>
                          {!item.read && (
                            <span className="np-item-dot">
                              <span className="visually-hidden">{t('Chưa đọc')}</span>
                            </span>
                          )}
                        </button>

                        {!item.read && (
                          <button
                            type="button"
                            className="np-item-mark"
                            aria-label={t('Đánh dấu đã đọc')}
                            title={t('Đánh dấu đã đọc')}
                            onClick={() => handleMarkReadOnly(item.id)}
                          >
                            <Check size={18} aria-hidden="true" />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}

            {listQuery.hasNextPage && (
              <div className="np-load-more">
                <Button
                  variant="secondary"
                  disabled={listQuery.isFetchingNextPage}
                  onClick={() => void listQuery.fetchNextPage()}
                >
                  {listQuery.isFetchingNextPage ? (
                    <>
                      <Spinner size="sm" />
                      <span>{t('Đang tải thêm…')}</span>
                    </>
                  ) : (
                    <span>{t('Xem thêm thông báo')}</span>
                  )}
                </Button>
                {listQuery.isFetchNextPageError && (
                  <span className="np-load-more-err" role="alert">
                    {t('Không tải thêm được thông báo. Vui lòng thử lại.')}
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
