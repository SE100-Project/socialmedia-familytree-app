import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import { formatDmy, itemSubtitle, itemTitle, type CalendarItem } from './calendar-model';
import { EventDateTile } from './EventDateTile';

/** Đường dẫn tới đúng kỳ đang xem; `state.from` để trang chi tiết quay lại đúng dạng xem. */
export function useEventLink() {
  const { pathname, search } = useLocation();
  return (item: CalendarItem) => ({
    to: `/calendar/events/${encodeURIComponent(item.event!.id)}?date=${item.date}`,
    state: { from: `${pathname}${search}` },
  });
}

export function EventRow({ item, badge }: { item: CalendarItem; badge?: ReactNode }) {
  const t = useT();
  const linkOf = useEventLink();
  const cancelled = item.event?.cancelled ?? false;
  const content = (
    <>
      <EventDateTile date={item.date} />
      <span className="cal-row-copy">
        <span className={`cal-row-title${cancelled ? ' is-cancelled' : ''}`}>
          {itemTitle(t, item)}
        </span>
        <span className="visually-hidden">{formatDmy(item.date)}</span>
        <span className="cal-row-sub">{itemSubtitle(t, item)}</span>
      </span>
      {badge}
    </>
  );

  return (
    <li className="cal-row">
      {item.event ? (
        <Link {...linkOf(item)} className="cal-row-body cal-row-body--link">
          {content}
        </Link>
      ) : (
        <div className="cal-row-body">{content}</div>
      )}
    </li>
  );
}

export function EventRowSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="cal-row">
          <div className="cal-row-body">
            <span className="cal-skel cal-skel--tile" />
            <span className="cal-row-copy">
              <span className="cal-skel cal-skel--title" />
              <span className="cal-skel cal-skel--sub" />
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
