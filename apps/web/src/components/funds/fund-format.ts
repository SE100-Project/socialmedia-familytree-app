import {
  ArrowLeftRight,
  CalendarClock,
  Check,
  Clock,
  Lock,
  Megaphone,
  X,
  type LucideIcon,
} from 'lucide-react';
import { ApiError } from '../../lib/api';
import { getTodayVietnamDateKey } from '../../lib/date';
import type {
  CampaignStatus,
  ContributionStatus,
  TransactionType,
} from '../../lib/funds-api';
import type { Language } from '../../lib/i18n';
import { FEED_NETWORK_ERROR } from '../feed/feed-labels';
import type { StatusBadgeTone } from '../ui';

const NBSP = '\u00A0';
const MAX_WORDS_AMOUNT = 999_999_999_999;

function groupDigits(absInteger: number, separator: string): string {
  return String(absInteger).replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}

/**
 * Định dạng số tiền đầy đủ:
 * - Tiếng Việt: `2.000.000 đ` (dùng khoảng trắng không ngắt trước đơn vị)
 * - Tiếng Anh: `2,000,000 VND`
 * - Số âm: `-1.500.000 đ`
 */
export function formatMoney(amount: number, language: Language = 'vi'): string {
  const safe = Number.isFinite(amount) ? Math.trunc(amount) : 0;
  const normalized = Object.is(safe, -0) ? 0 : safe;
  const sign = normalized < 0 ? '-' : '';
  const abs = Math.abs(normalized);

  if (language === 'en') {
    return `${sign}${groupDigits(abs, ',')}${NBSP}VND`;
  }
  return `${sign}${groupDigits(abs, '.')}${NBSP}đ`;
}

/** Định dạng số tiền có dấu `+` cho khoản thu và `-` cho khoản chi. */
export function formatSignedMoney(
  type: TransactionType,
  amount: number,
  language: Language = 'vi',
): string {
  const safe = Number.isFinite(amount) ? Math.abs(Math.trunc(amount)) : 0;
  const sign = type === 'INCOME' ? '+' : '-';
  return `${sign}${formatMoney(safe, language)}`;
}

/**
 * Định dạng số tiền rút gọn, làm tròn xuống tối đa 1 chữ số thập phân để số "Đã góp" không vượt số thật.
 * - Dưới 1 triệu: dùng `formatMoney`
 * - Từ 1 triệu: "134 triệu", "186,5 triệu" (en: "134 million", "186.5 million")
 * - Từ 1 tỷ: "1,2 tỷ" (en: "1.2 billion")
 */
export function formatMoneyShort(amount: number, language: Language = 'vi'): string {
  const safe = Number.isFinite(amount) ? Math.trunc(amount) : 0;
  const normalized = Object.is(safe, -0) ? 0 : safe;
  const abs = Math.abs(normalized);

  if (abs < 1_000_000) {
    return formatMoney(normalized, language);
  }

  const sign = normalized < 0 ? '-' : '';
  const isBillion = abs >= 1_000_000_000;
  const tenths = Math.floor(abs / (isBillion ? 100_000_000 : 100_000));
  const whole = Math.floor(tenths / 10);
  const frac = tenths % 10;

  const groupSep = language === 'en' ? ',' : '.';
  const decSep = language === 'en' ? '.' : ',';
  const unit = isBillion
    ? language === 'en'
      ? 'billion'
      : 'tỷ'
    : language === 'en'
      ? 'million'
      : 'triệu';

  const numberPart =
    frac > 0
      ? `${groupDigits(whole, groupSep)}${decSep}${frac}`
      : groupDigits(whole, groupSep);

  return `${sign}${numberPart} ${unit}`;
}

const VI_DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'] as const;
const VI_SCALES = ['', 'nghìn', 'triệu', 'tỷ'] as const;

function readThreeDigitsVi(value: number, isLeadingGroup: boolean): string {
  const hundreds = Math.floor(value / 100);
  const tens = Math.floor((value % 100) / 10);
  const ones = value % 10;
  const parts: string[] = [];

  if (!isLeadingGroup || hundreds > 0) {
    parts.push(`${VI_DIGITS[hundreds]} trăm`);
  }

  if (tens === 0) {
    if (ones > 0 && (!isLeadingGroup || hundreds > 0)) {
      parts.push('linh');
    }
  } else if (tens === 1) {
    parts.push('mười');
  } else {
    parts.push(`${VI_DIGITS[tens]} mươi`);
  }

  if (ones > 0) {
    if (ones === 1 && tens >= 2) {
      parts.push('mốt');
    } else if (ones === 5 && tens >= 1) {
      parts.push('lăm');
    } else {
      parts.push(VI_DIGITS[ones]);
    }
  }

  return parts.join(' ');
}

/**
 * Đọc số tiền bằng chữ tiếng Việt (tới 999.999.999.999).
 * Chỉ dùng khi giao diện tiếng Việt.
 */
export function amountInWords(amount: number): string {
  if (!Number.isFinite(amount)) return '';
  const integer = Math.trunc(amount);
  const normalized = Object.is(integer, -0) ? 0 : integer;
  if (normalized < 0 || normalized > MAX_WORDS_AMOUNT) return '';
  if (normalized === 0) return 'Không đồng';

  const groups: number[] = [];
  let remaining = normalized;
  while (remaining > 0) {
    groups.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }

  const chunks: string[] = [];
  let hasOutput = false;
  for (let i = groups.length - 1; i >= 0; i -= 1) {
    const groupValue = groups[i];
    if (groupValue === 0) continue;
    const text = readThreeDigitsVi(groupValue, !hasOutput);
    const scale = VI_SCALES[i];
    chunks.push(scale ? `${text} ${scale}` : text);
    hasOutput = true;
  }

  const sentence = `${chunks.join(' ')} đồng`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

export type ContributionDisplayStatus = ContributionStatus | 'REVERSED';

export interface StatusVisualMeta {
  labelKey: string;
  tone: StatusBadgeTone;
  icon: LucideIcon;
}

export const CONTRIBUTION_STATUS_META: Record<ContributionDisplayStatus, StatusVisualMeta> = {
  PENDING: { labelKey: 'Chờ đối chiếu', tone: 'warning', icon: Clock },
  APPROVED: { labelKey: 'Đã ghi nhận', tone: 'success', icon: Check },
  REJECTED: { labelKey: 'Không khớp', tone: 'danger', icon: X },
  REVERSED: { labelKey: 'Đã đảo', tone: 'muted', icon: ArrowLeftRight },
};

export const CAMPAIGN_STATUS_META: Record<CampaignStatus, StatusVisualMeta> = {
  OPEN: { labelKey: 'Đang vận động', tone: 'warning', icon: Megaphone },
  UPCOMING: { labelKey: 'Sắp bắt đầu', tone: 'info', icon: CalendarClock },
  ENDED: { labelKey: 'Đã hết hạn', tone: 'muted', icon: Clock },
  CLOSED: { labelKey: 'Đã đóng', tone: 'muted', icon: Lock },
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Ngày `dd/mm` trong năm hiện tại, khác năm thì `dd/mm/yyyy`. */
export function formatLedgerDate(
  isoDate: string | null | undefined,
  todayKey: string = getTodayVietnamDateKey(),
): string {
  if (!isoDate) return '';
  const part = isoDate.slice(0, 10);
  if (!ISO_DATE_RE.test(part)) return isoDate;
  const [y, m, d] = part.split('-');
  const currentYear = todayKey.slice(0, 4);
  return y === currentYear ? `${d}/${m}` : `${d}/${m}/${y}`;
}

export function diffDaysDateKey(fromKey: string, toKey: string): number {
  const [fy, fm, fd] = fromKey.slice(0, 10).split('-').map(Number);
  const [ty, tm, td] = toKey.slice(0, 10).split('-').map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

export function formatFundError(err: unknown): string {
  if (
    err instanceof TypeError ||
    (err instanceof Error && err.message === 'Failed to fetch')
  ) {
    return FEED_NETWORK_ERROR;
  }
  if (err instanceof ApiError && err.message) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return 'Đã có lỗi xảy ra. Vui lòng thử lại.';
}
