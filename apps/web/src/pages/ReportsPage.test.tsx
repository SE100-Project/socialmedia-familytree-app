import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import { fundsApi } from '../lib/funds-api';
import type { Me } from '../lib/me';
import { reportsApi } from '../lib/reports-api';
import { ReportsPage } from './ReportsPage';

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

const regularMember: Me = {
  id: 'acc-mem',
  profileId: 'prof-mem',
  clanId: 'clan-1',
  displayName: 'Thành viên',
  roles: [],
};

function renderPage(initialEntry = '/reports') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <ReportsPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('ReportsPage', () => {
  it('chặn thành viên thường và không gọi API báo cáo tài chính/đóng góp', () => {
    session.user = regularMember;
    const finSpy = vi.spyOn(reportsApi, 'getFinancialReport');
    const contribSpy = vi.spyOn(reportsApi, 'getContributionReport');

    renderPage('/reports');

    expect(
      screen.getByText('Báo cáo tài chính dành cho người quản lý quỹ'),
    ).toBeTruthy();
    expect(finSpy).not.toHaveBeenCalled();
    expect(contribSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('tab', { name: 'Đóng góp' }));
    expect(
      screen.getByText('Báo cáo đóng góp dành cho người quản lý quỹ'),
    ).toBeTruthy();
    expect(contribSpy).not.toHaveBeenCalled();
  });

  it('hiển thị từng quỹ riêng kèm ghi chú bút toán đảo, kiểm lỗi khoảng ngày và xuất CSV', async () => {
    session.user = clanHead;
    vi.spyOn(fundsApi, 'listFunds').mockResolvedValue({
      items: [
        {
          id: 'fund-1',
          code: 'QUY-KH',
          name: 'Quỹ Khuyến Học',
          purpose: 'Khuyến học',
          scope: 'CLAN',
          branchId: null,
          branchName: null,
          currency: 'VND',
          balance: 2500000,
          openingBalance: 1000000,
          totalIncome: 2000000,
          totalExpense: 500000,
          version: 1,
          canManage: true,
        },
        {
          id: 'fund-2',
          code: 'QUY-CHI1',
          name: 'Quỹ Chi Trưởng',
          purpose: 'Sinh hoạt chi',
          scope: 'BRANCH',
          branchId: 'br-1',
          branchName: 'Chi Trưởng',
          currency: 'VND',
          balance: 800000,
          openingBalance: 800000,
          totalIncome: 0,
          totalExpense: 0,
          version: 1,
          canManage: true,
        },
      ],
      nextCursor: null,
    });
    const finSpy = vi.spyOn(reportsApi, 'getFinancialReport').mockResolvedValue({
      from: '2026-01-01',
      to: '2026-12-31',
      generatedAt: '2026-12-28T10:00:00.000Z',
      currency: 'VND',
      funds: [
        {
          fundId: 'fund-1',
          code: 'QUY-KH',
          name: 'Quỹ Khuyến Học',
          scope: 'CLAN',
          branchName: null,
          openingBalance: 1000000,
          totalIncome: 2200000,
          incomeFromReversals: 200000,
          totalExpense: 700000,
          expenseFromReversals: 100000,
          closingBalance: 2500000,
          transactionCount: 5,
        },
        {
          fundId: 'fund-2',
          code: 'QUY-CHI1',
          name: 'Quỹ Chi Trưởng',
          scope: 'BRANCH',
          branchName: 'Chi Trưởng',
          openingBalance: 800000,
          totalIncome: 0,
          incomeFromReversals: 0,
          totalExpense: 0,
          expenseFromReversals: 0,
          closingBalance: 800000,
          transactionCount: 0,
        },
      ],
    });
    const exportSpy = vi
      .spyOn(reportsApi, 'exportFinancialCsv')
      .mockResolvedValue({ fileName: 'bao-cao-tai-chinh-2026.csv' });

    renderPage('/reports');

    await waitFor(() => {
      expect(screen.getByText('Bảng đối chiếu theo từng quỹ')).toBeTruthy();
    });
    const table = screen.getByRole('table');
    expect(within(table).getByText('Quỹ Khuyến Học')).toBeTruthy();
    expect(within(table).getByText('Quỹ Chi Trưởng')).toBeTruthy();
    expect(within(table).getByText(/Gồm bút toán đảo: 200\.000/)).toBeTruthy();
    expect(within(table).getByText(/Gồm bút toán đảo: 100\.000/)).toBeTruthy();

    // Xuất CSV
    fireEvent.click(screen.getByRole('button', { name: 'Xuất CSV' }));
    await waitFor(() => {
      expect(exportSpy).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText(/Đã tải xuống tệp bao-cao-tai-chinh-2026\.csv/)).toBeTruthy();

    // Nhập khoảng ngày không hợp lệ -> hiện lỗi và không gọi lại API
    const callsBeforeInvalid = finSpy.mock.calls.length;
    fireEvent.change(screen.getByLabelText('Từ ngày'), { target: { value: '2027-01-01' } });
    expect(screen.getByRole('alert').textContent).toContain('không được lớn hơn');
    expect(finSpy.mock.calls.length).toBe(callsBeforeInvalid);
  });

  it('tải tổng hợp đóng góp, đối chiếu từng khoản có phân trang cursor và xuất CSV', async () => {
    session.user = clanHead;
    vi.spyOn(fundsApi, 'listFunds').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(fundsApi, 'listCampaigns').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(reportsApi, 'getContributionReport').mockResolvedValue({
      groupBy: 'person',
      generatedAt: '2026-12-28T10:00:00.000Z',
      currency: 'VND',
      totalAmount: 1500000,
      contributionCount: 2,
      contributors: [
        {
          contributorId: 'p-anon',
          contributorName: 'Khuyết danh',
          branchName: null,
          generation: null,
          totalAmount: 500000,
          contributionCount: 1,
        },
        {
          contributorId: 'p-an',
          contributorName: 'Nguyễn Văn An',
          branchName: 'Chi Trưởng',
          generation: 3,
          totalAmount: 1000000,
          contributionCount: 1,
        },
      ],
    });
    const listItemsSpy = vi
      .spyOn(reportsApi, 'listContributionItems')
      .mockImplementation(async (query) => {
        if (query.cursor === 'contrib-page-1') {
          return {
            items: [
              {
                contributionId: 'contrib-page-2',
                transactionId: 'tx-page-2',
                contributorId: 'p-anon',
                contributorName: 'Khuyết danh',
                fundId: 'fund-1',
                fundName: 'Quỹ Khuyến Học',
                campaignId: 'camp-1',
                campaignName: 'Khuyến học 2027',
                transferredDate: '2026-12-01',
                amount: 500000,
              },
            ],
            nextCursor: null,
          };
        }
        return {
          items: [
            {
              contributionId: 'contrib-page-1',
              transactionId: 'tx-page-1',
              contributorId: 'p-an',
              contributorName: 'Nguyễn Văn An',
              fundId: 'fund-1',
              fundName: 'Quỹ Khuyến Học',
              campaignId: 'camp-1',
              campaignName: 'Khuyến học 2027',
              transferredDate: '2026-12-10',
              amount: 1000000,
            },
          ],
          nextCursor: 'contrib-page-1',
        };
      });
    const exportSpy = vi
      .spyOn(reportsApi, 'exportContributionCsv')
      .mockResolvedValue({ fileName: 'bao-cao-dong-gop.csv' });

    renderPage('/reports?tab=contributions');

    await waitFor(() => {
      expect(screen.getByText('Tổng hợp theo cá nhân')).toBeTruthy();
    });
    const summarySection = screen.getByRole('region', { name: 'Tổng hợp theo cá nhân' });
    expect(within(summarySection).getByText('Nguyễn Văn An')).toBeTruthy();
    expect(within(summarySection).getByText('Hồ sơ đã gỡ')).toBeTruthy();
    expect(within(summarySection).getByText('Chi Trưởng · Đời 3')).toBeTruthy();

    // Tải thêm trang thứ 2 bằng cursor
    const itemsSection = screen.getByRole('region', { name: 'Chi tiết từng khoản để đối chiếu' });
    await waitFor(() => {
      expect(within(itemsSection).getByText('contrib-page-1')).toBeTruthy();
    });
    expect(within(itemsSection).getByText('tx-page-1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tải thêm khoản đóng góp' }));
    await waitFor(() => {
      expect(within(itemsSection).getByText('contrib-page-2')).toBeTruthy();
    });
    expect(within(itemsSection).getByText('tx-page-2')).toBeTruthy();

    // Chọn đối chiếu 1 người đóng góp
    const filterButtons = within(summarySection).getAllByRole('button', { name: 'Đối chiếu' });
    fireEvent.click(filterButtons[1]);
    await waitFor(() => {
      expect(listItemsSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ contributorId: 'p-an' }),
        expect.anything(),
      );
    });
    expect(screen.getByText('Đang lọc: Nguyễn Văn An')).toBeTruthy();

    // Xuất CSV đóng góp theo người đang lọc
    const exportSelectedBtn = screen.getByRole('button', {
      name: 'Xuất CSV (Nguyễn Văn An)',
    });
    fireEvent.click(exportSelectedBtn);
    await waitFor(() => {
      expect(exportSpy).toHaveBeenCalledWith(
        expect.objectContaining({ groupBy: 'person', contributorId: 'p-an' }),
      );
    });

    // Đổi kỳ đóng góp tự động bỏ lọc người và trả nhãn nút về Xuất CSV
    fireEvent.click(screen.getByRole('button', { name: 'Tháng này' }));
    await waitFor(() => {
      expect(screen.queryByText('Đang lọc: Nguyễn Văn An')).toBeNull();
    });
    expect(screen.getByRole('button', { name: 'Xuất CSV' })).toBeTruthy();
  });

  it('hiển thị thông báo tiếng Việt thân thiện khi mất mạng (TypeError Failed to fetch)', async () => {
    session.user = clanHead;
    vi.spyOn(fundsApi, 'listFunds').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(reportsApi, 'getFinancialReport').mockRejectedValue(
      new TypeError('Failed to fetch'),
    );

    renderPage('/reports');

    await waitFor(() => {
      expect(
        screen.getByText(/Không thể kết nối đến máy chủ\. Vui lòng kiểm tra lại mạng\./),
      ).toBeTruthy();
    });
  });

  it('hiển thị rõ trạng thái sắp có ở tab Nhân khẩu và Tương tác', () => {
    session.user = clanHead;
    vi.spyOn(fundsApi, 'listFunds').mockResolvedValue({ items: [], nextCursor: null });

    renderPage('/reports?tab=demographics');
    expect(screen.getByText('Báo cáo nhân khẩu và biến động sắp có')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Tương tác' }));
    expect(screen.getByText('Thống kê tương tác cộng đồng sắp có')).toBeTruthy();
  });
});
