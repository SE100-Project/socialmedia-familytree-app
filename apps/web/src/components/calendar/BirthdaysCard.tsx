import { useQuery } from '@tanstack/react-query';
import { Cake } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { EVENT_QUERY_KEYS, eventsApi } from '../../lib/events-api';
import { useT } from '../../lib/i18n';
import { EventRowSkeleton } from './EventRow';

export function BirthdaysCard({ today }: { today: string }) {
  const t = useT();
  const defaultYear = Number(today.slice(0, 4));
  const defaultMonth = Number(today.slice(5, 7));
  const [month, setMonth] = useState(defaultMonth);

  const query = useQuery({
    queryKey: EVENT_QUERY_KEYS.birthdays(month, defaultYear),
    queryFn: ({ signal }) => eventsApi.listBirthdays({ month, year: defaultYear }, signal),
    staleTime: 60_000,
  });

  const items = query.data?.items ?? [];

  return (
    <section className="cal-card cal-upcoming" aria-labelledby="cal-birthdays-title">
      <div className="cal-row-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
        <h2 id="cal-birthdays-title" className="cal-card-title" style={{ display: 'flex', alignItems: 'center', gap: '6px', margin: 0 }}>
          <Cake size={16} aria-hidden="true" />
          <span>{t('Sinh nhật trong tháng')}</span>
        </h2>
        <select
          className="select-input"
          aria-label={t('Chọn tháng xem sinh nhật')}
          value={month}
          onChange={(e) => setMonth(Number(e.target.value))}
          style={{ width: 'auto', minWidth: '108px', padding: '4px 8px' }}
        >
          {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
            <option key={m} value={m}>
              {t('Tháng {month}', { month: m })}
            </option>
          ))}
        </select>
      </div>

      {query.isLoading ? (
        <EventRowSkeleton rows={3} />
      ) : query.isError ? (
        <p className="cal-empty">{t('Không tải được danh sách sinh nhật.')}</p>
      ) : items.length === 0 ? (
        <p className="cal-empty">
          {t('Không có sinh nhật nào trong tháng {month}.', { month })}
        </p>
      ) : (
        <ul className="cal-rows">
          {items.map((item) => {
            const dayStr = item.occurrenceDate.slice(8, 10);
            const monthStr = item.occurrenceDate.slice(5, 7);
            return (
              <li key={item.profileId} className="cal-row">
                <Link
                  to={`/profile/${encodeURIComponent(item.profileId)}`}
                  className="cal-row-link"
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', textDecoration: 'none', color: 'inherit', width: '100%' }}
                >
                  <div>
                    <div className="cal-row-title">{item.fullName}</div>
                    <div className="cal-row-sub">
                      {t('Sinh nhật')} ·{' '}
                      {item.ageTurning === 0
                        ? t('Dưới 1 tuổi')
                        : t('{age} tuổi', { age: item.ageTurning })}
                      {item.branchName ? ` · ${item.branchName}` : ''}
                      {item.leapDayAdjusted ? ` · ${t('Sinh 29/02')}` : ''}
                    </div>
                  </div>
                  <span className="cal-row-date">
                    {dayStr}/{monthStr}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
