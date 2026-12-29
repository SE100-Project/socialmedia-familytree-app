import { ApiError } from '../lib/api';
import type {
  FundLedgerItemView,
  FundLedgerResponseView,
  FundLedgerSummaryView,
  FundSummaryView,
} from '../lib/fund-ledger-api';
import type { FundTransactionView, FundView, TransactionType } from '../lib/funds-api';

export interface MockLedgerContributionRef {
  id: string;
  campaignId: string;
  campaignName: string;
}

export interface MockLedgerTransactionInput extends FundTransactionView {
  clanId?: string;
  reason?: string | null;
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function resolveMockPeriod(searchParams: URLSearchParams): {
  from: string | null;
  to: string | null;
} {
  const month = searchParams.get('month')?.trim() || null;
  let from = searchParams.get('from')?.trim() || null;
  let to = searchParams.get('to')?.trim() || null;

  if (month) {
    if (from || to) {
      throw new ApiError('Không truyền đồng thời tham số month cùng from/to', 400);
    }
    if (!MONTH_RE.test(month)) {
      throw new ApiError('Tháng lọc phải có dạng YYYY-MM', 400);
    }
    const [yStr, mStr] = month.split('-');
    const lastDay = new Date(Date.UTC(Number(yStr), Number(mStr), 0)).getUTCDate();
    from = `${yStr}-${mStr}-01`;
    to = `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`;
  }

  if (from && !DATE_RE.test(from)) {
    throw new ApiError('Ngày đầu kỳ phải có dạng YYYY-MM-DD', 400);
  }
  if (to && !DATE_RE.test(to)) {
    throw new ApiError('Ngày cuối kỳ phải có dạng YYYY-MM-DD', 400);
  }
  if (from && to && from > to) {
    throw new ApiError('Ngày đầu kỳ không được sau ngày cuối kỳ', 400);
  }

  return { from, to };
}

function stripExtraFields(tx: MockLedgerTransactionInput): FundTransactionView {
  const { clanId: _clanId, reason: _reason, ...rest } = tx;
  return rest;
}

function computeMockPeriodSummary(
  fund: FundView,
  fundTransactions: readonly MockLedgerTransactionInput[],
  period: { from: string | null; to: string | null },
): FundLedgerSummaryView {
  let onwardIncome = 0;
  let onwardExpense = 0;
  let totalIncome = 0;
  let incomeFromReversals = 0;
  let totalExpense = 0;
  let expenseFromReversals = 0;
  let incomeCount = 0;
  let expenseCount = 0;

  for (const tx of fundTransactions) {
    const dateKey = tx.occurredDate.slice(0, 10);
    const isFromStartOnward = !period.from || dateKey >= period.from;
    if (isFromStartOnward) {
      if (tx.type === 'INCOME') onwardIncome += tx.amount;
      else onwardExpense += tx.amount;
    }

    const inPeriod =
      (!period.from || dateKey >= period.from) && (!period.to || dateKey <= period.to);
    if (!inPeriod) continue;

    if (tx.type === 'INCOME') {
      totalIncome += tx.amount;
      incomeCount += 1;
      if (tx.isReversal) incomeFromReversals += tx.amount;
    } else {
      totalExpense += tx.amount;
      expenseCount += 1;
      if (tx.isReversal) expenseFromReversals += tx.amount;
    }
  }

  // Số dư đầu kỳ = số dư hiện tại trừ thu chi từ đầu kỳ về sau
  const openingBalance = fund.balance - (onwardIncome - onwardExpense);
  const closingBalance = openingBalance + totalIncome - totalExpense;

  return {
    openingBalance,
    totalIncome,
    incomeFromReversals,
    totalExpense,
    expenseFromReversals,
    balance: closingBalance,
    closingBalance,
    currentBalance: fund.balance,
    transactionCount: incomeCount + expenseCount,
    incomeCount,
    expenseCount,
  };
}

function sortTransactionsDesc(
  list: readonly MockLedgerTransactionInput[],
): MockLedgerTransactionInput[] {
  return [...list].sort((a, b) => {
    const dateCmp = b.occurredDate.slice(0, 10).localeCompare(a.occurredDate.slice(0, 10));
    if (dateCmp !== 0) return dateCmp;
    const createdCmp = b.createdAt.localeCompare(a.createdAt);
    if (createdCmp !== 0) return createdCmp;
    return b.id.localeCompare(a.id);
  });
}

export function buildMockFundSummary(
  fund: FundView,
  fundTransactions: readonly MockLedgerTransactionInput[],
  searchParams: URLSearchParams,
): FundSummaryView {
  const period = resolveMockPeriod(searchParams);
  const summary = computeMockPeriodSummary(fund, fundTransactions, period);

  return {
    fundId: fund.id,
    code: fund.code,
    name: fund.name,
    purpose: fund.purpose,
    scope: fund.scope,
    branchId: fund.branchId,
    branchName: fund.branchName,
    currency: 'VND',
    canManage: fund.canManage,
    from: period.from,
    to: period.to,
    fundOpeningBalance: fund.openingBalance,
    ...summary,
    generatedAt: new Date().toISOString(),
  };
}

export function buildMockFundLedger(
  fund: FundView,
  fundTransactions: readonly MockLedgerTransactionInput[],
  contributions: readonly MockLedgerContributionRef[],
  searchParams: URLSearchParams,
): FundLedgerResponseView {
  const period = resolveMockPeriod(searchParams);
  const summary = computeMockPeriodSummary(fund, fundTransactions, period);

  const typeParam = searchParams.get('type') as TransactionType | null;
  const includeReversalsParam = searchParams.get('includeReversals');
  const includeReversals =
    includeReversalsParam !== 'false' && includeReversalsParam !== '0';
  const search = searchParams.get('search')?.trim().toLowerCase() || '';
  const cursor = searchParams.get('cursor')?.trim() || '';
  const rawLimit = Number(searchParams.get('limit') || 20);
  const limit = Number.isInteger(rawLimit) ? Math.min(Math.max(rawLimit, 1), 50) : 20;

  const contributionById = new Map(contributions.map((c) => [c.id, c]));

  const sorted = sortTransactionsDesc(fundTransactions).filter((tx) => {
    const dateKey = tx.occurredDate.slice(0, 10);
    if (period.from && dateKey < period.from) return false;
    if (period.to && dateKey > period.to) return false;
    if (typeParam && tx.type !== typeParam) return false;
    if (!includeReversals && tx.isReversal) return false;
    if (search) {
      const descMatch = tx.description.toLowerCase().includes(search);
      const benMatch = (tx.beneficiaryName ?? '').toLowerCase().includes(search);
      if (!descMatch && !benMatch) return false;
    }
    return true;
  });

  let startIndex = 0;
  if (cursor) {
    const idx = sorted.findIndex((tx) => tx.id === cursor);
    if (idx < 0) {
      throw new ApiError('Con trỏ phân trang sổ quỹ không hợp lệ', 400);
    }
    startIndex = idx + 1;
  }

  const pageSlice = sorted.slice(startIndex, startIndex + limit);
  const hasMore = startIndex + limit < sorted.length;
  const items: FundLedgerItemView[] = pageSlice.map((tx) => {
    const base = stripExtraFields(tx);
    const contrib = base.contributionRequestId
      ? contributionById.get(base.contributionRequestId)
      : undefined;
    return {
      ...base,
      campaignId: contrib?.campaignId ?? null,
      campaignName: contrib?.campaignName ?? null,
    };
  });

  return {
    fundId: fund.id,
    code: fund.code,
    name: fund.name,
    scope: fund.scope,
    branchId: fund.branchId,
    branchName: fund.branchName,
    currency: 'VND',
    from: period.from,
    to: period.to,
    summary,
    items,
    nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
  };
}
