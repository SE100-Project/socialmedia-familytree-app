import { NotificationChannel } from '@prisma/client';
import {
  getEmailSubject,
  NOTIFICATION_TYPES,
} from '../notifications/notification.types';
import { getVietnamDateAndHour } from './event-reminder.service';
import {
  buildEventCancelledContent,
  buildEventCancelledDedupeScope,
  buildEventNotificationDedupeKey,
  buildEventReminderContent,
  buildEventReminderDedupeScope,
  buildEventRescheduledContent,
  buildEventRescheduledDedupeScope,
  EVENT_REMINDER_MAX_TITLE_LENGTH,
  parseEventDedupeScope,
  parseEventNotificationDedupeKey,
} from './event-reminder.types';

describe('event-reminder.types — khóa dedupe, nội dung & ranh giới giờ VN', () => {
  const eventId = '11111111-2222-3333-4444-555555555555';
  const accountId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

  describe('Tạo và đọc khóa dedupeScope / dedupeKey', () => {
    it('tạo và đọc chuẩn xác khóa EVENT_REMINDER (T7 và T1)', () => {
      const scopeT7 = buildEventReminderDedupeScope(eventId, '2026-12-30', 7);
      expect(scopeT7).toBe(`${eventId}:2026-12-30:T7`);
      expect(parseEventDedupeScope(NOTIFICATION_TYPES.EVENT_REMINDER, scopeT7)).toEqual({
        type: NOTIFICATION_TYPES.EVENT_REMINDER,
        eventId,
        occurrenceDate: '2026-12-30',
        offsetDays: 7,
        milestone: 'T7',
        notifiedDate: '2026-12-30',
      });

      const keyT1 = buildEventNotificationDedupeKey(
        NOTIFICATION_TYPES.EVENT_REMINDER,
        buildEventReminderDedupeScope(eventId, '2026-12-24', 1),
        accountId,
        NotificationChannel.EMAIL,
      );
      expect(parseEventNotificationDedupeKey(keyT1)).toEqual({
        type: NOTIFICATION_TYPES.EVENT_REMINDER,
        eventId,
        occurrenceDate: '2026-12-24',
        offsetDays: 1,
        milestone: 'T1',
        notifiedDate: '2026-12-24',
        accountId,
        channel: NotificationChannel.EMAIL,
      });
    });

    it('tạo và đọc chuẩn xác khóa EVENT_CANCELLED', () => {
      const scope = buildEventCancelledDedupeScope(eventId, '2026-12-30');
      expect(scope).toBe(`${eventId}:2026-12-30`);

      const fullKey = buildEventNotificationDedupeKey(
        NOTIFICATION_TYPES.EVENT_CANCELLED,
        scope,
        accountId,
        NotificationChannel.IN_APP,
      );
      expect(parseEventNotificationDedupeKey(fullKey)).toEqual({
        type: NOTIFICATION_TYPES.EVENT_CANCELLED,
        eventId,
        notifiedDate: '2026-12-30',
        accountId,
        channel: NotificationChannel.IN_APP,
      });
    });

    it('tạo và đọc chuẩn xác khóa EVENT_RESCHEDULED', () => {
      const scope = buildEventRescheduledDedupeScope(
        eventId,
        '2026-12-30',
        '2027-01-05',
        '2026-12-23',
      );
      expect(scope).toBe(`${eventId}:2026-12-30>2027-01-05:2026-12-23`);

      const fullKey = buildEventNotificationDedupeKey(
        NOTIFICATION_TYPES.EVENT_RESCHEDULED,
        scope,
        accountId,
        NotificationChannel.EMAIL,
      );
      expect(parseEventNotificationDedupeKey(fullKey)).toEqual({
        type: NOTIFICATION_TYPES.EVENT_RESCHEDULED,
        eventId,
        previousDate: '2026-12-30',
        newDate: '2027-01-05',
        notifiedVnDate: '2026-12-23',
        notifiedDate: '2027-01-05',
        accountId,
        channel: NotificationChannel.EMAIL,
      });
    });

    it('trả null cho mọi khóa sai định dạng hoặc ngày không hợp lệ', () => {
      const invalidKeys = [
        null,
        undefined,
        '',
        'EVENT_REMINDER:not-a-uuid:2026-12-30:T7:' + accountId + ':IN_APP',
        `EVENT_REMINDER:${eventId}:2026-02-30:T7:${accountId}:IN_APP`,
        `EVENT_REMINDER:${eventId}:2025-02-29:T7:${accountId}:IN_APP`,
        `EVENT_REMINDER:${eventId}:2026-12-30:T2:${accountId}:IN_APP`,
        `EVENT_REMINDER:${eventId}:2026-12-30:T7:${accountId}:SMS`,
        `EVENT_REMINDER:${eventId}:2026-12-30:T7:${accountId}:IN_APP:extra`,
        `EVENT_CANCELLED:${eventId}:2026-13-01:${accountId}:IN_APP`,
        `EVENT_RESCHEDULED:${eventId}:2026-12-30>2027-02-30:2026-12-23:${accountId}:IN_APP`,
        `EVENT_RESCHEDULED:${eventId}:2026-12-30-2027-01-05:2026-12-23:${accountId}:IN_APP`,
        `JOIN_REQUEST_APPROVED:${eventId}:${accountId}:IN_APP`,
      ];

      for (const bad of invalidKeys) {
        expect(parseEventNotificationDedupeKey(bad)).toBeNull();
      }
      expect(parseEventDedupeScope(NOTIFICATION_TYPES.EVENT_REMINDER, `${eventId}:2026-12-30:T3`)).toBeNull();
      expect(parseEventDedupeScope('UNKNOWN_TYPE', `${eventId}:2026-12-30`)).toBeNull();
    });
  });

  describe('Nội dung thông báo & tiêu đề email', () => {
    it('tạo đúng định dạng nhắc 7 ngày, 1 ngày, bỏ địa điểm khi trống, cắt tên 120 ký tự và bỏ xuống dòng', () => {
      const longTitleWithNewlines = `${'Họp mặt đầu xuân\r\nChi trưởng\n'.repeat(10)}`;
      const content7WithLoc = buildEventReminderContent({
        title: longTitleWithNewlines,
        occurrenceDate: '2026-12-30',
        lunarLabel: '22/11 Âm lịch',
        offsetDays: 7,
        location: 'Nhà thờ tổ\nThôn Đông',
      });

      expect(content7WithLoc).not.toContain('\n');
      expect(longTitleWithNewlines.length).toBeGreaterThan(EVENT_REMINDER_MAX_TITLE_LENGTH);
      const quotedMatch = /^Còn 7 ngày: "([^"]+)" vào ngày 30\/12\/2026 \(22\/11 Âm lịch\)\. Địa điểm: Nhà thờ tổ Thôn Đông\.$/.exec(
        content7WithLoc,
      );
      expect(quotedMatch).not.toBeNull();
      expect(Array.from(quotedMatch![1]).length).toBeLessThanOrEqual(
        EVENT_REMINDER_MAX_TITLE_LENGTH,
      );

      const content1NoLoc = buildEventReminderContent({
        title: 'Giỗ Cụ Tổ',
        occurrenceDate: '2026-12-24',
        lunarLabel: '16/11 Âm lịch',
        offsetDays: 1,
        location: '   ',
      });
      expect(content1NoLoc).toBe('Ngày mai: "Giỗ Cụ Tổ" vào ngày 24/12/2026 (16/11 Âm lịch).');
    });

    it('tạo đúng định dạng thông báo hủy và đổi ngày', () => {
      expect(buildEventCancelledContent('Họp họ\nquý 4', '2026-12-30')).toBe(
        'Sự kiện "Họp họ quý 4" ngày 30/12/2026 đã bị hủy.',
      );
      expect(buildEventRescheduledContent('Lễ tạ mộ', '2026-12-30', '2027-01-05')).toBe(
        'Sự kiện "Lễ tạ mộ" đã chuyển từ ngày 30/12/2026 sang ngày 05/01/2027.',
      );
    });

    it('tiêu đề email cho 3 loại EVENT_* mang ý nghĩa riêng và không chứa tên sự kiện', () => {
      const subReminder = getEmailSubject(NOTIFICATION_TYPES.EVENT_REMINDER);
      const subCancel = getEmailSubject(NOTIFICATION_TYPES.EVENT_CANCELLED);
      const subReschedule = getEmailSubject(NOTIFICATION_TYPES.EVENT_RESCHEDULED);

      expect(subReminder).toContain('[Gia phả]');
      expect(subCancel).toContain('[Gia phả]');
      expect(subReschedule).toContain('[Gia phả]');
      expect(new Set([subReminder, subCancel, subReschedule]).size).toBe(3);
    });

    it('xác định chính xác ngày và giờ Việt Nam tại ranh giới UTC', () => {
      // 23:30 ngày 23/12 giờ VN = 16:30 UTC cùng ngày
      expect(getVietnamDateAndHour(new Date('2026-12-23T16:30:00.000Z'))).toEqual({
        dateKey: '2026-12-23',
        hour: 23,
      });
      // 00:30 ngày 24/12 giờ VN = 17:30 UTC ngày 23/12
      expect(getVietnamDateAndHour(new Date('2026-12-23T17:30:00.000Z'))).toEqual({
        dateKey: '2026-12-24',
        hour: 0,
      });
      // 06:59 ngày 24/12 giờ VN = 23:59 UTC ngày 23/12
      expect(getVietnamDateAndHour(new Date('2026-12-23T23:59:00.000Z'))).toEqual({
        dateKey: '2026-12-24',
        hour: 6,
      });
      // 07:00 ngày 24/12 giờ VN = 00:00 UTC ngày 24/12
      expect(getVietnamDateAndHour(new Date('2026-12-24T00:00:00.000Z'))).toEqual({
        dateKey: '2026-12-24',
        hour: 7,
      });
    });
  });
});
