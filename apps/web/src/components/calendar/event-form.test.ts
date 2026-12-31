import { describe, expect, it } from 'vitest';
import type { EventView } from '../../lib/events-api';
import {
  CLAN_TARGET,
  eventToFormValues,
  hasLeapMonth,
  makeEventDefaults,
  pickOccurrence,
  previewOccurrence,
  readDate,
  readDateAnyYear,
  switchCalendar,
  toCreatePayload,
  toUpdatePayload,
  validateDate,
  validateEventForm,
  type EventDateValue,
} from './event-form';

const t = (text: string, params: Record<string, string | number> = {}) =>
  text.replace(/\{(\w+)\}/g, (_, key) => String(params[key]));

const lunar = (day: number, month: number, year: number, isLeapMonth = false): EventDateValue => ({
  calendar: 'LUNAR',
  solar: '',
  day: String(day),
  month: String(month),
  year: String(year),
  isLeapMonth,
});

const event = {
  id: 'e1',
  title: 'Họp chi',
  branchId: 'b1',
  calendar: 'LUNAR',
  originalDate: '2025-06-15-L',
  recurringYearly: true,
  solarDate: '2027-07-18',
  location: 'Nhà ông Khải',
  description: null,
} as EventView;

describe('ô ngày sự kiện', () => {
  it('đổi loại lịch hai chiều giữ nguyên ngày', () => {
    const solar = makeEventDefaults(CLAN_TARGET, '2025-08-08').date;
    const toLunar = switchCalendar(solar, 'LUNAR');
    expect(toLunar).toEqual(lunar(15, 6, 2025, true));
    expect(switchCalendar(toLunar, 'SOLAR').solar).toBe('2025-08-08');
    expect(switchCalendar({ ...solar, solar: '' }, 'LUNAR')).toMatchObject({
      calendar: 'LUNAR',
      day: '',
    });
  });

  it('ô tháng nhuận chỉ có khi năm đó nhuận đúng tháng', () => {
    expect(hasLeapMonth(lunar(1, 6, 2025))).toBe(true);
    expect(hasLeapMonth(lunar(1, 5, 2025))).toBe(false);
    expect(hasLeapMonth(lunar(1, 6, 2026))).toBe(false);
    expect(hasLeapMonth({ ...lunar(1, 6, 2025), year: '20' })).toBe(false);
  });

  it('báo lỗi khi thiếu ngày, sai năm, tháng thiếu; lặp hằng năm thì cho ngày 30', () => {
    expect(validateDate(t, makeEventDefaults('', null).date, false)).toBe('Vui lòng chọn ngày');
    const noYear = { ...lunar(10, 3, 2027), year: '' };
    expect(validateDate(t, noYear, true)).toBe('Nhập thêm năm âm lịch');
    expect(validateDate(t, lunar(1, 1, 1700), false)).toBe('Năm phải từ 1800 đến 2200');
    expect(validateDate(t, lunar(30, 12, 2025), false)).toBe('Tháng này âm lịch chỉ có 29 ngày');
    expect(validateDate(t, lunar(30, 12, 2025), true)).toBeUndefined();
  });

  it('sự kiện không lặp: chọn tháng nhuận mà năm đó không có thì báo lỗi', () => {
    expect(validateDate(t, lunar(5, 6, 2026, true), false)).toBe(
      'Năm này không có tháng nhuận đã chọn',
    );
    expect(validateDate(t, lunar(5, 6, 2025, true), false)).toBeUndefined();
    expect(validateDate(t, lunar(5, 6, 2026, true), true)).toBeUndefined();
  });

  it('ngày giỗ của người mất trước năm 1800: vẫn đọc được và có xem trước, validateDate vẫn chặn năm', () => {
    const old = lunar(10, 3, 1750);
    expect(readDate(old)).toBeNull();
    expect(readDateAnyYear(old)).toMatchObject({
      calendar: 'LUNAR',
      year: 1750,
      month: 3,
      day: 10,
    });
    const solar = { ...makeEventDefaults('', '2025-08-08').date, solar: '1750-03-10' };
    expect(readDateAnyYear(solar)).toMatchObject({ calendar: 'SOLAR', year: 1750 });
    expect(validateDate(t, old, true)).toBe('Năm phải từ 1800 đến 2200');
    expect(previewOccurrence(old, true, '2026-12-30')?.solarDate).toMatch(/^2027-/);
  });

  it('xem trước: một lần lấy đúng ngày, hằng năm lấy lần gần nhất', () => {
    expect(previewOccurrence(lunar(15, 6, 2025, true), false, '2026-12-30')?.solarDate).toBe(
      '2025-08-08',
    );
    expect(previewOccurrence(lunar(1, 1, 1980), true, '2026-12-30')?.solarDate).toBe('2027-02-06');
  });
});

describe('dữ liệu gửi đi', () => {
  it('tạo: tháng nhuận có đuôi -L, ô trống gửi null', () => {
    expect(
      toCreatePayload({
        ...makeEventDefaults('b1', null),
        title: ' Họp chi ',
        date: lunar(5, 6, 2025, true),
      }),
    ).toEqual({
      title: 'Họp chi',
      description: null,
      location: null,
      scope: 'TRONG_CHI',
      branchId: 'b1',
      calendar: 'LUNAR',
      originalDate: '2025-06-05-L',
      recurringYearly: false,
    });
  });

  it('sửa: chỉ gửi trường đã đổi', () => {
    const baseline = eventToFormValues(event);
    expect(toUpdatePayload(baseline, { ...baseline })).toEqual({});
    expect(toUpdatePayload(baseline, { ...baseline, title: 'Họp chi ' })).toEqual({});
    expect(toUpdatePayload(baseline, { ...baseline, location: '', target: CLAN_TARGET })).toEqual({
      location: null,
      scope: 'TOAN_HO',
      branchId: null,
    });
    expect(toUpdatePayload(baseline, { ...baseline, date: lunar(15, 6, 2025, false) })).toEqual({
      calendar: 'LUNAR',
      originalDate: '2025-06-15',
    });
  });

  it('thiếu tên, thiếu chi, thiếu ngày', () => {
    expect(validateEventForm(t, makeEventDefaults('', null))).toEqual({
      title: 'Tên sự kiện không được để trống',
      target: 'Vui lòng chọn chi',
      date: 'Vui lòng chọn ngày',
    });
  });
});

describe('kỳ đang xem', () => {
  it('lấy ngày trên đường dẫn khi đúng là một kỳ, sai thì lấy lần tới', () => {
    const next = {
      solarDate: '2027-07-18',
      lunarDate: { day: 15, month: 6, year: 2027, isLeapMonth: false },
      fallbackRule: 'LUNAR_LEAP_MONTH_TO_REGULAR' as const,
    };
    const detail = { ...event, nextOccurrence: next };
    expect(pickOccurrence(detail, '2025-08-08')).toMatchObject({
      solarDate: '2025-08-08',
      fallbackRule: null,
    });
    expect(pickOccurrence(detail, '2026-07-28')?.fallbackRule).toBe('LUNAR_LEAP_MONTH_TO_REGULAR');
    for (const wrong of ['2026-07-29', 'abc', null]) {
      expect(pickOccurrence(detail, wrong)).toBe(next);
    }
    expect(pickOccurrence({ ...event, nextOccurrence: null }, null)?.solarDate).toBe('2027-07-18');
  });

  it('ngày âm cuối năm rơi sang năm dương sau vẫn nhận ra', () => {
    const late = { ...event, originalDate: '1990-12-20', nextOccurrence: null };
    expect(pickOccurrence(late, '2027-01-27')?.solarDate).toBe('2027-01-27');
  });
});
