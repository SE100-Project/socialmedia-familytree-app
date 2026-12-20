import { createHash } from 'node:crypto';
import { FundScope, Prisma, TransactionType } from '@prisma/client';

export const FUND_LEDGER_CONTRACT = Symbol('FUND_LEDGER_CONTRACT');

/**
 * Đơn vị tiền tệ mặc định thống nhất toàn hệ thống (VND, lưu số nguyên ở `Decimal(18, 0)`).
 */
export const FUND_DEFAULT_CURRENCY = 'VND' as const;

/**
 * Định dạng lưu `storageUrl` khi chứng từ tham chiếu `MediaAsset` đã tải qua `MediaService` (B1-13).
 */
export const MEDIA_VOUCHER_URI_PREFIX = 'media://' as const;

/**
 * Danh sách MIME chứng từ tài chính được chấp nhận (ảnh biên lai/hóa đơn và PDF).
 */
export const ALLOWED_VOUCHER_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

export const MAX_VOUCHER_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * Hợp đồng số dư quỹ thống nhất giữa:
 * - B1-14 (Quản lý quỹ & đợt huy động)
 * - B1-15 (Duyệt đóng góp -> chỉ khoản đã duyệt tạo FundTransaction mới vào số dư)
 * - B2-11 (Khoản chi & điều chỉnh giao dịch bằng bút toán đảo)
 * - B3-09 (UC-33 Số dư & sổ thu chi)
 * - B1-16 (UC-34/35 Báo cáo tài chính)
 *
 * Công thức khớp 100% với view `v_so_du_quy` trong CSDL v1.2:
 *   currentBalance = openingBalance + totalIncome - totalExpense
 * Trong đó:
 * - Bút toán đảo khoản chi (`EXPENSE`) được ghi là `INCOME` với `reversesId = original.id`.
 * - Bút toán đảo khoản thu (`INCOME`) được ghi là `EXPENSE` với `reversesId = original.id`.
 * - Yêu cầu đóng góp đang chờ duyệt hoặc bị từ chối KHÔNG tạo `FundTransaction` nên KHÔNG vào số dư.
 */
export interface FundBalanceSummary {
  fundId: string;
  clanId: string;
  branchId: string | null;
  scope: FundScope;
  name: string;
  currency: typeof FUND_DEFAULT_CURRENCY;
  /** Số dư đầu kỳ (VND, chuỗi số nguyên chính xác từ Decimal(18, 0)) */
  openingBalance: string;
  /** Tổng toàn bộ bút toán INCOME (bao gồm bút toán đảo khoản chi) */
  totalIncome: string;
  /** Tổng toàn bộ bút toán EXPENSE (bao gồm bút toán đảo khoản thu) */
  totalExpense: string;
  /** Tổng thu thuần sau khi loại trừ các cặp giao dịch đã đảo */
  netIncome: string;
  /** Tổng chi thuần sau khi loại trừ các cặp giao dịch đã đảo */
  netExpense: string;
  /** Số dư hiện tại = openingBalance + totalIncome - totalExpense */
  currentBalance: string;
  transactionCount: number;
  reversedTransactionCount: number;
}

export interface FundBalanceBigInt {
  openingBalance: bigint;
  totalIncome: bigint;
  totalExpense: bigint;
  netIncome: bigint;
  netExpense: bigint;
  currentBalance: bigint;
  transactionCount: number;
  reversedTransactionCount: number;
}

export interface FundLedgerContract {
  computeFundBalanceInTx(tx: Prisma.TransactionClient, fundId: string): Promise<FundBalanceSummary>;
  getFundBalanceSummary(fundId: string): Promise<FundBalanceSummary>;
}

/**
 * Chuyển đổi an toàn giá trị `Prisma.Decimal | bigint | number | string` của cột `Decimal(18, 0)` sang `bigint`.
 */
export function toVndBigInt(value: Prisma.Decimal | bigint | number | string): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      throw new Error(`Số tiền VND phải là số nguyên hợp lệ: ${value}`);
    }
    return BigInt(value);
  }
  const str = typeof value === 'string' ? value.trim() : value.toFixed(0);
  const normalized = str.includes('.') ? str.slice(0, str.indexOf('.')) : str;
  return BigInt(normalized || '0');
}

/**
 * Tính số dư và các chỉ tiêu tổng hợp từ danh sách `FundTransaction` của một quỹ theo quy tắc `v_so_du_quy`.
 * - Đảm bảo cả `totalIncome - totalExpense` lẫn `netIncome - netExpense` đều cho ra cùng một `currentBalance`.
 */
export function calculateFundBalanceFromRows(
  openingBalanceRaw: Prisma.Decimal | bigint | number | string,
  transactions: ReadonlyArray<{
    id: string;
    type: TransactionType;
    amount: Prisma.Decimal | bigint | number | string;
    reversesId: string | null;
  }>,
): FundBalanceBigInt {
  const openingBalance = toVndBigInt(openingBalanceRaw);
  let totalIncome = 0n;
  let totalExpense = 0n;

  const reversedOriginalIds = new Set<string>();
  for (const row of transactions) {
    if (row.reversesId) {
      reversedOriginalIds.add(row.reversesId);
    }
  }

  let netIncome = 0n;
  let netExpense = 0n;

  for (const row of transactions) {
    const amount = toVndBigInt(row.amount);
    if (row.type === TransactionType.INCOME) {
      totalIncome += amount;
    } else {
      totalExpense += amount;
    }

    // Giao dịch gốc đã bị đảo và bản thân bút toán đảo triệt tiêu nhau trong tổng thu/chi thuần
    const isPartOfReversedPair = row.reversesId !== null || reversedOriginalIds.has(row.id);
    if (!isPartOfReversedPair) {
      if (row.type === TransactionType.INCOME) {
        netIncome += amount;
      } else {
        netExpense += amount;
      }
    }
  }

  const currentBalance = openingBalance + totalIncome - totalExpense;
  return {
    openingBalance,
    totalIncome,
    totalExpense,
    netIncome,
    netExpense,
    currentBalance,
    transactionCount: transactions.length,
    reversedTransactionCount: reversedOriginalIds.size,
  };
}

/**
 * Sinh UUID v5 tất định (RFC 4122) từ `(namespace, key)` để chống trừ tiền hai lần khi retry
 * bằng chính khóa chính `FundTransaction.id` mà không cần sửa `schema.prisma`.
 */
export function deriveDeterministicUuid(namespace: string, key: string): string {
  const hash = createHash('sha256').update(`${namespace}:${key}`).digest();
  // Đặt version = 5 (0101xxxx) và variant RFC 4122 (10xxxxxx)
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
