import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import { setLanguage } from '../lib/i18n';
import type { Me } from '../lib/me';
import { CampaignFormPage } from './CampaignFormPage';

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

const CLAN_FUND = {
  id: 'fund-1',
  code: 'KHUYEN-HOC',
  name: 'Quỹ Khuyến học',
  purpose: 'Học bổng hằng năm',
  scope: 'CLAN',
  branchId: null,
  branchName: null,
  currency: 'VND',
  balance: 10_000_000,
  openingBalance: 0,
  totalIncome: 10_000_000,
  totalExpense: 0,
  version: 1,
  canManage: true,
};

const BRANCH_FUND = {
  id: 'fund-br1',
  code: 'CHI-1',
  name: 'Quỹ Chi Trưởng',
  purpose: 'Sinh hoạt chi',
  scope: 'BRANCH',
  branchId: 'br-1',
  branchName: 'Chi Trưởng',
  currency: 'VND',
  balance: 2_000_000,
  openingBalance: 0,
  totalIncome: 2_000_000,
  totalExpense: 0,
  version: 1,
  canManage: true,
};

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="location-probe">{`${loc.pathname}${loc.search}`}</output>;
}

function renderCampaignForm(user: Me, initialEntry: string) {
  session.user = user;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="/funds/campaigns/new" element={<CampaignFormPage />} />
            <Route path="/funds/campaigns/:id/edit" element={<CampaignFormPage />} />
            <Route path="/funds" element={<div>Trang Quỹ</div>} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('CampaignFormPage (D15)', () => {
  it('Tạo đợt mới: kiểm tra lỗi, chọn gợi ý, cập nhật xem trước không bấm được và gửi đúng dữ liệu', async () => {
    let postedBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://test.local');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/funds' && method === 'GET') {
        return jsonResponse({ items: [CLAN_FUND, BRANCH_FUND], nextCursor: null });
      }
      if (url.pathname === '/api/campaigns' && method === 'POST') {
        postedBody = JSON.parse(String(init?.body ?? '{}'));
        return jsonResponse(
          {
            id: 'camp-new',
            fundId: postedBody!.fundId,
            fundName: 'Quỹ Khuyến học',
            branchId: null,
            name: postedBody!.name,
            purpose: postedBody!.purpose,
            audience: postedBody!.audience,
            currency: 'VND',
            targetAmount: postedBody!.targetAmount,
            raisedAmount: 0,
            contributionCount: 0,
            startDate: postedBody!.startDate,
            endDate: postedBody!.endDate,
            status: 'OPEN',
            closedAt: null,
            version: 1,
            canManage: true,
          },
          201,
        );
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderCampaignForm(clanHead, '/funds/campaigns/new?fundId=fund-1');

    expect(await screen.findByRole('heading', { level: 1, name: 'Mở đợt vận động' })).toBeTruthy();

    // Kiểm tra xem trước: nút Góp cho đợt này bị khóa và tabIndex = -1
    const previewAside = await screen.findByRole('complementary', { name: 'Mọi người sẽ thấy' });
    const previewBtn = within(previewAside).getByRole('button', {
      name: 'Góp cho đợt này',
    }) as HTMLButtonElement;
    expect(previewBtn.disabled).toBe(true);
    expect(previewBtn.tabIndex).toBe(-1);

    // Gửi lỗi: mục tiêu 0 và ngày kết thúc trước ngày bắt đầu
    fireEvent.change(screen.getByLabelText(/Tên đợt/), {
      target: { value: 'Khuyến học 2027' },
    });
    fireEvent.change(screen.getByLabelText(/Mục tiêu/), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText(/Bắt đầu/), { target: { value: '2027-05-10' } });
    fireEvent.change(screen.getByLabelText(/Kết thúc/), { target: { value: '2027-05-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mở đợt' }));

    expect(await screen.findByText('Mục tiêu phải lớn hơn 0.')).toBeTruthy();
    expect(
      await screen.findByText('Ngày kết thúc phải sau hoặc bằng ngày bắt đầu.'),
    ).toBeTruthy();

    // Bấm chip 20 triệu -> cập nhật ô nhập và xem trước
    fireEvent.click(screen.getByRole('button', { name: '20 triệu' }));
    expect((screen.getByLabelText(/Mục tiêu/) as HTMLInputElement).value).toBe('20.000.000');
    expect(within(previewAside).getByText('Khuyến học 2027')).toBeTruthy();
    expect(within(previewAside).getByText('Cần 20 triệu')).toBeTruthy();

    // Điền đầy đủ và gửi
    fireEvent.change(screen.getByLabelText(/Dành cho/), {
      target: { value: 'Con cháu đã đi làm' },
    });
    fireEvent.change(screen.getByLabelText(/Kết thúc/), { target: { value: '2099-12-31' } });
    fireEvent.change(screen.getByLabelText(/Lời kêu gọi/), {
      target: { value: 'Khen thưởng học sinh giỏi' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Mở đợt' }));

    await waitFor(() => expect(postedBody).not.toBeNull());
    expect(postedBody).toEqual({
      fundId: 'fund-1',
      name: 'Khuyến học 2027',
      purpose: 'Khen thưởng học sinh giỏi',
      audience: 'Con cháu đã đi làm',
      targetAmount: 20_000_000,
      startDate: '2027-05-10',
      endDate: '2099-12-31',
    });

    await waitFor(() => {
      expect(screen.getByTestId('location-probe').textContent).toBe(
        '/funds?tab=campaigns&fundId=fund-1',
      );
    });
  });

  it('Sửa đợt: khóa chọn quỹ, gửi expectedVersion, xử lý 409 với Tải bản mới nhất và hỏi khi rời trang có thay đổi', async () => {
    let serverVersion = 2;
    let serverName = 'Đợt cũ';
    const patchPayloads: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://test.local');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/funds' && method === 'GET') {
        return jsonResponse({ items: [CLAN_FUND], nextCursor: null });
      }
      if (url.pathname === '/api/campaigns/camp-1' && method === 'GET') {
        return jsonResponse({
          id: 'camp-1',
          fundId: 'fund-1',
          fundName: 'Quỹ Khuyến học',
          branchId: null,
          name: serverName,
          purpose: 'Lời kêu gọi ban đầu',
          audience: 'Toàn họ',
          currency: 'VND',
          targetAmount: 30_000_000,
          raisedAmount: 10_000_000,
          contributionCount: 5,
          startDate: '2026-01-01',
          endDate: '2099-12-31',
          status: 'OPEN',
          closedAt: null,
          version: serverVersion,
          canManage: true,
        });
      }
      if (url.pathname === '/api/campaigns/camp-1' && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        patchPayloads.push(body);
        if (body.expectedVersion === 2) {
          serverVersion = 3;
          serverName = 'Đợt bản mới từ máy chủ';
          return jsonResponse({ message: 'Đợt huy động đã được cập nhật bởi người khác' }, 409);
        }
        return jsonResponse({
          id: 'camp-1',
          fundId: 'fund-1',
          fundName: 'Quỹ Khuyến học',
          branchId: null,
          name: body.name,
          purpose: body.purpose,
          audience: body.audience,
          currency: 'VND',
          targetAmount: body.targetAmount,
          raisedAmount: 10_000_000,
          contributionCount: 5,
          startDate: body.startDate,
          endDate: body.endDate,
          status: 'OPEN',
          closedAt: null,
          version: 4,
          canManage: true,
        });
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderCampaignForm(clanHead, '/funds/campaigns/camp-1/edit');

    expect(await screen.findByRole('heading', { level: 1, name: 'Sửa đợt vận động' })).toBeTruthy();
    const fundSelect = (await screen.findByLabelText(/Tiền vào quỹ/)) as HTMLSelectElement;
    expect(fundSelect.disabled).toBe(true);

    // Sửa tên và gửi -> gặp 409 -> bấm Tải bản mới nhất
    const nameInput = screen.getByLabelText(/Tên đợt/) as HTMLInputElement;
    await waitFor(() => expect(nameInput.value).toBe('Đợt cũ'));
    fireEvent.change(nameInput, { target: { value: 'Đợt tôi vừa sửa' } });

    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await waitFor(() => expect(patchPayloads).toHaveLength(1));
    expect(patchPayloads[0].expectedVersion).toBe(2);

    const reloadBtn = await screen.findByRole('button', { name: 'Tải bản mới nhất' });
    fireEvent.click(reloadBtn);

    await waitFor(() => expect(nameInput.value).toBe('Đợt bản mới từ máy chủ'));

    // Sửa tiếp -> bấm Hủy -> hiện hộp hỏi bỏ thay đổi chưa lưu
    fireEvent.change(nameInput, { target: { value: 'Đợt chưa lưu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }));
    const confirmDialog = await screen.findByRole('dialog');
    expect(within(confirmDialog).getByText('Bỏ những thay đổi chưa lưu?')).toBeTruthy();
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Rời trang' }));

    await waitFor(() => {
      expect(screen.getByTestId('location-probe').textContent).toBe(
        '/funds?tab=campaigns&fundId=fund-1',
      );
    });
  });

  it('Thành viên thường và Trưởng chi không quản lý quỹ của đợt đều bị chuyển về /funds?tab=campaigns', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/funds') {
        return jsonResponse({
          items: [{ ...CLAN_FUND, canManage: false }, BRANCH_FUND],
          nextCursor: null,
        });
      }
      if (url.pathname === '/api/campaigns/camp-clan') {
        return jsonResponse({
          id: 'camp-clan',
          fundId: 'fund-1',
          fundName: 'Quỹ Khuyến học',
          branchId: null,
          name: 'Đợt toàn họ',
          purpose: null,
          audience: null,
          currency: 'VND',
          targetAmount: 10_000_000,
          raisedAmount: 0,
          contributionCount: 0,
          startDate: '2026-01-01',
          endDate: '2099-12-31',
          status: 'OPEN',
          closedAt: null,
          version: 1,
          canManage: false,
        });
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    const first = renderCampaignForm(regularMember, '/funds/campaigns/new');
    await waitFor(() => {
      expect(screen.getByTestId('location-probe').textContent).toBe('/funds?tab=campaigns');
    });
    first.unmount();

    renderCampaignForm(branchHead, '/funds/campaigns/camp-clan/edit');
    await waitFor(() => {
      expect(screen.getByTestId('location-probe').textContent).toBe('/funds?tab=campaigns');
    });
  });
});
