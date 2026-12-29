import { useInfiniteQuery } from '@tanstack/react-query';
import { CloudOff, RefreshCw } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import { formatDateDMY } from '../../lib/i18n/relative-time';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import {
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_QUERY_KEYS,
  supportApi,
  type SupportTicketStatus,
  type SupportTicketView,
  type TicketListScope,
} from '../../lib/support-api';
import { FeedEmptyState } from '../feed/FeedStates';
import { Button, StatusBadge } from '../ui';
import { needsTakeover, statusesOf, TICKET_STATUS_META } from './ticket-model';
import './support.css';

export function TicketList({
  scope,
  status,
  ticketHref,
  onStatusChange,
}: {
  scope: TicketListScope;
  status: SupportTicketStatus | '';
  ticketHref: (id: string) => string;
  onStatusChange: (status: SupportTicketStatus | '') => void;
}) {
  const t = useT();
  const query = useInfiniteQuery({
    queryKey: SUPPORT_QUERY_KEYS.list(scope, status),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      supportApi.list({ scope, status: status || undefined, cursor: pageParam, limit: 20 }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    refetchOnMount: 'always',
  });
  const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);

  return (
    <div className="sp-panel">
      <div className="sp-chips" role="group" aria-label={t('Lọc theo tình trạng')}>
        {(['', ...statusesOf(scope)] as const).map((value) => (
          <button
            key={value || 'ALL'}
            type="button"
            className="cal-pill"
            aria-pressed={status === value}
            onClick={() => onStatusChange(value)}
          >
            {value ? t(TICKET_STATUS_META[value].label) : t('Tất cả')}
          </button>
        ))}
      </div>

      {query.isLoading ? (
        <TicketSkeleton />
      ) : query.isError && items.length === 0 ? (
        <div role="alert" className="rq-error-card">
          <span className="rq-error-icon" aria-hidden="true">
            <CloudOff size={36} />
          </span>
          <h2 className="rq-error-title">{t('Chưa tải được phiếu hỗ trợ')}</h2>
          <p className="rq-error-desc">{translateServerMessage(t, query.error.message)}</p>
          <Button type="button" onClick={() => void query.refetch()}>
            <RefreshCw size={18} aria-hidden="true" />
            {t('Thử lại')}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <FeedEmptyState
          title={status ? t('Không có phiếu nào ở tình trạng này') : t('Chưa có phiếu hỗ trợ nào')}
        />
      ) : (
        <section className="rq-card" aria-label={t('Danh sách phiếu')}>
          <div className="sp-table-head" aria-hidden="true">
            <span>{t('Yêu cầu')}</span>
            <span>{t('Ngày gửi')}</span>
            <span>{t('Tình trạng')}</span>
            <span />
          </div>
          <ul className="sp-list">
            {items.map((ticket) => (
              <TicketRow
                key={ticket.id}
                ticket={ticket}
                scope={scope}
                href={ticketHref(ticket.id)}
              />
            ))}
          </ul>
          {query.isFetchNextPageError && (
            <p role="alert" className="alert alert-error">
              {t('Chưa tải thêm được phiếu. Thử lại.')}
            </p>
          )}
          {query.hasNextPage && (
            <div className="rq-load-more">
              <Button
                type="button"
                variant="secondary"
                isLoading={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              >
                {t('Xem thêm')}
              </Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function TicketRow({
  ticket,
  scope,
  href,
}: {
  ticket: SupportTicketView;
  scope: TicketListScope;
  href: string;
}) {
  const t = useT();
  const category = t(SUPPORT_CATEGORY_LABELS[ticket.category]);
  return (
    <li className="sp-row">
      <span className="sp-row-copy">
        <span className="sp-row-title">{ticket.title}</span>
        <span className="sp-row-sub">
          {scope === 'mine' ? category : `${ticket.requesterName}, ${category}`}
        </span>
      </span>
      <time className="sp-row-date" dateTime={ticket.createdAt}>
        {formatDateDMY(ticket.createdAt)}
      </time>
      <span className="sp-row-status">
        {needsTakeover(ticket) ? (
          <StatusBadge status="IN_PROGRESS" label="Cần tiếp quản" tone="warning" />
        ) : (
          <StatusBadge status={ticket.status} {...TICKET_STATUS_META[ticket.status]} />
        )}
      </span>
      <Link
        to={href}
        className="ui-btn ui-btn--secondary ui-btn--sm sp-open"
        aria-label={t('Mở phiếu: {title}', { title: ticket.title })}
      >
        <span className="sp-open-label">{t('Mở')}</span>
      </Link>
    </li>
  );
}

function TicketSkeleton() {
  const t = useT();
  return (
    <div className="rq-card" aria-busy="true">
      <span className="visually-hidden">{t('Đang tải phiếu hỗ trợ')}</span>
      {[0, 1, 2, 3].map((index) => (
        <div key={index} className="rq-skeleton-row" aria-hidden="true">
          <div className="rq-skeleton-lines">
            <span className="rq-skeleton-bar rq-skeleton-bar--title" />
            <span className="rq-skeleton-bar rq-skeleton-bar--sub" />
          </div>
          <span className="rq-skeleton-bar rq-skeleton-bar--date" />
          <span className="rq-skeleton-bar rq-skeleton-bar--badge" />
        </div>
      ))}
    </div>
  );
}
