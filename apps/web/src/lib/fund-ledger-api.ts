import type { QueryClient } from '@tanstack/react-query';
import { api } from './api';
import type { FundScope, FundTransactionView, TransactionType } from './funds-api';

export interface FundPeriodQuery {
  from?: string;
  to?: string;
  month?: string;
}

export interface FundLedgerQuery extends FundPeriodQuery {
  type?: TransactionType;
  search?: string;
  includeReversals?: boolean;
  cursor?: string;
  limit?: number;
}

export interface FundLedgerSummaryView {
  openingBalance: number;
  totalIncome: number;
  incomeFromReversals: number;
  totalExpense: number;
  expenseFromReversals: number;
  balance: number;
  closingBalance: number;
  currentBalance: number;
  transactionCount: number;
  incomeCount: number;
  expenseCount: number;
}

export interface FundSummaryView extends FundLedgerSummaryView {
  fundId: string;
  code: string;
  name: string;
  purpose: string | null;
  scope: FundScope;
  branchId: string | null;
  branchName: string | null;
  currency: 'VND';
  canManage: boolean;
  from: string | null;
  to: string | null;
  fundOpeningBalance: number;
  generatedAt: string;
}

export interface FundLedgerItemView extends FundTransactionView {
  campaignId: string | null;
  campaignName: string | null;
}

export interface FundLedgerResponseView {
  fundId: string;
  code: string;
  name: string;
  scope: FundScope;
  branchId: string | null;
  branchName: string | null;
  currency: 'VND';
  from: string | null;
  to: string | null;
  summary: FundLedgerSummaryView;
  items: FundLedgerItemView[];
  nextCursor: string | null;
}

const MAX_LEDGER_LIMIT = 50;

function appendPeriodParams(search: URLSearchParams, params?: FundPeriodQuery): void {
  if (!params) return;
  const month = params.month?.trim();
  if (month) {
    search.set('month', month);
    return;
  }
  const from = params.from?.trim();
  const to = params.to?.trim();
  if (from) search.set('from', from);
  if (to) search.set('to', to);
}

export const FUND_LEDGER_QUERY_KEYS = {
  ledgerRoot: () => ['funds', 'ledger'] as const,
  ledger: (fundId: string, filters: Omit<FundLedgerQuery, 'cursor'> = {}) =>
    ['funds', 'ledger', fundId, filters] as const,
  periodSummaryRoot: () => ['funds', 'period-summary'] as const,
  periodSummary: (fundId: string, period: FundPeriodQuery = {}) =>
    ['funds', 'period-summary', fundId, period] as const,
};

export function invalidateFundLedger(queryClient: QueryClient): Promise<void[]> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: FUND_LEDGER_QUERY_KEYS.ledgerRoot() }),
    queryClient.invalidateQueries({ queryKey: FUND_LEDGER_QUERY_KEYS.periodSummaryRoot() }),
  ]);
}

export const fundLedgerApi = {
  getFundSummary(
    fundId: string,
    params?: FundPeriodQuery,
    signal?: AbortSignal,
  ): Promise<FundSummaryView> {
    const search = new URLSearchParams();
    appendPeriodParams(search, params);
    const qs = search.toString();
    return api<FundSummaryView>(`/funds/${encodeURIComponent(fundId)}/summary${qs ? `?${qs}` : ''}`, {
      ...(signal ? { signal } : {}),
    });
  },

  getLedger(
    fundId: string,
    params?: FundLedgerQuery,
    signal?: AbortSignal,
  ): Promise<FundLedgerResponseView> {
    const search = new URLSearchParams();
    appendPeriodParams(search, params);
    if (params?.type) search.set('type', params.type);
    const q = params?.search?.trim();
    if (q) search.set('search', q);
    if (typeof params?.includeReversals === 'boolean') {
      search.set('includeReversals', String(params.includeReversals));
    }
    if (params?.cursor) search.set('cursor', params.cursor);
    if (typeof params?.limit === 'number' && Number.isFinite(params.limit)) {
      const clamped = Math.min(Math.max(Math.trunc(params.limit), 1), MAX_LEDGER_LIMIT);
      search.set('limit', String(clamped));
    }
    const qs = search.toString();
    return api<FundLedgerResponseView>(
      `/funds/${encodeURIComponent(fundId)}/ledger${qs ? `?${qs}` : ''}`,
      {
        ...(signal ? { signal } : {}),
      },
    );
  },
};
