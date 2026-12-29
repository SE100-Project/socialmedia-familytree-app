import type { Language } from './index';
import type { Translate } from './server-messages';

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const HALF_DAY_MS = 12 * HOUR_MS;
const DAY_MS = 86_400_000;

function toValidDate(value: string | number | Date): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatDateDMY(value: string | number | Date): string {
  const date = toValidDate(value);
  if (!date) return '';
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`;
}

export function formatRelative(
  t: Translate,
  _lang: Language,
  value: string | number | Date,
  now: Date = new Date(),
): string {
  const date = toValidDate(value);
  if (!date) return '';

  const diffMs = now.getTime() - date.getTime();
  if (diffMs < MINUTE_MS) {
    return t('vừa xong');
  }

  if (diffMs < HOUR_MS) {
    const minutes = Math.floor(diffMs / MINUTE_MS);
    return t('{count} phút trước', { count: minutes });
  }

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const calendarDayDiff = Math.round((startOfToday - startOfDate) / DAY_MS);

  if (calendarDayDiff === 0 || (calendarDayDiff === 1 && diffMs <= HALF_DAY_MS)) {
    const hours = Math.max(1, Math.floor(diffMs / HOUR_MS));
    return hours === 1 ? t('1 giờ trước') : t('{count} giờ trước', { count: hours });
  }

  if (calendarDayDiff === 1 && diffMs > HALF_DAY_MS) {
    return t('hôm qua');
  }

  if (calendarDayDiff >= 2 && calendarDayDiff < 7) {
    return calendarDayDiff === 1
      ? t('1 ngày trước')
      : t('{count} ngày trước', { count: calendarDayDiff });
  }

  return formatDateDMY(date);
}

export function formatRelativeSentence(
  t: Translate,
  lang: Language,
  value: string | number | Date,
  now?: Date,
): string {
  const text = formatRelative(t, lang, value, now);
  if (!text) return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function formatFullDateTime(
  _lang: Language,
  value: string | number | Date,
): string {
  const date = toValidDate(value);
  if (!date) return '';
  return `${formatDateDMY(date)}, ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}
