import { CalendarType } from '@prisma/client';
import { toUtcDateKey } from '../genealogy/genealogy.helpers';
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

export interface EventDisplayFields {
  title: string;
  description: string | null;
  sourceProfileName: string | null;
}

/**
 * Chuẩn hóa trường hiển thị của sự kiện/lịch giỗ theo quy tắc BR-13:
 * nếu lịch giỗ gắn với hồ sơ nguồn đã xóa mềm (`REMOVED`), che toàn bộ `title`,
 * `description` và `sourceProfileName` để không làm lộ họ tên thật trên lịch hay bảng tin.
 */
export function resolveEventDisplayFields(
  event: {
    title: string;
    description: string | null;
    sourceProfileId?: string | null;
  },
  sourceProfile?: EventSourceProfileSummary | null,
): EventDisplayFields {
  if (event.sourceProfileId && sourceProfile?.isRemoved) {
    return {
      title: ANONYMOUS_MEMORIAL_TITLE,
      description: null,
      sourceProfileName: ANONYMOUS_PROFILE_DISPLAY_NAME,
    };
  }

  return {
    title: event.title,
    description: event.description,
    sourceProfileName: event.sourceProfileId ? (sourceProfile?.displayName ?? null) : null,
  };
}

/**
 * Tính kỳ diễn ra hiệu lực của sự kiện tại thời điểm đọc (`referenceDate`, dạng `YYYY-MM-DD` UTC+7):
 * - Với sự kiện lặp hằng năm (`recurringYearly = true`) chưa bị hủy: luôn tính kỳ kế tiếp `>= referenceDate`
 *   để tránh hiển thị kỳ cũ đã qua khi `Event.solarDate` trong DB chưa được đồng bộ sang năm mới.
 * - Với sự kiện 1 lần hoặc đã hủy: giữ nguyên `Event.solarDate` đã lưu.
 */
export function resolveEffectiveEventOccurrence(
  event: {
    calendar: CalendarType;
    originalDate: string;
    solarDate: Date | null;
    recurringYearly: boolean;
    cancelled?: boolean;
  },
  referenceDate: string,
): ResolvedOccurrence | null {
  if (event.recurringYearly && !event.cancelled) {
    try {
      return resolveNextRecurringOccurrence(event.calendar, event.originalDate, referenceDate);
    } catch {
      // Fallback an toàn về solarDate đã lưu nếu dữ liệu ngày gốc cũ bất thường
    }
  }

  if (event.solarDate) {
    const solarKey = toUtcDateKey(event.solarDate);
    return {
      solarDate: solarKey,
      lunarDate: solarKeyToLunar(solarKey),
      fallbackRule: null,
    };
  }

  return null;
}
