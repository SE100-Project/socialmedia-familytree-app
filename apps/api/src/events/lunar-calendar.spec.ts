import { BadRequestException } from '@nestjs/common';
import { CalendarType } from '@prisma/client';
import {
  addDaysToDateKey,
  convertLunarToSolar,
  convertSolarToLunar,
  diffDaysBetweenDateKeys,
  getLunarLeapMonth,
  getLunarMonthMetadata,
  isDeathBeforeBirth,
  isDeathDateInFuture,
  parseAndValidateOriginalDate,
  projectOccurrencesInRange,
  resolveNextRecurringOccurrence,
  resolveOneTimeEventDate,
  resolveRecurringDateForCalendarYear,
  solarKeyToLunar,
} from './lunar-calendar';

describe('Vietnamese Lunar-Solar Calendar Engine (B2-09 / UC-15, UTC+7)', () => {
  /**
   * Bộ ngày mẫu chính thức đối chiếu Lịch Vạn Niên Việt Nam (múi giờ 105°E, UTC+7):
   * Tết Nguyên Đán (01/01 ÂL) giai đoạn 2020–2029, Giỗ Tổ Hùng Vương (10/03 ÂL), Trung Thu (15/08 ÂL).
   */
  const TET_REFERENCE_DATES: Array<{ lunarYear: number; solarDate: string }> = [
    { lunarYear: 2020, solarDate: '2020-01-25' },
    { lunarYear: 2021, solarDate: '2021-02-12' },
    { lunarYear: 2022, solarDate: '2022-02-01' },
    { lunarYear: 2023, solarDate: '2023-01-22' },
    { lunarYear: 2024, solarDate: '2024-02-10' },
    { lunarYear: 2025, solarDate: '2025-01-29' },
    { lunarYear: 2026, solarDate: '2026-02-17' },
    { lunarYear: 2027, solarDate: '2027-02-06' },
    { lunarYear: 2028, solarDate: '2028-01-26' },
    { lunarYear: 2029, solarDate: '2029-02-13' },
  ];

  it.each(TET_REFERENCE_DATES)(
    'đối chiếu chuẩn Tết Nguyên Đán 01/01/$lunarYear ÂL Việt Nam <-> $solarDate Dương lịch',
    ({ lunarYear, solarDate }) => {
      expect(convertLunarToSolar(1, 1, lunarYear, false)).toBe(solarDate);

      const lunar = solarKeyToLunar(solarDate);
      expect(lunar.day).toBe(1);
      expect(lunar.month).toBe(1);
      expect(lunar.year).toBe(lunarYear);
      expect(lunar.isLeapMonth).toBe(false);
    },
  );

  it('đối chiếu chuẩn Giỗ Tổ Hùng Vương (10/03 ÂL) và Trung Thu (15/08 ÂL) các năm 2024–2026', () => {
    // Giỗ Tổ Hùng Vương 10/03 ÂL
    expect(convertLunarToSolar(10, 3, 2024, false)).toBe('2024-04-18');
    expect(convertLunarToSolar(10, 3, 2025, false)).toBe('2025-04-07');
    expect(convertLunarToSolar(10, 3, 2026, false)).toBe('2026-04-26');

    // Rằm Trung Thu 15/08 ÂL
    expect(convertLunarToSolar(15, 8, 2024, false)).toBe('2024-09-17');
    expect(convertLunarToSolar(15, 8, 2025, false)).toBe('2025-10-06');
    expect(convertLunarToSolar(15, 8, 2026, false)).toBe('2026-09-25');
  });

  it('xác định chính xác tháng nhuận Âm lịch Việt Nam (2020, 2023, 2025, 2028) và ngày đầu tháng nhuận', () => {
    expect(getLunarLeapMonth(2020)).toBe(4);
    expect(getLunarLeapMonth(2023)).toBe(2);
    expect(getLunarLeapMonth(2024)).toBeNull();
    expect(getLunarLeapMonth(2025)).toBe(6);
    expect(getLunarLeapMonth(2026)).toBeNull();
    expect(getLunarLeapMonth(2028)).toBe(5);

    // Mùng 1 tháng 4 nhuận 2020 -> 2020-05-23
    expect(convertLunarToSolar(1, 4, 2020, true)).toBe('2020-05-23');
    expect(convertSolarToLunar(23, 5, 2020)).toMatchObject({
      day: 1,
      month: 4,
      year: 2020,
      isLeapMonth: true,
    });

    // Mùng 1 tháng 2 nhuận 2023 -> 2023-03-22
    expect(convertLunarToSolar(1, 2, 2023, true)).toBe('2023-03-22');

    // Mùng 1 tháng 6 nhuận 2025 -> 2025-07-25
    expect(convertLunarToSolar(1, 6, 2025, true)).toBe('2025-07-25');
    expect(solarKeyToLunar('2025-07-25')).toMatchObject({
      day: 1,
      month: 6,
      year: 2025,
      isLeapMonth: true,
      label: '01/06 nhuận Âm lịch',
    });

    // Mùng 1 tháng 5 nhuận 2028 -> 2028-06-23
    expect(convertLunarToSolar(1, 5, 2028, true)).toBe('2028-06-23');
  });

  it('quy tắc lịch B2-09 — năm nhuận Dương lịch (29/02 -> 28/02 ở năm không nhuận, giữ 29/02 ở năm nhuận)', () => {
    const parsed = parseAndValidateOriginalDate(CalendarType.SOLAR, '2024-02-29');

    const occ2025 = resolveRecurringDateForCalendarYear(parsed, 2025);
    expect(occ2025.solarDate).toBe('2025-02-28');
    expect(occ2025.fallbackRule).toBe('SOLAR_FEB29_TO_FEB28');

    const occ2026 = resolveRecurringDateForCalendarYear(parsed, 2026);
    expect(occ2026.solarDate).toBe('2026-02-28');
    expect(occ2026.fallbackRule).toBe('SOLAR_FEB29_TO_FEB28');

    const occ2028 = resolveRecurringDateForCalendarYear(parsed, 2028);
    expect(occ2028.solarDate).toBe('2028-02-29');
    expect(occ2028.fallbackRule).toBeNull();
  });

  it('quy tắc lịch B2-09 — tháng thiếu Âm lịch (ngày 30 rơi vào tháng thiếu 29 ngày -> chuyển về ngày 29 ÂL)', () => {
    // Tháng Chạp năm Giáp Thìn (2024) và Ất Tỵ (2025) đều là tháng thiếu 29 ngày (không có 30 Tết)
    expect(getLunarMonthMetadata(12, 2024, false)?.daysInMonth).toBe(29);
    expect(getLunarMonthMetadata(12, 2025, false)?.daysInMonth).toBe(29);
    // Tháng Chạp năm Quý Mão (2023) đủ 30 ngày (30 Tết = 2024-02-09)
    expect(getLunarMonthMetadata(12, 2023, false)?.daysInMonth).toBe(30);

    const parsed30Dec = parseAndValidateOriginalDate(CalendarType.LUNAR, '2023-12-30', {
      strictMonthLength: true,
    });
    const occLunar2023 = resolveRecurringDateForCalendarYear(parsed30Dec, 2023);
    expect(occLunar2023.solarDate).toBe('2024-02-09');
    expect(occLunar2023.fallbackRule).toBeNull();

    const occLunar2024 = resolveRecurringDateForCalendarYear(parsed30Dec, 2024);
    expect(occLunar2024.solarDate).toBe('2025-01-28');
    expect(occLunar2024.lunarDate).toMatchObject({ day: 29, month: 12, year: 2024 });
    expect(occLunar2024.fallbackRule).toBe('LUNAR_DAY30_TO_DAY29');

    const occLunar2025 = resolveRecurringDateForCalendarYear(parsed30Dec, 2025);
    expect(occLunar2025.solarDate).toBe('2026-02-16');
    expect(occLunar2025.lunarDate).toMatchObject({ day: 29, month: 12, year: 2025 });
    expect(occLunar2025.fallbackRule).toBe('LUNAR_DAY30_TO_DAY29');
  });

  it('quy tắc lịch B2-09 — tháng nhuận Âm lịch: ngày gốc tháng thường không nhân đôi; ngày gốc tháng nhuận rơi về tháng thường khi năm không nhuận', () => {
    // 1. Ngày gốc tháng 6 thường (15/06 ÂL) trong năm 2025 có tháng 6 nhuận -> chỉ sinh 1 ngày ở tháng 6 thường!
    const regularOccurrences2025 = projectOccurrencesInRange({
      calendar: CalendarType.LUNAR,
      originalDate: '2020-06-15',
      solarDate: null,
      recurringYearly: true,
      fromDate: '2025-01-01',
      toDate: '2025-12-31',
    });
    expect(regularOccurrences2025).toHaveLength(1);
    expect(regularOccurrences2025[0].lunarDate).toMatchObject({
      day: 15,
      month: 6,
      year: 2025,
      isLeapMonth: false,
    });
    expect(regularOccurrences2025[0].solarDate).toBe('2025-07-09');
    expect(regularOccurrences2025[0].fallbackRule).toBeNull();

    // 2. Ngày gốc tháng 6 nhuận (2025-06-15-L):
    //    - Năm 2025 (có tháng 6 nhuận) -> giữ đúng tháng 6 nhuận (2025-08-08)
    //    - Năm 2026 (không có tháng 6 nhuận) -> quy về tháng 6 thường (LUNAR_LEAP_MONTH_TO_REGULAR)
    const parsedLeap = parseAndValidateOriginalDate(CalendarType.LUNAR, '2025-06-15-L', {
      strictMonthLength: true,
    });
    const inLeapYear = resolveRecurringDateForCalendarYear(parsedLeap, 2025);
    expect(inLeapYear.solarDate).toBe('2025-08-08');
    expect(inLeapYear.lunarDate.isLeapMonth).toBe(true);
    expect(inLeapYear.fallbackRule).toBeNull();

    const inNonLeapYear = resolveRecurringDateForCalendarYear(parsedLeap, 2026);
    expect(inNonLeapYear.lunarDate).toMatchObject({
      day: 15,
      month: 6,
      year: 2026,
      isLeapMonth: false,
    });
    expect(inNonLeapYear.solarDate).toBe('2026-07-28');
    expect(inNonLeapYear.fallbackRule).toBe('LUNAR_LEAP_MONTH_TO_REGULAR');
  });

  it('bác bỏ ngày không tồn tại cho sự kiện 1 lần (2026-02-30 dương, 2025-12-30 âm, 2026-06-15-L tháng nhuận không tồn tại)', () => {
    expect(() => resolveOneTimeEventDate(CalendarType.SOLAR, '2026-02-30')).toThrow(
      BadRequestException,
    );
    expect(() => resolveOneTimeEventDate(CalendarType.SOLAR, '2025-02-29')).toThrow(
      BadRequestException,
    );
    expect(() => resolveOneTimeEventDate(CalendarType.LUNAR, '2025-12-30')).toThrow(
      BadRequestException,
    );
    expect(() => resolveOneTimeEventDate(CalendarType.LUNAR, '2026-06-15-L')).toThrow(
      BadRequestException,
    );
  });

  it('tìm kỳ lặp kế tiếp chính xác và tính khoảng cách ngày không lệch múi giờ', () => {
    // Trước Trung Thu 2026 (2026-09-25) -> trả về 2026-09-25
    const beforeMidAutumn = resolveNextRecurringOccurrence(
      CalendarType.LUNAR,
      '1985-08-15',
      '2026-09-20',
    );
    expect(beforeMidAutumn.solarDate).toBe('2026-09-25');

    // Sau Trung Thu 2026 -> tự nhảy sang Trung Thu 2027 (2027-09-15)
    const afterMidAutumn = resolveNextRecurringOccurrence(
      CalendarType.LUNAR,
      '1985-08-15',
      '2026-09-26',
    );
    expect(afterMidAutumn.solarDate).toBe('2027-09-15');
    expect(afterMidAutumn.lunarDate).toMatchObject({ day: 15, month: 8, year: 2027 });

    expect(addDaysToDateKey('2026-09-18', 7)).toBe('2026-09-25');
    expect(diffDaysBetweenDateKeys('2026-09-25', '2026-09-18')).toBe(7);
    expect(diffDaysBetweenDateKeys('2026-09-25', '2026-09-24')).toBe(1);
  });

  describe('isDeathBeforeBirth', () => {
    it('LUNAR 2025-12-15 (dương 2026-02-02), sinh 2026-01-10 -> false', () => {
      expect(
        isDeathBeforeBirth(
          new Date('2026-01-10T00:00:00.000Z'),
          new Date('2025-12-15T00:00:00.000Z'),
          CalendarType.LUNAR,
        ),
      ).toBe(false);
    });

    it('LUNAR 2025-11-10 (dương 2025-12-29), sinh 2026-01-10 -> true', () => {
      expect(
        isDeathBeforeBirth(
          new Date('2026-01-10T00:00:00.000Z'),
          new Date('2025-11-10T00:00:00.000Z'),
          CalendarType.LUNAR,
        ),
      ).toBe(true);
    });

    it('LUNAR 2025-06-25, tháng 6 năm 2025 có nhuận (dương 2025-08-18), sinh 2025-08-10 -> false', () => {
      expect(
        isDeathBeforeBirth(
          new Date('2025-08-10T00:00:00.000Z'),
          new Date('2025-06-25T00:00:00.000Z'),
          CalendarType.LUNAR,
        ),
      ).toBe(false);
    });

    it('LUNAR 2024-12-30, tháng chỉ có 29 ngày (dương 2025-01-28), sinh 2025-01-28 -> false và không ném lỗi', () => {
      expect(
        isDeathBeforeBirth(
          new Date('2025-01-28T00:00:00.000Z'),
          new Date('2024-12-30T00:00:00.000Z'),
          CalendarType.LUNAR,
        ),
      ).toBe(false);
    });

    it('SOLAR và null: 2025-12-15 với sinh 2026-01-10 -> true', () => {
      const birthDate = new Date('2026-01-10T00:00:00.000Z');
      const deathDate = new Date('2025-12-15T00:00:00.000Z');
      expect(isDeathBeforeBirth(birthDate, deathDate, CalendarType.SOLAR)).toBe(true);
      expect(isDeathBeforeBirth(birthDate, deathDate, null)).toBe(true);
    });
  });

  describe('isDeathDateInFuture', () => {
    const now = new Date('2026-12-30T05:00:00.000Z'); // 2026-12-30 giờ Việt Nam

    it('SOLAR và null: quá khứ/hôm nay -> false, tương lai -> true', () => {
      expect(isDeathDateInFuture(new Date('2026-12-29T00:00:00.000Z'), CalendarType.SOLAR, now)).toBe(false);
      expect(isDeathDateInFuture(new Date('2026-12-30T00:00:00.000Z'), CalendarType.SOLAR, now)).toBe(false);
      expect(isDeathDateInFuture(new Date('2026-12-31T00:00:00.000Z'), CalendarType.SOLAR, now)).toBe(true);
      expect(isDeathDateInFuture(new Date('2026-12-31T00:00:00.000Z'), null, now)).toBe(true);
    });

    it('LUNAR 2026-12-15 (dương 2027-01-22) so với hôm nay 2026-12-30 -> true', () => {
      expect(isDeathDateInFuture(new Date('2026-12-15T00:00:00.000Z'), CalendarType.LUNAR, now)).toBe(true);
    });

    it('LUNAR 2026-11-15 (dương 2026-12-23) so với hôm nay 2026-12-30 -> false', () => {
      expect(isDeathDateInFuture(new Date('2026-11-15T00:00:00.000Z'), CalendarType.LUNAR, now)).toBe(false);
    });

    it('LUNAR 2024-12-30 tháng thiếu (kẹp về 29 -> dương 2025-01-28) không ném lỗi', () => {
      expect(isDeathDateInFuture(new Date('2024-12-30T00:00:00.000Z'), CalendarType.LUNAR, now)).toBe(false);
    });
  });
});
