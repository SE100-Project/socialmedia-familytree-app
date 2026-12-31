import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import { getTodayVietnamDateKey } from '../lib/funds-api';
import { setLanguage } from '../lib/i18n';
import { mediaApi } from '../lib/media-api';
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

const regularMember: Me = {
  id: 'acc-mem',
  profileId: 'prof-mem',
  clanId: 'clan-1',
  displayName: 'Nguyễn Văn B',
  roles: [],
};

const FUND = {
  id: 'fund-1',
  code: 'KHUYEN-HOC',
  name: 'Quỹ Khuyến học',
  purpose: 'Học bổng hằng năm',
  scope: 'CLAN',
  branchId: null,
  branchName: null,
  currency: 'VND',
  balance: 2_000_000,
  openingBalance: 0,
  totalIncome: 3_000_000,
  totalExpense: 1_000_000,
  version: 1,
  canManage: true,
};

const CAMPAIGN = {
  id: 'camp-1',
  fundId: 'fund-1',
  fundName: 'Quỹ Khuyến học',
  branchId: null,
  name: 'Khuyến học 2027',
  purpose: 'Học bổng cho các cháu',
  audience: 'Toàn họ',
  currency: 'VND',
  targetAmount: 10_000_000,
  raisedAmount: 3_000_000,
  contributionCount: 2,
  startDate: '2026-01-01',
  endDate: '2027-12-31',
  status: 'OPEN',
  closedAt: null,
  version: 1,
  canManage: true,
};

function makeFundSummary() {
  return {
    fundId: FUND.id,
    code: FUND.code,
    name: FUND.name,
    purpose: FUND.purpose,
    scope: FUND.scope,
    branchId: null,
    branchName: null,
    currency: 'VND',
    canManage: true,
    from: null,
    to: null,
    fundOpeningBalance: 0,
    openingBalance: 0,
    totalIncome: 3_000_000,
    incomeFromReversals: 0,
    totalExpense: 1_000_000,
    expenseFromReversals: 0,
    balance: 2_000_000,
    closingBalance: 2_000_000,
    currentBalance: 2_000_000,
    transactionCount: 2,
    incomeCount: 1,
    expenseCount: 1,
    generatedAt: '2026-12-25T00:00:00.000Z',
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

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

describe('FundsPage — Contributions, Vouchers, Expenses & Adjustments', () => {
  it('Hàng đợi đối chiếu: duyệt đóng góp, từ chối bắt buộc lý do, chặn tự duyệt và xử lý lỗi 409', async () => {
    const approveCalls: string[] = [];
    const rejectBodies: Array<{ id: string; reason: string }> = [];

    const items = [
      {
        id: 'contrib-1',
        campaignId: 'camp-1',
        campaignName: 'Khuyến học 2027',
        fundId: 'fund-1',
        fundName: 'Quỹ Khuyến học',
        contributorName: 'Nguyễn Văn B',
        currency: 'VND',
        amount: 500_000,
        transferredDate: '2026-12-10',
        transferContent: 'Nguyen Van B ung ho',
        honorConsent: true,
        status: 'PENDING',
        createdAt: '2026-12-10T09:00:00.000Z',
        receipts: [
          {
            mediaId: 'med-1',
            fileName: 'bien-lai.png',
            mimeType: 'image/png',
            sizeBytes: 12000,
          },
        ],
        decision: null,
        transactionId: null,
        canReview: true,
      },
      {
        id: 'contrib-self',
        campaignId: 'camp-1',
        campaignName: 'Khuyến học 2027',
        fundId: 'fund-1',
        fundName: 'Quỹ Khuyến học',
        contributorName: 'Trưởng họ',
        currency: 'VND',
        amount: 1_000_000,
        transferredDate: '2026-12-11',
        transferContent: 'Truong ho tu dong gop',
        honorConsent: false,
        status: 'PENDING',
        createdAt: '2026-12-11T09:00:00.000Z',
        receipts: [],
        decision: null,
        transactionId: null,
        canReview: false,
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/branches')) return jsonResponse({ items: [], nextCursor: null });
      if (url.includes('/media/')) {
        return jsonResponse({
          url: 'https://example.test/bien-lai.png',
          expiresInSeconds: 1800,
          mimeType: 'image/png',
        });
      }
      if (url.includes('/funds/fund-1/summary')) return jsonResponse(makeFundSummary());
      if (url.includes('/funds')) return jsonResponse({ items: [FUND], nextCursor: null });
      if (url.includes('/campaigns')) return jsonResponse({ items: [CAMPAIGN], nextCursor: null });
      if (url.includes('/contributions/contrib-1/approve') && method === 'POST') {
        approveCalls.push('contrib-1');
        return jsonResponse({
          ...items[0],
          status: 'APPROVED',
          canReview: false,
          transactionId: 'tx-1',
        });
      }
      if (url.includes('/contributions/contrib-1/reject') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        rejectBodies.push({ id: 'contrib-1', reason: body.reason });
        return jsonResponse({ message: 'Yêu cầu đã được xử lý trước đó' }, 409);
      }
      if (url.includes('/contributions/contrib-1')) return jsonResponse(items[0]);
      if (url.includes('/contributions?')) return jsonResponse({ items, nextCursor: null });
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderFundsPage(clanHead, '/funds?tab=contributions&scope=managed');

    // Chặn tự duyệt hiện dòng "Người khác sẽ đối chiếu"
    expect((await screen.findAllByText('Người khác sẽ đối chiếu')).length).toBeGreaterThan(0);

    // Mở đối chiếu cho contrib-1
    fireEvent.click(screen.getAllByRole('button', { name: 'Đối chiếu' })[0]);
    const dialog = await screen.findByRole('dialog');

    // Chưa tích sao kê thì nút "Xác nhận đã nhận" bị khóa
    const approveBtn = (await within(dialog).findByRole('button', {
      name: 'Xác nhận đã nhận',
    })) as HTMLButtonElement;
    expect(approveBtn.disabled).toBe(true);

    // Thử báo không khớp mà không nhập lý do -> báo lỗi client
    fireEvent.click(within(dialog).getByRole('button', { name: 'Không khớp' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận không khớp' }));
    expect(await within(dialog).findByText('Vui lòng nhập lý do từ chối.')).toBeTruthy();

    // Nhập lý do -> gặp 409 Conflict -> hiện nút Tải lại danh sách
    fireEvent.change(within(dialog).getByLabelText(/Vì sao không khớp/), {
      target: { value: 'Sai nội dung sao kê' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận không khớp' }));
    await waitFor(() => expect(rejectBodies).toHaveLength(1));
    expect(await within(dialog).findByRole('button', { name: 'Tải lại danh sách' })).toBeTruthy();

    // Quay lại, tích "Tôi đã thấy tiền trong sao kê" và xác nhận đã nhận
    fireEvent.click(within(dialog).getByRole('button', { name: 'Quay lại' }));
    const statementCheckbox = await within(dialog).findByLabelText('Tôi đã thấy tiền trong sao kê');
    fireEvent.click(statementCheckbox);
    const enabledApproveBtn = within(dialog).getByRole('button', {
      name: 'Xác nhận đã nhận',
    }) as HTMLButtonElement;
    expect(enabledApproveBtn.disabled).toBe(false);
    fireEvent.click(enabledApproveBtn);
    await waitFor(() => expect(approveCalls).toEqual(['contrib-1']));
  }, 15_000);

  it('Đóng góp của tôi: loại khoản đã đảo khỏi tổng, đổi honorConsent, xem bảng vinh danh không có tiền và gửi đóng góp mới', async () => {
    const currentYear = getTodayVietnamDateKey().slice(0, 4);
    vi.spyOn(mediaApi, 'uploadVoucher').mockResolvedValue({
      id: 'voucher-1',
      clanId: 'clan-1',
      uploaderId: 'acc-mem',
      kind: 'IMAGE',
      status: 'READY',
      fileName: 'receipt.png',
      mimeType: 'image/png',
      sizeBytes: 2048,
      width: 400,
      height: 300,
      durationSec: null,
      createdAt: new Date().toISOString(),
      url: 'https://example.test/receipt.png',
      thumbnailUrl: 'https://example.test/receipt.png',
      expiresInSeconds: 1800,
    });

    let createdPayload: Record<string, unknown> | null = null;
    let consentPatched: boolean | null = null;

    const mineItems = [
      {
        id: 'c-mine-1',
        campaignId: 'camp-1',
        campaignName: 'Khuyến học 2027',
        fundId: 'fund-1',
        fundName: 'Quỹ Khuyến học',
        contributorName: 'Nguyễn Văn B',
        currency: 'VND',
        amount: 750_000,
        transferredDate: `${currentYear}-03-09`,
        transferContent: 'Dong gop hoc bong',
        honorConsent: true,
        status: 'APPROVED',
        createdAt: `${currentYear}-03-09T08:00:00.000Z`,
        receipts: [],
        decision: null,
        transactionId: 'tx-income-1',
        canReview: false,
      },
      {
        id: 'c-mine-rev',
        campaignId: 'camp-1',
        campaignName: 'Khuyến học 2027',
        fundId: 'fund-1',
        fundName: 'Quỹ Khuyến học',
        contributorName: 'Nguyễn Văn B',
        currency: 'VND',
        amount: 2_000_000,
        transferredDate: `${currentYear}-02-01`,
        transferContent: 'Dong gop bi dao',
        honorConsent: false,
        status: 'APPROVED',
        createdAt: `${currentYear}-02-01T08:00:00.000Z`,
        receipts: [],
        decision: null,
        transactionId: 'tx-income-rev',
        canReview: false,
      },
      {
        id: 'c-mine-pending',
        campaignId: 'camp-1',
        campaignName: 'Khuyến học 2027',
        fundId: 'fund-1',
        fundName: 'Quỹ Khuyến học',
        contributorName: 'Nguyễn Văn B',
        currency: 'VND',
        amount: 500_000,
        transferredDate: `${currentYear}-04-01`,
        transferContent: 'Dang cho duyet',
        honorConsent: false,
        status: 'PENDING',
        createdAt: `${currentYear}-04-01T08:00:00.000Z`,
        receipts: [],
        decision: null,
        transactionId: null,
        canReview: false,
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/branches')) return jsonResponse({ items: [], nextCursor: null });
      if (url.includes('/funds')) {
        return jsonResponse({ items: [{ ...FUND, canManage: false }], nextCursor: null });
      }
      if (url.includes('/campaigns')) {
        return jsonResponse({ items: [{ ...CAMPAIGN, canManage: false }], nextCursor: null });
      }
      if (url.includes('/fund-transactions/tx-income-1')) {
        return jsonResponse({
          id: 'tx-income-1',
          fundId: 'fund-1',
          fundName: 'Quỹ Khuyến học',
          branchId: null,
          type: 'INCOME',
          currency: 'VND',
          amount: 750_000,
          occurredDate: `${currentYear}-03-09`,
          description: 'Góp học bổng',
          beneficiaryName: null,
          contributionRequestId: 'c-mine-1',
          reversesId: null,
          reversedById: null,
          adjustmentOfId: null,
          adjustedById: null,
          isReversed: false,
          isReversal: false,
          createdById: 'acc-head',
          createdByName: 'Trưởng họ',
          createdAt: `${currentYear}-03-09T09:00:00.000Z`,
          vouchers: [],
        });
      }
      if (url.includes('/fund-transactions/tx-income-rev')) {
        return jsonResponse({
          id: 'tx-income-rev',
          fundId: 'fund-1',
          fundName: 'Quỹ Khuyến học',
          branchId: null,
          type: 'INCOME',
          currency: 'VND',
          amount: 2_000_000,
          occurredDate: `${currentYear}-02-01`,
          description: 'Góp bị đảo',
          beneficiaryName: null,
          contributionRequestId: 'c-mine-rev',
          reversesId: null,
          reversedById: 'tx-rev-1',
          adjustmentOfId: null,
          adjustedById: null,
          isReversed: true,
          isReversal: false,
          createdById: 'acc-head',
          createdByName: 'Trưởng họ',
          createdAt: `${currentYear}-02-01T09:00:00.000Z`,
          vouchers: [],
        });
      }
      if (url.includes('/contributions/honors')) {
        return jsonResponse({
          items: [
            {
              contributionId: 'c-honor-1',
              contributorName: 'Lê Thị Hoa',
              campaignId: 'camp-1',
              campaignName: 'Khuyến học 2027',
              transferredDate: '2026-12-05',
            },
          ],
          nextCursor: null,
        });
      }
      if (url.includes('/contributions/c-mine-1/honor-consent') && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        consentPatched = body.honorConsent;
        return jsonResponse({
          id: 'c-mine-1',
          honorConsent: body.honorConsent,
        });
      }
      if (url.includes('/contributions') && method === 'POST') {
        createdPayload = JSON.parse(String(init?.body ?? '{}'));
        return jsonResponse(
          { id: 'c-new', ...createdPayload, status: 'PENDING', receipts: [], canReview: false },
          201,
        );
      }
      if (url.includes('/contributions?')) {
        return jsonResponse({ items: mineItems, nextCursor: null });
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderFundsPage(regularMember, '/funds?tab=contributions');

    // Tổng Đã ghi nhận năm nay chỉ tính 750.000 đ (loại khoản 2.000.000 đ đã đảo)
    const kpiSection = await screen.findByRole('region', { name: 'Tổng hợp đóng góp của tôi' });
    await waitFor(() => {
      expect(within(kpiSection).getAllByText('750.000 đ')).toHaveLength(2);
    });
    expect(within(kpiSection).getByText('500.000 đ')).toBeTruthy();
    expect(screen.getAllByText('Đã đảo').length).toBeGreaterThan(0);

    // Tắt hiện tên trong bảng vinh danh từ menu "..." của khoản đầu tiên
    const actionBtns = screen.getAllByRole('button', {
      name: 'Thao tác cho khoản góp Khuyến học 2027',
    });
    fireEvent.click(actionBtns[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ẩn tên khỏi bảng vinh danh' }));
    await waitFor(() => expect(consentPatched).toBe(false));

    // Bảng vinh danh bên phải có tên, không có số tiền -> mở modal Xem tất cả
    const honorsAside = await screen.findByRole('complementary', { name: 'Bảng vinh danh' });
    expect(within(honorsAside).getByText('Lê Thị Hoa')).toBeTruthy();
    expect(honorsAside.textContent).not.toMatch(/\d{3}[.,]\d{3}/);

    fireEvent.click(within(honorsAside).getByRole('button', { name: 'Xem tất cả' }));
    const honorsDialog = await screen.findByRole('dialog');
    expect(await within(honorsDialog).findByText('Lê Thị Hoa')).toBeTruthy();
    expect(honorsDialog.textContent).not.toMatch(/\d{3}[.,]\d{3}/);
    fireEvent.click(within(honorsDialog).getByRole('button', { name: 'Đóng' }));

    // Khai báo đóng góp mới kèm biên lai
    fireEvent.click(screen.getByRole('button', { name: 'Khai báo đóng góp' }));
    const contribDialog = await screen.findByRole('dialog');
    fireEvent.change(within(contribDialog).getByLabelText(/Số tiền/), {
      target: { value: '500000' },
    });
    fireEvent.change(within(contribDialog).getByLabelText(/Ngày chuyển/), {
      target: { value: '2026-12-10' },
    });
    fireEvent.change(within(contribDialog).getByLabelText(/Nội dung chuyển khoản/), {
      target: { value: 'Nguyen Van B ung ho dot 2' },
    });

    const fileInput = contribDialog.querySelector('#contrib-receipts') as HTMLInputElement;
    const receiptFile = new File(['abc'], 'receipt.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [receiptFile] } });
    expect(await within(contribDialog).findByText('Đã tải xong 1 chứng từ.')).toBeTruthy();

    fireEvent.click(within(contribDialog).getByRole('button', { name: 'Gửi khai báo' }));
    await waitFor(() => expect(createdPayload).not.toBeNull());
    expect(createdPayload).toMatchObject({
      campaignId: 'camp-1',
      amount: 500000,
      transferredDate: '2026-12-10',
      receiptMediaIds: ['voucher-1'],
    });
  }, 15_000);

  it('Lập phiếu chi gửi Idempotency-Key cố định khi retry lỗi mạng và cảnh báo khi vượt số dư', async () => {
    vi.spyOn(mediaApi, 'uploadVoucher').mockResolvedValue({
      id: 'exp-voucher-1',
      clanId: 'clan-1',
      uploaderId: 'acc-head',
      kind: 'DOCUMENT',
      status: 'READY',
      fileName: 'hoa-don.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 4096,
      width: null,
      height: null,
      durationSec: null,
      createdAt: new Date().toISOString(),
      url: 'https://example.test/hoa-don.pdf',
      thumbnailUrl: null,
      expiresInSeconds: 1800,
    });

    const capturedKeys: Array<string | null> = [];
    let attempt = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/branches')) return jsonResponse({ items: [], nextCursor: null });
      if (url.includes('/media/')) {
        return jsonResponse({
          url: 'https://example.test/bien-lai.png',
          expiresInSeconds: 1800,
          mimeType: 'image/png',
        });
      }
      if (url.includes('/funds/fund-1/summary')) return jsonResponse(makeFundSummary());
      if (url.includes('/funds/fund-1/ledger')) {
        return jsonResponse({
          fundId: FUND.id,
          code: FUND.code,
          name: FUND.name,
          scope: FUND.scope,
          branchId: null,
          branchName: null,
          currency: 'VND',
          from: null,
          to: null,
          summary: makeFundSummary(),
          items: [],
          nextCursor: null,
        });
      }
      if (url.includes('/funds')) return jsonResponse({ items: [FUND], nextCursor: null });
      if (url.includes('/campaigns')) return jsonResponse({ items: [CAMPAIGN], nextCursor: null });
      if (url.includes('/fund-transactions/expenses') && method === 'POST') {
        attempt += 1;
        const headers = new Headers(init?.headers);
        capturedKeys.push(headers.get('Idempotency-Key'));
        if (attempt === 1) {
          throw new Error('Network error');
        }
        return jsonResponse(
          {
            id: 'tx-exp-1',
            fundId: 'fund-1',
            fundName: 'Quỹ Khuyến học',
            branchId: null,
            type: 'EXPENSE',
            currency: 'VND',
            amount: 500_000,
            occurredDate: '2026-12-12',
            description: 'Mua vở khen thưởng',
            beneficiaryName: 'Nhà sách Fahasa',
            contributionRequestId: null,
            reversesId: null,
            reversedById: null,
            adjustmentOfId: null,
            adjustedById: null,
            isReversed: false,
            isReversal: false,
            createdById: 'acc-head',
            createdByName: 'Trưởng họ',
            createdAt: '2026-12-12T10:00:00.000Z',
            vouchers: [],
            balanceAfter: 1_500_000,
          },
          201,
        );
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderFundsPage(clanHead, '/funds?tab=expenses');
    fireEvent.click(await screen.findByRole('button', { name: 'Lập phiếu chi' }));
    const dialog = await screen.findByRole('dialog');

    // Nhập vượt số dư (2,000,000) -> hiện cảnh báo vượt số dư
    const amountInput = within(dialog).getByLabelText(/Số tiền/);
    fireEvent.change(amountInput, { target: { value: '3000000' } });
    expect(await within(dialog).findByText('Vượt số dư 1.000.000 đ')).toBeTruthy();

    // Đổi về số tiền hợp lệ
    fireEvent.change(amountInput, { target: { value: '500000' } });
    fireEvent.change(within(dialog).getByLabelText(/Ngày chi/), {
      target: { value: '2026-12-12' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Người nhận/), {
      target: { value: 'Nhà sách Fahasa' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Nội dung chi/), {
      target: { value: 'Mua vở khen thưởng' },
    });

    const fileInput = dialog.querySelector('#expense-vouchers') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: { files: [new File(['pdf'], 'hoa-don.pdf', { type: 'application/pdf' })] },
    });
    expect(await within(dialog).findByText('Đã tải xong 1 chứng từ.')).toBeTruthy();

    // Lần 1 lỗi mạng
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lập phiếu chi' }));
    expect(await within(dialog).findByText('Network error')).toBeTruthy();

    // Lần 2 retry phải dùng CÙNG Idempotency-Key
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lập phiếu chi' }));
    await waitFor(() => expect(capturedKeys).toHaveLength(2));
    expect(capturedKeys[0]).toBeTruthy();
    expect(capturedKeys[0]).toBe(capturedKeys[1]);
  });

  it('Sổ thu chi: xem lịch sử ORIGINAL -> REVERSAL -> REPLACEMENT và điều chỉnh khoản chi tái sử dụng chứng từ cũ', async () => {
    const baseTx = {
      id: 'tx-orig',
      fundId: 'fund-1',
      fundName: 'Quỹ Khuyến học',
      branchId: null,
      type: 'EXPENSE',
      currency: 'VND',
      amount: 500_000,
      occurredDate: '2026-12-12',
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
      createdByName: 'Trưởng họ',
      createdAt: '2026-12-12T10:00:00.000Z',
      vouchers: [
        {
          mediaId: 'med-old-1',
          fileName: 'hoa-don-cu.png',
          mimeType: 'image/png',
          sizeBytes: 10000,
        },
      ],
    };
    const replacementTx = {
      ...baseTx,
      id: 'tx-rep',
      amount: 450_000,
      description: 'Mua vở (hóa đơn điều chỉnh)',
      adjustmentOfId: 'tx-orig',
    };
    const reversalTx = {
      ...baseTx,
      id: 'tx-rev',
      type: 'INCOME',
      isReversal: true,
      reversesId: 'tx-orig',
      vouchers: [],
    };
    let adjustedBody: Record<string, unknown> | null = null;
    let adjustCallCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/branches')) return jsonResponse({ items: [], nextCursor: null });
      if (url.includes('/media/')) {
        return jsonResponse({
          url: 'https://example.test/bien-lai.png',
          expiresInSeconds: 1800,
          mimeType: 'image/png',
        });
      }
      if (url.includes('/funds/fund-1/summary')) return jsonResponse(makeFundSummary());
      if (url.includes('/funds/fund-1/ledger')) {
        return jsonResponse({
          fundId: FUND.id,
          code: FUND.code,
          name: FUND.name,
          scope: FUND.scope,
          branchId: null,
          branchName: null,
          currency: 'VND',
          from: null,
          to: null,
          summary: makeFundSummary(),
          items: [baseTx],
          nextCursor: null,
        });
      }
      if (url.includes('/funds')) return jsonResponse({ items: [FUND], nextCursor: null });
      if (url.includes('/campaigns')) return jsonResponse({ items: [CAMPAIGN], nextCursor: null });
      if (url.includes('/fund-transactions/tx-orig/adjust') && method === 'POST') {
        adjustCallCount += 1;
        adjustedBody = JSON.parse(String(init?.body ?? '{}'));
        return jsonResponse({
          originalTransactionId: 'tx-orig',
          reversalTransaction: reversalTx,
          replacementTransaction: replacementTx,
          fundBalance: 2_050_000,
        });
      }
      if (url.includes('/fund-transactions/tx-orig/history')) {
        return jsonResponse({
          rootTransactionId: 'tx-orig',
          currentTransactionId: 'tx-orig',
          entries: [
            { transaction: baseTx, stepType: 'ORIGINAL', reason: null, actorName: 'Trưởng họ' },
          ],
        });
      }
      if (url.includes('/fund-transactions/tx-rep/history')) {
        return jsonResponse({
          rootTransactionId: 'tx-orig',
          currentTransactionId: 'tx-rep',
          entries: [
            {
              transaction: { ...baseTx, isReversed: true },
              stepType: 'ORIGINAL',
              reason: null,
              actorName: 'Trưởng họ',
            },
            {
              transaction: reversalTx,
              stepType: 'REVERSAL',
              reason: 'Sai số tiền',
              actorName: 'Trưởng họ',
            },
            {
              transaction: replacementTx,
              stepType: 'REPLACEMENT',
              reason: 'Sai số tiền',
              actorName: 'Trưởng họ',
            },
          ],
        });
      }
      if (url.includes('/fund-transactions/tx-rep')) return jsonResponse(replacementTx);
      if (url.includes('/fund-transactions/tx-orig')) return jsonResponse(baseTx);
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderFundsPage(clanHead, '/funds?tab=expenses');

    // Mở chi tiết giao dịch từ sổ thu chi
    const rowBtns = await screen.findAllByRole('button', { name: 'Mua vở khen thưởng' });
    fireEvent.click(rowBtns[0]);

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Nhà sách Fahasa')).toBeTruthy();

    // Điều chỉnh khoản chi giữ nguyên chứng từ cũ — bấm "Điều chỉnh" không được tự gửi form
    fireEvent.click(within(dialog).getByRole('button', { name: 'Điều chỉnh' }));
    expect(await within(dialog).findByText('Số cũ: 500.000 đ')).toBeTruthy();
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(adjustCallCount).toBe(0);

    fireEvent.change(within(dialog).getByLabelText(/Lý do/), {
      target: { value: 'Sai số tiền' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Số tiền/), {
      target: { value: '450000' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Nội dung chi/), {
      target: { value: 'Mua vở (hóa đơn điều chỉnh)' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu điều chỉnh' }));

    await waitFor(() => expect(adjustedBody).not.toBeNull());
    expect(adjustedBody).toMatchObject({
      reason: 'Sai số tiền',
      amount: 450000,
      voucherMediaIds: ['med-old-1'],
    });

    // Hiển thị đủ chuỗi lịch sử 3 bước (truy vấn lại list mới sau khi hộp chuyển sang giao dịch thay thế)
    await waitFor(() => {
      const list = within(dialog).getByRole('list', {
        name: 'Chuỗi lịch sử giao dịch',
      });
      expect(within(list).getByText('Khoản đảo')).toBeTruthy();
      expect(within(list).getByText('Khoản đã ghi')).toBeTruthy();
      expect(within(list).getByText('Khoản thay thế')).toBeTruthy();
    });
  });

  it('Chuyển từ hộp chi tiết đóng góp sang giao dịch không mở chồng hộp và đợt UPCOMING không cho góp', async () => {
    const upcomingCampaign = {
      ...CAMPAIGN,
      id: 'camp-upcoming',
      name: 'Đợt sắp diễn ra 2028',
      startDate: '2028-01-01',
      endDate: '2028-06-30',
      status: 'UPCOMING',
    };
    const approvedContrib = {
      id: 'c-approved-1',
      campaignId: 'camp-1',
      campaignName: 'Khuyến học 2027',
      fundId: 'fund-1',
      fundName: 'Quỹ Khuyến học',
      contributorName: 'Nguyễn Văn B',
      currency: 'VND',
      amount: 600_000,
      transferredDate: '2026-12-10',
      transferContent: 'Dong gop da duyet',
      honorConsent: false,
      status: 'APPROVED',
      createdAt: '2026-12-10T08:00:00.000Z',
      receipts: [],
      decision: null,
      transactionId: 'tx-inc-1',
      canReview: false,
    };
    const incomeTx = {
      id: 'tx-inc-1',
      fundId: 'fund-1',
      fundName: 'Quỹ Khuyến học',
      branchId: null,
      type: 'INCOME',
      currency: 'VND',
      amount: 600_000,
      occurredDate: '2026-12-10',
      description: 'Đóng góp cho đợt "Khuyến học 2027"',
      beneficiaryName: null,
      contributionRequestId: 'c-approved-1',
      reversesId: null,
      reversedById: null,
      adjustmentOfId: null,
      adjustedById: null,
      isReversed: false,
      isReversal: false,
      createdById: 'acc-head',
      createdByName: 'Trưởng họ',
      createdAt: '2026-12-10T09:00:00.000Z',
      vouchers: [],
    };
    let modalConsentToggled: boolean | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/branches')) return jsonResponse({ items: [], nextCursor: null });
      if (url.includes('/media/')) {
        return jsonResponse({
          url: 'https://example.test/bien-lai.png',
          expiresInSeconds: 1800,
          mimeType: 'image/png',
        });
      }
      if (url.includes('/funds/fund-1/summary')) return jsonResponse(makeFundSummary());
      if (url.includes('/funds')) return jsonResponse({ items: [FUND], nextCursor: null });
      if (url.includes('/campaigns')) {
        return jsonResponse({ items: [CAMPAIGN, upcomingCampaign], nextCursor: null });
      }
      if (url.includes('/contributions/c-approved-1/honor-consent') && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        modalConsentToggled = body.honorConsent;
        return jsonResponse({ ...approvedContrib, honorConsent: body.honorConsent });
      }
      if (url.includes('/contributions/c-approved-1')) return jsonResponse(approvedContrib);
      if (url.includes('/contributions?')) {
        return jsonResponse({ items: [approvedContrib], nextCursor: null });
      }
      if (url.includes('/fund-transactions/tx-inc-1/history')) {
        return jsonResponse({
          rootTransactionId: 'tx-inc-1',
          currentTransactionId: 'tx-inc-1',
          entries: [
            { transaction: incomeTx, stepType: 'ORIGINAL', reason: null, actorName: 'Trưởng họ' },
          ],
        });
      }
      if (url.includes('/fund-transactions/tx-inc-1')) return jsonResponse(incomeTx);
      return jsonResponse({ items: [], nextCursor: null });
    });

    // 1. Đợt UPCOMING không có nút Góp cho đợt này và không nằm trong ContributionModal
    const first = renderFundsPage(clanHead, '/funds?tab=campaigns');
    expect(await screen.findByText('Đợt sắp diễn ra 2028')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Góp cho đợt này' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Góp cho đợt này' }));
    const contribFormDialog = await screen.findByRole('dialog');
    expect(within(contribFormDialog).queryByText(/Đợt sắp diễn ra 2028/)).toBeNull();
    first.unmount();

    // 2. Ở Đóng góp của tôi -> mở chi tiết đóng góp -> bật hiện tên -> bấm Xem trong sổ quỹ -> chỉ còn 1 dialog
    renderFundsPage(regularMember, '/funds?tab=contributions&scope=mine');
    const menuBtns = await screen.findAllByRole('button', {
      name: 'Thao tác cho khoản góp Khuyến học 2027',
    });
    fireEvent.click(menuBtns[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Xem chi tiết' }));
    const contribDetail = await screen.findByRole('dialog');

    fireEvent.click(
      await within(contribDetail).findByRole('button', { name: 'Hiện tên trong bảng vinh danh' }),
    );
    await waitFor(() => expect(modalConsentToggled).toBe(true));

    fireEvent.click(within(contribDetail).getByRole('button', { name: 'Xem trong sổ quỹ' }));

    await waitFor(() => {
      const dialogs = screen.getAllByRole('dialog');
      expect(dialogs).toHaveLength(1);
      expect(within(dialogs[0]).getByText('Chi tiết giao dịch')).toBeTruthy();
    });
  }, 15_000);

  it('Đảo khoản đã ghi sai: hiển thị hai khung đối ứng, bắt buộc lý do và gửi lệnh đảo', async () => {
    const expTx = {
      id: 'tx-rev-target',
      fundId: 'fund-1',
      fundName: 'Quỹ Khuyến học',
      branchId: null,
      type: 'EXPENSE',
      currency: 'VND',
      amount: 1_200_000,
      occurredDate: '2026-12-12',
      description: 'Chi nhầm hai lần',
      beneficiaryName: 'Cửa hàng ABC',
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
      createdByName: 'Trưởng họ',
      createdAt: '2026-12-12T10:00:00.000Z',
      vouchers: [],
    };
    const reversalResult = {
      ...expTx,
      id: 'tx-rev-created',
      type: 'INCOME',
      isReversal: true,
      reversesId: 'tx-rev-target',
    };
    let reversePayload: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/branches')) return jsonResponse({ items: [], nextCursor: null });
      if (url.includes('/funds/fund-1/summary')) return jsonResponse(makeFundSummary());
      if (url.includes('/funds/fund-1/ledger')) {
        return jsonResponse({
          fundId: FUND.id,
          code: FUND.code,
          name: FUND.name,
          scope: FUND.scope,
          branchId: null,
          branchName: null,
          currency: 'VND',
          from: null,
          to: null,
          summary: makeFundSummary(),
          items: [expTx],
          nextCursor: null,
        });
      }
      if (url.includes('/funds')) return jsonResponse({ items: [FUND], nextCursor: null });
      if (url.includes('/campaigns')) return jsonResponse({ items: [CAMPAIGN], nextCursor: null });
      if (url.includes('/fund-transactions/tx-rev-target/reverse') && method === 'POST') {
        reversePayload = JSON.parse(String(init?.body ?? '{}'));
        return jsonResponse(reversalResult, 201);
      }
      if (url.includes('/fund-transactions/tx-rev-target/history')) {
        return jsonResponse({
          rootTransactionId: 'tx-rev-target',
          currentTransactionId: 'tx-rev-target',
          entries: [
            { transaction: expTx, stepType: 'ORIGINAL', reason: null, actorName: 'Trưởng họ' },
          ],
        });
      }
      if (url.includes('/fund-transactions/tx-rev-created/history')) {
        return jsonResponse({
          rootTransactionId: 'tx-rev-target',
          currentTransactionId: null,
          entries: [
            {
              transaction: { ...expTx, isReversed: true },
              stepType: 'ORIGINAL',
              reason: null,
              actorName: 'Trưởng họ',
            },
            {
              transaction: reversalResult,
              stepType: 'REVERSAL',
              reason: 'Nhập trùng phiếu chi',
              actorName: 'Trưởng họ',
            },
          ],
        });
      }
      if (url.includes('/fund-transactions/tx-rev-created')) return jsonResponse(reversalResult);
      if (url.includes('/fund-transactions/tx-rev-target')) return jsonResponse(expTx);
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderFundsPage(clanHead, '/funds?tab=expenses');
    const rowBtns = await screen.findAllByRole('button', { name: 'Chi nhầm hai lần' });
    fireEvent.click(rowBtns[0]);

    const dialog = await screen.findByRole('dialog');
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Đảo khoản này' }));

    expect(await within(dialog).findByText('Đảo khoản đã ghi sai?')).toBeTruthy();
    expect(within(dialog).getByText('-1.200.000 đ')).toBeTruthy();
    expect(within(dialog).getByText('+1.200.000 đ')).toBeTruthy();

    // Thiếu lý do -> báo lỗi
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ghi khoản đảo' }));
    expect(await within(dialog).findByText('Vui lòng nhập lý do lập bút toán đảo.')).toBeTruthy();

    // Nhập lý do và gửi
    fireEvent.change(within(dialog).getByLabelText(/Lý do/), {
      target: { value: 'Nhập trùng phiếu chi' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ghi khoản đảo' }));

    await waitFor(() => expect(reversePayload).toEqual({ reason: 'Nhập trùng phiếu chi' }));
  });
});
