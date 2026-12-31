import { BadRequestException } from '@nestjs/common';
import { CalendarType } from '@prisma/client';
import { getTodayVietnamDateKey, parseStrictIsoDate, toUtcDateKey } from '../genealogy/genealogy.helpers';

/**
 * Múi giờ lịch Việt Nam (105°E, UTC+7) dùng cho tính toán Sóc và Trung khí theo thuật toán Hồ Ngọc Đức / Jean Meeus.
 */
export const VIETNAM_TZ_OFFSET_HOURS = 7;

export type CalendarFallbackRule =
  | 'SOLAR_FEB29_TO_FEB28'
  | 'LUNAR_DAY30_TO_DAY29'
  | 'LUNAR_LEAP_MONTH_TO_REGULAR';

export interface LunarDateInfo {
  day: number;
  month: number;
  year: number;
  isLeapMonth: boolean;
  /** Nhãn ngắn hiển thị ngày/tháng âm lịch, ví dụ: "15/08 Âm lịch" hoặc "15/06 nhuận Âm lịch" */
  label: string;
  /** Nhãn đầy đủ có năm âm lịch, ví dụ: "15/08/2026 Âm lịch" */
  fullLabel: string;
}

export interface ParsedOriginalDate {
  calendar: CalendarType;
  year: number;
  month: number;
  day: number;
  isLeapMonth: boolean;
  /** Chuỗi chuẩn lưu vào Event.originalDate: YYYY-MM-DD hoặc YYYY-MM-DD-L (tháng nhuận âm lịch) */
  canonical: string;
}

export interface ResolvedOccurrence {
  solarDate: string;
  lunarDate: LunarDateInfo;
  fallbackRule: CalendarFallbackRule | null;
}

const PI = Math.PI;
const LUNAR_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})(?:-([Ll]))?$/;

function floorInt(value: number): number {
  return Math.floor(value);
}

/**
 * Tính Julian Day Number (JDN) từ ngày Dương lịch (dd/mm/yyyy).
 */
export function jdFromDate(dd: number, mm: number, yy: number): number {
  const a = floorInt((14 - mm) / 12);
  const y = yy + 4800 - a;
  const m = mm + 12 * a - 3;
  let jd =
    dd +
    floorInt((153 * m + 2) / 5) +
    365 * y +
    floorInt(y / 4) -
    floorInt(y / 100) +
    floorInt(y / 400) -
    32045;
  if (jd < 2299161) {
    jd = dd + floorInt((153 * m + 2) / 5) + 365 * y + floorInt(y / 4) - 32083;
  }
  return jd;
}

/**
 * Chuyển đổi Julian Day Number (JDN) về ngày Dương lịch [dd, mm, yy].
 */
export function jdToDate(jd: number): [number, number, number] {
  let a: number;
  let b: number;
  let c: number;
  if (jd > 2299160) {
    a = jd + 32044;
    b = floorInt((4 * a + 3) / 146097);
    c = a - floorInt((b * 146097) / 4);
  } else {
    b = 0;
    c = jd + 32082;
  }
  const d = floorInt((4 * c + 3) / 1461);
  const e = c - floorInt((1461 * d) / 4);
  const m = floorInt((5 * e + 2) / 153);
  const day = e - floorInt((153 * m + 2) / 5) + 1;
  const month = m + 3 - 12 * floorInt(m / 10);
  const year = b * 100 + d - 4800 + floorInt(m / 10);
  return [day, month, year];
}

/**
 * Tính ngày Sóc (New Moon) thứ k kể từ 01/01/1900 theo Jean Meeus (Astronomical Algorithms, 1998),
 * quy đổi về Julian Day Number tại múi giờ `timeZone` (mặc định UTC+7 Việt Nam).
 */
function getNewMoonDay(k: number, timeZone = VIETNAM_TZ_OFFSET_HOURS): number {
  const T = k / 1236.85;
  const T2 = T * T;
  const T3 = T2 * T;
  const dr = PI / 180;
  let Jd1 = 2415020.75933 + 29.53058868 * k + 0.0001178 * T2 - 0.000000155 * T3;
  Jd1 += 0.00033 * Math.sin((166.56 + 132.87 * T - 0.009173 * T2) * dr);
  const M = 359.2242 + 29.10535608 * k - 0.0000333 * T2 - 0.00000347 * T3;
  const Mpr = 306.0253 + 385.81691806 * k + 0.0107306 * T2 + 0.00001236 * T3;
  const F = 21.2964 + 390.67050646 * k - 0.0016528 * T2 - 0.00000239 * T3;
  let C1 = (0.1734 - 0.000393 * T) * Math.sin(M * dr) + 0.0021 * Math.sin(2 * dr * M);
  C1 = C1 - 0.4068 * Math.sin(Mpr * dr) + 0.0161 * Math.sin(dr * 2 * Mpr);
  C1 -= 0.0004 * Math.sin(dr * 3 * Mpr);
  C1 = C1 + 0.0104 * Math.sin(dr * 2 * F) - 0.0051 * Math.sin(dr * (M + Mpr));
  C1 = C1 - 0.0074 * Math.sin(dr * (M - Mpr)) + 0.0004 * Math.sin(dr * (2 * F + M));
  C1 = C1 - 0.0004 * Math.sin(dr * (2 * F - M)) - 0.0006 * Math.sin(dr * (2 * F + Mpr));
  C1 = C1 + 0.001 * Math.sin(dr * (2 * F - Mpr)) + 0.0005 * Math.sin(dr * (2 * Mpr + M));
  let deltat: number;
  if (T < -11) {
    deltat = 0.001 + 0.000839 * T + 0.0002261 * T2 - 0.00000845 * T3 - 0.000000081 * T * T3;
  } else {
    deltat = -0.000278 + 0.000265 * T + 0.000262 * T2;
  }
  const JdNew = Jd1 + C1 - deltat;
  return floorInt(JdNew + 0.5 + timeZone / 24);
}

/**
 * Tính cung Hoàng đạo (0..11, mỗi cung 30°) của Mặt Trời tại thời điểm 00:00 địa phương ngày `dayNumber`.
 */
function getSunLongitude(jdn: number, timeZone = VIETNAM_TZ_OFFSET_HOURS): number {
  const T = (jdn - 2451545.5 - timeZone / 24) / 36525;
  const T2 = T * T;
  const dr = PI / 180;
  const M = 357.5291 + 35999.0503 * T - 0.0001559 * T2 - 0.00000048 * T * T2;
  const L0 = 280.46645 + 36000.76983 * T + 0.0003032 * T2;
  let DL = (1.9146 - 0.004817 * T - 0.000014 * T2) * Math.sin(dr * M);
  DL += (0.019993 - 0.000101 * T) * Math.sin(dr * 2 * M) + 0.00029 * Math.sin(dr * 3 * M);
  let L = (L0 + DL) * dr;
  L -= PI * 2 * floorInt(L / (PI * 2));
  return floorInt((L / PI) * 6);
}

/**
 * Tìm ngày mùng 1 tháng 11 Âm lịch (tháng chứa Đông Chí) của năm Dương lịch `yy`.
 */
function getLunarMonth11(yy: number, timeZone = VIETNAM_TZ_OFFSET_HOURS): number {
  const off = jdFromDate(31, 12, yy) - 2415021;
  const k = floorInt(off / 29.530588853);
  let nm = getNewMoonDay(k, timeZone);
  const sunLong = getSunLongitude(nm, timeZone);
  if (sunLong >= 9) {
    nm = getNewMoonDay(k - 1, timeZone);
  }
  return nm;
}

/**
 * Xác định vị trí tháng nhuận (offset kể từ tháng 11 Âm lịch) trong năm có 13 tháng âm lịch.
 */
function getLeapMonthOffset(a11: number, timeZone = VIETNAM_TZ_OFFSET_HOURS): number {
  const k = floorInt((a11 - 2415021.076998695) / 29.530588853 + 0.5);
  let last = 0;
  let i = 1;
  let arc = getSunLongitude(getNewMoonDay(k + i, timeZone), timeZone);
  do {
    last = arc;
    i++;
    arc = getSunLongitude(getNewMoonDay(k + i, timeZone), timeZone);
  } while (arc !== last && i < 14);
  return i - 1;
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatIsoDateParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

export function formatLunarDateInfo(
  day: number,
  month: number,
  year: number,
  isLeapMonth: boolean,
): LunarDateInfo {
  const leapSuffix = isLeapMonth ? ' nhuận' : '';
  return {
    day,
    month,
    year,
    isLeapMonth,
    label: `${pad2(day)}/${pad2(month)}${leapSuffix} Âm lịch`,
    fullLabel: `${pad2(day)}/${pad2(month)}/${year}${leapSuffix} Âm lịch`,
  };
}

/**
 * Chuyển ngày Dương lịch (dd, mm, yy) sang Âm lịch Việt Nam (UTC+7).
 */
export function convertSolarToLunar(
  dd: number,
  mm: number,
  yy: number,
  timeZone = VIETNAM_TZ_OFFSET_HOURS,
): LunarDateInfo {
  const dayNumber = jdFromDate(dd, mm, yy);
  const k = floorInt((dayNumber - 2415021.076998695) / 29.530588853);
  let monthStart = getNewMoonDay(k + 1, timeZone);
  if (monthStart > dayNumber) {
    monthStart = getNewMoonDay(k, timeZone);
  }
  let a11 = getLunarMonth11(yy, timeZone);
  let b11 = a11;
  let lunarYear: number;
  if (a11 >= monthStart) {
    lunarYear = yy;
    a11 = getLunarMonth11(yy - 1, timeZone);
  } else {
    lunarYear = yy + 1;
    b11 = getLunarMonth11(yy + 1, timeZone);
  }
  const lunarDay = dayNumber - monthStart + 1;
  const diff = floorInt((monthStart - a11) / 29);
  let lunarLeap = false;
  let lunarMonth = diff + 11;
  if (b11 - a11 > 365) {
    const leapMonthDiff = getLeapMonthOffset(a11, timeZone);
    if (diff >= leapMonthDiff) {
      lunarMonth = diff + 10;
      if (diff === leapMonthDiff) {
        lunarLeap = true;
      }
    }
  }
  if (lunarMonth > 12) {
    lunarMonth -= 12;
  }
  if (lunarMonth >= 11 && diff < 4) {
    lunarYear -= 1;
  }
  return formatLunarDateInfo(lunarDay, lunarMonth, lunarYear, lunarLeap);
}

/**
 * Chuyển chuỗi ngày Dương lịch ISO (`YYYY-MM-DD`) sang Âm lịch Việt Nam (UTC+7).
 */
export function solarKeyToLunar(solarDateKey: string): LunarDateInfo {
  const date = parseStrictIsoDate(solarDateKey, 'Ngày dương lịch');
  return convertSolarToLunar(date.getUTCDate(), date.getUTCMonth() + 1, date.getUTCFullYear());
}

/**
 * Trả về số tháng nhuận (1..12) của năm Âm lịch `lunarYear`, hoặc `null` nếu năm không nhuận.
 */
export function getLunarLeapMonth(
  lunarYear: number,
  timeZone = VIETNAM_TZ_OFFSET_HOURS,
): number | null {
  const a11 = getLunarMonth11(lunarYear - 1, timeZone);
  const b11 = getLunarMonth11(lunarYear, timeZone);
  if (b11 - a11 <= 365) {
    return null;
  }
  const leapOff = getLeapMonthOffset(a11, timeZone);
  let leapMonth = leapOff - 2;
  if (leapMonth < 0) {
    leapMonth += 12;
  }
  return leapMonth === 0 ? 12 : leapMonth;
}

/**
 * Trả về Julian Day Number của ngày mùng 1 tháng âm lịch `(lunarMonth, lunarYear, isLeapMonth)`
 * và độ dài thực tế (29 hoặc 30 ngày) của tháng đó. Trả `null` nếu năm không có tháng nhuận tương ứng.
 */
export function getLunarMonthMetadata(
  lunarMonth: number,
  lunarYear: number,
  isLeapMonth: boolean,
  timeZone = VIETNAM_TZ_OFFSET_HOURS,
): { monthStartJd: number; daysInMonth: number } | null {
  if (lunarMonth < 1 || lunarMonth > 12) {
    return null;
  }
  let a11: number;
  let b11: number;
  if (lunarMonth < 11) {
    a11 = getLunarMonth11(lunarYear - 1, timeZone);
    b11 = getLunarMonth11(lunarYear, timeZone);
  } else {
    a11 = getLunarMonth11(lunarYear, timeZone);
    b11 = getLunarMonth11(lunarYear + 1, timeZone);
  }
  const k = floorInt(0.5 + (a11 - 2415021.076998695) / 29.530588853);
  let off = lunarMonth - 11;
  if (off < 0) {
    off += 12;
  }

  if (b11 - a11 > 365) {
    const leapOff = getLeapMonthOffset(a11, timeZone);
    let leapMonth = leapOff - 2;
    if (leapMonth < 0) {
      leapMonth += 12;
    }
    if (leapMonth === 0) {
      leapMonth = 12;
    }
    if (isLeapMonth && lunarMonth !== leapMonth) {
      return null;
    }
    if (isLeapMonth || off >= leapOff) {
      off += 1;
    }
  } else if (isLeapMonth) {
    return null;
  }

  const monthStartJd = getNewMoonDay(k + off, timeZone);
  const nextMonthStartJd = getNewMoonDay(k + off + 1, timeZone);
  const daysInMonth = nextMonthStartJd - monthStartJd;
  return { monthStartJd, daysInMonth };
}

/**
 * Chuyển ngày Âm lịch Việt Nam `(lunarDay, lunarMonth, lunarYear, isLeapMonth)` sang chuỗi Dương lịch `YYYY-MM-DD`.
 * Trả `null` nếu tháng nhuận không tồn tại hoặc ngày vượt quá số ngày thực tế của tháng âm lịch đó.
 */
export function convertLunarToSolar(
  lunarDay: number,
  lunarMonth: number,
  lunarYear: number,
  isLeapMonth: boolean,
  timeZone = VIETNAM_TZ_OFFSET_HOURS,
): string | null {
  if (lunarDay < 1 || lunarDay > 30) {
    return null;
  }
  const meta = getLunarMonthMetadata(lunarMonth, lunarYear, isLeapMonth, timeZone);
  if (!meta || lunarDay > meta.daysInMonth) {
    return null;
  }
  const [dd, mm, yy] = jdToDate(meta.monthStartJd + lunarDay - 1);
  return formatIsoDateParts(yy, mm, dd);
}

/**
 * Ngày mất có sớm hơn ngày sinh (luôn là dương lịch) hay không. Ngày mất âm lịch được đổi sang dương trước khi so.
 * Hồ sơ không lưu tháng nhuận, nên năm có tháng nhuận trùng số thì lấy ngày muộn hơn để không chặn nhầm.
 */
export function isDeathBeforeBirth(
  birthDate: Date,
  deathDate: Date,
  deathCalendar: CalendarType | null,
): boolean {
  const birthKey = toUtcDateKey(birthDate);
  const deathKey = toUtcDateKey(deathDate);
  if (deathCalendar !== CalendarType.LUNAR) return deathKey < birthKey;

  const [year, month, day] = deathKey.split('-').map(Number);
  const isLeapMonth = getLunarMonthMetadata(month, year, true) !== null;
  const meta = getLunarMonthMetadata(month, year, isLeapMonth);
  const solarKey =
    meta && convertLunarToSolar(Math.min(day, meta.daysInMonth), month, year, isLeapMonth);
  return solarKey ? solarKey < birthKey : false;
}

/**
 * Ngày mất có nằm sau ngày hiện tại theo giờ Việt Nam hay không.
 * Với ngày âm lịch: quy đổi theo tháng thường (ngày dương sớm nhất có thể) để tránh chặn nhầm năm có tháng nhuận.
 */
export function isDeathDateInFuture(
  deathDate: Date,
  deathCalendar: CalendarType | null,
  now: Date = new Date(),
): boolean {
  const todayKey = getTodayVietnamDateKey(now);
  const deathKey = toUtcDateKey(deathDate);
  if (deathCalendar !== CalendarType.LUNAR) return deathKey > todayKey;

  const [year, month, day] = deathKey.split('-').map(Number);
  const meta = getLunarMonthMetadata(month, year, false);
  const solarKey = meta && convertLunarToSolar(Math.min(day, meta.daysInMonth), month, year, false);
  return solarKey ? solarKey > todayKey : false;
}

/**
 * Kiểm tra xem năm Dương lịch có phải năm nhuận hay không.
 */
export function isSolarLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Phân tích & xác thực chuỗi `originalDate` theo loại lịch `SOLAR` hoặc `LUNAR`.
 * - `SOLAR`: bắt buộc ISO `YYYY-MM-DD` tồn tại thực (chặn 2026-02-30, 2025-02-29).
 * - `LUNAR`: chấp nhận `YYYY-MM-DD` hoặc `YYYY-MM-DD-L` (tháng nhuận). Khi `strictMonthLength = true`
 *   (dùng cho sự kiện 1 lần `recurringYearly = false`), kiểm tra ngày không vượt số ngày thực tế (29/30)
 *   và tháng nhuận phải tồn tại ở năm `YYYY`. Khi `strictMonthLength = false` (dùng cho sự kiện lặp hằng năm),
 *   chấp nhận ngày `1..30` và tháng nhuận để áp dụng quy tắc quy đổi theo từng năm mục tiêu.
 */
export function parseAndValidateOriginalDate(
  calendar: CalendarType,
  rawValue: string,
  options: { strictMonthLength?: boolean; fieldLabel?: string } = {},
): ParsedOriginalDate {
  const { strictMonthLength = true, fieldLabel = 'Ngày sự kiện' } = options;
  const trimmed = rawValue.trim();

  if (calendar === CalendarType.SOLAR) {
    const parsed = parseStrictIsoDate(trimmed, fieldLabel);
    const year = parsed.getUTCFullYear();
    const month = parsed.getUTCMonth() + 1;
    const day = parsed.getUTCDate();
    return {
      calendar,
      year,
      month,
      day,
      isLeapMonth: false,
      canonical: formatIsoDateParts(year, month, day),
    };
  }

  const match = LUNAR_DATE_REGEX.exec(trimmed);
  if (!match) {
    throw new BadRequestException(
      `${fieldLabel} âm lịch phải đúng định dạng YYYY-MM-DD hoặc YYYY-MM-DD-L (tháng nhuận)`,
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const isLeapMonth = Boolean(match[4]);

  if (year < 1800 || year > 2200) {
    throw new BadRequestException(`${fieldLabel} phải nằm trong khoảng năm 1800–2200`);
  }
  if (month < 1 || month > 12) {
    throw new BadRequestException(`${fieldLabel} âm lịch phải có tháng từ 01 đến 12`);
  }
  if (day < 1 || day > 30) {
    throw new BadRequestException(`${fieldLabel} âm lịch phải có ngày từ 01 đến 30`);
  }

  if (strictMonthLength) {
    const meta = getLunarMonthMetadata(month, year, isLeapMonth);
    if (!meta) {
      throw new BadRequestException(
        isLeapMonth
          ? `Năm âm lịch ${year} không có tháng ${pad2(month)} nhuận`
          : `${fieldLabel} âm lịch không hợp lệ`,
      );
    }
    if (day > meta.daysInMonth) {
      throw new BadRequestException(
        `Tháng ${pad2(month)}${isLeapMonth ? ' nhuận' : ''} âm lịch năm ${year} chỉ có ${meta.daysInMonth} ngày`,
      );
    }
  }

  return {
    calendar,
    year,
    month,
    day,
    isLeapMonth,
    canonical: `${formatIsoDateParts(year, month, day)}${isLeapMonth ? '-L' : ''}`,
  };
}

/**
 * Quy đổi ngày gốc của sự kiện 1 lần (`recurringYearly = false`) sang ngày Dương lịch & Âm lịch tương ứng.
 */
export function resolveOneTimeEventDate(
  calendar: CalendarType,
  rawOriginalDate: string,
): { parsed: ParsedOriginalDate; occurrence: ResolvedOccurrence } {
  const parsed = parseAndValidateOriginalDate(calendar, rawOriginalDate, {
    strictMonthLength: true,
    fieldLabel: 'Ngày sự kiện',
  });

  if (calendar === CalendarType.SOLAR) {
    return {
      parsed,
      occurrence: {
        solarDate: parsed.canonical,
        lunarDate: convertSolarToLunar(parsed.day, parsed.month, parsed.year),
        fallbackRule: null,
      },
    };
  }

  const solarDate = convertLunarToSolar(parsed.day, parsed.month, parsed.year, parsed.isLeapMonth);
  if (!solarDate) {
    throw new BadRequestException('Không thể quy đổi ngày âm lịch sang dương lịch');
  }

  return {
    parsed,
    occurrence: {
      solarDate,
      lunarDate: formatLunarDateInfo(parsed.day, parsed.month, parsed.year, parsed.isLeapMonth),
      fallbackRule: null,
    },
  };
}

/**
 * Quy tắc lịch B2-09 (UC-15): Quy đổi một ngày lặp hằng năm (âm hoặc dương) cho một **năm lịch cụ thể**:
 * - Với `SOLAR`: năm `targetCalendarYear` là năm Dương lịch. Nếu ngày gốc là `29/02` và năm mục tiêu
 *   không nhuận → quy đổi về `28/02` (`SOLAR_FEB29_TO_FEB28`).
 * - Với `LUNAR`: năm `targetCalendarYear` là năm Âm lịch:
 *   1. Ngày gốc là tháng thường → luôn lấy tháng thường (không nhân đôi khi năm có tháng nhuận).
 *   2. Ngày gốc là tháng nhuận → nếu năm mục tiêu có đúng tháng nhuận đó thì giữ nguyên; nếu không có
 *      thì chuyển sang tháng thường cùng số (`LUNAR_LEAP_MONTH_TO_REGULAR`).
 *   3. Ngày gốc là ngày 30 nhưng tháng âm lịch mục tiêu là tháng thiếu (29 ngày) → chuyển về ngày 29
 *      (`LUNAR_DAY30_TO_DAY29`).
 */
export function resolveRecurringDateForCalendarYear(
  parsed: ParsedOriginalDate,
  targetCalendarYear: number,
): ResolvedOccurrence {
  if (parsed.calendar === CalendarType.SOLAR) {
    let day = parsed.day;
    let fallbackRule: CalendarFallbackRule | null = null;
    if (parsed.month === 2 && parsed.day === 29 && !isSolarLeapYear(targetCalendarYear)) {
      day = 28;
      fallbackRule = 'SOLAR_FEB29_TO_FEB28';
    }
    const solarDate = formatIsoDateParts(targetCalendarYear, parsed.month, day);
    return {
      solarDate,
      lunarDate: convertSolarToLunar(day, parsed.month, targetCalendarYear),
      fallbackRule,
    };
  }

  // Lịch âm: ưu tiên giữ tháng nhuận nếu ngày gốc là tháng nhuận và năm mục tiêu có tháng nhuận đó
  let effectiveLeap = parsed.isLeapMonth;
  let fallbackRule: CalendarFallbackRule | null = null;
  let meta = getLunarMonthMetadata(parsed.month, targetCalendarYear, effectiveLeap);

  if (!meta && effectiveLeap) {
    effectiveLeap = false;
    fallbackRule = 'LUNAR_LEAP_MONTH_TO_REGULAR';
    meta = getLunarMonthMetadata(parsed.month, targetCalendarYear, false);
  }

  if (!meta) {
    throw new BadRequestException(
      `Không thể tính ngày âm lịch ${pad2(parsed.day)}/${pad2(parsed.month)} cho năm ${targetCalendarYear}`,
    );
  }

  let effectiveDay = parsed.day;
  if (effectiveDay > meta.daysInMonth) {
    effectiveDay = meta.daysInMonth;
    fallbackRule = 'LUNAR_DAY30_TO_DAY29';
  }

  const solarDate = convertLunarToSolar(
    effectiveDay,
    parsed.month,
    targetCalendarYear,
    effectiveLeap,
  );
  if (!solarDate) {
    throw new BadRequestException('Không thể quy đổi ngày lặp âm lịch sang dương lịch');
  }

  return {
    solarDate,
    lunarDate: formatLunarDateInfo(effectiveDay, parsed.month, targetCalendarYear, effectiveLeap),
    fallbackRule,
  };
}

/**
 * Tìm ngày xảy ra kế tiếp (tính từ `referenceSolarDate`, mặc định hôm nay giờ Việt Nam)
 * cho sự kiện lặp hằng năm (`recurringYearly = true`).
 */
export function resolveNextRecurringOccurrence(
  calendar: CalendarType,
  rawOriginalDate: string,
  referenceSolarDate: string = getTodayVietnamDateKey(),
): ResolvedOccurrence {
  const parsed = parseAndValidateOriginalDate(calendar, rawOriginalDate, {
    strictMonthLength: false,
    fieldLabel: 'Ngày sự kiện',
  });
  const refYear = Number(referenceSolarDate.slice(0, 4));
  const candidateYears =
    calendar === CalendarType.LUNAR
      ? [refYear - 1, refYear, refYear + 1, refYear + 2]
      : [refYear, refYear + 1];

  const occurrences = candidateYears
    .map((y) => resolveRecurringDateForCalendarYear(parsed, y))
    .sort((a, b) => a.solarDate.localeCompare(b.solarDate));

  const next = occurrences.find((occ) => occ.solarDate >= referenceSolarDate);
  return next ?? occurrences[occurrences.length - 1];
}

/**
 * Chiếu tất cả lần xảy ra của một sự kiện (lặp hằng năm hoặc 1 lần) trong khoảng ngày Dương lịch `[fromDate, toDate]`.
 * Với mỗi năm âm/dương lịch chỉ sinh tối đa 1 occurrence hợp lệ theo quy tắc lịch B2-09.
 */
export function projectOccurrencesInRange(params: {
  calendar: CalendarType;
  originalDate: string;
  solarDate: Date | string | null;
  recurringYearly: boolean;
  fromDate: string;
  toDate: string;
}): ResolvedOccurrence[] {
  const { calendar, originalDate, solarDate, recurringYearly, fromDate, toDate } = params;
  if (fromDate > toDate) {
    return [];
  }

  if (!recurringYearly) {
    let resolvedSolar: string | null = null;
    if (solarDate instanceof Date) {
      resolvedSolar = toUtcDateKey(solarDate);
    } else if (typeof solarDate === 'string' && solarDate.trim().length >= 10) {
      resolvedSolar = solarDate.trim().slice(0, 10);
    } else {
      resolvedSolar = resolveOneTimeEventDate(calendar, originalDate).occurrence.solarDate;
    }
    if (!resolvedSolar || resolvedSolar < fromDate || resolvedSolar > toDate) {
      return [];
    }
    return [
      {
        solarDate: resolvedSolar,
        lunarDate: solarKeyToLunar(resolvedSolar),
        fallbackRule: null,
      },
    ];
  }

  const parsed = parseAndValidateOriginalDate(calendar, originalDate, {
    strictMonthLength: false,
    fieldLabel: 'Ngày sự kiện',
  });
  const startYear = Number(fromDate.slice(0, 4));
  const endYear = Number(toDate.slice(0, 4));

  // Với lịch âm: ngày tháng 11/12 âm của năm (startYear - 1) có thể rơi vào tháng 1/2 dương của startYear
  const minCandidateYear = calendar === CalendarType.LUNAR ? startYear - 1 : startYear;
  const maxCandidateYear = calendar === CalendarType.LUNAR ? endYear + 1 : endYear;

  const seenSolarDates = new Set<string>();
  const results: ResolvedOccurrence[] = [];

  for (let year = minCandidateYear; year <= maxCandidateYear; year++) {
    const occ = resolveRecurringDateForCalendarYear(parsed, year);
    if (occ.solarDate >= fromDate && occ.solarDate <= toDate && !seenSolarDates.has(occ.solarDate)) {
      seenSolarDates.add(occ.solarDate);
      results.push(occ);
    }
  }

  results.sort((a, b) => a.solarDate.localeCompare(b.solarDate));
  return results;
}

/**
 * Cộng/trừ số ngày vào chuỗi ngày ISO `YYYY-MM-DD`.
 */
export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const date = parseStrictIsoDate(dateKey, 'Ngày');
  date.setUTCDate(date.getUTCDate() + deltaDays);
  return toUtcDateKey(date);
}

/**
 * Tính hiệu số ngày `targetDateKey - referenceDateKey` (theo ngày dương lịch thuần, không lệch DST/giờ).
 */
export function diffDaysBetweenDateKeys(targetDateKey: string, referenceDateKey: string): number {
  const target = parseStrictIsoDate(targetDateKey, 'Ngày đích');
  const reference = parseStrictIsoDate(referenceDateKey, 'Ngày mốc');
  return Math.round((target.getTime() - reference.getTime()) / 86_400_000);
}

/**
 * Định dạng nhãn ngày gốc thân thiện tiếng Việt cho UI-15 / UI-16.
 */
export function formatOriginalDateLabel(
  calendar: CalendarType,
  originalDate: string,
  recurringYearly: boolean,
): string {
  try {
    const parsed = parseAndValidateOriginalDate(calendar, originalDate, {
      strictMonthLength: false,
    });
    const suffix = calendar === CalendarType.LUNAR ? 'Âm lịch' : 'Dương lịch';
    const leap = parsed.isLeapMonth ? ' nhuận' : '';
    if (recurringYearly) {
      return `${pad2(parsed.day)}/${pad2(parsed.month)}${leap} (${suffix} hằng năm)`;
    }
    return `${pad2(parsed.day)}/${pad2(parsed.month)}/${parsed.year}${leap} (${suffix})`;
  } catch {
    return originalDate;
  }
}

/**
 * Trả về ngày bắt đầu và ngày kết thúc của 1 tháng Dương lịch (`YYYY-MM-01` .. `YYYY-MM-lastDay`).
 */
export function getSolarMonthBounds(year: number, month: number): { from: string; to: string } {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    from: formatIsoDateParts(year, month, 1),
    to: formatIsoDateParts(year, month, lastDay),
  };
}
