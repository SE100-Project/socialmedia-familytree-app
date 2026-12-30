import type { CreateEventPayload, EventView, UpdateEventPayload } from '../../lib/events-api';
import type { Translate } from '../../lib/i18n/server-messages';
import {
  addDays,
  formatOriginalDate,
  getLunarLeapMonth,
  getLunarMonthLength,
  lunarToSolar,
  parseDateKey,
  parseOriginalDate,
  resolveYearlyDate,
  solarToLunar,
  toDateKey,
  yearlyDatesInRange,
  type CalendarType,
  type OccurrenceDate,
  type OriginalDate,
} from '../../lib/lunar';

export const MIN_EVENT_YEAR = 1800;
export const MAX_EVENT_YEAR = 2200;
export const CLAN_TARGET = 'TOAN_HO';

export interface EventDateValue {
  calendar: CalendarType;
  /** Ô ngày dương, `YYYY-MM-DD` hoặc rỗng. */
  solar: string;
  /** Ba ô của ngày âm, giữ nguyên chữ người dùng gõ. */
  day: string;
  month: string;
  year: string;
  isLeapMonth: boolean;
}

export interface EventFormValues {
  title: string;
  /** `CLAN_TARGET` hoặc mã chi. */
  target: string;
  date: EventDateValue;
  recurringYearly: boolean;
  location: string;
  description: string;
}

export interface EventFormErrors {
  title?: string;
  target?: string;
  date?: string;
}

const EMPTY_DATE: EventDateValue = {
  calendar: 'SOLAR',
  solar: '',
  day: '',
  month: '',
  year: '',
  isLeapMonth: false,
};

export function makeEventDefaults(target: string, date: string | null): EventFormValues {
  return {
    title: '',
    target,
    date: { ...EMPTY_DATE, solar: date && parseDateKey(date) ? date : '' },
    recurringYearly: false,
    location: '',
    description: '',
  };
}

export function eventToFormValues(event: EventView): EventFormValues {
  const original = parseOriginalDate(event.calendar, event.originalDate);
  return {
    title: event.title,
    target: event.branchId ?? CLAN_TARGET,
    date:
      original?.calendar === 'LUNAR'
        ? {
            calendar: 'LUNAR',
            solar: '',
            day: String(original.day),
            month: String(original.month),
            year: String(original.year),
            isLeapMonth: original.isLeapMonth,
          }
        : { ...EMPTY_DATE, solar: event.originalDate },
    recurringYearly: event.recurringYearly,
    location: event.location ?? '',
    description: event.description ?? '',
  };
}

/** Ngày gốc người dùng đang nhập, không giới hạn năm; chưa đủ thì `null`. */
export function readDateAnyYear(value: EventDateValue): OriginalDate | null {
  const text =
    value.calendar === 'SOLAR'
      ? value.solar
      : /^\d{4}$/.test(value.year) && value.day && value.month
        ? `${toDateKey(Number(value.year), Number(value.month), Number(value.day))}${value.isLeapMonth ? '-L' : ''}`
        : '';
  return parseOriginalDate(value.calendar, text);
}

/** Ngày gốc người dùng đang nhập; chưa đủ hoặc ngoài khoảng năm cho phép thì `null`. */
export function readDate(value: EventDateValue): OriginalDate | null {
  const date = readDateAnyYear(value);
  return date && date.year >= MIN_EVENT_YEAR && date.year <= MAX_EVENT_YEAR ? date : null;
}

/** Ngày dương của đúng ngày gốc; ngày âm không có trong năm đó thì `null`. */
export function toSolarDate(date: OriginalDate): string | null {
  return date.calendar === 'SOLAR'
    ? formatOriginalDate(date)
    : lunarToSolar(date.day, date.month, date.year, date.isLeapMonth);
}

/** Đổi loại lịch mà giữ nguyên ngày đang chọn. */
export function switchCalendar(value: EventDateValue, calendar: CalendarType): EventDateValue {
  if (value.calendar === calendar) return value;
  const date = readDate(value);
  const solar = date && toSolarDate(date);
  if (!solar) return { ...EMPTY_DATE, calendar };
  if (calendar === 'SOLAR') return { ...EMPTY_DATE, solar };
  const lunar = solarToLunar(solar);
  return {
    calendar,
    solar: '',
    day: String(lunar.day),
    month: String(lunar.month),
    year: String(lunar.year),
    isLeapMonth: lunar.isLeapMonth,
  };
}

/** Năm đang nhập có nhuận đúng tháng đang chọn không. */
export function hasLeapMonth(value: EventDateValue): boolean {
  const year = Number(value.year);
  return (
    /^\d{4}$/.test(value.year) &&
    year >= MIN_EVENT_YEAR &&
    year <= MAX_EVENT_YEAR &&
    getLunarLeapMonth(year) === Number(value.month)
  );
}

export function validateDate(
  t: Translate,
  value: EventDateValue,
  recurringYearly: boolean,
): string | undefined {
  const date = readDate(value);
  if (!date) {
    if (value.calendar === 'LUNAR' && value.day && value.month && !value.year) {
      return t('Nhập thêm năm âm lịch');
    }
    const year = value.calendar === 'SOLAR' ? value.solar.slice(0, 4) : value.year;
    const complete =
      value.calendar === 'SOLAR' ? Boolean(value.solar) : Boolean(value.day && value.month && year);
    return complete
      ? t('Năm phải từ {min} đến {max}', { min: MIN_EVENT_YEAR, max: MAX_EVENT_YEAR })
      : t('Vui lòng chọn ngày');
  }
  if (date.calendar === 'SOLAR' || recurringYearly) return undefined;
  const length = getLunarMonthLength(date.month, date.year, date.isLeapMonth);
  if (length === null) return t('Năm này không có tháng nhuận đã chọn');
  return date.day > length
    ? t('Tháng này âm lịch chỉ có {count} ngày', { count: length })
    : undefined;
}

export function validateEventForm(t: Translate, values: EventFormValues): EventFormErrors {
  const errors: EventFormErrors = {};
  if (!values.title.trim()) errors.title = t('Tên sự kiện không được để trống');
  if (!values.target) errors.target = t('Vui lòng chọn chi');
  const date = validateDate(t, values.date, values.recurringYearly);
  if (date) errors.date = date;
  return errors;
}

/** Kỳ sẽ hiện trên lịch: sự kiện hằng năm lấy lần gần nhất kể từ hôm nay. */
export function previewOccurrence(
  value: EventDateValue,
  recurringYearly: boolean,
  today: string,
): OccurrenceDate | null {
  const date = readDateAnyYear(value);
  if (!date) return null;
  if (recurringYearly) return yearlyDatesInRange(date, today, addDays(today, 730))[0] ?? null;
  const solarDate = toSolarDate(date);
  return solarDate ? { solarDate, lunarDate: solarToLunar(solarDate), fallbackRule: null } : null;
}

function targetFields(target: string): Pick<CreateEventPayload, 'scope' | 'branchId'> {
  return target === CLAN_TARGET
    ? { scope: 'TOAN_HO', branchId: null }
    : { scope: 'TRONG_CHI', branchId: target };
}

export function toCreatePayload(values: EventFormValues): CreateEventPayload {
  return {
    title: values.title.trim(),
    description: values.description.trim() || null,
    location: values.location.trim() || null,
    ...targetFields(values.target),
    calendar: values.date.calendar,
    originalDate: formatEventDate(values.date),
    recurringYearly: values.recurringYearly,
  };
}

function formatEventDate(value: EventDateValue): string {
  const date = readDate(value);
  return date ? formatOriginalDate(date) : '';
}

/** Chỉ gồm những trường đã đổi so với lúc mở biểu mẫu. */
export function toUpdatePayload(
  baseline: EventFormValues,
  values: EventFormValues,
): UpdateEventPayload {
  const before = toCreatePayload(baseline);
  const after = toCreatePayload(values);
  const payload: UpdateEventPayload = {};
  if (after.title !== before.title) payload.title = after.title;
  if (after.description !== before.description) payload.description = after.description;
  if (after.location !== before.location) payload.location = after.location;
  if (values.target !== baseline.target) Object.assign(payload, targetFields(values.target));
  if (after.calendar !== before.calendar || after.originalDate !== before.originalDate) {
    payload.calendar = after.calendar;
    payload.originalDate = after.originalDate;
  }
  if (after.recurringYearly !== before.recurringYearly) {
    payload.recurringYearly = after.recurringYearly;
  }
  return payload;
}

/** Kỳ đang xem ở trang chi tiết: đúng ngày trên đường dẫn, không thì lần tới, không nữa thì ngày gốc. */
export function pickOccurrence(
  event: EventView & { nextOccurrence?: OccurrenceDate | null },
  date: string | null,
): OccurrenceDate | null {
  const original = parseOriginalDate(event.calendar, event.originalDate);
  if (date && parseDateKey(date) && event.recurringYearly && original) {
    for (const year of [Number(date.slice(0, 4)), Number(date.slice(0, 4)) - 1]) {
      const occurrence = resolveYearlyDate(original, year);
      if (occurrence?.solarDate === date) return occurrence;
    }
  }
  if (event.nextOccurrence) return event.nextOccurrence;
  return event.solarDate
    ? {
        solarDate: event.solarDate,
        lunarDate: solarToLunar(event.solarDate),
        fallbackRule: event.fallbackRule,
      }
    : null;
}
