import { useT } from '../../lib/i18n';

export function EventDateTile({ date, long }: { date: string | null; long?: boolean }) {
  const t = useT();
  return (
    <span className="cal-tile" aria-hidden="true">
      <span className="cal-tile-day">{date ? date.slice(8) : '–'}</span>
      <span className="cal-tile-month">
        {date
          ? t(long ? 'Tháng {month}' : 'Th {month}', { month: Number(date.slice(5, 7)) })
          : t('Ngày')}
      </span>
    </span>
  );
}
