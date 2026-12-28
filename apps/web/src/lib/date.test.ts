import { describe, expect, it } from 'vitest';
import { getTodayVietnamDateKey } from './date';

describe('getTodayVietnamDateKey', () => {
  it('formats date in Asia/Ho_Chi_Minh timezone across UTC day boundaries', () => {
    // 2026-05-01 18:00:00 UTC is 2026-05-02 01:00:00 ICT (UTC+7)
    expect(getTodayVietnamDateKey(new Date('2026-05-01T18:00:00Z'))).toBe('2026-05-02');
    // 2026-05-01 16:59:59 UTC is 2026-05-01 23:59:59 ICT (UTC+7)
    expect(getTodayVietnamDateKey(new Date('2026-05-01T16:59:59Z'))).toBe('2026-05-01');
  });

  it('handles year rollover in UTC+7', () => {
    // 2026-12-31 17:00:00 UTC is 2027-01-01 00:00:00 ICT
    expect(getTodayVietnamDateKey(new Date('2026-12-31T17:00:00Z'))).toBe('2027-01-01');
  });
});
