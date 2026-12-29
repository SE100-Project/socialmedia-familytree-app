/**
 * Lịch âm Việt Nam (múi giờ +7) phía web. Thuật toán chép nguyên từ
 * `apps/api/src/events/lunar-calendar.ts` để hai bên luôn ra cùng một ngày; sửa bên đó thì sửa ở đây.
 * Ngày dương dùng chuỗi `YYYY-MM-DD`, không dùng giờ của máy.
 */
export type CalendarType = 'SOLAR' | 'LUNAR';

export type CalendarFallbackRule =
  'SOLAR_FEB29_TO_FEB28' | 'LUNAR_DAY30_TO_DAY29' | 'LUNAR_LEAP_MONTH_TO_REGULAR';

export interface LunarDate {
  day: number;
  month: number;
  year: number;
  isLeapMonth: boolean;
}

export interface OccurrenceDate {
  solarDate: string;
  lunarDate: LunarDate;
  fallbackRule: CalendarFallbackRule | null;
}

const VIETNAM_TZ_OFFSET_HOURS = 7;
const PI = Math.PI;

const pad2 = (n: number) => String(n).padStart(2, '0');

export function toDateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}
const formatIsoDateParts = toDateKey;

function floorInt(value: number): number {
  return Math.floor(value);
}

/**
 * Tính Julian Day Number (JDN) từ ngày Dương lịch (dd/mm/yyyy).
 */
function jdFromDate(dd: number, mm: number, yy: number): number {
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
function jdToDate(jd: number): [number, number, number] {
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

/**
 * Chuyển ngày Dương lịch (dd, mm, yy) sang Âm lịch Việt Nam (UTC+7).
 */
function convertSolarToLunar(
  dd: number,
  mm: number,
  yy: number,
  timeZone = VIETNAM_TZ_OFFSET_HOURS,
): LunarDate {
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
  return { day: lunarDay, month: lunarMonth, year: lunarYear, isLeapMonth: lunarLeap };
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
function getLunarMonthMetadata(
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
function convertLunarToSolar(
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

export interface DateParts {
  year: number;
  month: number;
  day: number;
}

/** Tách `YYYY-MM-DD`; ngày không có thật (30/02) trả về `null`. */
export function parseDateKey(key: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? { year, month, day }
    : null;
}

export function solarToLunar(dateKey: string): LunarDate {
  const parts = parseDateKey(dateKey);
  if (!parts) throw new RangeError(`Ngày không hợp lệ: ${dateKey}`);
  return convertSolarToLunar(parts.day, parts.month, parts.year);
}

export function lunarToSolar(
  day: number,
  month: number,
  year: number,
  isLeapMonth = false,
): string | null {
  return convertLunarToSolar(day, month, year, isLeapMonth);
}

/** Số ngày của tháng âm (29 hoặc 30); `null` khi năm đó không có tháng nhuận này. */
export function getLunarMonthLength(
  month: number,
  year: number,
  isLeapMonth = false,
): number | null {
  return getLunarMonthMetadata(month, year, isLeapMonth)?.daysInMonth ?? null;
}

const CAN = ['Canh', 'Tân', 'Nhâm', 'Quý', 'Giáp', 'Ất', 'Bính', 'Đinh', 'Mậu', 'Kỷ'];
const CHI = ['Thân', 'Dậu', 'Tuất', 'Hợi', 'Tý', 'Sửu', 'Dần', 'Mão', 'Thìn', 'Tỵ', 'Ngọ', 'Mùi'];

/** Tên can chi của năm âm, ví dụ 2026 là "Bính Ngọ". */
export function canChiYear(lunarYear: number): string {
  return `${CAN[lunarYear % 10]} ${CHI[lunarYear % 12]}`;
}

/** Tên tháng âm: "Giêng", "2" đến "11", "Chạp", thêm "nhuận" khi là tháng nhuận. */
export function lunarMonthName(month: number, isLeapMonth = false): string {
  const name = month === 1 ? 'Giêng' : month === 12 ? 'Chạp' : String(month);
  return isLeapMonth ? `${name} nhuận` : name;
}

export interface OriginalDate extends LunarDate {
  calendar: CalendarType;
}

/** Đọc ngày gốc của sự kiện: `YYYY-MM-DD`, tháng nhuận âm có đuôi `-L`. */
export function parseOriginalDate(calendar: CalendarType, value: string): OriginalDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(-L)?$/i.exec(value.trim());
  if (!match) return null;
  const parsed: OriginalDate = {
    calendar,
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    isLeapMonth: Boolean(match[4]),
  };
  if (calendar === 'SOLAR') return !match[4] && parseDateKey(value.trim()) ? parsed : null;
  const inRange = parsed.month >= 1 && parsed.month <= 12 && parsed.day >= 1 && parsed.day <= 30;
  return inRange ? parsed : null;
}

export function formatOriginalDate(date: LunarDate): string {
  return `${toDateKey(date.year, date.month, date.day)}${date.isLeapMonth ? '-L' : ''}`;
}

const isSolarLeapYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** Kỳ của sự kiện hằng năm trong một năm lịch, theo đúng quy tắc của máy chủ. */
export function resolveYearlyDate(date: OriginalDate, year: number): OccurrenceDate | null {
  let fallbackRule: CalendarFallbackRule | null = null;
  if (date.calendar === 'SOLAR') {
    let day = date.day;
    if (date.month === 2 && date.day === 29 && !isSolarLeapYear(year)) {
      day = 28;
      fallbackRule = 'SOLAR_FEB29_TO_FEB28';
    }
    const solarDate = toDateKey(year, date.month, day);
    return { solarDate, lunarDate: solarToLunar(solarDate), fallbackRule };
  }

  let isLeapMonth = date.isLeapMonth;
  let length = getLunarMonthLength(date.month, year, isLeapMonth);
  if (length === null && isLeapMonth) {
    isLeapMonth = false;
    fallbackRule = 'LUNAR_LEAP_MONTH_TO_REGULAR';
    length = getLunarMonthLength(date.month, year, false);
  }
  if (length === null) return null;
  let day = date.day;
  if (day > length) {
    day = length;
    fallbackRule = 'LUNAR_DAY30_TO_DAY29';
  }
  const solarDate = lunarToSolar(day, date.month, year, isLeapMonth);
  return solarDate
    ? { solarDate, lunarDate: { day, month: date.month, year, isLeapMonth }, fallbackRule }
    : null;
}

/** Các kỳ của sự kiện hằng năm trong khoảng ngày dương `[from, to]`, từ sớm tới muộn. */
export function yearlyDatesInRange(date: OriginalDate, from: string, to: string): OccurrenceDate[] {
  const extra = date.calendar === 'LUNAR' ? 1 : 0;
  const result: OccurrenceDate[] = [];
  for (
    let year = Number(from.slice(0, 4)) - extra;
    year <= Number(to.slice(0, 4)) + extra;
    year++
  ) {
    const occurrence = resolveYearlyDate(date, year);
    if (occurrence && occurrence.solarDate >= from && occurrence.solarDate <= to) {
      result.push(occurrence);
    }
  }
  return result.sort((a, b) => a.solarDate.localeCompare(b.solarDate));
}

const DAY_MS = 86_400_000;

function toUtcMs(dateKey: string): number {
  const parts = parseDateKey(dateKey);
  if (!parts) throw new RangeError(`Ngày không hợp lệ: ${dateKey}`);
  const date = new Date(0);
  date.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  return date.getTime();
}

export function addDays(dateKey: string, days: number): string {
  const date = new Date(toUtcMs(dateKey) + days * DAY_MS);
  return toDateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

/** Số ngày từ `from` tới `to`. */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

/** Thứ trong tuần: 0 là thứ Hai, 6 là Chủ nhật. */
export function weekdayIndex(dateKey: string): number {
  return (new Date(toUtcMs(dateKey)).getUTCDay() + 6) % 7;
}
