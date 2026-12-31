import { describe, expect, it } from 'vitest';
import { isDeathBeforeBirth } from './death-date';

describe('isDeathBeforeBirth', () => {
  it('chấp nhận ngày mất âm lịch có chuỗi nhỏ hơn ngày sinh dương lịch nhưng xảy ra sau', () => {
    expect(isDeathBeforeBirth('2026-01-10', '2025-12-15', 'LUNAR')).toBe(false);
  });

  it('chặn ngày mất âm lịch thực sự xảy ra trước ngày sinh dương lịch', () => {
    expect(isDeathBeforeBirth('2026-01-10', '2025-11-10', 'LUNAR')).toBe(true);
  });

  it('ưu tiên tháng nhuận để không chặn nhầm khi năm âm lịch có tháng nhuận trùng số', () => {
    expect(isDeathBeforeBirth('2025-08-10', '2025-06-25', 'LUNAR')).toBe(false);
  });

  it('quy ngày vượt độ dài tháng âm về ngày cuối tháng trước khi đổi sang dương lịch', () => {
    expect(isDeathBeforeBirth('2025-01-28', '2024-12-30', 'LUNAR')).toBe(false);
  });

  it('so chuỗi trực tiếp khi lịch ngày mất là dương lịch hoặc không xác định', () => {
    expect(isDeathBeforeBirth('2026-01-10', '2025-12-15', 'SOLAR')).toBe(true);
    expect(isDeathBeforeBirth('2026-01-10', '2025-12-15', null)).toBe(true);
    expect(isDeathBeforeBirth('2026-01-10', '2025-12-15', undefined)).toBe(true);
  });

  it('xử lý đúng khi ngày sinh là chuỗi ISO đầy đủ', () => {
    expect(isDeathBeforeBirth('2026-01-10T00:00:00.000Z', '2025-12-15', 'LUNAR')).toBe(false);
    expect(isDeathBeforeBirth('2026-01-10T00:00:00.000Z', '2025-11-10', 'LUNAR')).toBe(true);
    expect(isDeathBeforeBirth('2026-01-10T00:00:00.000Z', '2025-12-15', 'SOLAR')).toBe(true);
  });

  it('xử lý được ngày âm lịch không tồn tại trên dương lịch như 30 tháng 2', () => {
    expect(isDeathBeforeBirth('2025-03-01', '2025-02-30', 'LUNAR')).toBe(false);
    expect(isDeathBeforeBirth('2025-04-15', '2025-02-30', 'LUNAR')).toBe(true);
  });
});
