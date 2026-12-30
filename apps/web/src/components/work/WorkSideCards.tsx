import { useQuery } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { EVENT_QUERY_KEYS, eventsApi } from '../../lib/events-api';
import { fetchAllBranches, genealogyApi } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { addDays } from '../../lib/lunar';
import { tetInRange, toCalendarItems, YEAR_DAYS } from '../calendar/calendar-model';
import { UpcomingCard } from '../calendar/UpcomingCard';
import '../calendar/calendar.css';
import { clanSegments } from './clan-segments';

const RADIUS = 68;
const STROKE = 16;
const SIZE = 2 * RADIUS + STROKE;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const GAP = 4;

function ClanRing() {
  const t = useT();
  const branches = useQuery({ queryKey: ['branches', 'all'], queryFn: () => fetchAllBranches() });
  const stats = useQuery({
    queryKey: ['clan', 'stats'],
    queryFn: () => genealogyApi.getClanStats(),
  });
  if (!branches.data || !stats.data) return null;

  const total = stats.data.aliveCount + stats.data.deceasedCount;
  const segments = clanSegments(t, branches.data, total);
  const withoutHead = branches.data.filter((branch) => !branch.branchHead);
  let start = 0;

  return (
    <>
      {segments.length > 0 && (
        <section className="rq-card wk-ring-card" aria-label={t('Số người theo chi')}>
          <div className="wk-ring">
            <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
              {segments.map((segment) => {
                const length = (segment.count / total) * CIRCUMFERENCE;
                const offset = start;
                start += length;
                return (
                  <circle
                    key={segment.key}
                    className={`wk-seg wk-seg--${segment.color}`}
                    cx={SIZE / 2}
                    cy={SIZE / 2}
                    r={RADIUS}
                    strokeWidth={STROKE}
                    strokeDasharray={`${Math.max(length - (segments.length > 1 ? GAP : 0), 1)} ${CIRCUMFERENCE}`}
                    strokeDashoffset={-offset}
                  />
                );
              })}
            </svg>
            <p className="wk-ring-copy">
              <strong>{total}</strong>
              <span>{t('người trong họ')}</span>
            </p>
          </div>
          <ul className="wk-legend">
            {segments.map((segment) => (
              <li key={segment.key}>
                <span className={`wk-dot wk-dot--${segment.color}`} aria-hidden="true" />
                <span className="wk-legend-name">{segment.name}</span>
                <strong>{segment.count}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}
      {withoutHead.length > 0 && (
        <section className="wk-warning">
          <TriangleAlert size={20} aria-hidden="true" />
          <div>
            <h2 className="wk-warning-title">
              {withoutHead.length === 1
                ? t('{branch} chưa có Trưởng chi', { branch: withoutHead[0].name })
                : t('{count} chi chưa có Trưởng chi', { count: withoutHead.length })}
            </h2>
            <Link to="/branches" className="wk-warning-link">
              {t('Chỉ định')}
            </Link>
          </div>
        </section>
      )}
    </>
  );
}

export function WorkSideCards({ today, isClanHead }: { today: string; isClanHead: boolean }) {
  const range = { from: today, to: addDays(today, YEAR_DAYS - 1) };
  const events = useQuery({
    queryKey: EVENT_QUERY_KEYS.range(range),
    queryFn: ({ signal }) => eventsApi.listEvents(range, signal),
    staleTime: 60_000,
  });
  const items = useMemo(
    () => toCalendarItems(events.data ?? [], tetInRange(range.from, range.to)),
    [events.data, range.from, range.to],
  );
  return (
    <aside className="wk-side">
      {isClanHead && <ClanRing />}
      {!events.isError && (
        <UpcomingCard items={items} today={today} isLoading={events.isLoading} limit={3} />
      )}
    </aside>
  );
}
