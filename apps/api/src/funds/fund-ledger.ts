import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma, TransactionType } from '@prisma/client';
import { parseStrictIsoDate } from '../genealogy/genealogy.helpers';

type LedgerClient = Prisma.TransactionClient;

export const ZERO_MONEY = new Prisma.Decimal(0);

const YEAR_MONTH_ONLY = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface VietnamDateRange {
  from: string | null;
  to: string | null;
  start?: Date;
  end?: Date;
}

export interface TransactionTypeBucket {
  amount: Prisma.Decimal;
  count: number;
}

export type FundTypeSummaryLookup = (
  fundId: string,
  type: TransactionType,
) => TransactionTypeBucket;

export interface FundPeriodBreakdown {
  openingBalance: Prisma.Decimal;
  totalIncome: Prisma.Decimal;
  incomeFromReversals: Prisma.Decimal;
  totalExpense: Prisma.Decimal;
  expenseFromReversals: Prisma.Decimal;
  closingBalance: Prisma.Decimal;
  transactionCount: number;
  incomeCount: number;
  expenseCount: number;
}

/**
 * Chuẩn hóa kỳ lọc ngày/tháng theo giờ Việt Nam (+07:00), tính cả ngày đầu và ngày cuối.
 * Dùng chung cho sổ quỹ/số dư (UC-33) và báo cáo tài chính (UC-34).
 */
export function parseVietnamDateRange(
  from?: string,
  to?: string,
  month?: string,
): VietnamDateRange {
  const normalizedMonth = month?.trim() || null;
  let normalizedFrom = from?.trim() || null;
  let normalizedTo = to?.trim() || null;

  if (normalizedMonth) {
    if (normalizedFrom || normalizedTo) {
      throw new BadRequestException('Không truyền đồng thời tham số month cùng from/to');
    }
    if (!YEAR_MONTH_ONLY.test(normalizedMonth)) {
      throw new BadRequestException('Tháng lọc phải có dạng YYYY-MM');
    }
    const [yearStr, monthStr] = normalizedMonth.split('-');
    const year = Number(yearStr);
    const monthNum = Number(monthStr);
    const lastDay = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
    normalizedFrom = `${yearStr}-${monthStr}-01`;
    normalizedTo = `${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
  }

  if (normalizedFrom) parseStrictIsoDate(normalizedFrom, 'Ngày đầu kỳ');
  if (normalizedTo) parseStrictIsoDate(normalizedTo, 'Ngày cuối kỳ');
  if (normalizedFrom && normalizedTo && normalizedFrom > normalizedTo) {
    throw new BadRequestException('Ngày đầu kỳ không được sau ngày cuối kỳ');
  }
  return {
    from: normalizedFrom,
    to: normalizedTo,
    start: normalizedFrom ? new Date(`${normalizedFrom}T00:00:00.000+07:00`) : undefined,
    end: normalizedTo ? new Date(`${normalizedTo}T23:59:59.999+07:00`) : undefined,
  };
}

/** Cộng giao dịch theo quỹ và loại ngay ở CSDL; quỹ chưa có giao dịch trả về 0. */
export async function sumFundTransactionsByType(
  db: LedgerClient,
  fundIds: readonly string[],
  where: Prisma.FundTransactionWhereInput = {},
): Promise<FundTypeSummaryLookup> {
  if (fundIds.length === 0) {
    return () => ({ amount: ZERO_MONEY, count: 0 });
  }
  const rows = await db.fundTransaction.groupBy({
    by: ['fundId', 'type'],
    where: { ...where, fundId: { in: [...fundIds] } },
    _sum: { amount: true },
    _count: { _all: true },
  });
  return (fundId: string, type: TransactionType) => {
    const matched = rows.find((row) => row.fundId === fundId && row.type === type);
    return {
      amount: matched?._sum.amount ?? ZERO_MONEY,
      count: matched?._count._all ?? 0,
    };
  };
}

/**
 * Công thức thống nhất cho tổng thu, tổng chi và số dư theo kỳ (BR-09, UC-33, UC-34):
 * - `openingBalance = fund.openingBalance + beforeIncome - beforeExpense`
 * - `closingBalance = openingBalance + totalIncome - totalExpense`
 */
export function computeFundPeriodBreakdown(
  fund: { id: string; openingBalance: Prisma.Decimal },
  lookups: {
    before?: FundTypeSummaryLookup;
    during: FundTypeSummaryLookup;
    reversals: FundTypeSummaryLookup;
  },
): FundPeriodBreakdown {
  const { INCOME, EXPENSE } = TransactionType;
  const beforeIncome = lookups.before ? lookups.before(fund.id, INCOME).amount : ZERO_MONEY;
  const beforeExpense = lookups.before ? lookups.before(fund.id, EXPENSE).amount : ZERO_MONEY;
  const openingBalance = fund.openingBalance.plus(beforeIncome).minus(beforeExpense);
  const income = lookups.during(fund.id, INCOME);
  const expense = lookups.during(fund.id, EXPENSE);
  return {
    openingBalance,
    totalIncome: income.amount,
    incomeFromReversals: lookups.reversals(fund.id, INCOME).amount,
    totalExpense: expense.amount,
    expenseFromReversals: lookups.reversals(fund.id, EXPENSE).amount,
    closingBalance: openingBalance.plus(income.amount).minus(expense.amount),
    transactionCount: income.count + expense.count,
    incomeCount: income.count,
    expenseCount: expense.count,
  };
}

export interface FundTotals {
  openingBalance: Prisma.Decimal;
  totalIncome: Prisma.Decimal;
  totalExpense: Prisma.Decimal;
  balance: Prisma.Decimal;
}

export interface LockedFund {
  id: string;
  clanId: string;
  branchId: string | null;
  openingBalance: Prisma.Decimal;
}

/** Trần số tiền mỗi lần nhập (VND). Giữ mọi phép cộng thực tế trong vùng số nguyên an toàn của JavaScript. */
export const MAX_MONEY_AMOUNT = 999_999_999_999;

/** Đổi số tiền sang `number` cho JSON; ném lỗi thay vì làm tròn âm thầm. */
export function toMoneyNumber(value: Prisma.Decimal | null): number {
  const amount = value ? value.toNumber() : 0;
  if (!Number.isSafeInteger(amount)) {
    throw new Error('Số tiền vượt quá giới hạn biểu diễn an toàn');
  }
  return amount;
}

/**
 * Khóa dòng `Fund` trong transaction (ADR-0004 mục 3).
 * MỌI luồng ghi `FundTransaction` phải gọi hàm này trước khi tính số dư hoặc ghi giao dịch.
 */
export async function lockFundInTx(tx: LedgerClient, fundId: string): Promise<LockedFund> {
  const rows = await tx.$queryRaw<LockedFund[]>`
    SELECT "id", "clanId", "branchId", "openingBalance"
    FROM "Fund" WHERE "id" = ${fundId} FOR UPDATE`;
  if (!rows[0]) {
    throw new NotFoundException('Không tìm thấy quỹ');
  }
  return rows[0];
}

/**
 * Số dư = số dư đầu + tổng thu − tổng chi, tính từ sổ giao dịch (BR-09).
 * Bút toán đảo là giao dịch ngược chiều nên tự bù trừ; yêu cầu chờ duyệt không có giao dịch nên không được tính.
 */
export async function getFundTotals(
  db: LedgerClient,
  funds: ReadonlyArray<{ id: string; openingBalance: Prisma.Decimal }>,
): Promise<Map<string, FundTotals>> {
  const result = new Map<string, FundTotals>();
  if (funds.length === 0) return result;

  const sums = await db.fundTransaction.groupBy({
    by: ['fundId', 'type'],
    where: { fundId: { in: funds.map((fund) => fund.id) } },
    _sum: { amount: true },
  });

  const zero = new Prisma.Decimal(0);
  for (const fund of funds) {
    const sumOf = (type: TransactionType) =>
      sums.find((row) => row.fundId === fund.id && row.type === type)?._sum.amount ?? zero;
    const totalIncome = sumOf(TransactionType.INCOME);
    const totalExpense = sumOf(TransactionType.EXPENSE);
    result.set(fund.id, {
      openingBalance: fund.openingBalance,
      totalIncome,
      totalExpense,
      balance: fund.openingBalance.plus(totalIncome).minus(totalExpense),
    });
  }
  return result;
}

/** Tiến độ đợt: chỉ khoản đóng góp đã duyệt và chưa bị đảo (FR-33). */
export async function getCampaignProgress(
  db: LedgerClient,
  campaignIds: readonly string[],
): Promise<Map<string, { raisedAmount: Prisma.Decimal; contributionCount: number }>> {
  if (campaignIds.length === 0) return new Map();
  const rows = await db.$queryRaw<
    Array<{ campaignId: string; raisedAmount: Prisma.Decimal; contributionCount: number }>
  >`
    SELECT cr."campaignId", SUM(ft."amount") AS "raisedAmount", COUNT(*)::int AS "contributionCount"
    FROM "FundTransaction" ft
    JOIN "ContributionRequest" cr ON cr."id" = ft."contributionRequestId"
    WHERE cr."campaignId" = ANY(${[...campaignIds]}::text[])
      AND ft."type" = 'INCOME'::"TransactionType"
      AND cr."status" = 'APPROVED'::"RequestStatus"
      AND NOT EXISTS (SELECT 1 FROM "FundTransaction" rv WHERE rv."reversesId" = ft."id")
    GROUP BY cr."campaignId"`;
  return new Map(rows.map(({ campaignId, ...progress }) => [campaignId, progress]));
}
