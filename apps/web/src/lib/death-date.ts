import { getLunarMonthLength, lunarToSolar, type CalendarType } from './lunar';

/**
 * Ngày mất có sớm hơn ngày sinh (luôn là dương lịch) hay không. Ngày mất âm lịch được đổi sang dương trước khi so.
 * Hồ sơ không lưu tháng nhuận, nên năm có tháng nhuận trùng số thì lấy ngày muộn hơn để không chặn nhầm.
 */
export function isDeathBeforeBirth(
  birthDate: string,
  deathDate: string,
  deathCalendar: CalendarType | null | undefined,
): boolean {
  const birthKey = birthDate.slice(0, 10);
  const deathKey = deathDate.slice(0, 10);
  if (!birthKey || !deathKey) return false;
  if (deathCalendar !== 'LUNAR') {
    return deathKey < birthKey;
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(deathKey);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leapLength = getLunarMonthLength(month, year, true);
  const isLeapMonth = leapLength !== null;
  const monthLength = leapLength ?? getLunarMonthLength(month, year, false);
  if (monthLength === null) return false;

  const solarDeath = lunarToSolar(Math.min(day, monthLength), month, year, isLeapMonth);
  if (!solarDeath) return false;

  return solarDeath < birthKey;
}
