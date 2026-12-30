import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fundsApi,
  type FundTransactionHistory,
  type FundTransactionView,
} from '../../lib/funds-api';
import { ToastProvider } from '../ui';
import { TransactionDetailModal } from './TransactionDetailModal';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.removeAttribute('style');
  document.documentElement.style.removeProperty('--scrollbar-comp');
});

function makeTransaction(patch: Partial<FundTransactionView> = {}): FundTransactionView {
  return {
    id: 'tx-1',
    fundId: 'fund-1',
    fundName: 'Quỹ khuyến học',
    branchId: null,
    type: 'EXPENSE',
    currency: 'VND',
    amount: 500_000,
    occurredDate: '2026-12-20',
    description: 'Chi thưởng học sinh giỏi',
    beneficiaryName: 'Nguyễn Văn A',
    contributionRequestId: null,
    reversesId: null,
    reversedById: null,
    adjustmentOfId: null,
    adjustedById: null,
    isReversed: false,
    isReversal: false,
    createdById: 'acc-1',
    createdByName: 'Trần Thủ Quỹ',
    createdAt: '2026-12-20T08:00:00.000Z',
    vouchers: [],
    ...patch,
  };
}

function makeHistory(tx: FundTransactionView): FundTransactionHistory {
  return {
    rootTransactionId: tx.id,
    currentTransactionId: tx.id,
    entries: [{ transaction: tx, stepType: 'ORIGINAL', reason: null, actorName: tx.createdByName }],
  };
}

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <ToastProvider>{children}</ToastProvider>
        </QueryClientProvider>
      </MemoryRouter>
    );
  };
}

describe('TransactionDetailModal: mở theo initialMode khi quyền tải sau giao dịch', () => {
  it('tự chuyển sang chế độ đảo khi danh sách quỹ có quyền tải về sau giao dịch', async () => {
    const tx = makeTransaction();
    vi.spyOn(fundsApi, 'getTransaction').mockResolvedValue(tx);
    vi.spyOn(fundsApi, 'getTransactionHistory').mockResolvedValue(makeHistory(tx));

    const Wrapper = createWrapper();
    const { rerender } = render(
      <Wrapper>
        <TransactionDetailModal
          transactionId={tx.id}
          initialMode="reverse"
          manageableFundIds={new Set()}
          onClose={() => {}}
        />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Chi thưởng học sinh giỏi').length).toBeGreaterThan(0);
    });
    expect(screen.getByRole('dialog', { name: 'Chi tiết giao dịch' })).toBeTruthy();

    rerender(
      <Wrapper>
        <TransactionDetailModal
          transactionId={tx.id}
          initialMode="reverse"
          manageableFundIds={new Set(['fund-1'])}
          onClose={() => {}}
        />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Đảo khoản đã ghi sai?' })).toBeTruthy();
    });
  });

  it('tự chuyển sang chế độ điều chỉnh khi danh sách quỹ có quyền tải về sau giao dịch chi', async () => {
    const tx = makeTransaction({ id: 'tx-2', type: 'EXPENSE' });
    vi.spyOn(fundsApi, 'getTransaction').mockResolvedValue(tx);
    vi.spyOn(fundsApi, 'getTransactionHistory').mockResolvedValue(makeHistory(tx));

    const Wrapper = createWrapper();
    const { rerender } = render(
      <Wrapper>
        <TransactionDetailModal
          transactionId={tx.id}
          initialMode="adjust"
          manageableFundIds={new Set()}
          onClose={() => {}}
        />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Chi thưởng học sinh giỏi').length).toBeGreaterThan(0);
    });
    expect(screen.getByRole('dialog', { name: 'Chi tiết giao dịch' })).toBeTruthy();

    rerender(
      <Wrapper>
        <TransactionDetailModal
          transactionId={tx.id}
          initialMode="adjust"
          manageableFundIds={new Set(['fund-1'])}
          onClose={() => {}}
        />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Điều chỉnh khoản chi' })).toBeTruthy();
    });
  });
});
