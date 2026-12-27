import { describe, expect, it } from 'vitest';
import { DAY_MS, formatRelativeTime, REACTION_LABELS } from './feed-format';

describe('feed-format', () => {
  it('định dạng thời gian tương đối theo phút, giờ và ngày tiếng Việt', () => {
    const now = new Date('2026-12-27T12:00:00Z').getTime();
    expect(formatRelativeTime(now - 30_000, now)).toBe('Vừa xong');
    expect(formatRelativeTime(now - 15 * 60_000, now)).toBe('15 phút trước');
    expect(formatRelativeTime(now - 3 * 3600_000, now)).toBe('3 giờ trước');
    expect(formatRelativeTime(now - 2 * DAY_MS, now)).toBe(
      new Date(now - 2 * DAY_MS).toLocaleDateString('vi-VN'),
    );
  });

  it('có đủ nhãn cảm xúc tiếng Việt cho 4 loại phản ứng', () => {
    expect(REACTION_LABELS).toEqual({
      LOVE: 'Yêu thích',
      LIKE: 'Thích',
      CARE: 'Thương',
      JOY: 'Vui',
    });
  });
});
