import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FUND_LEDGER_QUERY_KEYS,
  fundLedgerApi,
  invalidateFundLedger,
} from './fund-ledger-api';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('fund-ledger-api', () => {
  it('getFundSummary gửi đúng from/to hoặc month và không gửi month chung với from/to', async () => {
    const urls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ fundId: 'fund-1' }), { status: 200 });
    });

    await fundLedgerApi.getFundSummary('fund-1', { from: '2026-01-01', to: '2026-12-31' });
    await fundLedgerApi.getFundSummary('fund-1', {
      from: '2026-01-01',
      to: '2026-12-31',
      month: '2026-12',
    });

    expect(urls[0]).toBe('/api/funds/fund-1/summary?from=2026-01-01&to=2026-12-31');
    expect(urls[1]).toBe('/api/funds/fund-1/summary?month=2026-12');
  });

  it('getLedger giới hạn limit tối đa 50, truyền đủ bộ lọc và AbortSignal', async () => {
    let capturedUrl = '';
    let capturedSignal: AbortSignal | null | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      capturedUrl = String(input);
      capturedSignal = init?.signal;
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    const controller = new AbortController();
    await fundLedgerApi.getLedger(
      'fund-1',
      {
        month: '2026-12',
        type: 'EXPENSE',
        search: '  Fahasa  ',
        includeReversals: false,
        cursor: 'cur-1',
        limit: 99,
      },
      controller.signal,
    );

    const parsed = new URL(capturedUrl, 'http://test.local');
    expect(parsed.pathname).toBe('/api/funds/fund-1/ledger');
    expect(parsed.searchParams.get('month')).toBe('2026-12');
    expect(parsed.searchParams.get('type')).toBe('EXPENSE');
    expect(parsed.searchParams.get('search')).toBe('Fahasa');
    expect(parsed.searchParams.get('includeReversals')).toBe('false');
    expect(parsed.searchParams.get('cursor')).toBe('cur-1');
    expect(parsed.searchParams.get('limit')).toBe('50');
    expect(capturedSignal).toBeTruthy();
  });

  it('invalidateFundLedger làm mới cả sổ thu chi và tổng theo kỳ', async () => {
    const queryClient = new QueryClient();
    const spy = vi.spyOn(queryClient, 'invalidateQueries');

    await invalidateFundLedger(queryClient);

    expect(spy).toHaveBeenCalledWith({ queryKey: FUND_LEDGER_QUERY_KEYS.ledgerRoot() });
    expect(spy).toHaveBeenCalledWith({ queryKey: FUND_LEDGER_QUERY_KEYS.periodSummaryRoot() });
  });
});
