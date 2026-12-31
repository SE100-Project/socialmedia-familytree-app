import { describe, expect, it } from 'vitest';
import { translate, type Language } from './index';
import {
  formatDateDMY,
  formatFullDateTime,
  formatRelative,
  formatRelativeSentence,
} from './relative-time';

function makeT(lang: Language) {
  return (text: string, params?: Record<string, string | number>) => translate(lang, text, params);
}

describe('relative-time', () => {
  const now = new Date(2026, 11, 29, 15, 0, 0); // 29/12/2026 15:00 local

  it('trả về chuỗi rỗng cho giá trị ngày không hợp lệ', () => {
    const tVi = makeT('vi');
    expect(formatRelative(tVi, 'vi', 'not-a-date', now)).toBe('');
    expect(formatRelative(tVi, 'vi', '', now)).toBe('');
    expect(formatRelative(tVi, 'vi', Number.NaN, now)).toBe('');
    expect(formatRelativeSentence(tVi, 'vi', 'invalid', now)).toBe('');
    expect(formatFullDateTime('vi', 'invalid')).toBe('');
    expect(formatDateDMY('invalid')).toBe('');
  });

  it('thời gian tương lai và dưới 1 phút đều trả về vừa xong / just now', () => {
    const tVi = makeT('vi');
    const tEn = makeT('en');
    const future = new Date(now.getTime() + 5 * 60_000);
    const thirtySecAgo = new Date(now.getTime() - 30_000);

    expect(formatRelative(tVi, 'vi', future, now)).toBe('vừa xong');
    expect(formatRelative(tEn, 'en', future, now)).toBe('just now');
    expect(formatRelative(tVi, 'vi', thirtySecAgo, now)).toBe('vừa xong');
    expect(formatRelative(tEn, 'en', thirtySecAgo, now)).toBe('just now');

    expect(formatRelativeSentence(tVi, 'vi', thirtySecAgo, now)).toBe('Vừa xong');
    expect(formatRelativeSentence(tEn, 'en', thirtySecAgo, now)).toBe('Just now');
  });

  it('dưới 60 phút hiển thị số phút trước ở cả hai ngôn ngữ', () => {
    const tVi = makeT('vi');
    const tEn = makeT('en');
    const fiveMinAgo = new Date(now.getTime() - 5 * 60_000);
    const oneMinAgo = new Date(now.getTime() - 60_000);

    expect(formatRelative(tVi, 'vi', oneMinAgo, now)).toBe('1 phút trước');
    expect(formatRelative(tEn, 'en', oneMinAgo, now)).toBe('1 min ago');
    expect(formatRelative(tVi, 'vi', fiveMinAgo, now)).toBe('5 phút trước');
    expect(formatRelative(tEn, 'en', fiveMinAgo, now)).toBe('5 min ago');
  });

  it('cùng ngày hiển thị giờ trước và chia số ít/số nhiều đúng trong tiếng Anh', () => {
    const tVi = makeT('vi');
    const tEn = makeT('en');
    const oneHourAgo = new Date(2026, 11, 29, 14, 0, 0);
    const fourHoursAgo = new Date(2026, 11, 29, 11, 0, 0);

    expect(formatRelative(tVi, 'vi', oneHourAgo, now)).toBe('1 giờ trước');
    expect(formatRelative(tEn, 'en', oneHourAgo, now)).toBe('1 hour ago');
    expect(formatRelative(tVi, 'vi', fourHoursAgo, now)).toBe('4 giờ trước');
    expect(formatRelative(tEn, 'en', fourHoursAgo, now)).toBe('4 hours ago');
  });

  it('23:00 hôm trước xem lúc 01:00 hôm sau (2 giờ) ghi 2 giờ trước; quá 12 giờ hôm trước mới ghi hôm qua', () => {
    const tVi = makeT('vi');
    const tEn = makeT('en');

    const postedLate = new Date(2026, 11, 28, 23, 0, 0);
    const viewedEarly = new Date(2026, 11, 29, 1, 0, 0);
    expect(formatRelative(tVi, 'vi', postedLate, viewedEarly)).toBe('2 giờ trước');
    expect(formatRelative(tEn, 'en', postedLate, viewedEarly)).toBe('2 hours ago');

    const viewedAfter12h = new Date(2026, 11, 29, 12, 0, 0);
    expect(formatRelative(tVi, 'vi', postedLate, viewedAfter12h)).toBe('hôm qua');
    expect(formatRelative(tEn, 'en', postedLate, viewedAfter12h)).toBe('yesterday');
    expect(formatRelativeSentence(tVi, 'vi', postedLate, viewedAfter12h)).toBe('Hôm qua');
    expect(formatRelativeSentence(tEn, 'en', postedLate, viewedAfter12h)).toBe('Yesterday');
  });

  it('từ 2 đến 6 ngày trước hiển thị số ngày trước', () => {
    const tVi = makeT('vi');
    const tEn = makeT('en');
    const threeDaysAgo = new Date(2026, 11, 26, 10, 0, 0);
    const sixDaysAgo = new Date(2026, 11, 23, 10, 0, 0);

    expect(formatRelative(tVi, 'vi', threeDaysAgo, now)).toBe('3 ngày trước');
    expect(formatRelative(tEn, 'en', threeDaysAgo, now)).toBe('3 days ago');
    expect(formatRelative(tVi, 'vi', sixDaysAgo, now)).toBe('6 ngày trước');
    expect(formatRelative(tEn, 'en', sixDaysAgo, now)).toBe('6 days ago');
  });

  it('từ 7 ngày trở lên hiển thị dd/mm/yyyy ở cả hai ngôn ngữ', () => {
    const tVi = makeT('vi');
    const tEn = makeT('en');
    const sevenDaysAgo = new Date(2026, 11, 22, 9, 5, 0);

    expect(formatRelative(tVi, 'vi', sevenDaysAgo, now)).toBe('22/12/2026');
    expect(formatRelative(tEn, 'en', sevenDaysAgo, now)).toBe('22/12/2026');
    expect(formatFullDateTime('vi', sevenDaysAgo)).toBe('22/12/2026, 09:05');
    expect(formatFullDateTime('en', sevenDaysAgo)).toBe('22/12/2026, 09:05');
  });
});
