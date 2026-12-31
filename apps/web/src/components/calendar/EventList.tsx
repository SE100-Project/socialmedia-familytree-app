import { useInfiniteQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useMemo } from 'react';
import { EVENT_QUERY_KEYS, eventsApi, type EventFilters } from '../../lib/events-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { addDays } from '../../lib/lunar';
import { Button } from '../ui';
import {
  groupByMonth,
  MAX_MONTH,
  monthTitle,
  tetInRange,
  toCalendarItems,
  toneLabel,
  YEAR_DAYS,
  type CalendarItem,
} from './calendar-model';
import { EventRow, EventRowSkeleton } from './EventRow';

const TONE_BADGE = {
  LICH_GIO: 'badge-danger',
  SU_KIEN_THUONG: 'badge-info',
  TET: 'badge-warning',
} as const;

export function EventList({ today, filters }: { today: string; filters: EventFilters }) {
  const t = useT();
  const query = useInfiniteQuery({
    queryKey: EVENT_QUERY_KEYS.list(today, filters),
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) => {
      const from = addDays(today, pageParam * YEAR_DAYS);
      const to = addDays(from, YEAR_DAYS - 1);
      return { from, to, events: await eventsApi.listEvents({ from, to, ...filters }, signal) };
    },
    getNextPageParam: (last, pages) =>
      last.to.slice(0, 7) >= MAX_MONTH ? undefined : pages.length,
    staleTime: 60_000,
  });

  const pages = query.data?.pages;
  const groups = useMemo(() => {
    const showTet = !filters.kind && !filters.scope;
    return groupByMonth(
      (pages ?? []).flatMap(({ from, to, events }) =>
        toCalendarItems(events, showTet ? tetInRange(from, to) : []),
      ),
    );
  }, [pages, filters.kind, filters.scope]);

  if (query.isLoading) {
    return (
      <section className="cal-card" aria-busy="true">
        <EventRowSkeleton rows={6} />
      </section>
    );
  }
  if (!pages) {
    return (
      <CalendarError
        message={translateServerMessage(t, (query.error as Error | null)?.message ?? '')}
        onRetry={() => void query.refetch()}
      />
    );
  }

  return (
    <div className="cal-list">
      {groups.length === 0 && (
        <section className="cal-card">
          <p className="cal-empty">{t('Chưa có sự kiện nào trong 12 tháng tới')}</p>
        </section>
      )}
      {groups.map(({ month, items }) => (
        <section key={month} className="cal-card" aria-labelledby={`cal-month-${month}`}>
          <h2 id={`cal-month-${month}`} className="cal-card-title">
            {monthTitle(t, month)}
          </h2>
          <ul className="cal-rows">
            {items.map((item) => (
              <EventRow key={item.key} item={item} badge={<ToneBadge item={item} />} />
            ))}
          </ul>
        </section>
      ))}
      {(query.hasNextPage || query.isFetchNextPageError) && (
        <div className="cal-list-more">
          {query.isFetchNextPageError && (
            <p className="cal-inline-error" role="alert">
              {t('Không tải được sự kiện')}
            </p>
          )}
          {query.hasNextPage && (
            <Button
              variant="secondary"
              isLoading={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              {t('Xem 12 tháng tiếp theo')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function ToneBadge({ item }: { item: CalendarItem }) {
  const t = useT();
  return item.event?.cancelled ? (
    <span className="badge badge-muted cal-badge">{t('Đã hủy')}</span>
  ) : (
    <span className={`badge ${TONE_BADGE[item.tone]} cal-badge`}>{toneLabel(t, item.tone)}</span>
  );
}

export function CalendarError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const t = useT();
  return (
    <section className="cal-card cal-error" role="alert">
      <h2 className="cal-card-title">{t('Không tải được sự kiện')}</h2>
      {message && <p className="cal-empty">{message}</p>}
      <Button variant="secondary" onClick={onRetry}>
        <RefreshCw size={16} aria-hidden="true" />
        <span>{t('Thử lại')}</span>
      </Button>
    </section>
  );
}
