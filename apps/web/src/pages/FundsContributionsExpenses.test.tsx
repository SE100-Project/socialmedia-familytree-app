// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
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
  sessionStorage.clear();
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
      if (url.includes('/funds')) return jsonResponse({ items: [FUND], nextCursor: null });
      if (url.includes('/campaigns')) return jsonResponse({ items: [CAMPAIGN], nextCursor: null });
      if (url.includes('/contributions/contrib-1/approve') && method === 'POST') {
        approveCalls.push('contrib-1');
        return jsonResponse({ ...items[0], status: 'APPROVED', canReview: false, transactionId: 'tx-1' });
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

    // Chặn tự duyệt hiện cảnh báo rõ ràng
    expect(await screen.findByText('Bạn không thể tự xử lý yêu cầu của chính mình.')).toBeTruthy();

    // Mở đối chiếu biên lai cho contrib-1
    fireEvent.click(screen.getByRole('button', { name: 'Đối chiếu biên lai' }));
    const dialog = await screen.findByRole('dialog');

    // Thử từ chối không nhập lý do -> báo lỗi client
    fireEvent.click(within(dialog).getByRole('button', { name: 'Từ chối' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận từ chối' }));
    expect(await within(dialog).findByText('Vui lòng nhập lý do từ chối.')).toBeTruthy();

    // Nhập lý do -> gặp 409 Conflict -> hiện nút Tải lại danh sách
    fireEvent.change(within(dialog).getByLabelText(/Lý do từ chối/), {
      target: { value: 'Sai nội dung sao kê' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận từ chối' }));
    await waitFor(() => expect(rejectBodies).toHaveLength(1));
    expect(await within(dialog).findByRole('button', { name: 'Tải lại danh sách' })).toBeTruthy();

    // Quay lại và duyệt đóng góp
    fireEvent.click(within(dialog).getByRole('button', { name: 'Quay lại' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận đóng góp' }));
    await waitFor(() => expect(approveCalls).toEqual(['contrib-1']));
  }, 15_000);

  it('Thành viên gửi đóng góp kèm biên lai, đổi honorConsent và xem danh sách ghi nhận không hiện số tiền', async () => {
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
        return jsonResponse({ id: 'c-new', ...createdPayload, status: 'PENDING', receipts: [], canReview: false }, 201);
      }
      if (url.includes('/contributions?')) {
        return jsonResponse({
          items: [
            {
              id: 'c-mine-1',
              campaignId: 'camp-1',
              campaignName: 'Khuyến học 2027',
              fundId: 'fund-1',
              fundName: 'Quỹ Khuyến học',
              contributorName: 'Nguyễn Văn B',
              currency: 'VND',
              amount: 750_000,
              transferredDate: '2026-12-09',
              transferContent: 'Dong gop hoc bong',
              honorConsent: true,
              status: 'APPROVED',
              createdAt: '2026-12-09T08:00:00.000Z',
              receipts: [],
              decision: null,
              transactionId: 'tx-income-1',
              canReview: false,
            },
          ],
          nextCursor: null,
        });
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderFundsPage(regularMember, '/funds?tab=contributions');

    // Tắt hiện tên ghi nhận
    const hideBtn = await screen.findByRole('button', { name: 'Ẩn tên ghi nhận' });
    fireEvent.click(hideBtn);
    await waitFor(() => expect(consentPatched).toBe(false));

    // Mở danh sách ghi nhận: không hiển thị số tiền
    fireEvent.click(screen.getByRole('button', { name: 'Danh sách ghi nhận' }));
    const honorsDialog = await screen.findByRole('dialog');
    expect(await within(honorsDialog).findByText('Lê Thị Hoa')).toBeTruthy();
    expect(honorsDialog.textContent).not.toMatch(/\d{3}[.,]\d{3}/);
    fireEvent.click(within(honorsDialog).getByRole('button', { name: 'Đóng' }));

    // Gửi đóng góp mới kèm biên lai
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đóng góp' }));
    const contribDialog = await screen.findByRole('dialog');
    fireEvent.change(within(contribDialog).getByLabelText(/Số tiền đã chuyển/), {
      target: { value: '500000' },
    });
    fireEvent.change(within(contribDialog).getByLabelText(/Ngày chuyển tiền/), {
      target: { value: '2026-12-10' },
    });
    fireEvent.change(within(contribDialog).getByLabelText(/Nội dung chuyển tiền/), {
      target: { value: 'Nguyen Van B ung ho dot 2' },
    });

    const fileInput = contribDialog.querySelector('#contrib-receipts') as HTMLInputElement;
    const receiptFile = new File(['abc'], 'receipt.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [receiptFile] } });
    expect(await within(contribDialog).findByText('Đã tải xong 1 chứng từ.')).toBeTruthy();

    fireEvent.click(within(contribDialog).getByRole('button', { name: 'Gửi yêu cầu đối chiếu' }));
    await waitFor(() => expect(createdPayload).not.toBeNull());
    expect(createdPayload).toMatchObject({
      campaignId: 'camp-1',
      amount: 500000,
      transferredDate: '2026-12-10',
      receiptMediaIds: ['voucher-1'],
    });
  });

  it('Ghi chi gửi Idempotency-Key cố định khi retry lỗi mạng và cảnh báo khi vượt số dư', async () => {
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
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi nhận khoản chi' }));
    const dialog = await screen.findByRole('dialog');

    // Nhập vượt số dư (2,000,000) -> hiện cảnh báo sớm
    const amountInput = within(dialog).getByLabelText(/Số tiền chi/);
    fireEvent.change(amountInput, { target: { value: '3000000' } });
    expect(
      await within(dialog).findByText(/Số tiền chi vượt quá số dư hiện có của quỹ/),
    ).toBeTruthy();

    // Đổi về số tiền hợp lệ
    fireEvent.change(amountInput, { target: { value: '500000' } });
    fireEvent.change(within(dialog).getByLabelText(/Ngày chi/), {
      target: { value: '2026-12-12' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Người \/ đơn vị thụ hưởng/), {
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
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ghi nhận khoản chi' }));
    expect(await within(dialog).findByText('Network error')).toBeTruthy();

    // Lần 2 retry phải dùng CÙNG Idempotency-Key
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ghi nhận khoản chi' }));
    await waitFor(() => expect(capturedKeys).toHaveLength(2));
    expect(capturedKeys[0]).toBeTruthy();
    expect(capturedKeys[0]).toBe(capturedKeys[1]);
  });

  it('Xem lịch sử ORIGINAL -> REVERSAL -> REPLACEMENT và điều chỉnh khoản chi tái sử dụng chứng từ cũ', async () => {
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

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/branches')) return jsonResponse({ items: [], nextCursor: null });
      if (url.includes('/funds')) return jsonResponse({ items: [FUND], nextCursor: null });
      if (url.includes('/campaigns')) return jsonResponse({ items: [CAMPAIGN], nextCursor: null });
      if (url.includes('/fund-transactions/tx-orig/adjust') && method === 'POST') {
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
            { transaction: { ...baseTx, isReversed: true }, stepType: 'ORIGINAL', reason: null, actorName: 'Trưởng họ' },
            { transaction: reversalTx, stepType: 'REVERSAL', reason: 'Sai số tiền', actorName: 'Trưởng họ' },
            { transaction: replacementTx, stepType: 'REPLACEMENT', reason: 'Sai số tiền', actorName: 'Trưởng họ' },
          ],
        });
      }
      if (url.includes('/fund-transactions/tx-rep')) return jsonResponse(replacementTx);
      if (url.includes('/fund-transactions/tx-orig')) return jsonResponse(baseTx);
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderFundsPage(clanHead, '/funds?tab=expenses');

    // Tra cứu giao dịch
    fireEvent.change(await screen.findByLabelText('Tra cứu giao dịch theo mã'), {
      target: { value: 'tx-orig' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tra cứu' }));

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Nhà sách Fahasa')).toBeTruthy();

    // Điều chỉnh khoản chi giữ nguyên chứng từ cũ
    fireEvent.click(within(dialog).getByRole('button', { name: 'Điều chỉnh khoản chi' }));
    fireEvent.change(within(dialog).getByLabelText(/Lý do điều chỉnh/), {
      target: { value: 'Sai số tiền' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Số tiền thay thế/), {
      target: { value: '450000' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Nội dung chi thay thế/), {
      target: { value: 'Mua vở (hóa đơn điều chỉnh)' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu điều chỉnh' }));

    await waitFor(() => expect(adjustedBody).not.toBeNull());
    expect(adjustedBody).toMatchObject({
      reason: 'Sai số tiền',
      amount: 450000,
      voucherMediaIds: ['med-old-1'],
    });

    // Hiển thị đủ chuỗi lịch sử 3 bước
    expect(await within(dialog).findByText('Bút toán đảo')).toBeTruthy();
    expect(within(dialog).getByText('Giao dịch gốc')).toBeTruthy();
    expect(within(dialog).getByText('Khoản chi thay thế')).toBeTruthy();
  });

  it('Tách riêng statusFilter theo scope và sao chép mã giao dịch + đồng bộ danh sách gần đây', async () => {
    const requestedUrls: string[] = [];
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const tx = {
      id: 'tx-sync-1',
      fundId: 'fund-1',
      fundName: 'Quỹ Khuyến học',
      branchId: null,
      type: 'EXPENSE',
      currency: 'VND',
      amount: 300_000,
      occurredDate: '2026-12-12',
      description: 'Chi họp mặt đầu năm',
      beneficiaryName: 'Nhà hàng Hoa Sen',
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
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('/branches')) return jsonResponse({ items: [], nextCursor: null });
      if (url.includes('/funds')) return jsonResponse({ items: [FUND], nextCursor: null });
      if (url.includes('/campaigns')) return jsonResponse({ items: [CAMPAIGN], nextCursor: null });
      if (url.includes('/fund-transactions/tx-sync-1/history')) {
        return jsonResponse({
          rootTransactionId: 'tx-sync-1',
          currentTransactionId: 'tx-sync-1',
          entries: [{ transaction: tx, stepType: 'ORIGINAL', reason: null, actorName: 'Trưởng họ' }],
        });
      }
      if (url.includes('/fund-transactions/tx-sync-1')) return jsonResponse(tx);
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderFundsPage(clanHead, '/funds?tab=contributions&scope=managed');

    await waitFor(() =>
      expect(requestedUrls.some((u) => u.includes('/contributions?scope=managed&status=PENDING'))).toBe(true),
    );

    // Chuyển sang Đóng góp của tôi -> mặc định không kèm status=PENDING
    fireEvent.click(screen.getByRole('tab', { name: 'Đóng góp của tôi' }));
    await waitFor(() =>
      expect(requestedUrls.some((u) => u.includes('/contributions?scope=mine') && !u.includes('status='))).toBe(true),
    );

    // Sang tab Chi & Điều chỉnh, tra cứu giao dịch -> sao chép mã & tự lưu vào danh sách gần đây
    fireEvent.click(screen.getByRole('tab', { name: 'Chi & Điều chỉnh' }));
    fireEvent.change(await screen.findByLabelText('Tra cứu giao dịch theo mã'), {
      target: { value: 'tx-sync-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tra cứu' }));

    const dialog = await screen.findByRole('dialog');
    const copyBtn = await within(dialog).findByRole('button', { name: 'Sao chép mã giao dịch' });
    fireEvent.click(copyBtn);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('tx-sync-1'));
    expect(await within(dialog).findByText('Đã sao chép mã giao dịch')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Đóng' }));
    expect(await screen.findByText('Chi họp mặt đầu năm')).toBeTruthy();
  });

  it('PR #70 regression: chuyển từ modal đóng góp sang giao dịch không mở chồng modal, lọc đợt UPCOMING và đánh dấu Đã bị đảo ở gần đây', async () => {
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
    const reversalTx = {
      ...incomeTx,
      id: 'tx-inc-rev',
      type: 'EXPENSE',
      reversesId: 'tx-inc-1',
      isReversal: true,
      description: 'Đảo giao dịch #tx-inc-1: Nhầm khoản thu',
    };
    let modalConsentToggled: boolean | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/branches')) return jsonResponse({ items: [], nextCursor: null });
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
      if (url.includes('/fund-transactions/tx-inc-1/reverse') && method === 'POST') {
        return jsonResponse(reversalTx);
      }
      if (url.includes('/fund-transactions/tx-inc-1/history')) {
        return jsonResponse({
          rootTransactionId: 'tx-inc-1',
          currentTransactionId: 'tx-inc-1',
          entries: [{ transaction: incomeTx, stepType: 'ORIGINAL', reason: null, actorName: 'Trưởng họ' }],
        });
      }
      if (url.includes('/fund-transactions/tx-inc-rev/history')) {
        return jsonResponse({
          rootTransactionId: 'tx-inc-1',
          currentTransactionId: null,
          entries: [
            { transaction: { ...incomeTx, isReversed: true }, stepType: 'ORIGINAL', reason: null, actorName: 'Trưởng họ' },
            { transaction: reversalTx, stepType: 'REVERSAL', reason: 'Nhầm khoản thu', actorName: 'Trưởng họ' },
          ],
        });
      }
      if (url.includes('/fund-transactions/tx-inc-rev')) return jsonResponse(reversalTx);
      if (url.includes('/fund-transactions/tx-inc-1')) return jsonResponse(incomeTx);
      return jsonResponse({ items: [], nextCursor: null });
    });

    // 1. Đợt UPCOMING không có nút Gửi đóng góp và không nằm trong dropdown ContributionModal
    renderFundsPage(clanHead, '/funds?tab=campaigns');
    expect(await screen.findByText('Đợt sắp diễn ra 2028')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Gửi đóng góp' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đóng góp' }));
    const contribFormDialog = await screen.findByRole('dialog');
    expect(within(contribFormDialog).queryByText(/Đợt sắp diễn ra 2028/)).toBeNull();
    fireEvent.click(within(contribFormDialog).getByRole('button', { name: 'Hủy' }));

    // 2. Mở modal đóng góp (scope=mine) -> đổi honorConsent trong modal -> bấm Xem giao dịch thu
    fireEvent.click(screen.getByRole('tab', { name: 'Đóng góp' }));
    fireEvent.click(await screen.findByRole('tab', { name: 'Đóng góp của tôi' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Xem chi tiết' }));
    const contribDetail = await screen.findByRole('dialog');

    fireEvent.click(within(contribDetail).getByRole('button', { name: 'Hiện tên ghi nhận' }));
    await waitFor(() => expect(modalConsentToggled).toBe(true));

    fireEvent.click(within(contribDetail).getByRole('button', { name: /Xem giao dịch thu/ }));

    // Chỉ còn đúng 1 dialog là Chi tiết giao dịch (modal đóng góp đã đóng hẳn)
    await waitFor(() => {
      const dialogs = screen.getAllByRole('dialog');
      expect(dialogs).toHaveLength(1);
      expect(within(dialogs[0]).getByText('Chi tiết giao dịch & Lịch sử')).toBeTruthy();
    });

    // 3. Lập bút toán đảo -> bản ghi gốc trong Giao dịch gần đây có badge "Đã bị đảo"
    const txDialog = screen.getByRole('dialog');
    fireEvent.click(await within(txDialog).findByRole('button', { name: 'Lập bút toán đảo' }));
    fireEvent.change(within(txDialog).getByLabelText(/Lý do lập bút toán đảo/), {
      target: { value: 'Nhầm khoản thu' },
    });
    fireEvent.click(within(txDialog).getByRole('button', { name: 'Xác nhận lập bút toán đảo' }));
    await waitFor(() =>
      expect(within(txDialog).getAllByText(/Đảo giao dịch #tx-inc-1/).length).toBeGreaterThan(0),
    );
    fireEvent.click(within(txDialog).getByRole('button', { name: 'Đóng' }));

    fireEvent.click(screen.getByRole('tab', { name: 'Chi & Điều chỉnh' }));
    expect(await screen.findByText('Đã bị đảo')).toBeTruthy();
  }, 15_000);
});
