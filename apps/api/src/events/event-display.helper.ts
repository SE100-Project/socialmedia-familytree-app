import { CalendarType } from '@prisma/client';
import { getTodayVietnamDateKey, toUtcDateKey } from '../genealogy/genealogy.helpers';
import {
  ResolvedOccurrence,
  resolveNextRecurringOccurrence,
  solarKeyToLunar,
} from './lunar-calendar';

export const ANONYMOUS_MEMORIAL_TITLE = 'Ngày giỗ (Khuyết danh)';
export const ANONYMOUS_PROFILE_DISPLAY_NAME = 'Khuyết danh';

export interface EventSourceProfileSummary {
  displayName: string;
  isRemoved: boolean;
}

/**
 * BR-13: Che tên thật trong `title`, `description` và `sourceProfileName`
 * của lịch giỗ khi hồ sơ nguồn đã bị xóa mềm (`MemberStatus.REMOVED`).
 * Dùng chung cho cả `EventService` (UC-26) và `FeedService` (embed `EVENT`).
 */
export function resolveEventDisplayFields(
  event: { title: string; description: string | null; sourceProfileId: string | null },
  sourceProfiles: ReadonlyMap<string, EventSourceProfileSummary>,
): { title: string; description: string | null; sourceProfileName: string | null } {
  const profile = event.sourceProfileId ? sourceProfiles.get(event.sourceProfileId) : undefined;
  if (event.sourceProfileId && profile?.isRemoved) {
    return {
      title: ANONYMOUS_MEMORIAL_TITLE,
      description: null,
      sourceProfileName: ANONYMOUS_PROFILE_DISPLAY_NAME,
    };
  }

  return {
    title: event.title,
    description: event.description,
    sourceProfileName: event.sourceProfileId ? (profile?.displayName ?? null) : null,
  };
}

/**
 * Xác định kỳ hiển thị hiệu lực của một sự kiện tại thời điểm đọc (`referenceDate`):
 * - Với sự kiện `recurringYearly` chưa hủy: tính kỳ kế tiếp `>= referenceDate` theo lịch gốc
 *   (tránh hiển thị kỳ giỗ đã qua khi `solarDate` lưu trong DB chưa được đồng bộ lại).
 * - Với sự kiện 1 lần (hoặc đã hủy): dùng `solarDate` đã lưu.
 */
export function resolveEffectiveEventOccurrence(
  event: {
    calendar: CalendarType;
    originalDate: string;
    solarDate: Date | null;
    recurringYearly: boolean;
    cancelled?: boolean;
  },
  referenceDate: string = getTodayVietnamDateKey(),
): ResolvedOccurrence | null {
  if (event.recurringYearly && !event.cancelled) {
    try {
      return resolveNextRecurringOccurrence(event.calendar, event.originalDate, referenceDate);
    } catch {
      // Nếu dữ liệu cũ không parse được originalDate thì fallback về solarDate lưu trong DB
    }
  }

  if (!event.solarDate) {
    return null;
  }

  const solarKey = toUtcDateKey(event.solarDate);
  return {
    solarDate: solarKey,
    lunarDate: solarKeyToLunar(solarKey),
    fallbackRule: null,
  };
}
