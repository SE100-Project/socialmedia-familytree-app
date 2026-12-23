import { NotificationChannel } from '@prisma/client';
import { NOTIFICATION_TYPES } from '../notifications/notification.types';

export const EVENT_REMINDER_OFFSETS = [7, 1] as const;
export type EventReminderOffset = (typeof EVENT_REMINDER_OFFSETS)[number];
export type EventReminderMilestone = 'T7' | 'T1';

export const EVENT_REMINDER_MAX_TITLE_LENGTH = 120;
export const MASKED_MEMORIAL_TITLE = 'Ngày giỗ (Khuyết danh)';

export const EVENT_NOTIFICATION_TYPES = [
  NOTIFICATION_TYPES.EVENT_REMINDER,
  NOTIFICATION_TYPES.EVENT_CANCELLED,
  NOTIFICATION_TYPES.EVENT_RESCHEDULED,
] as const;

export type EventNotificationType = (typeof EVENT_NOTIFICATION_TYPES)[number];

const UUID_PATTERN =
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const ISO_DATE_PATTERN = '\\d{4}-\\d{2}-\\d{2}';
const CHANNEL_PATTERN = '(IN_APP|EMAIL)';

const STRICT_UUID_REGEX = new RegExp(`^${UUID_PATTERN}$`);
const STRICT_ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

const REMINDER_SCOPE_REGEX = new RegExp(`^(${UUID_PATTERN}):(${ISO_DATE_PATTERN}):(T7|T1)$`);
const CANCELLED_SCOPE_REGEX = new RegExp(`^(${UUID_PATTERN}):(${ISO_DATE_PATTERN})$`);
const RESCHEDULED_SCOPE_REGEX = new RegExp(
  `^(${UUID_PATTERN}):(${ISO_DATE_PATTERN})>(${ISO_DATE_PATTERN}):(${ISO_DATE_PATTERN})$`,
);

const REMINDER_KEY_REGEX = new RegExp(
  `^${NOTIFICATION_TYPES.EVENT_REMINDER}:(${UUID_PATTERN}):(${ISO_DATE_PATTERN}):(T7|T1):(${UUID_PATTERN}):${CHANNEL_PATTERN}$`,
);
const CANCELLED_KEY_REGEX = new RegExp(
  `^${NOTIFICATION_TYPES.EVENT_CANCELLED}:(${UUID_PATTERN}):(${ISO_DATE_PATTERN}):(${UUID_PATTERN}):${CHANNEL_PATTERN}$`,
);
const RESCHEDULED_KEY_REGEX = new RegExp(
  `^${NOTIFICATION_TYPES.EVENT_RESCHEDULED}:(${UUID_PATTERN}):(${ISO_DATE_PATTERN})>(${ISO_DATE_PATTERN}):(${ISO_DATE_PATTERN}):(${UUID_PATTERN}):${CHANNEL_PATTERN}$`,
);

export type ParsedEventDedupeScope =
  | {
      type: typeof NOTIFICATION_TYPES.EVENT_REMINDER;
      eventId: string;
      occurrenceDate: string;
      offsetDays: EventReminderOffset;
      milestone: EventReminderMilestone;
      /** Ngày sự kiện đã báo tới người nhận (`YYYY-MM-DD`) */
      notifiedDate: string;
    }
  | {
      type: typeof NOTIFICATION_TYPES.EVENT_CANCELLED;
      eventId: string;
      /** Ngày sự kiện đã báo trước đó (`YYYY-MM-DD`) */
      notifiedDate: string;
    }
  | {
      type: typeof NOTIFICATION_TYPES.EVENT_RESCHEDULED;
      eventId: string;
      previousDate: string;
      newDate: string;
      notifiedVnDate: string;
      /** Ngày mới của sự kiện đã báo tới người nhận (`YYYY-MM-DD`) */
      notifiedDate: string;
    };

export type ParsedEventDedupeKey = ParsedEventDedupeScope & {
  accountId: string;
  channel: NotificationChannel;
};

/**
 * Kiểm tra chuỗi có đúng định dạng UUID hay không.
 */
export function isValidUuid(value: string): boolean {
  return STRICT_UUID_REGEX.test(value);
}

/**
 * Kiểm tra chuỗi `YYYY-MM-DD` có phải ngày lịch tồn tại thực tế hay không (chặn 2026-02-30, 2025-02-29...).
 */
export function isValidIsoDateKey(dateKey: string): boolean {
  const match = STRICT_ISO_DATE_REGEX.exec(dateKey);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    !Number.isNaN(utc.getTime()) &&
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

function assertValidUuid(value: string, label: string): void {
  if (!isValidUuid(value)) {
    throw new Error(`${label} không đúng định dạng UUID`);
  }
}

function assertValidIsoDateKey(value: string, label: string): void {
  if (!isValidIsoDateKey(value)) {
    throw new Error(`${label} không đúng định dạng YYYY-MM-DD hợp lệ`);
  }
}

/**
 * Tạo `dedupeScope` cho thông báo nhắc sự kiện: `{eventId}:{ngày}:T7` hoặc `:T1`.
 */
export function buildEventReminderDedupeScope(
  eventId: string,
  occurrenceDate: string,
  offsetDays: EventReminderOffset,
): string {
  assertValidUuid(eventId, 'eventId');
  assertValidIsoDateKey(occurrenceDate, 'occurrenceDate');
  const milestone: EventReminderMilestone = offsetDays === 7 ? 'T7' : 'T1';
  return `${eventId}:${occurrenceDate}:${milestone}`;
}

/**
 * Tạo `dedupeScope` cho thông báo hủy sự kiện: `{eventId}:{ngày đã báo}`.
 */
export function buildEventCancelledDedupeScope(eventId: string, notifiedDate: string): string {
  assertValidUuid(eventId, 'eventId');
  assertValidIsoDateKey(notifiedDate, 'notifiedDate');
  return `${eventId}:${notifiedDate}`;
}

/**
 * Tạo `dedupeScope` cho thông báo đổi ngày sự kiện: `{eventId}:{ngày đã báo}>{ngày mới}:{ngày VN lúc báo}`.
 */
export function buildEventRescheduledDedupeScope(
  eventId: string,
  previousDate: string,
  newDate: string,
  notifiedVnDate: string,
): string {
  assertValidUuid(eventId, 'eventId');
  assertValidIsoDateKey(previousDate, 'previousDate');
  assertValidIsoDateKey(newDate, 'newDate');
  assertValidIsoDateKey(notifiedVnDate, 'notifiedVnDate');
  return `${eventId}:${previousDate}>${newDate}:${notifiedVnDate}`;
}

/**
 * Tạo khóa `dedupeKey` đầy đủ trùng quy ước `NotificationService.notifyInTx`:
 * `{type}:{dedupeScope}:{accountId}:{channel}`.
 */
export function buildEventNotificationDedupeKey(
  type: EventNotificationType,
  dedupeScope: string,
  accountId: string,
  channel: NotificationChannel,
): string {
  assertValidUuid(accountId, 'accountId');
  if (!parseEventDedupeScope(type, dedupeScope)) {
    throw new Error(`dedupeScope không hợp lệ cho loại ${type}`);
  }
  return `${type}:${dedupeScope}:${accountId}:${channel}`;
}

/**
 * Đọc `dedupeScope` theo loại thông báo sự kiện bằng regex chặt; sai định dạng hoặc ngày không hợp lệ trả `null`.
 */
export function parseEventDedupeScope(
  type: string,
  scope: string | null | undefined,
): ParsedEventDedupeScope | null {
  if (typeof scope !== 'string' || scope.length === 0) {
    return null;
  }

  if (type === NOTIFICATION_TYPES.EVENT_REMINDER) {
    const match = REMINDER_SCOPE_REGEX.exec(scope);
    if (!match) {
      return null;
    }
    const [, eventId, occurrenceDate, milestoneRaw] = match;
    if (!isValidIsoDateKey(occurrenceDate)) {
      return null;
    }
    const milestone = milestoneRaw as EventReminderMilestone;
    const offsetDays: EventReminderOffset = milestone === 'T7' ? 7 : 1;
    return {
      type: NOTIFICATION_TYPES.EVENT_REMINDER,
      eventId,
      occurrenceDate,
      offsetDays,
      milestone,
      notifiedDate: occurrenceDate,
    };
  }

  if (type === NOTIFICATION_TYPES.EVENT_CANCELLED) {
    const match = CANCELLED_SCOPE_REGEX.exec(scope);
    if (!match) {
      return null;
    }
    const [, eventId, notifiedDate] = match;
    if (!isValidIsoDateKey(notifiedDate)) {
      return null;
    }
    return {
      type: NOTIFICATION_TYPES.EVENT_CANCELLED,
      eventId,
      notifiedDate,
    };
  }

  if (type === NOTIFICATION_TYPES.EVENT_RESCHEDULED) {
    const match = RESCHEDULED_SCOPE_REGEX.exec(scope);
    if (!match) {
      return null;
    }
    const [, eventId, previousDate, newDate, notifiedVnDate] = match;
    if (
      !isValidIsoDateKey(previousDate) ||
      !isValidIsoDateKey(newDate) ||
      !isValidIsoDateKey(notifiedVnDate)
    ) {
      return null;
    }
    return {
      type: NOTIFICATION_TYPES.EVENT_RESCHEDULED,
      eventId,
      previousDate,
      newDate,
      notifiedVnDate,
      notifiedDate: newDate,
    };
  }

  return null;
}

/**
 * Đọc `Notification.dedupeKey` đầy đủ của các loại `EVENT_*` bằng regex chặt; sai định dạng trả `null`.
 */
export function parseEventNotificationDedupeKey(
  dedupeKey: string | null | undefined,
): ParsedEventDedupeKey | null {
  if (typeof dedupeKey !== 'string' || dedupeKey.length === 0) {
    return null;
  }

  let match = REMINDER_KEY_REGEX.exec(dedupeKey);
  if (match) {
    const [, eventId, occurrenceDate, milestoneRaw, accountId, channelRaw] = match;
    if (!isValidIsoDateKey(occurrenceDate)) {
      return null;
    }
    const milestone = milestoneRaw as EventReminderMilestone;
    const offsetDays: EventReminderOffset = milestone === 'T7' ? 7 : 1;
    return {
      type: NOTIFICATION_TYPES.EVENT_REMINDER,
      eventId,
      occurrenceDate,
      offsetDays,
      milestone,
      notifiedDate: occurrenceDate,
      accountId,
      channel: channelRaw as NotificationChannel,
    };
  }

  match = CANCELLED_KEY_REGEX.exec(dedupeKey);
  if (match) {
    const [, eventId, notifiedDate, accountId, channelRaw] = match;
    if (!isValidIsoDateKey(notifiedDate)) {
      return null;
    }
    return {
      type: NOTIFICATION_TYPES.EVENT_CANCELLED,
      eventId,
      notifiedDate,
      accountId,
      channel: channelRaw as NotificationChannel,
    };
  }

  match = RESCHEDULED_KEY_REGEX.exec(dedupeKey);
  if (match) {
    const [, eventId, previousDate, newDate, notifiedVnDate, accountId, channelRaw] = match;
    if (
      !isValidIsoDateKey(previousDate) ||
      !isValidIsoDateKey(newDate) ||
      !isValidIsoDateKey(notifiedVnDate)
    ) {
      return null;
    }
    return {
      type: NOTIFICATION_TYPES.EVENT_RESCHEDULED,
      eventId,
      previousDate,
      newDate,
      notifiedVnDate,
      notifiedDate: newDate,
      accountId,
      channel: channelRaw as NotificationChannel,
    };
  }

  return null;
}

/**
 * Chuẩn hóa tên sự kiện đưa vào nội dung thông báo:
 * thay ký tự xuống dòng bằng dấu cách và cắt tối đa 120 ký tự.
 */
export function sanitizeEventTitle(title: string): string {
  const singleLine = title.replace(/\r\n|\r|\n/g, ' ').trim();
  const chars = Array.from(singleLine);
  if (chars.length <= EVENT_REMINDER_MAX_TITLE_LENGTH) {
    return singleLine;
  }
  return chars.slice(0, EVENT_REMINDER_MAX_TITLE_LENGTH).join('').trimEnd();
}

/**
 * Chuẩn hóa địa điểm sự kiện (thay xuống dòng bằng dấu cách, bỏ nếu trống).
 */
export function sanitizeEventLocation(location: string | null | undefined): string | null {
  if (typeof location !== 'string') {
    return null;
  }
  const singleLine = location.replace(/\r\n|\r|\n/g, ' ').trim();
  return singleLine.length > 0 ? singleLine : null;
}

/**
 * Đổi khóa ngày ISO `YYYY-MM-DD` sang chuỗi `dd/mm/yyyy`.
 */
export function formatDateDdMmYyyy(isoDateKey: string): string {
  assertValidIsoDateKey(isoDateKey, 'isoDateKey');
  const [year, month, day] = isoDateKey.split('-');
  return `${day}/${month}/${year}`;
}

/**
 * Tạo nội dung thông báo nhắc sự kiện (mốc 7 ngày hoặc 1 ngày).
 * Không đưa mô tả hay lý do vào nội dung.
 */
export function buildEventReminderContent(params: {
  title: string;
  occurrenceDate: string;
  lunarLabel: string;
  offsetDays: EventReminderOffset;
  location?: string | null;
}): string {
  const prefix = params.offsetDays === 7 ? 'Còn 7 ngày' : 'Ngày mai';
  const safeTitle = sanitizeEventTitle(params.title);
  const formattedDate = formatDateDdMmYyyy(params.occurrenceDate);
  const safeLunarLabel = params.lunarLabel.replace(/\r\n|\r|\n/g, ' ').trim();
  const safeLocation = sanitizeEventLocation(params.location);

  const base = `${prefix}: "${safeTitle}" vào ngày ${formattedDate} (${safeLunarLabel}).`;
  return safeLocation ? `${base} Địa điểm: ${safeLocation}.` : base;
}

/**
 * Tạo nội dung thông báo hủy sự kiện (không kèm mô tả hay lý do hủy).
 */
export function buildEventCancelledContent(title: string, notifiedDate: string): string {
  const safeTitle = sanitizeEventTitle(title);
  const formattedDate = formatDateDdMmYyyy(notifiedDate);
  return `Sự kiện "${safeTitle}" ngày ${formattedDate} đã bị hủy.`;
}

/**
 * Tạo nội dung thông báo đổi ngày sự kiện (không kèm mô tả hay lý do).
 */
export function buildEventRescheduledContent(
  title: string,
  previousDate: string,
  newDate: string,
): string {
  const safeTitle = sanitizeEventTitle(title);
  const oldFormatted = formatDateDdMmYyyy(previousDate);
  const newFormatted = formatDateDdMmYyyy(newDate);
  return `Sự kiện "${safeTitle}" đã chuyển từ ngày ${oldFormatted} sang ngày ${newFormatted}.`;
}
