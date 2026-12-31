import { Link } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import { daysBetween } from '../../lib/lunar';
import { daysLeftText, SOON_DAYS, type CalendarItem } from './calendar-model';
import { EventRow, EventRowSkeleton } from './EventRow';

const UPCOMING_COUNT = 7;

export function UpcomingCard({
  items,
  today,
  isLoading,
  limit = UPCOMING_COUNT,
}: {
  items: readonly CalendarItem[];
  today: string;
  isLoading: boolean;
  limit?: number;
}) {
  const t = useT();
  return (
    <section className="cal-card cal-upcoming" aria-labelledby="cal-upcoming-title">
      <h2 id="cal-upcoming-title" className="cal-card-title">
        {t('Sắp tới')}
      </h2>
      {isLoading ? (
        <EventRowSkeleton rows={Math.min(limit, 5)} />
      ) : items.length === 0 ? (
        <p className="cal-empty">{t('Chưa có sự kiện nào trong 12 tháng tới')}</p>
      ) : (
        <ul className="cal-rows">
          {items.slice(0, limit).map((item) => {
            const days = daysBetween(today, item.date);
            return (
              <EventRow
                key={item.key}
                item={item}
                badge={
                  days <= SOON_DAYS ? (
                    <span className="badge badge-danger cal-badge">{daysLeftText(t, days)}</span>
                  ) : undefined
                }
              />
            );
          })}
        </ul>
      )}
      <Link to="/calendar?view=list" className="cal-more-link">
        {t('Xem tất cả')}
      </Link>
    </section>
  );
}
