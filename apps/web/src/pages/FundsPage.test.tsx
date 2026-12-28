// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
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

function renderFundsPage(user: Me, initialEntry = '/funds') {
  session.user = user;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <FundsPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('FundsPage (UC-28, UC-29)', () => {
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
      if (url.pathname === '/api/funds/summary' && method === 'GET') {
        const totals = funds.reduce(
          (acc, f) => ({
            fundCount: acc.fundCount + 1,
            currency: 'VND' as const,
            openingBalance: acc.openingBalance + f.openingBalance,
            totalIncome: acc.totalIncome + f.totalIncome,
            totalExpense: acc.totalExpense + f.totalExpense,
            balance: acc.balance + f.balance,
          }),
          {
            fundCount: 0,
            currency: 'VND' as const,
            openingBalance: 0,
            totalIncome: 0,
            totalExpense: 0,
            balance: 0,
          },
        );
        return new Response(JSON.stringify(totals), { status: 200 });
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
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderFundsPage(clanHead);
    expect(await screen.findByText('Quỹ Khuyến học')).toBeTruthy();

    // Tạo quỹ mới -> không gửi balance / openingBalance
    fireEvent.click(screen.getByRole('button', { name: 'Tạo quỹ mới' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Mã quỹ/), { target: { value: 'xay-nha-to' } });
    fireEvent.change(within(dialog).getByLabelText(/Tên quỹ/), { target: { value: 'Quỹ Xây nhà tổ' } });
    fireEvent.change(within(dialog).getByLabelText(/Mục đích quỹ/), {
      target: { value: 'Trùng tu từ đường' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo quỹ' }));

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

    // Chỉnh sửa quỹ hiện có -> gửi expectedVersion: 2
    const editButtons = await screen.findAllByRole('button', { name: 'Chỉnh sửa' });
    fireEvent.click(editButtons[0]);
    const editDialog = screen.getByRole('dialog');
    fireEvent.change(within(editDialog).getByLabelText(/Tên quỹ/), {
      target: { value: 'Quỹ Khuyến học Mới' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

    await waitFor(() => {
      const patchCall = capturedPayloads.find(
        (c) => c.url === '/api/funds/fund-1' && c.method === 'PATCH',
      );
      expect(patchCall?.body?.expectedVersion).toBe(2);
    });

    // Sang tab Đợt huy động -> đóng đợt sớm phải bắt buộc lý do
    fireEvent.click(screen.getByRole('tab', { name: /Đợt huy động/ }));
    expect(await screen.findByText('Đợt khuyến học 2028')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Đóng đợt' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đóng đợt' }));
    expect(
      await screen.findByText('Vui lòng nhập lý do khi đóng đợt huy động sớm hơn ngày kết thúc.'),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Lý do đóng sớm/), {
      target: { value: 'Đã huy động đủ kinh phí' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đóng đợt' }));
    await waitFor(() => {
      const closeCall = capturedPayloads.find(
        (c) => c.url === '/api/campaigns/camp-1/close' && c.method === 'POST',
      );
      expect(closeCall?.body).toEqual({ reason: 'Đã huy động đủ kinh phí' });
    });
  }, 15_000);

  it('Trưởng chi chỉ thấy nút quản lý trên quỹ chi mình và form tạo quỹ bị khóa ở phạm vi chi', async () => {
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
      if (url.pathname === '/api/funds/summary') {
        return new Response(
          JSON.stringify({
            fundCount: funds.length,
            currency: 'VND',
            openingBalance: 0,
            totalIncome: funds.reduce((s, f) => s + f.totalIncome, 0),
            totalExpense: funds.reduce((s, f) => s + f.totalExpense, 0),
            balance: funds.reduce((s, f) => s + f.balance, 0),
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/funds') {
        return new Response(JSON.stringify({ items: funds, nextCursor: null }), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    renderFundsPage(branchHead);
    const clanCard = (await screen.findByText('Quỹ Toàn họ')).closest('article')!;
    const brCard = (await screen.findByText('Quỹ Chi Trưởng')).closest('article')!;

    expect(within(clanCard).queryByRole('button', { name: 'Chỉnh sửa' })).toBeNull();
    expect(within(clanCard).queryByRole('button', { name: 'Lập đợt mới' })).toBeNull();
    expect(within(brCard).getByRole('button', { name: 'Chỉnh sửa' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Tạo quỹ mới' }));
    const scopeSelect = screen.getByLabelText(/Phạm vi quỹ/) as HTMLSelectElement;
    expect(scopeSelect.disabled).toBe(true);
    expect(scopeSelect.value).toBe('BRANCH');
  });

  it('Thành viên thường chỉ xem được quỹ, không thấy nút tạo/sửa quỹ hoặc đợt huy động', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/branches') {
        return new Response(JSON.stringify({ items: BRANCHES, nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/funds/summary') {
        return new Response(
          JSON.stringify({
            fundCount: 1,
            currency: 'VND',
            openingBalance: 0,
            totalIncome: 5000000,
            totalExpense: 0,
            balance: 5000000,
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/funds') {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'fund-clan',
                code: 'TOAN-HO',
                name: 'Quỹ Khuyến học',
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
            ],
            nextCursor: null,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    renderFundsPage(regularMember);
    expect(await screen.findByText('Quỹ Khuyến học')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Tạo quỹ mới' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Tạo đợt huy động' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Chỉnh sửa' })).toBeNull();
  });

  it('hiển thị rõ lỗi 409 khi trùng mã quỹ và lỗi validate ngày/tiền ở đợt huy động', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://test.local');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/branches') {
        return new Response(JSON.stringify({ items: BRANCHES, nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/funds/summary') {
        return new Response(
          JSON.stringify({
            fundCount: 1,
            currency: 'VND',
            openingBalance: 0,
            totalIncome: 0,
            totalExpense: 0,
            balance: 0,
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/funds' && method === 'GET') {
        return new Response(
          JSON.stringify({
            items: [
              {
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
              },
            ],
            nextCursor: null,
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/funds' && method === 'POST') {
        return new Response(JSON.stringify({ message: 'Mã quỹ đã được dùng' }), { status: 409 });
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    renderFundsPage(clanHead);
    expect(await screen.findByText('Quỹ Khuyến học')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Tạo quỹ mới' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Mã quỹ/), { target: { value: 'KHUYEN-HOC' } });
    fireEvent.change(within(dialog).getByLabelText(/Tên quỹ/), { target: { value: 'Trùng mã' } });
    fireEvent.change(within(dialog).getByLabelText(/Mục đích quỹ/), { target: { value: 'Test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo quỹ' }));
    expect(await screen.findByText('Mã quỹ đã được dùng')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Tải lại danh sách' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }));

    // Validate lỗi tiền và ngày khi tạo đợt huy động
    fireEvent.click(screen.getByRole('button', { name: 'Tạo đợt huy động' }));
    const campDialog = screen.getByRole('dialog');
    fireEvent.change(within(campDialog).getByLabelText(/Tên đợt huy động/), {
      target: { value: 'Đợt lỗi' },
    });
    fireEvent.change(within(campDialog).getByLabelText(/Mục tiêu/), { target: { value: '0' } });
    fireEvent.change(within(campDialog).getByLabelText(/Ngày bắt đầu/), {
      target: { value: '2027-05-10' },
    });
    fireEvent.change(within(campDialog).getByLabelText(/Ngày kết thúc/), {
      target: { value: '2027-05-01' },
    });
    fireEvent.click(within(campDialog).getByRole('button', { name: 'Tạo đợt huy động' }));

    expect(await screen.findByText('Mục tiêu phải lớn hơn 0.')).toBeTruthy();
    expect(
      await screen.findByText('Ngày kết thúc phải sau hoặc bằng ngày bắt đầu.'),
    ).toBeTruthy();
  });

  it('hỗ trợ chip gợi ý nhanh mục tiêu, tự focus ô lỗi đầu tiên và xóa bộ lọc khi không có kết quả', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/branches') {
        return new Response(JSON.stringify({ items: BRANCHES, nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/funds/summary') {
        const scope = url.searchParams.get('scope');
        const filtered =
          scope === 'BRANCH'
            ? []
            : [
                {
                  openingBalance: 0,
                  totalIncome: 5000000,
                  totalExpense: 0,
                  balance: 5000000,
                },
              ];
        return new Response(
          JSON.stringify({
            fundCount: filtered.length,
            currency: 'VND',
            openingBalance: filtered.reduce((s, f) => s + f.openingBalance, 0),
            totalIncome: filtered.reduce((s, f) => s + f.totalIncome, 0),
            totalExpense: filtered.reduce((s, f) => s + f.totalExpense, 0),
            balance: filtered.reduce((s, f) => s + f.balance, 0),
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/funds') {
        const scope = url.searchParams.get('scope');
        const items =
          scope === 'BRANCH'
            ? []
            : [
                {
                  id: 'fund-1',
                  code: 'KHUYEN-HOC',
                  name: 'Quỹ Khuyến học',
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
                  canManage: true,
                },
              ];
        return new Response(JSON.stringify({ items, nextCursor: null }), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    renderFundsPage(clanHead);
    expect(await screen.findByText('Quỹ Khuyến học')).toBeTruthy();

    // Lọc không khớp -> hiện empty state theo bộ lọc & nút Xóa bộ lọc
    fireEvent.change(screen.getByLabelText('Phạm vi'), { target: { value: 'BRANCH' } });
    expect(await screen.findByText('Không tìm thấy quỹ phù hợp với bộ lọc')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Xóa bộ lọc' })[0]);
    expect(await screen.findByText('Quỹ Khuyến học')).toBeTruthy();

    // Mở modal tạo quỹ, submit trống -> focus tự nhảy vào ô Mã quỹ
    fireEvent.click(screen.getByRole('button', { name: 'Tạo quỹ mới' }));
    const fundDialog = screen.getByRole('dialog');
    fireEvent.click(within(fundDialog).getByRole('button', { name: 'Tạo quỹ' }));
    await waitFor(() => {
      expect(document.activeElement?.id).toBe('fund-code');
    });
    fireEvent.click(within(fundDialog).getByRole('button', { name: 'Hủy' }));

    // Mở modal tạo đợt -> bấm chip "20 triệu" điền 20000000
    fireEvent.click(screen.getByRole('button', { name: 'Tạo đợt huy động' }));
    const campDialog = screen.getByRole('dialog');
    fireEvent.click(within(campDialog).getByRole('button', { name: '20 triệu' }));
    expect((within(campDialog).getByLabelText(/Mục tiêu/) as HTMLInputElement).value).toBe(
      '20000000',
    );
  });

  it('đồng bộ activeTab và bộ lọc quỹ đợt huy động theo URL searchParams', async () => {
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
        balance: 1000000,
        openingBalance: 0,
        totalIncome: 1000000,
        totalExpense: 0,
        version: 1,
        canManage: false,
      },
      {
        id: 'fund-b',
        code: 'FUND-B',
        name: 'Quỹ B',
        purpose: 'Mục đích B',
        scope: 'CLAN',
        branchId: null,
        branchName: null,
        currency: 'VND',
        balance: 2000000,
        openingBalance: 0,
        totalIncome: 2000000,
        totalExpense: 0,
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
        name: 'Đợt của Quỹ A',
        purpose: null,
        audience: null,
        currency: 'VND',
        targetAmount: 5000000,
        raisedAmount: 1000000,
        contributionCount: 1,
        startDate: '2026-01-01',
        endDate: '2099-12-31',
        status: 'OPEN',
        closedAt: null as string | null,
        version: 1,
        canManage: false,
      },
      {
        id: 'camp-b',
        fundId: 'fund-b',
        fundName: 'Quỹ B',
        branchId: null,
        name: 'Đợt của Quỹ B',
        purpose: null,
        audience: null,
        currency: 'VND',
        targetAmount: 5000000,
        raisedAmount: 2000000,
        contributionCount: 2,
        startDate: '2026-01-01',
        endDate: '2099-12-31',
        status: 'OPEN',
        closedAt: null as string | null,
        version: 1,
        canManage: false,
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/branches') {
        return new Response(JSON.stringify({ items: BRANCHES, nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/funds/summary') {
        return new Response(
          JSON.stringify({
            fundCount: funds.length,
            currency: 'VND',
            openingBalance: 0,
            totalIncome: funds.reduce((s, f) => s + f.totalIncome, 0),
            totalExpense: funds.reduce((s, f) => s + f.totalExpense, 0),
            balance: funds.reduce((s, f) => s + f.balance, 0),
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/funds') {
        return new Response(JSON.stringify({ items: funds, nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/campaigns') {
        const fundId = url.searchParams.get('fundId');
        const items = fundId ? campaigns.filter((c) => c.fundId === fundId) : campaigns;
        return new Response(JSON.stringify({ items, nextCursor: null }), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    renderFundsPage(regularMember);
    const fundACard = (await screen.findByText('Quỹ A')).closest('article')!;
    fireEvent.click(within(fundACard).getByRole('button', { name: 'Xem đợt huy động' }));

    expect(await screen.findByText('Đợt của Quỹ A')).toBeTruthy();
    expect(screen.queryByText('Đợt của Quỹ B')).toBeNull();
    expect((screen.getByLabelText('Quỹ áp dụng') as HTMLSelectElement).value).toBe('fund-a');

    // Chuyển sang tab Quỹ dòng họ (xóa fundId trên URL) rồi quay lại Đợt huy động
    fireEvent.click(screen.getByRole('tab', { name: /Quỹ dòng họ/ }));
    expect(await screen.findByText('Quỹ B')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Đợt huy động/ }));
    expect(await screen.findByText('Đợt của Quỹ B')).toBeTruthy();
    expect((screen.getByLabelText('Quỹ áp dụng') as HTMLSelectElement).value).toBe('');
  });

  it('Trưởng chi duyệt thay đóng góp của quỹ chi khác chưa có Trưởng chi hiển thị nhãn Xử lý thay cho Trưởng họ', async () => {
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
        contributorAccountId: 'acc-head',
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
        updatedAt: '2026-12-26T00:00:00.000Z',
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/branches') {
        return new Response(JSON.stringify({ items: BRANCHES, nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/funds/summary') {
        return new Response(
          JSON.stringify({
            fundCount: funds.length,
            currency: 'VND',
            openingBalance: 0,
            totalIncome: 0,
            totalExpense: 0,
            balance: 0,
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/funds') {
        return new Response(JSON.stringify({ items: funds, nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/campaigns') {
        return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/contributions') {
        return new Response(JSON.stringify({ items: contributions, nextCursor: null }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    renderFundsPage(branchHead, '/funds?tab=contributions&scope=managed');
    expect(await screen.findByText('Đóng góp của Trưởng họ cho Chi Thứ')).toBeTruthy();
    expect(screen.getByText('Xử lý thay cho Trưởng họ')).toBeTruthy();
  });

  it('hiển thị KPI tổng hợp từ GET /api/funds/summary kể cả khi danh sách mới tải 1 trang và truyền bộ lọc scope/branchId (DEP-1)', async () => {
    const summaryCalls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/branches') {
        return new Response(JSON.stringify({ items: BRANCHES, nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/funds/summary') {
        summaryCalls.push(`${url.pathname}${url.search}`);
        const scope = url.searchParams.get('scope');
        const branchId = url.searchParams.get('branchId');
        if (scope === 'BRANCH' && branchId === 'br-2') {
          return new Response(
            JSON.stringify({
              fundCount: 5,
              currency: 'VND',
              openingBalance: 0,
              totalIncome: 12000000,
              totalExpense: 2000000,
              balance: 10000000,
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            fundCount: 25,
            currency: 'VND',
            openingBalance: 0,
            totalIncome: 90000000,
            totalExpense: 15000000,
            balance: 75000000,
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/funds') {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'fund-1',
                code: 'KHUYEN-HOC',
                name: 'Quỹ Khuyến học',
                purpose: 'Chung',
                scope: 'CLAN',
                branchId: null,
                branchName: null,
                currency: 'VND',
                balance: 1000000,
                openingBalance: 0,
                totalIncome: 1000000,
                totalExpense: 0,
                version: 1,
                canManage: true,
              },
            ],
            nextCursor: 'cursor-page-2',
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    });

    renderFundsPage(clanHead);
    expect(await screen.findByText('Trên 25 quỹ theo bộ lọc')).toBeTruthy();
    expect(screen.getByText(/75\.000\.000/)).toBeTruthy();
    expect(screen.getByText(/90\.000\.000/)).toBeTruthy();
    expect(screen.getByText(/15\.000\.000/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Phạm vi'), { target: { value: 'BRANCH' } });
    fireEvent.change(await screen.findByLabelText('Chi phái'), { target: { value: 'br-2' } });

    expect(await screen.findByText('Trên 5 quỹ theo bộ lọc')).toBeTruthy();
    expect(screen.getByText(/10\.000\.000/)).toBeTruthy();
    expect(summaryCalls).toContain('/api/funds/summary?scope=BRANCH&branchId=br-2');
  });
});
