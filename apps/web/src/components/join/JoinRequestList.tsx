import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { CloudOff, RefreshCw } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { fetchAllBranches, genealogyApi, type RequestStatus } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { formatDateDMY } from '../../lib/i18n/relative-time';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { FeedEmptyState } from '../feed/FeedStates';
import { Avatar, Button, StatusBadge, Tabs, tabPanelProps } from '../ui';
import {
  branchLabel,
  buildJoinHref,
  formatStructuredRelation,
  JOIN_STATUS_META,
  JOIN_STATUSES,
  requesterName,
} from './join-model';

export function JoinRequestList({
  status,
  onStatusChange,
}: {
  status: RequestStatus;
  onStatusChange: (status: RequestStatus) => void;
}) {
  const t = useT();
  const requestsQuery = useInfiniteQuery({
    queryKey: ['join-requests', status],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      genealogyApi.listJoinRequests({ status, limit: 20, cursor: pageParam }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    refetchOnMount: 'always',
  });
  const branchesQuery = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: () => fetchAllBranches(),
  });
  const branchNameById = useMemo(
    () => new Map((branchesQuery.data ?? []).map((branch) => [branch.id, branch.name])),
    [branchesQuery.data],
  );
  const items = useMemo(
    () => [
      ...new Map(
        (requestsQuery.data?.pages ?? [])
          .flatMap((page) => page.items)
          .map((request) => [request.id, request]),
      ).values(),
    ],
    [requestsQuery.data],
  );

  return (
    <div className="rq-page">
      <header className="rq-page-head">
        <h1 className="rq-title">{t('Đơn gia nhập')}</h1>
      </header>
      <div className="rq-tabs-wrap">
        <div className="rq-tabs-scroll">
          <Tabs<RequestStatus>
            idPrefix="join-status"
            label={t('Lọc đơn theo trạng thái')}
            value={status}
            onChange={onStatusChange}
            tabs={JOIN_STATUSES.map((id) => ({ id, label: t(JOIN_STATUS_META[id].label) }))}
          />
        </div>
      </div>

      <div {...tabPanelProps('join-status', status)}>
        {requestsQuery.isLoading ? (
          <div className="rq-card" aria-busy="true">
            <span className="visually-hidden">{t('Đang tải đơn gia nhập')}</span>
            {[0, 1, 2, 3, 4].map((index) => (
              <div key={index} className="rq-skeleton-row" aria-hidden="true">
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
        ) : requestsQuery.isError && items.length === 0 ? (
          <div role="alert" className="rq-error-card">
            <span className="rq-error-icon" aria-hidden="true">
              <CloudOff size={36} />
            </span>
            <h2 className="rq-error-title">{t('Chưa tải được đơn gia nhập')}</h2>
            <p className="rq-error-desc">
              {translateServerMessage(t, requestsQuery.error.message)}
            </p>
            <Button type="button" onClick={() => void requestsQuery.refetch()}>
              <RefreshCw size={18} aria-hidden="true" />
              {t('Thử lại')}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <FeedEmptyState
            title={
              status === 'PENDING' ? t('Không có đơn nào đang chờ') : t('Không có đơn phù hợp')
            }
          />
        ) : (
          <div className="rq-card">
            <div className="rq-table-head" aria-hidden="true">
              <span>{t('Người xin gia nhập')}</span>
              <span>{t('Ngày gửi')}</span>
              <span>{t('Trạng thái')}</span>
            </div>
            <ul className="rq-list-rows jr-rows">
              {items.map((request) => (
                <li key={request.id}>
                  <Link to={buildJoinHref(status, request.id)} className="rq-row">
                    <span className="rq-row-main">
                      <Avatar name={requesterName(request)} size={40} decorative />
                      <span className="rq-row-text">
                        <span className="rq-row-title">{requesterName(request)}</span>
                        <span className="rq-row-sub">
                          {`${formatStructuredRelation(t, request)}, ${branchLabel(
                            t,
                            branchNameById,
                            request.targetScope.branchId,
                          )}`}
                        </span>
                      </span>
                    </span>
                    <time className="rq-row-date" dateTime={request.createdAt}>
                      {formatDateDMY(request.createdAt)}
                    </time>
                    <span className="rq-row-status">
                      <StatusBadge status={request.status} {...JOIN_STATUS_META[request.status]} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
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
