import type { EventKind, EventView } from '../../lib/events-api';
import type { Translate } from '../../lib/i18n/server-messages';
import {
  addDays,
  canChiYear,
  daysBetween,
  getLunarLeapMonth,
  getLunarMonthLength,
  lunarToSolar,
  parseDateKey,
  solarToLunar,
  toDateKey,
  weekdayIndex,
  type CalendarFallbackRule,
  type LunarDate,
} from '../../lib/lunar';
import { FULL_TURN, polar } from '../tree/ring-geometry';

/** Vòng năm và "Sắp tới": hôm nay và 364 ngày sau. */
export const YEAR_DAYS = 365;
export const MIN_MONTH = '1900-01';
export const MAX_MONTH = '2200-12';
export const SOON_DAYS = 7;

export type CalendarTone = EventKind | 'TET';

export interface CalendarItem {
  /** Khóa duy nhất cho từng kỳ: một sự kiện hằng năm có thể có nhiều kỳ. */
  key: string;
  date: string;
  lunar: LunarDate;
  tone: CalendarTone;
  /** `null` là mốc Tết, tính từ lịch âm chứ không phải sự kiện. */
  event: EventView | null;
}

/** Mùng 1 tháng Giêng của các năm âm rơi vào khoảng ngày. */
export function tetInRange(from: string, to: string): CalendarItem[] {
  const items: CalendarItem[] = [];
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) {
    const date = lunarToSolar(1, 1, year);
    if (!date || date < from || date > to) continue;
    items.push({
      key: `tet:${year}`,
      date,
      lunar: { day: 1, month: 1, year, isLeapMonth: false },
      tone: 'TET',
      event: null,
    });
  }
  return items;
}

export function toCalendarItems(
  events: readonly EventView[],
  tet: readonly CalendarItem[] = [],
): CalendarItem[] {
  const items = events.flatMap((event): CalendarItem[] => {
    const date = event.occurrenceDate ?? event.solarDate;
    if (!date) return [];
    return [
      {
        key: `${event.id}:${date}`,
        date,
        lunar: event.lunarDate ?? solarToLunar(date),
        tone: event.kind,
        event,
      },
    ];
  });
  return [...items, ...tet].sort(
    (a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key),
  );
}

// ───────── Chữ ─────────

const WEEKDAYS = [
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
  'Chủ nhật',
] as const;
const WEEKDAYS_SHORT = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;

export const weekdayLabels = (t: Translate) =>
  WEEKDAYS.map((name, index) => ({ full: t(name), short: t(WEEKDAYS_SHORT[index]) }));

export function formatDmy(dateKey: string): string {
  const [year, month, day] = dateKey.split('-');
  return `${day}/${month}/${year}`;
}

export function formatDm(dateKey: string): string {
  const parts = parseDateKey(dateKey)!;
  return `${parts.day}/${parts.month}`;
}

/** "Thứ Tư, 30/12/2026". */
export function formatFullDate(t: Translate, dateKey: string): string {
  return `${t(WEEKDAYS[weekdayIndex(dateKey)])}, ${formatDmy(dateKey)}`;
}

export function monthTitle(t: Translate, monthKey: string): string {
  const [year, month] = monthKey.split('-').map(Number);
  return t('Tháng {month}, {year}', { month, year });
}

/** Tên tháng âm theo ngôn ngữ: "Giêng", "11", "Chạp", "6 nhuận". */
export function lunarMonthText(t: Translate, month: number, isLeapMonth: boolean): string {
  const name = month === 1 ? t('Giêng') : month === 12 ? t('Chạp') : String(month);
  return isLeapMonth ? t('{month} nhuận', { month: name }) : name;
}

/** "22 tháng 11 âm"; mùng 1 đến mùng 10 đọc là "mùng". */
export function lunarDayText(t: Translate, lunar: LunarDate): string {
  const params = { day: lunar.day, month: lunarMonthText(t, lunar.month, lunar.isLeapMonth) };
  return lunar.day <= 10
    ? t('Mùng {day} tháng {month} âm', params)
    : t('{day} tháng {month} âm', params);
}

/** "Ngày 22 tháng 11 năm Bính Ngọ". */
export function lunarFullText(t: Translate, lunar: LunarDate): string {
  const params = {
    day: lunar.day,
    month: lunarMonthText(t, lunar.month, lunar.isLeapMonth),
    year: canChiYear(lunar.year),
  };
  return lunar.day <= 10
    ? t('Mùng {day} tháng {month} năm {year}', params)
    : t('Ngày {day} tháng {month} năm {year}', params);
}

export function eventTitle(t: Translate, event: Pick<EventView, 'title'>): string {
  // Máy chủ trả câu cố định này cho ngày giỗ của hồ sơ đã gỡ.
  return event.title === 'Ngày giỗ (Khuyết danh)' ? t(event.title) : event.title;
}

export function itemTitle(t: Translate, item: CalendarItem): string {
  return item.event
    ? eventTitle(t, item.event)
    : t('Tết {year}', { year: canChiYear(item.lunar.year) });
}

/** "22 tháng 11 âm, tại Nhà thờ họ". */
export function eventSubtitle(t: Translate, lunar: LunarDate, location: string | null): string {
  const day = lunarDayText(t, lunar);
  const place = location?.trim();
  return place ? t('{day}, tại {place}', { day, place }) : day;
}

export function itemSubtitle(t: Translate, item: CalendarItem): string {
  return item.event ? eventSubtitle(t, item.lunar, item.event.location) : t('Mùng 1 tháng Giêng');
}

export function toneLabel(t: Translate, tone: CalendarTone): string {
  if (tone === 'TET') return t('Tết');
  return tone === 'LICH_GIO' ? t('Ngày giỗ') : t('Sự kiện họ');
}

/** "Hôm nay", "Ngày mai", "7 ngày". */
export function daysLeftText(t: Translate, days: number): string {
  if (days <= 0) return t('Hôm nay');
  return days === 1 ? t('Ngày mai') : t('{count} ngày', { count: days });
}

export function fallbackText(t: Translate, rule: CalendarFallbackRule): string {
  switch (rule) {
    case 'SOLAR_FEB29_TO_FEB28':
      return t('Năm nay tháng 2 chỉ có 28 ngày.');
    case 'LUNAR_DAY30_TO_DAY29':
      return t('Năm nay tháng này chỉ có 29 ngày nên lấy ngày 29.');
    case 'LUNAR_LEAP_MONTH_TO_REGULAR':
      return t('Năm nay không nhuận tháng này nên lấy tháng thường.');
  }
}

// ───────── Lưới tháng ─────────

export interface DayCell {
  date: string;
  day: number;
  inMonth: boolean;
  isToday: boolean;
  isTet: boolean;
  lunar: LunarDate;
  /** Ngày âm trong ô: mùng 1 và ô đầu tiên ghi kèm tháng ("1/11"), tháng nhuận thêm "n". */
  lunarLabel: string;
}

export interface MonthGridModel {
  month: string;
  from: string;
  to: string;
  weeks: DayCell[][];
}

export function shiftMonth(monthKey: string, delta: number): string {
  const [year, month] = monthKey.split('-').map(Number);
  const index = year * 12 + (month - 1) + delta;
  return toDateKey(Math.floor(index / 12), (index % 12) + 1, 1).slice(0, 7);
}

/** Tháng trên đường dẫn; sai định dạng hoặc ngoài khoảng cho phép thì lấy tháng này. */
export function parseMonthParam(value: string | null, today: string): string {
  const valid =
    value !== null &&
    parseDateKey(`${value}-01`) !== null &&
    value >= MIN_MONTH &&
    value <= MAX_MONTH;
  return valid ? value : today.slice(0, 7);
}

export function buildMonthGrid(month: string, today: string): MonthGridModel {
  const first = `${month}-01`;
  const offset = weekdayIndex(first);
  const from = addDays(first, -offset);
  const monthLength = daysBetween(first, `${shiftMonth(month, 1)}-01`);
  const rows = Math.max(5, Math.ceil((offset + monthLength) / 7));
  const weeks = Array.from({ length: rows }, (_, row) =>
    Array.from({ length: 7 }, (_, column): DayCell => {
      const index = row * 7 + column;
      const date = addDays(from, index);
      const lunar = solarToLunar(date);
      const withMonth = index === 0 || lunar.day === 1;
      return {
        date,
        day: Number(date.slice(8)),
        inMonth: date.startsWith(month),
        isToday: date === today,
        isTet: lunar.day === 1 && lunar.month === 1 && !lunar.isLeapMonth,
        lunar,
        lunarLabel: withMonth
          ? `${lunar.day}/${lunar.month}${lunar.isLeapMonth ? 'n' : ''}`
          : String(lunar.day),
      };
    }),
  );
  return { month, from, to: addDays(from, rows * 7 - 1), weeks };
}

export function groupByMonth(
  items: readonly CalendarItem[],
): { month: string; items: CalendarItem[] }[] {
  const groups: { month: string; items: CalendarItem[] }[] = [];
  for (const item of items) {
    const month = item.date.slice(0, 7);
    const last = groups[groups.length - 1];
    if (last?.month === month) last.items.push(item);
    else groups.push({ month, items: [item] });
  }
  return groups;
}

// ───────── Vòng năm ─────────

/** Góc giữa ngày thứ `index` kể từ hôm nay; hôm nay ở đỉnh, theo chiều kim đồng hồ. */
export function dayAngle(index: number): number {
  return (index / YEAR_DAYS) * FULL_TURN;
}

export interface MonthSegment {
  key: string;
  month: number;
  isLeapMonth: boolean;
  /** Ngày bắt đầu và ngày kết thúc (không gồm), tính từ hôm nay. */
  start: number;
  end: number;
}

export function solarSegments(today: string): MonthSegment[] {
  const segments: MonthSegment[] = [];
  let month = today.slice(0, 7);
  let start = 0;
  while (start < YEAR_DAYS) {
    const next = shiftMonth(month, 1);
    const end = Math.min(YEAR_DAYS, daysBetween(today, `${next}-01`));
    segments.push({ key: month, month: Number(month.slice(5)), isLeapMonth: false, start, end });
    start = end;
    month = next;
  }
  return segments;
}

export function lunarSegments(today: string): MonthSegment[] {
  const segments: MonthSegment[] = [];
  let { month, year, isLeapMonth } = solarToLunar(today);
  let start = 1 - solarToLunar(today).day;
  while (start < YEAR_DAYS) {
    const end = start + (getLunarMonthLength(month, year, isLeapMonth) ?? 30);
    segments.push({
      key: `${year}-${month}${isLeapMonth ? 'n' : ''}`,
      month,
      isLeapMonth,
      start: Math.max(0, start),
      end: Math.min(YEAR_DAYS, end),
    });
    start = end;
    if (!isLeapMonth && getLunarLeapMonth(year) === month) {
      isLeapMonth = true;
    } else {
      isLeapMonth = false;
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
    }
  }
  return segments;
}

export interface YearRingGeometry {
  size: number;
  solar: { inner: number; outer: number };
  lunar: { inner: number; outer: number };
  dotRadius: number;
  laneGap: number;
  dot: number;
  nearestDot: number;
}

export function yearRingGeometry(size: number): YearRingGeometry {
  return {
    size,
    solar: { inner: size * 0.4265, outer: size / 2 },
    lunar: { inner: size * 0.28, outer: size * 0.35 },
    dotRadius: size * 0.388,
    laneGap: size * 0.0215,
    dot: Math.max(5, size * 0.0106),
    nearestDot: Math.max(8, size * 0.0152),
  };
}

export interface PlacedDot {
  item: CalendarItem;
  x: number;
  y: number;
  r: number;
  /** Bán kính vùng bấm: rộng hơn chấm nhưng không lấn sang chấm bên cạnh. */
  hit: number;
}

const MAX_HIT_RADIUS = 13;

/**
 * Đặt chấm theo ngày. Chấm chạm nhau thì lệch bán kính trước, hết chỗ mới xê dịch theo góc,
 * nên các chấm cùng ngày không đè lên nhau.
 */
export function placeDots(
  items: readonly CalendarItem[],
  today: string,
  geometry: YearRingGeometry,
): PlacedDot[] {
  const placed: Omit<PlacedDot, 'hit'>[] = [];
  const nearestKey = items.find((item) => item.event)?.key;
  const step = geometry.dot / geometry.dotRadius;
  for (const item of items) {
    const angle = dayAngle(daysBetween(today, item.date));
    const r = item.key === nearestKey ? geometry.nearestDot : geometry.dot;
    const free = (x: number, y: number) =>
      placed.every((other) => Math.hypot(other.x - x, other.y - y) >= other.r + r + 1);
    let spot = polar(geometry.dotRadius, angle);
    search: for (let turn = 0; turn <= 24; turn++) {
      for (const side of turn === 0 ? [0] : [turn, -turn]) {
        for (const lane of [0, 1, -1]) {
          const candidate = polar(
            geometry.dotRadius + lane * geometry.laneGap,
            angle + side * step,
          );
          if (free(candidate.x, candidate.y)) {
            spot = candidate;
            break search;
          }
        }
      }
    }
    placed.push({ item, x: spot.x, y: spot.y, r });
  }
  return placed.map((dot) => {
    const nearest = Math.min(
      ...placed
        .filter((other) => other !== dot)
        .map((other) => Math.hypot(other.x - dot.x, other.y - dot.y) - other.r),
    );
    return { ...dot, hit: Math.max(dot.r, Math.min(MAX_HIT_RADIUS, nearest)) };
  });
}
