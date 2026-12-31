import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FundLedgerItemView, FundLedgerResponseView } from '../../lib/fund-ledger-api';
import type { FundView } from '../../lib/funds-api';
import { LedgerPanel } from './LedgerPanel';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const FUND: FundView = {
  id: 'fund-1',
  code: 'KHUYEN-HOC',
  name: 'Quỹ Khuyến học',
  purpose: 'Học bổng hằng năm',
  scope: 'CLAN',
  branchId: null,
  branchName: null,
  currency: 'VND',
  balance: 12_000_000,
  openingBalance: 0,
  totalIncome: 15_000_000,
  totalExpense: 3_000_000,
  version: 1,
  canManage: true,
};

function makeItem(overrides: Partial<FundLedgerItemView> = {}): FundLedgerItemView {
  return {
    id: '11111111-1111-4111-8111-111111111101',
    fundId: FUND.id,
    fundName: FUND.name,
    branchId: null,
    type: 'EXPENSE',
    currency: 'VND',
    amount: 1_500_000,
    occurredDate: '2026-12-10',
    description: 'Mua vở khen thưởng',
    beneficiaryName: 'Nhà sách Fahasa',
    contributionRequestId: null,
    campaignId: null,
    campaignName: null,
    reversesId: null,
    reversedById: null,
    adjustmentOfId: null,
    adjustedById: null,
    isReversed: false,
    isReversal: false,
    createdById: 'acc-head',
    createdByName: 'Nguyễn Minh Quân',
    createdAt: '2026-12-10T10:00:00.000Z',
    vouchers: [
      {
        mediaId: 'med-1',
        fileName: 'hoa-don.png',
        mimeType: 'image/png',
        sizeBytes: 12000,
      },
    ],
    ...overrides,
  };
}

function makeResponse(
  items: FundLedgerItemView[],
  overrides: Partial<FundLedgerResponseView> = {},
): FundLedgerResponseView {
  return {
    fundId: FUND.id,
    code: FUND.code,
    name: FUND.name,
    scope: 'CLAN',
    branchId: null,
    branchName: null,
    currency: 'VND',
    from: null,
    to: null,
    summary: {
      openingBalance: 0,
      totalIncome: 5_000_000,
      incomeFromReversals: 0,
      totalExpense: 1_500_000,
      expenseFromReversals: 0,
      balance: 3_500_000,
      closingBalance: 3_500_000,
      currentBalance: 12_000_000,
      transactionCount: 10,
      incomeCount: 6,
      expenseCount: 4,
    },
    items,
    nextCursor: null,
    ...overrides,
  };
}

function renderLedger(props: {
  canManage: boolean;
  compact?: boolean;
  onOpenTransaction?: (id: string, mode?: 'view' | 'reverse' | 'adjust') => void;
}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onOpenTransaction = props.onOpenTransaction ?? vi.fn();
  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <LedgerPanel
          fund={FUND}
          canManage={props.canManage}
          compact={props.compact}
          onOpenTransaction={onOpenTransaction}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...rendered, onOpenTransaction };
}

describe('LedgerPanel', () => {
  it('lọc theo tháng, lọc loại khoản, tải thêm trang tiếp theo và hiện đúng số đếm', async () => {
    const requestedUrls: string[] = [];
    const item1 = makeItem();
    const item2 = makeItem({
      id: '11111111-1111-4111-8111-111111111102',
      type: 'INCOME',
      amount: 5_000_000,
      description: 'Nguyễn Văn Sơn góp quỹ',
      beneficiaryName: null,
      contributionRequestId: 'c-1',
      vouchers: [],
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      const parsed = new URL(url, 'http://test.local');
      if (parsed.searchParams.get('cursor') === item1.id) {
        return new Response(JSON.stringify(makeResponse([item2], { nextCursor: null })), {
          status: 200,
        });
      }
      if (parsed.searchParams.get('type') === 'INCOME') {
        return new Response(JSON.stringify(makeResponse([item2], { nextCursor: null })), {
          status: 200,
        });
      }
      return new Response(JSON.stringify(makeResponse([item1], { nextCursor: item1.id })), {
        status: 200,
      });
    });

    renderLedger({ canManage: false, compact: true });

    expect(await screen.findAllByText('Mua vở khen thưởng')).toHaveLength(2);
    expect(screen.getByText('1 trên 10 khoản')).toBeTruthy();

    // Tải thêm
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm' }));
    expect(await screen.findAllByText('Nguyễn Văn Sơn góp quỹ')).toHaveLength(2);
    expect(screen.getByText('2 trên 10 khoản')).toBeTruthy();

    // Lọc loại khoản thu
    fireEvent.click(screen.getByRole('button', { name: 'Tất cả khoản' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Khoản thu' }));
    await waitFor(() =>
      expect(requestedUrls.some((u) => u.includes('type=INCOME'))).toBe(true),
    );
    expect(await screen.findByText('1 trên 6 khoản')).toBeTruthy();

    // Chọn Năm nay
    fireEvent.click(screen.getByRole('button', { name: 'Tất cả thời gian' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Năm nay' }));
    await waitFor(() =>
      expect(requestedUrls.some((u) => u.includes('from=') && u.includes('to='))).toBe(true),
    );
  });

  it('bản quản lý mở đúng chế độ đảo/điều chỉnh và dán UUID mở ngay giao dịch', async () => {
    const expenseItem = makeItem();
    const reversedItem = makeItem({
      id: '11111111-1111-4111-8111-111111111103',
      description: 'Hoa quả lễ mùng 1',
      isReversed: true,
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(makeResponse([expenseItem, reversedItem])), { status: 200 }),
    );

    const onOpenTransaction = vi.fn();
    renderLedger({ canManage: true, compact: false, onOpenTransaction });

    expect(await screen.findAllByText('Đủ chứng từ')).toHaveLength(2);
    expect(screen.getAllByText('Đã đảo').length).toBeGreaterThan(0);

    // Mở menu thao tác trên khoản chi đang hiệu lực
    const actionButtons = screen.getAllByRole('button', {
      name: 'Thao tác cho khoản Mua vở khen thưởng',
    });
    fireEvent.click(actionButtons[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Điều chỉnh khoản chi' }));
    expect(onOpenTransaction).toHaveBeenCalledWith(expenseItem.id, 'adjust');

    // Dán UUID vào ô tìm kiếm -> mở ngay giao dịch
    const uuid = '99999999-9999-4999-8999-999999990001';
    const searchInput = screen.getByPlaceholderText('Tìm theo nội dung hoặc người nhận');
    fireEvent.change(searchInput, { target: { value: uuid } });
    await waitFor(() => expect(onOpenTransaction).toHaveBeenCalledWith(uuid, 'view'));
  });

  it('hiện trạng thái lỗi kèm nút thử lại khi API thất bại', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ message: 'Máy chủ đang bận' }), { status: 500 }),
    );

    renderLedger({ canManage: false, compact: true });
    expect(await screen.findByText('Chưa tải được')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Thử lại' })).toBeTruthy();
  });
});
