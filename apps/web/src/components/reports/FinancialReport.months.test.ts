import { describe, expect, it } from 'vitest';
import { buildMonthsInPeriod, countPeriodMonths } from './FinancialReport';

describe('chia kỳ báo cáo theo tháng', () => {
  it('kỳ trọn tháng: mọi tháng gọi theo { month }', () => {
    const months = buildMonthsInPeriod('2026-01-01', '2026-03-31');
    expect(months.map((m) => m.query)).toEqual([
      { month: '2026-01' },
      { month: '2026-02' },
      { month: '2026-03' },
    ]);
    expect(months.map((m) => [m.year, m.monthNum])).toEqual([
      [2026, 1],
      [2026, 2],
      [2026, 3],
    ]);
  });

  it('tháng Hai nhuận được tính trọn đến ngày 29', () => {
    expect(buildMonthsInPeriod('2024-02-01', '2024-02-29')[0]?.query).toEqual({
      month: '2024-02',
    });
    expect(buildMonthsInPeriod('2024-02-01', '2024-02-28')[0]?.query).toEqual({
      from: '2024-02-01',
      to: '2024-02-28',
    });
  });

  it('kỳ lẻ hai đầu: tháng đầu và tháng cuối bị kẹp vào kỳ, tháng giữa vẫn trọn', () => {
    expect(buildMonthsInPeriod('2026-01-15', '2026-03-10').map((m) => m.query)).toEqual([
      { from: '2026-01-15', to: '2026-01-31' },
      { month: '2026-02' },
      { from: '2026-03-01', to: '2026-03-10' },
    ]);
  });

  it('kỳ nằm trong một tháng: một cột, kẹp cả hai đầu', () => {
    expect(buildMonthsInPeriod('2026-02-10', '2026-02-20').map((m) => m.query)).toEqual([
      { from: '2026-02-10', to: '2026-02-20' },
    ]);
  });

  it('kỳ dài hơn 12 tháng: chỉ lấy 12 tháng cuối, tháng cuối lẻ vẫn bị kẹp', () => {
    const months = buildMonthsInPeriod('2025-01-15', '2026-06-20');
    expect(countPeriodMonths('2025-01-15', '2026-06-20')).toBe(18);
    expect(months).toHaveLength(12);
    expect(months[0]).toMatchObject({ key: '2025-07', query: { month: '2025-07' } });
    expect(months[11]).toMatchObject({
      key: '2026-06',
      query: { from: '2026-06-01', to: '2026-06-20' },
    });
  });

  it('đúng 12 tháng thì không bị coi là dài hơn 12 tháng', () => {
    expect(countPeriodMonths('2025-07-01', '2026-06-30')).toBe(12);
    expect(buildMonthsInPeriod('2025-07-01', '2026-06-30')).toHaveLength(12);
  });

  it('kỳ sai định dạng hoặc ngược thì rỗng', () => {
    expect(buildMonthsInPeriod('abc', '2026-01-01')).toEqual([]);
    expect(buildMonthsInPeriod('2026-02-01', '2026-01-01')).toEqual([]);
    expect(countPeriodMonths('2026-02-01', '2026-01-01')).toBe(0);
  });
});
