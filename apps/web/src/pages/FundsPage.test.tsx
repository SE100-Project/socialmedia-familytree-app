import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import { getTodayVietnamDateKey } from '../lib/funds-api';
import { setLanguage } from '../lib/i18n';
import type { Me } from '../lib/me';
import { FundsPage } from './FundsPage';

const session = vi.hoisted(() => ({ user: null as Me | null }));

vi.mock('../lib/me', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/me')>()),
  useMe: () => ({
    ...session,
    loading: false,
    loggingOut: false,
    refreshMe: vi.fn(),
    logout: vi.fn(),
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setLanguage('vi');
  session.user = null;
});

const clanHead: Me = {
  id: 'acc-head',
  profileId: 'prof-head',
  clanId: 'clan-1',
  displayName: 'Trưởng họ',
  roles: [{ type: 'CLAN_HEAD', clanId: 'clan-1', branchId: null }],
};

const branchHead: Me = {
  id: 'acc-bh',
  profileId: 'prof-bh',
  clanId: 'clan-1',
  displayName: 'Trưởng chi 1',
  roles: [{ type: 'BRANCH_HEAD', clanId: 'clan-1', branchId: 'br-1' }],
};

const regularMember: Me = {
  id: 'acc-mem',
  profileId: 'prof-mem',
  clanId: 'clan-1',
  displayName: 'Thành viên',
  roles: [],
};

const BRANCHES = [
  { id: 'br-1', name: 'Chi Trưởng', memberCount: 5, branchHead: null },
  { id: 'br-2', name: 'Chi Thứ', memberCount: 4, branchHead: null },
];

function makeFundSummary(fund: {
  id: string;
  code: string;
  name: string;
  purpose: string | null;
  scope: string;
  branchId: string | null;
  branchName: string | null;
  balance: number;
  openingBalance: number;
  totalIncome: number;
  totalExpense: number;
  canManage: boolean;
}) {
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
    from: null,
    to: null,
    fundOpeningBalance: fund.openingBalance,
    openingBalance: fund.openingBalance,
    totalIncome: fund.totalIncome,
    incomeFromReversals: 0,
    totalExpense: fund.totalExpense,
    expenseFromReversals: 0,
    balance: fund.balance,
    closingBalance: fund.balance,
    currentBalance: fund.balance,
    transactionCount: 2,
    incomeCount: 1,
    expenseCount: 1,
    generatedAt: '2026-12-25T00:00:00.000Z',
  };
}

function makeEmptyLedger(fund: {
  id: string;
  code: string;
  name: string;
  scope: string;
  branchId: string | null;
  branchName: string | null;
  balance: number;
}) {
  return {
    fundId: fund.id,
    code: fund.code,
    name: fund.name,
    scope: fund.scope,
    branchId: fund.branchId,
    branchName: fund.branchName,
    currency: 'VND',
    from: null,
    to: null,
    summary: {
      openingBalance: 0,
      totalIncome: 0,
      incomeFromReversals: 0,
      totalExpense: 0,
      expenseFromReversals: 0,
      balance: fund.balance,
      closingBalance: fund.balance,
      currentBalance: fund.balance,
      transactionCount: 0,
      incomeCount: 0,
      expenseCount: 0,
    },
    items: [],
    nextCursor: null,
  };
}

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="location-probe">{`${loc.pathname}${loc.search}`}</output>;
}

function renderFundsPage(user: Me, initialEntry = '/funds') {
  session.user = user;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <FundsPage />
          <LocationProbe />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('FundsPage (UC-28, UC-29, Giai đoạn 5A)', () => {
  it('Trưởng họ tạo quỹ toàn họ không gửi số dư thủ công, sửa quỹ kèm expectedVersion và đóng đợt sớm bắt buộc lý do', async () => {
    const funds = [
      {
        id: 'fund-1',
        code: 'KHUYEN-HOC',
        name: 'Quỹ Khuyến học',
        purpose: 'Học bổng hằng năm',
        scope: 'CLAN',
        branchId: null,
        branchName: null,
        currency: 'VND',
        balance: 10000000,
        openingBalance: 0,
        totalIncome: 12000000,
        totalExpense: 2000000,
        version: 2,
        canManage: true,
      },
    ];
    const campaigns = [
      {
        id: 'camp-1',
        fundId: 'fund-1',
        fundName: 'Quỹ Khuyến học',
        branchId: null,
        name: 'Đợt khuyến học 2028',
        purpose: 'Vận động học bổng',
        audience: 'Toàn họ',
        currency: 'VND',
        targetAmount: 30000000,
        raisedAmount: 10000000,
        contributionCount: 4,
        startDate: '2026-01-01',
        endDate: '2099-12-31',
        status: 'OPEN',
        closedAt: null as string | null,
        version: 1,
        canManage: true,
      },
    ];

    const capturedPayloads: Array<{ url: string; method: string; body?: Record<string, unknown> }> =
      [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://test.local');
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      capturedPayloads.push({ url: url.pathname, method, body });

      if (url.pathname === '/api/branches') {
        return new Response(JSON.stringify({ items: BRANCHES, nextCursor: null }), { status: 200 });
      }
      if (url.pathname.match(/^\/api\/funds\/[^/]+\/summary$/)) {
        return new Response(JSON.stringify(makeFundSummary(funds[0])), { status: 200 });
      }
      if (url.pathname.match(/^\/api\/funds\/[^/]+\/ledger$/)) {
        return new Response(JSON.stringify(makeEmptyLedger(funds[0])), { status: 200 });
      }
      if (url.pathname === '/api/funds' && method === 'GET') {
        return new Response(JSON.stringify({ items: funds, nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/funds' && method === 'POST') {
        const created = {
          id: 'fund-2',
          code: body!.code,
          name: body!.name,
          purpose: body!.purpose,
          scope: body!.scope,
          branchId: body!.branchId ?? null,
          branchName: null,
          currency: 'VND',
          balance: 0,
          openingBalance: 0,
          totalIncome: 0,
          totalExpense: 0,
          version: 1,
          canManage: true,
        };
        funds.push(created as (typeof funds)[number]);
        return new Response(JSON.stringify(created), { status: 201 });
      }
      if (url.pathname === '/api/funds/fund-1' && method === 'PATCH') {
        funds[0] = { ...funds[0], name: String(body!.name), version: 3 };
        return new Response(JSON.stringify(funds[0]), { status: 200 });
      }
      if (url.pathname === '/api/campaigns' && method === 'GET') {
        return new Response(JSON.stringify({ items: campaigns, nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/campaigns/camp-1/close' && method === 'POST') {
        campaigns[0] = { ...campaigns[0], status: 'CLOSED', closedAt: '2026-12-25T10:00:00.000Z' };
        return new Response(JSON.stringify(campaigns[0]), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    renderFundsPage(clanHead, '/funds?tab=contributions&scope=managed');
    expect(await screen.findByText('Số dư Quỹ Khuyến học')).toBeTruthy();

    // Một quỹ -> mở menu "..." cạnh h1 để Tạo quỹ
    fireEvent.click(screen.getByRole('button', { name: 'Thao tác quỹ' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tạo quỹ' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Mã quỹ/), { target: { value: 'xay-nha-to' } });
    fireEvent.change(within(dialog).getByLabelText(/Tên quỹ/), { target: { value: 'Quỹ Xây nhà tổ' } });
    fireEvent.change(within(dialog).getByLabelText(/Mục đích quỹ/), {
      target: { value: 'Trùng tu từ đường' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo quỹ' }));

    await waitFor(() => {
      const postCall = capturedPayloads.find((c) => c.url === '/api/funds' && c.method === 'POST');
      expect(postCall).toBeTruthy();
      expect(postCall?.body).toEqual({
        code: 'XAY-NHA-TO',
        name: 'Quỹ Xây nhà tổ',
        purpose: 'Trùng tu từ đường',
        scope: 'CLAN',
        branchId: null,
      });
      expect(postCall?.body).not.toHaveProperty('balance');
      expect(postCall?.body).not.toHaveProperty('openingBalance');
    });

    // Giờ có 2 quỹ -> mở menu "..." trên thẻ Quỹ Khuyến học để Sửa quỹ (gửi expectedVersion: 2)
    const tileMenuBtn = await screen.findByRole('button', { name: 'Thao tác cho Quỹ Khuyến học' });
    fireEvent.click(tileMenuBtn);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sửa quỹ' }));
    const editDialog = screen.getByRole('dialog');
    fireEvent.change(within(editDialog).getByLabelText(/Tên quỹ/), {
      target: { value: 'Quỹ Khuyến học Mới' },
    });
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Lưu thay đổi' }));

    await waitFor(() => {
      const patchCall = capturedPayloads.find(
        (c) => c.url === '/api/funds/fund-1' && c.method === 'PATCH',
      );
      expect(patchCall?.body?.expectedVersion).toBe(2);
    });

    // Sang tab Đợt vận động -> đóng đợt sớm phải bắt buộc lý do
    fireEvent.click(screen.getByRole('tab', { name: /Đợt vận động/ }));
    expect(await screen.findByText('Đợt khuyến học 2028')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Thao tác cho Đợt khuyến học 2028' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Đóng đợt' }));

    const closeDialog = screen.getByRole('dialog');
    fireEvent.click(within(closeDialog).getByRole('button', { name: 'Xác nhận đóng đợt' }));
    expect(
      await within(closeDialog).findByText(
        'Vui lòng nhập lý do khi đóng đợt huy động sớm hơn ngày kết thúc.',
      ),
    ).toBeTruthy();

    fireEvent.change(within(closeDialog).getByLabelText(/Lý do đóng sớm/), {
      target: { value: 'Đã huy động đủ kinh phí' },
    });
    fireEvent.click(within(closeDialog).getByRole('button', { name: 'Xác nhận đóng đợt' }));
    await waitFor(() => {
      const closeCall = capturedPayloads.find(
        (c) => c.url === '/api/campaigns/camp-1/close' && c.method === 'POST',
      );
      expect(closeCall?.body).toEqual({ reason: 'Đã huy động đủ kinh phí' });
    });
  }, 15_000);

  it('Trưởng chi chỉ thấy quỹ chi mình trong trang quản lý và form tạo quỹ khóa ở phạm vi chi', async () => {
    const funds = [
      {
        id: 'fund-clan',
        code: 'TOAN-HO',
        name: 'Quỹ Toàn họ',
        purpose: 'Chung',
        scope: 'CLAN',
        branchId: null,
        branchName: null,
        currency: 'VND',
        balance: 5000000,
        openingBalance: 0,
        totalIncome: 5000000,
        totalExpense: 0,
        version: 1,
        canManage: false,
      },
      {
        id: 'fund-br1',
        code: 'CHI-1',
        name: 'Quỹ Chi Trưởng',
        purpose: 'Chi 1',
        scope: 'BRANCH',
        branchId: 'br-1',
        branchName: 'Chi Trưởng',
        currency: 'VND',
        balance: 2000000,
        openingBalance: 0,
        totalIncome: 2000000,
        totalExpense: 0,
        version: 1,
        canManage: true,
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/branches') {
        return new Response(JSON.stringify({ items: BRANCHES, nextCursor: null }), { status: 200 });
      }
      if (url.pathname.match(/^\/api\/funds\/[^/]+\/summary$/)) {
        return new Response(JSON.stringify(makeFundSummary(funds[1])), { status: 200 });
      }
      if (url.pathname === '/api/funds') {
        return new Response(JSON.stringify({ items: funds, nextCursor: null }), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    renderFundsPage(branchHead, '/funds?tab=contributions&scope=managed');
    expect(await screen.findByText('Số dư Quỹ Chi Trưởng')).toBeTruthy();
    expect(screen.queryByText('Số dư Quỹ Toàn họ')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Thao tác quỹ' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tạo quỹ' }));
    const scopeSelect = screen.getByLabelText(/Phạm vi quỹ/) as HTMLSelectElement;
    expect(scopeSelect.disabled).toBe(true);
    expect(scopeSelect.value).toBe('BRANCH');
  });

  it('Thành viên thường chỉ xem được Quỹ họ, không thấy nút quản lý và bị chuyển hướng khỏi trang quản lý', async () => {
    const clanFund = {
      id: 'fund-clan',
      code: 'TOAN-HO',
      name: 'Quỹ Khuyến học',
      purpose: 'Học bổng chung',
      scope: 'CLAN',
      branchId: null,
      branchName: null,
      currency: 'VND',
      balance: 5000000,
      openingBalance: 1000000,
      totalIncome: 5000000,
      totalExpense: 1000000,
      version: 1,
      canManage: false,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/branches') {
        return new Response(JSON.stringify({ items: BRANCHES, nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/funds') {
        return new Response(JSON.stringify({ items: [clanFund], nextCursor: null }), {
          status: 200,
        });
      }
      if (url.pathname.match(/^\/api\/funds\/[^/]+\/summary$/)) {
        return new Response(JSON.stringify(makeFundSummary(clanFund)), { status: 200 });
      }
      if (url.pathname.match(/^\/api\/funds\/[^/]+\/ledger$/)) {
        return new Response(JSON.stringify(makeEmptyLedger(clanFund)), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    renderFundsPage(regularMember, '/funds?tab=expenses');
    expect(await screen.findByRole('heading', { level: 1, name: 'Quỹ họ' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Tạo quỹ' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mở đợt vận động' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Lập phiếu chi' })).toBeNull();
    await waitFor(() => {
      expect(screen.getByTestId('location-probe').textContent).toBe('/funds');
    });
  });

  it('hiển thị lỗi 409 khi trùng mã quỹ, tự focus ô lỗi đầu tiên và chuyển sang trang Mở đợt vận động', async () => {
    const fund = {
      id: 'fund-1',
      code: 'KHUYEN-HOC',
      name: 'Quỹ Khuyến học',
      purpose: 'Chung',
      scope: 'CLAN',
      branchId: null,
      branchName: null,
      currency: 'VND',
      balance: 0,
      openingBalance: 0,
      totalIncome: 0,
      totalExpense: 0,
      version: 1,
      canManage: true,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://test.local');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/branches') {
        return new Response(JSON.stringify({ items: BRANCHES, nextCursor: null }), { status: 200 });
      }
      if (url.pathname.match(/^\/api\/funds\/[^/]+\/summary$/)) {
        return new Response(JSON.stringify(makeFundSummary(fund)), { status: 200 });
      }
      if (url.pathname === '/api/funds' && method === 'GET') {
        return new Response(JSON.stringify({ items: [fund], nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/funds' && method === 'POST') {
        return new Response(JSON.stringify({ message: 'Mã quỹ đã được dùng' }), { status: 409 });
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    renderFundsPage(clanHead, '/funds?tab=contributions&scope=managed');
    expect(await screen.findByText('Số dư Quỹ Khuyến học')).toBeTruthy();

    // Submit trống -> focus nhảy vào #fund-code
    fireEvent.click(screen.getByRole('button', { name: 'Thao tác quỹ' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tạo quỹ' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo quỹ' }));
    await waitFor(() => {
      expect(document.activeElement?.id).toBe('fund-code');
    });

    // Trùng mã 409 khi tạo -> không hiện nút Tải lại danh sách
    fireEvent.change(within(dialog).getByLabelText(/Mã quỹ/), { target: { value: 'KHUYEN-HOC' } });
    fireEvent.change(within(dialog).getByLabelText(/Tên quỹ/), { target: { value: 'Trùng mã' } });
    fireEvent.change(within(dialog).getByLabelText(/Mục đích quỹ/), { target: { value: 'Test' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo quỹ' }));
    expect(await within(dialog).findByText('Mã quỹ đã được dùng')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Tải lại danh sách' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hủy' }));

    // Bấm Mở đợt vận động -> điều hướng sang trang riêng /funds/campaigns/new?fundId=fund-1
    fireEvent.click(screen.getByRole('button', { name: 'Mở đợt vận động' }));
    await waitFor(() => {
      expect(screen.getByTestId('location-probe').textContent).toBe(
        '/funds/campaigns/new?fundId=fund-1',
      );
    });
  });

  it('truy cập /funds?tab=campaigns&new=1 tự chuyển tới /funds/campaigns/new giữ fundId', async () => {
    const fund = {
      id: 'fund-1',
      code: 'KHUYEN-HOC',
      name: 'Quỹ Khuyến học',
      purpose: 'Chung',
      scope: 'CLAN',
      branchId: null,
      branchName: null,
      currency: 'VND',
      balance: 0,
      openingBalance: 0,
      totalIncome: 0,
      totalExpense: 0,
      version: 1,
      canManage: true,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/funds') {
        return new Response(JSON.stringify({ items: [fund], nextCursor: null }), { status: 200 });
      }
      if (url.pathname.match(/^\/api\/funds\/[^/]+\/summary$/)) {
        return new Response(JSON.stringify(makeFundSummary(fund)), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    renderFundsPage(clanHead, '/funds?tab=campaigns&fundId=fund-1&new=1');
    await waitFor(() => {
      expect(screen.getByTestId('location-probe').textContent).toBe(
        '/funds/campaigns/new?fundId=fund-1',
      );
    });
  });

  it('Quỹ họ: đổi quỹ ghi fundId trên URL, gọi getFundSummary năm nay đúng from/to và hiện bảng vinh danh không số tiền', async () => {
    const currentYear = getTodayVietnamDateKey().slice(0, 4);
    const funds = [
      {
        id: 'fund-a',
        code: 'FUND-A',
        name: 'Quỹ A',
        purpose: 'Mục đích A',
        scope: 'CLAN',
        branchId: null,
        branchName: null,
        currency: 'VND',
        balance: 88_400_000,
        openingBalance: 23_100_000,
        totalIncome: 186_500_000,
        totalExpense: 121_200_000,
        version: 1,
        canManage: false,
      },
      {
        id: 'fund-b',
        code: 'FUND-B',
        name: 'Quỹ Chi Trưởng',
        purpose: 'Mục đích B',
        scope: 'BRANCH',
        branchId: 'br-1',
        branchName: 'Chi Trưởng',
        currency: 'VND',
        balance: 24_600_000,
        openingBalance: 5_000_000,
        totalIncome: 25_000_000,
        totalExpense: 5_400_000,
        version: 1,
        canManage: false,
      },
    ];
    const campaigns = [
      {
        id: 'camp-a',
        fundId: 'fund-a',
        fundName: 'Quỹ A',
        branchId: null,
        name: 'Tu bổ nhà thờ họ',
        purpose: null,
        audience: null,
        currency: 'VND',
        targetAmount: 200_000_000,
        raisedAmount: 134_000_000,
        contributionCount: 41,
        startDate: '2026-01-01',
        endDate: '2099-12-31',
        status: 'OPEN',
        closedAt: null,
        version: 1,
        canManage: false,
      },
    ];
    const summaryUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/branches') {
        return new Response(JSON.stringify({ items: BRANCHES, nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/funds') {
        return new Response(JSON.stringify({ items: funds, nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/campaigns') {
        return new Response(JSON.stringify({ items: campaigns, nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/contributions/honors') {
        return new Response(
          JSON.stringify({
            items: [
              {
                contributionId: 'h-1',
                contributorName: 'Nguyễn Minh Quân',
                campaignId: 'camp-a',
                campaignName: 'Tu bổ nhà thờ họ',
                transferredDate: '2026-12-10',
              },
            ],
            nextCursor: null,
          }),
          { status: 200 },
        );
      }
      const sumMatch = url.pathname.match(/^\/api\/funds\/([^/]+)\/summary$/);
      if (sumMatch) {
        summaryUrls.push(`${url.pathname}${url.search}`);
        const found = funds.find((f) => f.id === sumMatch[1]) ?? funds[0];
        return new Response(JSON.stringify(makeFundSummary(found)), { status: 200 });
      }
      const ledMatch = url.pathname.match(/^\/api\/funds\/([^/]+)\/ledger$/);
      if (ledMatch) {
        const found = funds.find((f) => f.id === ledMatch[1]) ?? funds[0];
        return new Response(JSON.stringify(makeEmptyLedger(found)), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    renderFundsPage(regularMember, '/funds');
    expect(await screen.findByText('88.400.000 đ')).toBeTruthy();
    expect(summaryUrls).toContain(
      `/api/funds/fund-a/summary?from=${currentYear}-01-01&to=${currentYear}-12-31`,
    );

    // Bảng vinh danh có tên, không có số tiền
    const honorsSection = await screen.findByRole('region', { name: 'Bảng vinh danh' });
    expect(within(honorsSection).getByText('Nguyễn Minh Quân')).toBeTruthy();
    expect(honorsSection.textContent).not.toMatch(/\d+[.,]\d{3}/);

    // Đổi sang Quỹ Chi Trưởng -> ghi fundId=fund-b trên URL
    fireEvent.click(screen.getByRole('button', { name: 'Quỹ Chi Trưởng' }));
    expect(await screen.findByText('24.600.000 đ')).toBeTruthy();
    expect(screen.getByTestId('location-probe').textContent).toBe('/funds?fundId=fund-b');
  });

  it('lỗi tải số dư quỹ không hiển thị 0 đ mà hiện Chưa tải được và nút Thử lại', async () => {
    const fund = {
      id: 'fund-err',
      code: 'QUY-HO',
      name: 'Quỹ họ',
      purpose: null,
      scope: 'CLAN',
      branchId: null,
      branchName: null,
      currency: 'VND',
      balance: 10_000_000,
      openingBalance: 0,
      totalIncome: 10_000_000,
      totalExpense: 0,
      version: 1,
      canManage: false,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/funds') {
        return new Response(JSON.stringify({ items: [fund], nextCursor: null }), { status: 200 });
      }
      if (url.pathname.match(/^\/api\/funds\/[^/]+\/summary$/)) {
        return new Response(JSON.stringify({ message: 'Lỗi máy chủ' }), { status: 500 });
      }
      if (url.pathname.match(/^\/api\/funds\/[^/]+\/ledger$/)) {
        return new Response(JSON.stringify(makeEmptyLedger(fund)), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    renderFundsPage(regularMember, '/funds');
    const hero = await screen.findByRole('region', { name: 'Số dư Quỹ họ' });
    expect(await within(hero).findByText('Chưa tải được')).toBeTruthy();
    expect(within(hero).getByRole('button', { name: 'Thử lại' })).toBeTruthy();
    expect(hero.textContent).not.toContain('0\u00A0đ');
  });

  it('Trưởng chi duyệt thay đóng góp của quỹ chi khác hiển thị nhãn Thay Trưởng họ', async () => {
    const funds = [
      {
        id: 'fund-br2',
        code: 'CHI-THU',
        name: 'Quỹ Chi Thứ',
        purpose: 'Quỹ chi chưa có Trưởng chi',
        scope: 'BRANCH',
        branchId: 'br-2',
        branchName: 'Chi Thứ',
        currency: 'VND',
        balance: 0,
        openingBalance: 0,
        totalIncome: 0,
        totalExpense: 0,
        version: 1,
        canManage: false,
      },
    ];
    const contributions = [
      {
        id: 'contrib-proxy-br2',
        fundId: 'fund-br2',
        fundName: 'Quỹ Chi Thứ',
        campaignId: 'camp-br2',
        campaignName: 'Đợt đóng góp Chi Thứ',
        contributorName: 'Trưởng họ',
        amount: 500000,
        currency: 'VND',
        transferredDate: '2026-12-26',
        transferContent: 'Đóng góp của Trưởng họ cho Chi Thứ',
        honorConsent: true,
        status: 'PENDING',
        decision: null,
        transactionId: null,
        receipts: [],
        canReview: true,
        createdAt: '2026-12-26T00:00:00.000Z',
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/branches') {
        return new Response(JSON.stringify({ items: BRANCHES, nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/funds') {
        return new Response(JSON.stringify({ items: funds, nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/contributions') {
        return new Response(JSON.stringify({ items: contributions, nextCursor: null }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    renderFundsPage(branchHead, '/funds?tab=contributions&scope=managed');
    expect((await screen.findAllByText('Thay Trưởng họ')).length).toBeGreaterThan(0);
  });

  it('hiển thị bản tiếng Anh đúng thuật ngữ và đơn vị VND', async () => {
    setLanguage('en');
    const fund = {
      id: 'fund-en',
      code: 'CLAN-FUND',
      name: 'Family Fund',
      purpose: 'Annual scholarship',
      scope: 'CLAN',
      branchId: null,
      branchName: null,
      currency: 'VND',
      balance: 2_000_000,
      openingBalance: 500_000,
      totalIncome: 2_500_000,
      totalExpense: 1_000_000,
      version: 1,
      canManage: false,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/funds') {
        return new Response(JSON.stringify({ items: [fund], nextCursor: null }), { status: 200 });
      }
      if (url.pathname.match(/^\/api\/funds\/[^/]+\/summary$/)) {
        return new Response(JSON.stringify(makeFundSummary(fund)), { status: 200 });
      }
      if (url.pathname.match(/^\/api\/funds\/[^/]+\/ledger$/)) {
        return new Response(JSON.stringify(makeEmptyLedger(fund)), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    renderFundsPage(regularMember, '/funds');
    expect(await screen.findByRole('heading', { level: 1, name: 'Fund' })).toBeTruthy();
    expect(await screen.findByText('Current balance')).toBeTruthy();
    expect(screen.getByText('2,000,000 VND')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Ledger' })).toBeTruthy();
  });
});
