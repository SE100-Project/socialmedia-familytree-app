import { CalendarType } from '@prisma/client';
import { EventKindType, EventScopeType } from './event.events';
import { CalendarFallbackRule, LunarDateInfo } from './lunar-calendar';

export const EVENT_SCHEDULE_PROVIDER = Symbol('EVENT_SCHEDULE_PROVIDER');

export type EventReminderWindow = 'T_MINUS_7' | 'T_MINUS_1' | 'TODAY' | 'OTHER';

/**
 * Hợp đồng thời điểm sự kiện xuất từ EventService cho:
 * - BE-1 (`B1-12` NotificationService & ReminderScheduler: mốc T-7 và T-1, chống gửi trùng qua `occurrenceKey`).
 * - BE-2 (`B2-15` UC-37 Giỗ & sinh nhật sắp tới) và FE-2 (`F2-06` trang Lịch sự kiện).
 *
 * Bảo đảm:
 * - Sự kiện đã hủy (`cancelled = true`) không bao giờ xuất hiện trong danh sách nhắc lịch.
 * - Mỗi kỳ sự kiện có `occurrenceKey = "${eventId}:${solarDate}"` duy nhất để job nhắc lịch chạy lại không gửi trùng.
 */
export interface ScheduledEventOccurrence {
  eventId: string;
  /** Khóa duy nhất cho mỗi kỳ sự kiện (`${eventId}:${solarDate}`) dùng chống gửi trùng ở B1-12 */
  occurrenceKey: string;
  clanId: string;
  branchId: string | null;
  branchName: string | null;
  scope: EventScopeType;
  kind: EventKindType;
  title: string;
  description: string | null;
  location: string | null;
  calendar: CalendarType;
  originalDate: string;
  originalDateLabel: string;
  /** Ngày Dương lịch thực tế của kỳ sự kiện (`YYYY-MM-DD`) */
  solarDate: string;
  /** Ngày Âm lịch tương ứng với `solarDate` theo múi giờ Việt Nam (UTC+7) */
  lunarDate: LunarDateInfo;
  recurringYearly: boolean;
  sourceProfileId: string | null;
  sourceProfileName: string | null;
  cancelled: false;
  daysUntil: number;
  reminderWindow: EventReminderWindow;
  fallbackRule: CalendarFallbackRule | null;
}

export interface QueryScheduledOccurrencesParams {
  clanId?: string;
  /** Nếu truyền mảng `string[]`, chỉ trả sự kiện Toàn họ (`branchId = null`) hoặc thuộc danh sách chi này */
  allowedBranchIds?: string[] | null;
  /** Lọc cụ thể một chi */
  branchId?: string;
  kind?: EventKindType;
  /** Ngày bắt đầu (`YYYY-MM-DD`) */
  fromDate: string;
  /** Ngày kết thúc (`YYYY-MM-DD`) */
  toDate: string;
  /** Ngày mốc tính `daysUntil` và `reminderWindow` (mặc định hôm nay giờ Việt Nam `Asia/Ho_Chi_Minh`) */
  referenceDate?: string;
}

export interface EventScheduleProvider {
  getScheduledOccurrences(
    params: QueryScheduledOccurrencesParams,
  ): Promise<ScheduledEventOccurrence[]>;

  /**
   * Trả về các kỳ sự kiện cần nhắc tại các mốc `reminderOffsetsDays` (mặc định `[7, 1]` ngày trước sự kiện)
   * tính từ `referenceDate` (mặc định hôm nay giờ Việt Nam). Luôn loại trừ sự kiện đã hủy.
   */
  getReminderCandidates(
    referenceDate?: string,
    reminderOffsetsDays?: number[],
    clanId?: string,
  ): Promise<ScheduledEventOccurrence[]>;
}
