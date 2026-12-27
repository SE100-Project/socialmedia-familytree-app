import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { Bell, Check, CheckCheck, ChevronRight, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NotificationCategoryIcon } from '../components/notifications/NotificationBell';
import { Button, Spinner, Tabs, tabPanelProps, useToast } from '../components/ui';
import { useMe } from '../lib/me';
import {
  dedupeNotificationsById,
  formatNotificationDateTime,
  formatNotificationRelativeTime,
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
      toast.show('error', 'Không thể đánh dấu thông báo đã đọc.');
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
        toast.show('success', `Đã đánh dấu ${res.updated} thông báo là đã đọc.`);
      }
    },
    onError: () => {
      toast.show('error', 'Không thể đánh dấu tất cả là đã đọc.');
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
    { id: 'all' as NotificationFilter, label: 'Tất cả' },
    {
      id: 'unread' as NotificationFilter,
      label: unreadCount > 0 ? `Chưa đọc (${unreadCount})` : 'Chưa đọc',
    },
  ];

  return (
    <div className="page-container notif-page">
      <div className="page-header notif-page-header">
        <div>
          <div className="notif-page-title-row">
            <h1 className="page-title">Thông báo</h1>
            {unreadCount > 0 && (
              <span className="badge badge-brand">{unreadCount} chưa đọc</span>
            )}
          </div>
          <p className="page-subtitle">
            Theo dõi cập nhật gia nhập, lời mời, phả hệ, sự kiện và bảng tin dành cho bạn.
          </p>
        </div>

        <div className="notif-page-toolbar">
          <Button
            variant="secondary"
            size="sm"
            disabled={listQuery.isFetching || unreadQuery.isFetching}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw size={15} aria-hidden="true" />
            <span>Làm mới</span>
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={unreadCount === 0 || markAllMutation.isPending}
            onClick={() => markAllMutation.mutate()}
          >
            <CheckCheck size={15} aria-hidden="true" />
            <span>Đánh dấu tất cả đã đọc</span>
          </Button>
        </div>
      </div>

      <Tabs<NotificationFilter>
        idPrefix="notifications"
        label="Lọc thông báo"
        tabs={tabs}
        value={filter}
        onChange={setFilter}
      />

      <div {...tabPanelProps('notifications', filter)} className="notif-page-panel">
        {listQuery.isLoading ||
        (items.length === 0 &&
          (listQuery.isFetchingNextPage ||
            (listQuery.hasNextPage && !listQuery.isFetchNextPageError))) ? (
          <div
            className="notif-skeleton-list notif-skeleton-list--page"
            aria-busy="true"
            aria-label="Đang tải danh sách thông báo"
          >
            {[0, 1, 2, 3, 4].map((idx) => (
              <div key={idx} className="notif-skeleton-card">
                <span className="notif-skeleton-circle" aria-hidden="true" />
                <div className="notif-skeleton-lines" aria-hidden="true">
                  <span className="notif-skeleton-line notif-skeleton-line--long" />
                  <span className="notif-skeleton-line notif-skeleton-line--short" />
                </div>
              </div>
            ))}
          </div>
        ) : (listQuery.isError || (listQuery.hasNextPage && listQuery.isFetchNextPageError)) &&
          items.length === 0 ? (
          <div className="card notif-page-state">
            <p className="notif-page-state-title">Không thể tải thông báo</p>
            <p className="muted-text">Vui lòng kiểm tra kết nối và thử lại.</p>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                void (listQuery.hasNextPage ? listQuery.fetchNextPage() : listQuery.refetch())
              }
            >
              Thử lại
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className="card notif-page-state">
            <Bell size={28} aria-hidden="true" className="muted-text" />
            <p className="notif-page-state-title">
              {filter === 'unread'
                ? 'Bạn đã đọc hết mọi thông báo'
                : 'Chưa có thông báo nào'}
            </p>
            <p className="muted-text">
              {filter === 'unread'
                ? 'Các thông báo mới sẽ xuất hiện tại đây khi có hoạt động liên quan đến bạn.'
                : 'Khi có yêu cầu gia nhập, lời mời, đề nghị phả hệ hoặc nhắc sự kiện, bạn sẽ thấy ngay tại đây.'}
            </p>
            {filter === 'unread' ? (
              <Button variant="secondary" size="sm" onClick={() => setFilter('all')}>
                Xem tất cả thông báo
              </Button>
            ) : (
              Boolean(user?.profileId) && (
                <Button variant="secondary" size="sm" onClick={() => navigate('/')}>
                  Về bảng tin
                </Button>
              )
            )}
          </div>
        ) : (
          <div className="stack-md">
            {groupedItems.map((group) => (
              <section
                key={group.key}
                className="notif-group"
                aria-labelledby={`notif-group-${group.key}`}
              >
                <h2 id={`notif-group-${group.key}`} className="notif-group-heading">
                  {group.label}
                </h2>
                <ul className="notif-page-list">
                  {group.items.map((item) => {
                    const meta = getNotificationCategory(item.type);
                    const target = resolveNotificationTarget(item, user);
                    return (
                      <li
                        key={item.id}
                        className={`notif-item${item.read ? '' : ' notif-item--unread'}`}
                      >
                        <button
                          type="button"
                          className="notif-item-main"
                          onClick={() => void handleOpenNotification(item)}
                        >
                          <span
                            className={`notif-item-icon notif-item-icon--${meta.category}`}
                          >
                            <NotificationCategoryIcon
                              category={meta.category}
                              type={item.type}
                              size={18}
                            />
                          </span>
                          <span className="notif-item-body">
                            <span className="notif-item-content">{item.content}</span>
                            <span className="notif-item-meta">
                              <span className="badge badge-muted">{meta.label}</span>
                              <span title={formatNotificationDateTime(item.createdAt)}>
                                {formatNotificationRelativeTime(item.createdAt)}
                              </span>
                              {target && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="notif-item-target-wrap">
                                    <span className="notif-item-target">{target.label}</span>
                                    <ChevronRight
                                      size={14}
                                      aria-hidden="true"
                                      className="notif-item-chevron"
                                    />
                                  </span>
                                </>
                              )}
                            </span>
                          </span>
                          {!item.read && (
                            <span className="notif-item-dot" aria-label="Chưa đọc" />
                          )}
                        </button>

                        {!item.read && (
                          <div className="notif-item-actions">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={(event) => {
                                event.stopPropagation();
                                handleMarkReadOnly(item.id);
                              }}
                            >
                              <Check size={14} aria-hidden="true" />
                              <span>Đánh dấu đã đọc</span>
                            </Button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}

            {listQuery.hasNextPage && (
              <div className="notif-load-more">
                <Button
                  variant="secondary"
                  disabled={listQuery.isFetchingNextPage}
                  onClick={() => void listQuery.fetchNextPage()}
                >
                  {listQuery.isFetchingNextPage ? (
                    <>
                      <Spinner size="sm" />
                      <span>Đang tải thêm…</span>
                    </>
                  ) : (
                    <span>Xem thêm thông báo</span>
                  )}
                </Button>
                {listQuery.isFetchNextPageError && (
                  <span className="notif-load-more-error" role="alert">
                    Không tải thêm được thông báo. Vui lòng thử lại.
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
