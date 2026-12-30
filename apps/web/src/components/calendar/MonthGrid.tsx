import { X } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import { usePopover } from '../../lib/use-popover';
import { useMinWidth } from '../tree/use-min-width';
import {
  formatFullDate,
  itemTitle,
  lunarDayText,
  monthTitle,
  toneLabel,
  weekdayLabels,
  type CalendarItem,
  type DayCell,
  type MonthGridModel,
} from './calendar-model';
import { EventRow, useEventLink } from './EventRow';

const MAX_TAGS = 2;

export function MonthGrid({
  grid,
  items,
  isUpdating,
}: {
  grid: MonthGridModel;
  items: readonly CalendarItem[];
  isUpdating: boolean;
}) {
  const t = useT();
  const isWide = useMinWidth(640);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const [pickedDate, setPickedDate] = useState<string | null>(null);

  const itemsByDate = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    for (const item of items) map.set(item.date, [...(map.get(item.date) ?? []), item]);
    return map;
  }, [items]);

  const cells = grid.weeks.flat();
  const selected =
    cells.find((cell) => cell.date === pickedDate) ??
    cells.find((cell) => cell.isToday && cell.inMonth) ??
    cells.find((cell) => cell.inMonth && itemsByDate.has(cell.date)) ??
    cells.find((cell) => cell.inMonth)!;
  const selectedItems = itemsByDate.get(selected.date) ?? [];

  const handleCompactKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const row = Math.floor(index / 7);
    let nextIndex = index;
    if (event.key === 'ArrowLeft') nextIndex = Math.max(0, index - 1);
    else if (event.key === 'ArrowRight') nextIndex = Math.min(cells.length - 1, index + 1);
    else if (event.key === 'ArrowUp') nextIndex = index - 7 >= 0 ? index - 7 : index;
    else if (event.key === 'ArrowDown') nextIndex = index + 7 < cells.length ? index + 7 : index;
    else if (event.key === 'Home') nextIndex = row * 7;
    else if (event.key === 'End') nextIndex = row * 7 + 6;
    else return;

    event.preventDefault();
    if (nextIndex === index) return;
    const nextDate = cells[nextIndex].date;
    setPickedDate(nextDate);
    tableRef.current
      ?.querySelector<HTMLButtonElement>(`button[data-day-date="${nextDate}"]`)
      ?.focus();
  };

  return (
    <div className={`cal-month${isUpdating ? ' is-updating' : ''}`} aria-busy={isUpdating}>
      <table ref={tableRef} className="cal-table">
        <caption className="visually-hidden">{monthTitle(t, grid.month)}</caption>
        <thead>
          <tr>
            {weekdayLabels(t).map(({ full, short }) => (
              <th key={full} scope="col">
                <span className="cal-wd-full">{full}</span>
                <span className="cal-wd-short" aria-hidden="true">
                  {short}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.weeks.map((week, row) => (
            <tr key={week[0].date}>
              {week.map((cell, column) => {
                const dayItems = itemsByDate.get(cell.date) ?? [];
                const className = [
                  'cal-day',
                  cell.inMonth ? '' : 'is-outside',
                  cell.isToday ? 'is-today' : '',
                ]
                  .filter(Boolean)
                  .join(' ');
                return (
                  <td
                    key={cell.date}
                    className={className}
                    aria-current={cell.isToday ? 'date' : undefined}
                  >
                    {isWide ? (
                      <WideDay
                        cell={cell}
                        items={dayItems}
                        alignEnd={column > 3}
                        openUp={row >= grid.weeks.length - 2}
                      />
                    ) : (
                      <CompactDay
                        cell={cell}
                        items={dayItems}
                        isSelected={cell.date === selected.date}
                        onSelect={() => setPickedDate(cell.date)}
                        onKeyDown={(event) => handleCompactKeyDown(event, row * 7 + column)}
                      />
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      {!isWide && (
        <section className="cal-card cal-day-list" aria-live="polite">
          <h2 className="cal-card-title">{formatFullDate(t, selected.date)}</h2>
          {selectedItems.length > 0 ? (
            <ul className="cal-rows">
              {selectedItems.map((item) => (
                <EventRow key={item.key} item={item} />
              ))}
            </ul>
          ) : (
            <p className="cal-empty">{t('Không có sự kiện')}</p>
          )}
        </section>
      )}
    </div>
  );
}

function DayNumbers({ cell }: { cell: DayCell }) {
  const t = useT();
  return (
    <span className="cal-day-numbers">
      <span className="visually-hidden">
        {`${formatFullDate(t, cell.date)}, ${lunarDayText(t, cell.lunar)}`}
      </span>
      <span className="cal-day-solar" aria-hidden="true">
        {cell.day}
      </span>
      <span className="cal-day-lunar" aria-hidden="true">
        {cell.lunarLabel}
      </span>
    </span>
  );
}

function EventTag({ item }: { item: CalendarItem }) {
  const t = useT();
  const linkOf = useEventLink();
  const title = itemTitle(t, item);
  return (
    <Link {...linkOf(item)} className={`cal-tag cal-tone-${item.tone}`} title={title}>
      {title}
    </Link>
  );
}

function WideDay({
  cell,
  items,
  alignEnd,
  openUp,
}: {
  cell: DayCell;
  items: CalendarItem[];
  alignEnd: boolean;
  openUp: boolean;
}) {
  const t = useT();
  const { open, close, toggle, popoverId, wrapRef, triggerRef } = usePopover();
  const events = items.filter((item) => item.event);
  const extra = events.length - MAX_TAGS;

  return (
    <div className="cal-day-body" ref={wrapRef}>
      <DayNumbers cell={cell} />
      {cell.isToday && <span className="cal-day-note">{t('Hôm nay')}</span>}
      {cell.isTet && <span className="cal-day-note">{t('Mùng 1 Tết')}</span>}
      {events.slice(0, MAX_TAGS).map((item) => (
        <EventTag key={item.key} item={item} />
      ))}
      {extra > 0 && (
        <button
          ref={triggerRef}
          type="button"
          className="cal-day-more"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? popoverId : undefined}
          onClick={toggle}
        >
          {t('+{count} nữa', { count: extra })}
        </button>
      )}
      {open && (
        <div
          id={popoverId}
          role="dialog"
          aria-label={formatFullDate(t, cell.date)}
          className={`cal-pop${alignEnd ? ' cal-pop--end' : ''}${openUp ? ' cal-pop--up' : ''}`}
        >
          <div className="cal-pop-head">
            <span className="cal-pop-title">{formatFullDate(t, cell.date)}</span>
            <button
              type="button"
              className="cal-icon-btn"
              aria-label={t('Đóng')}
              onClick={() => close(true)}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          {events.map((item) => (
            <EventTag key={item.key} item={item} />
          ))}
        </div>
      )}
    </div>
  );
}

function CompactDay({
  cell,
  items,
  isSelected,
  onSelect,
  onKeyDown,
}: {
  cell: DayCell;
  items: CalendarItem[];
  isSelected: boolean;
  onSelect: () => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
}) {
  const t = useT();
  const events = items.filter((item) => item.event);
  const label = [
    formatFullDate(t, cell.date),
    lunarDayText(t, cell.lunar),
    cell.isTet ? t('Mùng 1 Tết') : null,
    events.length > 0 ? t('{count} sự kiện', { count: events.length }) : null,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <button
      type="button"
      className="cal-day-btn"
      tabIndex={isSelected ? 0 : -1}
      data-day-date={cell.date}
      aria-pressed={isSelected}
      aria-label={label}
      onClick={onSelect}
      onKeyDown={onKeyDown}
    >
      <span className="cal-day-solar">{cell.day}</span>
      <span className="cal-day-lunar">{cell.lunarLabel}</span>
      <span className="cal-day-dots">
        {items.slice(0, 3).map((item) => (
          <span
            key={item.key}
            className={`cal-mini-dot cal-tone-${item.tone}`}
            title={toneLabel(t, item.tone)}
          />
        ))}
      </span>
    </button>
  );
}
