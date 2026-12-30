import { useInfiniteQuery } from '@tanstack/react-query';
import {
  Check,
  Clock,
  CloudOff,
  MessageSquareText,
  Plus,
  RefreshCw,
  Undo2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { MemberProfile } from '../../../lib/genealogy-api';
import { useT } from '../../../lib/i18n';
import { formatDateDMY } from '../../../lib/i18n/relative-time';
import {
  updateRequestsApi,
  type ProfileUpdateRequestView,
  type UpdateRequestStatus,
} from '../../../lib/update-requests-api';
import { FeedEmptyState } from '../../feed/FeedStates';
import { Button, Tabs, tabPanelProps, type StatusBadgeTone } from '../../ui';
import {
  extractRequestError,
  formatRequestErrorDisplay,
  getRequestTitle,
  getRequestTypeMeta,
  justRepliedToMoreInfo,
  needsMoreInfo,
} from './request-model';
import './requests.css';

export type RequestListTab = 'mine' | 'inbox';
export type RequestStatusFilter = UpdateRequestStatus | '';

export function RequestStatusBadge({
  request,
  tab,
}: {
  request: ProfileUpdateRequestView;
  tab: RequestListTab;
}) {
  const t = useT();

  let labelKey: string;
  let tone: StatusBadgeTone;
  let Icon: LucideIcon;

  if (request.status === 'PENDING') {
    if (needsMoreInfo(request)) {
      labelKey = 'Cần bổ sung';
      tone = 'brand';
      Icon = MessageSquareText;
    } else if (tab === 'inbox' && justRepliedToMoreInfo(request)) {
      labelKey = 'Vừa bổ sung';
      tone = 'brand';
      Icon = MessageSquareText;
    } else {
      labelKey = 'Đang chờ duyệt';
      tone = 'warning';
      Icon = Clock;
    }
  } else if (request.status === 'APPROVED') {
    labelKey = 'Đã duyệt';
    tone = 'success';
    Icon = Check;
  } else if (request.status === 'REJECTED') {
    labelKey = 'Bị từ chối';
    tone = 'danger';
    Icon = X;
  } else if (request.status === 'CANCELLED') {
    labelKey = 'Đã hủy';
    tone = 'muted';
    Icon = Undo2;
  } else {
    labelKey = request.status;
    tone = 'muted';
    Icon = Clock;
  }

  return (
    <span className={`badge badge-${tone} rq-status-badge`}>
      <Icon size={14} aria-hidden="true" />
      <span>{t(labelKey)}</span>
    </span>
  );
}

export interface RequestListProps {
  tab: RequestListTab;
  statusFilter: RequestStatusFilter;
  onStatusFilterChange: (next: RequestStatusFilter) => void;
  onOpenNew: () => void;
  profileById: Map<string, MemberProfile>;
  branchNameById: Map<string, string>;
}

function buildDetailHref(
  tab: RequestListTab,
  statusFilter: RequestStatusFilter,
  requestId: string,
): string {
  const params = new URLSearchParams();
  params.set('tab', tab);
  if (statusFilter) params.set('status', statusFilter);
  params.set('id', requestId);
  return `/update-requests?${params.toString()}`;
}

export function RequestList({
  tab,
  statusFilter,
  onStatusFilterChange,
  onOpenNew,
  profileById,
  branchNameById,
}: RequestListProps) {
  const t = useT();

  const requestsQuery = useInfiniteQuery({
    queryKey: ['profile-update-requests', tab, statusFilter],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      updateRequestsApi.listRequests({
        scope: tab,
        status: statusFilter || undefined,
        cursor: pageParam,
        limit: 30,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    refetchOnMount: 'always',
  });

  const items = useMemo(() => {
    const seen = new Set<string>();
    const list: ProfileUpdateRequestView[] = [];
    for (const page of requestsQuery.data?.pages ?? []) {
      for (const item of page.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          list.push(item);
        }
      }
    }
    return list;
  }, [requestsQuery.data]);

  const statusTabs = useMemo(
    () => [
      { id: '' as const, label: t('Tất cả') },
      { id: 'PENDING' as const, label: t('Đang chờ') },
      { id: 'APPROVED' as const, label: t('Đã duyệt') },
      { id: 'REJECTED' as const, label: t('Bị từ chối') },
      { id: 'CANCELLED' as const, label: t('Đã hủy') },
    ],
    [t],
  );

  const pageTitle = tab === 'inbox' ? t('Duyệt phả hệ') : t('Đề nghị của tôi');

  return (
    <div className="rq-page">
      <header className="rq-page-head">
        <h1 className="rq-title">{pageTitle}</h1>
      </header>

      <div className="rq-toolbar">
        <div className="rq-tabs-wrap">
          <div className="rq-tabs-scroll">
            <Tabs<RequestStatusFilter>
              idPrefix="rq-status"
              label={t('Lọc đề nghị theo trạng thái')}
              tabs={statusTabs}
              value={statusFilter}
              onChange={onStatusFilterChange}
            />
          </div>
        </div>

        <Button type="button" size="lg" className="rq-new-btn" onClick={onOpenNew}>
          <Plus size={18} aria-hidden="true" />
          <span>{t('Gửi đề nghị mới')}</span>
        </Button>
      </div>

      <div {...tabPanelProps('rq-status', statusFilter)}>
        {requestsQuery.isLoading ? (
          <div className="rq-card" aria-busy="true">
            <span className="visually-hidden">{t('Đang tải danh sách đề nghị')}</span>
            {[0, 1, 2, 3, 4].map((idx) => (
              <div key={idx} className="rq-skeleton-row" aria-hidden="true">
                <div className="rq-skeleton-main">
                  <span className="rq-skeleton-box" />
                  <div className="rq-skeleton-lines">
                    <span className="rq-skeleton-bar rq-skeleton-bar--title" />
                    <span className="rq-skeleton-bar rq-skeleton-bar--sub" />
                  </div>
                </div>
                <span className="rq-skeleton-bar rq-skeleton-bar--date" />
                <span className="rq-skeleton-bar rq-skeleton-bar--badge" />
              </div>
            ))}
          </div>
        ) : requestsQuery.isError ? (
          <div role="alert" className="rq-error-card">
            <span className="rq-error-icon" aria-hidden="true">
              <CloudOff size={36} />
            </span>
            <h2 className="rq-error-title">{t('Chưa tải được danh sách đề nghị')}</h2>
            <p className="rq-error-desc">
              {formatRequestErrorDisplay(extractRequestError(requestsQuery.error), t)}
            </p>
            <Button type="button" variant="primary" onClick={() => void requestsQuery.refetch()}>
              <RefreshCw size={18} aria-hidden="true" />
              <span>{t('Thử lại')}</span>
            </Button>
          </div>
        ) : items.length === 0 ? (
          <FeedEmptyState
            title={statusFilter ? t('Không có đề nghị phù hợp') : t('Chưa có đề nghị nào')}
          />
        ) : (
          <div className="rq-card">
            <div className="rq-table-head" aria-hidden="true">
              <span>{t('Đề nghị')}</span>
              <span>{t('Ngày gửi')}</span>
              <span>{t('Trạng thái')}</span>
            </div>

            <div className="rq-list-rows">
              {items.map((req) => {
                const meta = getRequestTypeMeta(req);
                const TypeIcon = meta.icon;
                const title = getRequestTitle(req, profileById, t);
                const branchLabel = req.branchId
                  ? (branchNameById.get(req.branchId) ?? t('Chi khác'))
                  : t('Toàn họ');
                const subtitle =
                  req.status === 'REJECTED' && req.decision?.reason
                    ? req.decision.reason
                    : branchLabel;

                return (
                  <Link
                    key={req.id}
                    to={buildDetailHref(tab, statusFilter, req.id)}
                    className="rq-row"
                  >
                    <div className="rq-row-main">
                      <span className="rq-row-icon" aria-hidden="true">
                        <TypeIcon size={20} />
                      </span>
                      <div className="rq-row-text">
                        <span className="rq-row-title">{title}</span>
                        <span className="rq-row-sub">{subtitle}</span>
                      </div>
                    </div>

                    <time className="rq-row-date" dateTime={req.createdAt}>
                      {formatDateDMY(req.createdAt)}
                    </time>

                    <div className="rq-row-status">
                      <RequestStatusBadge request={req} tab={tab} />
                    </div>
                  </Link>
                );
              })}
            </div>

            {requestsQuery.hasNextPage && (
              <div className="rq-load-more">
                <Button
                  type="button"
                  variant="secondary"
                  isLoading={requestsQuery.isFetchingNextPage}
                  onClick={() => void requestsQuery.fetchNextPage()}
                >
                  {t('Xem thêm')}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
