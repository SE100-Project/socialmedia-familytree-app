import { describe, expect, it } from 'vitest';
import {
  addDays,
  canChiYear,
  daysBetween,
  formatOriginalDate,
  getLunarLeapMonth,
  getLunarMonthLength,
  lunarMonthName,
  lunarToSolar,
  parseDateKey,
  parseOriginalDate,
  resolveYearlyDate,
  solarToLunar,
  weekdayIndex,
  yearlyDatesInRange,
} from './lunar';

describe('lịch âm phía web', () => {
  it.each([
    ['2026-02-17', { day: 1, month: 1, year: 2026, isLeapMonth: false }],
    ['2027-02-06', { day: 1, month: 1, year: 2027, isLeapMonth: false }],
    ['2026-12-23', { day: 15, month: 11, year: 2026, isLeapMonth: false }],
    ['2020-05-23', { day: 1, month: 4, year: 2020, isLeapMonth: true }],
    ['2025-07-25', { day: 1, month: 6, year: 2025, isLeapMonth: true }],
  ])('%s đổi sang âm đúng', (key, expected) => {
    expect(solarToLunar(key)).toEqual(expected);
  });

  it('tháng nhuận và số ngày của tháng', () => {
    expect([2020, 2023, 2024, 2025, 2026, 2028].map((y) => getLunarLeapMonth(y))).toEqual([
      4,
      2,
      null,
      6,
      null,
      5,
    ]);
    expect(getLunarMonthLength(12, 2023)).toBe(30);
    expect(getLunarMonthLength(12, 2025)).toBe(29);
    expect(getLunarMonthLength(6, 2026, true)).toBeNull();
    expect(lunarToSolar(30, 12, 2025)).toBeNull();
    expect(lunarToSolar(1, 5, 2028, true)).toBe('2028-06-23');
  });

  it('đổi đi đổi lại mọi ngày từ 2025 tới 2028 ra đúng ngày ban đầu', () => {
    for (let key = '2025-01-01'; key <= '2028-12-31'; key = addDays(key, 1)) {
      const lunar = solarToLunar(key);
      expect(lunarToSolar(lunar.day, lunar.month, lunar.year, lunar.isLeapMonth)).toBe(key);
    }
  });

  it('tên năm, tên tháng', () => {
    expect([2024, 2025, 2026, 2027].map(canChiYear)).toEqual([
      'Giáp Thìn',
      'Ất Tỵ',
      'Bính Ngọ',
      'Đinh Mùi',
    ]);
    expect([lunarMonthName(1), lunarMonthName(11), lunarMonthName(12)]).toEqual([
      'Giêng',
      '11',
      'Chạp',
    ]);
    expect(lunarMonthName(6, true)).toBe('6 nhuận');
  });

  it('ba quy tắc lùi ngày giống máy chủ', () => {
    const feb29 = parseOriginalDate('SOLAR', '2024-02-29')!;
    expect(resolveYearlyDate(feb29, 2026)).toMatchObject({
      solarDate: '2026-02-28',
      fallbackRule: 'SOLAR_FEB29_TO_FEB28',
    });
    expect(resolveYearlyDate(feb29, 2028)?.fallbackRule).toBeNull();

    const dec30 = parseOriginalDate('LUNAR', '2023-12-30')!;
    expect(resolveYearlyDate(dec30, 2025)).toMatchObject({
      solarDate: '2026-02-16',
      fallbackRule: 'LUNAR_DAY30_TO_DAY29',
    });

    const leap = parseOriginalDate('LUNAR', '2025-06-15-L')!;
    expect(resolveYearlyDate(leap, 2025)?.solarDate).toBe('2025-08-08');
    expect(resolveYearlyDate(leap, 2026)).toMatchObject({
      solarDate: '2026-07-28',
      fallbackRule: 'LUNAR_LEAP_MONTH_TO_REGULAR',
    });
  });

  it('mỗi năm một kỳ, kể cả khi ngày âm rơi sang năm dương sau', () => {
    const regular = parseOriginalDate('LUNAR', '2020-06-15')!;
    expect(yearlyDatesInRange(regular, '2025-01-01', '2025-12-31').map((o) => o.solarDate)).toEqual(
      ['2025-07-09'],
    );
    const late = parseOriginalDate('LUNAR', '1990-12-20')!;
    expect(yearlyDatesInRange(late, '2026-12-30', '2027-12-29').map((o) => o.solarDate)).toEqual([
      '2027-01-27',
    ]);
  });

  it('đọc, viết ngày gốc và phép tính ngày', () => {
    expect(parseDateKey('2026-02-30')).toBeNull();
    expect(parseOriginalDate('SOLAR', '2025-02-29')).toBeNull();
    expect(parseOriginalDate('LUNAR', '2026-13-01')).toBeNull();
    expect(formatOriginalDate(parseOriginalDate('LUNAR', '2025-06-15-l')!)).toBe('2025-06-15-L');
    expect(addDays('2026-12-30', 7)).toBe('2027-01-06');
    expect(daysBetween('2026-12-30', '2027-02-06')).toBe(38);
    expect(weekdayIndex('2026-12-28')).toBe(0);
    expect(weekdayIndex('2027-01-03')).toBe(6);
  });
});
