import { NotFoundException } from '@nestjs/common';
import { Prisma, TransactionType } from '@prisma/client';

type LedgerClient = Prisma.TransactionClient;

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
