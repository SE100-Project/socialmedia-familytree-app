import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import { fundLedgerApi } from '../lib/fund-ledger-api';
import { fundsApi } from '../lib/funds-api';
import { genealogyApi } from '../lib/genealogy-api';
import { setLanguage } from '../lib/i18n';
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
  displayName: 'Thành viên',
  roles: [],
};

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="location-probe">{`${loc.pathname}${loc.search}`}</output>;
}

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
          <LocationProbe />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('ReportsPage (Giai đoạn 5C)', () => {
  it('chặn thành viên thường, hiện link Xem Quỹ họ và không gọi API nào', () => {
    session.user = regularMember;
    const fundsSpy = vi.spyOn(fundsApi, 'listFunds');
    const finSpy = vi.spyOn(reportsApi, 'getFinancialReport');
    const contribSpy = vi.spyOn(reportsApi, 'getContributionReport');

    renderPage('/reports');

    expect(screen.getByRole('heading', { level: 1, name: 'Báo cáo' })).toBeTruthy();
    expect(screen.getByText('Phần này dành cho Trưởng họ và Trưởng chi')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Xem Quỹ họ' }) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/funds');
    expect(fundsSpy).not.toHaveBeenCalled();
    expect(finSpy).not.toHaveBeenCalled();
    expect(contribSpy).not.toHaveBeenCalled();
  });

  it('hiển thị tab Nhân khẩu (UC-36) kèm xuất CSV và tab Tương tác (UC-38) kèm ghi chú BR-11', async () => {
    session.user = clanHead;
    vi.spyOn(fundsApi, 'listFunds').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(genealogyApi, 'listBranches').mockResolvedValue({
      items: [{ id: 'br-1', name: 'Chi Trưởng' } as never],
      nextCursor: null,
    });
    const demoSpy = vi.spyOn(reportsApi, 'getDemographicReport').mockResolvedValue({
      clanId: 'clan-1',
      scope: 'CLAN',
      scopeLabel: 'Toàn họ',
      branchId: null,
      branchName: null,
      managedBranchIds: [],
      statusFilter: 'ALL',
      year: 2026,
      yearDefaulted: false,
      scopeTotals: { totalOfficial: 40, aliveCount: 30, deceasedCount: 10, removedCount: 2 },
      summary: {
        totalProfiles: 40,
        aliveCount: 30,
        deceasedCount: 10,
        removedCount: 2,
        linkedAccountCount: 18,
        unlinkedProfileCount: 22,
        branchCount: 3,
        maxGeneration: 5,
        unknownGenerationCount: 0,
      },
      byGender: [
        { gender: 'MALE', label: 'Nam', count: 22, aliveCount: 16, deceasedCount: 6, percentage: 55 },
        { gender: 'FEMALE', label: 'Nữ', count: 18, aliveCount: 14, deceasedCount: 4, percentage: 45 },
      ],
      byGeneration: [
        {
          generation: 1,
          label: 'Đời 1',
          count: 2,
          maleCount: 1,
          femaleCount: 1,
          otherCount: 0,
          aliveCount: 0,
          deceasedCount: 2,
        },
      ],
      byBranch: [
        {
          branchId: 'br-1',
          branchName: 'Chi Trưởng',
          count: 20,
          maleCount: 11,
          femaleCount: 9,
          otherCount: 0,
          aliveCount: 15,
          deceasedCount: 5,
          linkedAccountCount: 10,
          unlinkedProfileCount: 10,
        },
      ],
      changes: {
        year: 2026,
        yearDefaulted: false,
        birthCount: 1,
        hiddenBirthCount: 0,
        marriageCount: 1,
        deathCount: 0,
        missingBirthDateCount: 3,
        missingMarriageDateCount: 1,
        missingDeathDateCount: 0,
        birthsTruncated: false,
        marriagesTruncated: false,
        byMonth: Array.from({ length: 12 }, (_, idx) => ({
          month: `2026-${String(idx + 1).padStart(2, '0')}`,
          label: `${String(idx + 1).padStart(2, '0')}/2026`,
          birthCount: idx === 4 ? 1 : 0,
          marriageCount: idx === 7 ? 1 : 0,
        })),
        births: [
          {
            profileId: 'p-baby',
            fullName: 'Nguyễn Minh An',
            gender: 'MALE',
            birthDate: '2026-05-12',
            generation: 5,
            branchId: 'br-1',
            branchName: 'Chi Trưởng',
            status: 'ALIVE',
            hasAccount: false,
          },
        ],
        marriages: [
          {
            relationshipId: 'rel-1',
            marriageDate: '2026-08-20',
            spouseA: {
              profileId: 'p-a',
              fullName: 'Nguyễn Hoàng',
              gender: 'MALE',
              generation: 4,
              branchId: 'br-1',
              branchName: 'Chi Trưởng',
              status: 'ALIVE',
              isAnonymous: false,
            },
            spouseB: {
              profileId: 'p-b',
              fullName: 'Trần Lan',
              gender: 'FEMALE',
              generation: 4,
              branchId: null,
              branchName: null,
              status: 'ALIVE',
              isAnonymous: false,
            },
          },
        ],
      },
      countingRule: 'Chỉ đếm hồ sơ chính thức (ALIVE/DECEASED), tách riêng REMOVED theo BR-13.',
      generatedAt: '2026-12-30T10:00:00.000Z',
    });
    const demoExportSpy = vi
      .spyOn(reportsApi, 'exportDemographicCsv')
      .mockResolvedValue({ fileName: 'bao-cao-nhan-khau-2026.csv' });
    vi.spyOn(reportsApi, 'getEngagementReport').mockResolvedValue({
      clanId: 'clan-1',
      scope: 'ALL',
      branchId: null,
      branchName: null,
      fromMonth: '2026-01',
      toMonth: '2026-12',
      totals: { postCount: 4, commentCount: 7, reactionCount: 12, totalInteractions: 19 },
      months: Array.from({ length: 12 }, (_, idx) => ({
        month: `2026-${String(idx + 1).padStart(2, '0')}`,
        label: `${String(idx + 1).padStart(2, '0')}/2026`,
        postCount: idx === 11 ? 4 : 0,
        commentCount: idx === 11 ? 7 : 0,
        reactionCount: idx === 11 ? 12 : 0,
        totalInteractions: idx === 11 ? 19 : 0,
      })),
      byCategory: [
        {
          category: 'BAO_HY',
          categoryLabel: 'Báo hỷ',
          postCount: 4,
          commentCount: 7,
          reactionCount: 12,
          totalInteractions: 19,
        },
      ],
      countingRule: 'Chỉ tính bài viết PUBLISHED.',
      note: 'Số liệu mô tả trung lập, không chấm điểm gắn kết (BR-11).',
      generatedAt: '2026-12-30T10:00:00.000Z',
    });

    const first = renderPage('/reports?tab=demographics');
    expect(screen.getByRole('tab', { name: 'Nhân khẩu' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(await screen.findByText('Nguyễn Minh An')).toBeTruthy();
    expect(screen.getByText('Nguyễn Hoàng')).toBeTruthy();
    expect(screen.getByText('Trần Lan')).toBeTruthy();
    expect(screen.getByText(/tách riêng: 2/)).toBeTruthy();
    expect(demoSpy).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Xuất CSV' }));
    await waitFor(() => {
      expect(demoExportSpy).toHaveBeenCalled();
    });
    expect(screen.getByTestId('location-probe').textContent).toBe('/reports?tab=demographics');
    first.unmount();

    renderPage('/reports?tab=engagement');
    expect(screen.getByRole('tab', { name: 'Tương tác' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(await screen.findByText('Báo hỷ')).toBeTruthy();
    expect(screen.getByText(/không chấm điểm gắn kết/)).toBeTruthy();
    expect(screen.getByTestId('location-probe').textContent).toBe('/reports?tab=engagement');
  });

  it('UC-36: Trưởng họ chuyển sang Theo chi sẽ tự chọn chi đầu tiên, xóa chi sẽ không gọi API thiếu branchId và khóa Xuất CSV', async () => {
    session.user = clanHead;
    vi.spyOn(fundsApi, 'listFunds').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(genealogyApi, 'listBranches').mockResolvedValue({
      items: [{ id: 'br-1', name: 'Chi Trưởng' } as never],
      nextCursor: null,
    });
    const demoSpy = vi.spyOn(reportsApi, 'getDemographicReport').mockResolvedValue({
      clanId: 'clan-1',
      scope: 'CLAN',
      scopeLabel: 'Toàn họ',
      branchId: null,
      branchName: null,
      managedBranchIds: [],
      statusFilter: 'ALL',
      year: 2026,
      yearDefaulted: false,
      scopeTotals: { totalOfficial: 10, aliveCount: 8, deceasedCount: 2, removedCount: 0 },
      summary: {
        totalProfiles: 10,
        aliveCount: 8,
        deceasedCount: 2,
        removedCount: 0,
        linkedAccountCount: 5,
        unlinkedProfileCount: 5,
        branchCount: 1,
        maxGeneration: 3,
        unknownGenerationCount: 0,
      },
      byGender: [],
      byGeneration: [],
      byBranch: [],
      changes: {
        year: 2026,
        yearDefaulted: false,
        birthCount: 0,
        hiddenBirthCount: 0,
        marriageCount: 0,
        deathCount: 0,
        missingBirthDateCount: 0,
        missingMarriageDateCount: 0,
        missingDeathDateCount: 0,
        birthsTruncated: false,
        marriagesTruncated: false,
        byMonth: [],
        births: [],
        marriages: [],
      },
      countingRule: 'Chỉ đếm hồ sơ chính thức.',
      generatedAt: '2026-12-30T10:00:00.000Z',
    });

    renderPage('/reports?tab=demographics');
    expect(await screen.findByText('Chỉ đếm hồ sơ chính thức.')).toBeTruthy();

    demoSpy.mockClear();
    fireEvent.change(screen.getByLabelText('Phạm vi'), { target: { value: 'BRANCH' } });

    await waitFor(() => {
      expect(demoSpy).toHaveBeenCalledWith(
        expect.objectContaining({ scope: 'BRANCH', branchId: 'br-1' }),
        expect.anything(),
      );
    });
    expect(
      demoSpy.mock.calls.some(([params]) => params?.scope === 'BRANCH' && !params?.branchId),
    ).toBe(false);

    demoSpy.mockClear();
    fireEvent.change(screen.getByLabelText('Chi phái'), { target: { value: '' } });

    expect(
      await screen.findByText('Vui lòng chọn chi phái để xem báo cáo nhân khẩu.'),
    ).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Xuất CSV' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(demoSpy).not.toHaveBeenCalled();
  });

  it('Tài chính: không hiện ô tổng khi nhiều quỹ, chọn 1 quỹ mới hiện 3 ô và biểu đồ, kiểm lỗi ngày, đóng khung kỳ bằng Escape và xuất CSV', async () => {
    session.user = clanHead;
    const fund1 = {
      id: 'fund-1',
      code: 'QUY-KH',
      name: 'Quỹ Khuyến Học',
      purpose: 'Khuyến học',
      scope: 'CLAN' as const,
      branchId: null,
      branchName: null,
      currency: 'VND' as const,
      balance: 2_500_000,
      openingBalance: 1_000_000,
      totalIncome: 2_200_000,
      totalExpense: 700_000,
      version: 1,
      canManage: true,
    };
    const fund2 = {
      id: 'fund-2',
      code: 'QUY-CHI1',
      name: 'Quỹ Chi Trưởng',
      purpose: 'Sinh hoạt chi',
      scope: 'BRANCH' as const,
      branchId: 'br-1',
      branchName: 'Chi Trưởng',
      currency: 'VND' as const,
      balance: 800_000,
      openingBalance: 800_000,
      totalIncome: 0,
      totalExpense: 0,
      version: 1,
      canManage: true,
    };
    vi.spyOn(fundsApi, 'listFunds').mockResolvedValue({
      items: [fund1, fund2],
      nextCursor: null,
    });
    vi.spyOn(fundLedgerApi, 'getFundSummary').mockResolvedValue({
      fundId: 'fund-1',
      code: 'QUY-KH',
      name: 'Quỹ Khuyến Học',
      purpose: 'Khuyến học',
      scope: 'CLAN',
      branchId: null,
      branchName: null,
      currency: 'VND',
      canManage: true,
      from: '2026-12-01',
      to: '2026-12-31',
      fundOpeningBalance: 1_000_000,
      openingBalance: 1_000_000,
      totalIncome: 2_200_000,
      incomeFromReversals: 200_000,
      totalExpense: 700_000,
      expenseFromReversals: 100_000,
      balance: 2_500_000,
      closingBalance: 2_500_000,
      currentBalance: 2_500_000,
      transactionCount: 5,
      incomeCount: 3,
      expenseCount: 2,
      generatedAt: '2026-12-28T10:00:00.000Z',
    });

    const finSpy = vi.spyOn(reportsApi, 'getFinancialReport').mockImplementation(async (query) => {
      const all = [
        {
          fundId: 'fund-1',
          code: 'QUY-KH',
          name: 'Quỹ Khuyến Học',
          scope: 'CLAN' as const,
          branchName: null,
          openingBalance: 1_000_000,
          totalIncome: 2_200_000,
          incomeFromReversals: 200_000,
          totalExpense: 700_000,
          expenseFromReversals: 100_000,
          closingBalance: 2_500_000,
          transactionCount: 5,
        },
        {
          fundId: 'fund-2',
          code: 'QUY-CHI1',
          name: 'Quỹ Chi Trưởng',
          scope: 'BRANCH' as const,
          branchName: 'Chi Trưởng',
          openingBalance: 800_000,
          totalIncome: 0,
          incomeFromReversals: 0,
          totalExpense: 0,
          expenseFromReversals: 0,
          closingBalance: 800_000,
          transactionCount: 0,
        },
      ];
      return {
        from: query.from,
        to: query.to,
        generatedAt: '2026-12-28T10:00:00.000Z',
        currency: 'VND',
        funds: query.fundId ? all.filter((f) => f.fundId === query.fundId) : all,
      };
    });

    const exportSpy = vi
      .spyOn(reportsApi, 'exportFinancialCsv')
      .mockResolvedValue({ fileName: 'bao-cao-tai-chinh-2026.csv' });

    renderPage('/reports?from=2026-11-01&to=2026-12-31');

    expect(await screen.findByRole('heading', { level: 2, name: 'Theo từng quỹ' })).toBeTruthy();

    // Nhiều quỹ -> không hiện ô tổng cộng gộp
    expect(screen.queryByRole('region', { name: 'Tổng hợp tài chính' })).toBeNull();

    const table = screen.getByRole('table');
    expect(within(table).getByText('Quỹ Khuyến Học')).toBeTruthy();
    expect(within(table).getByText('Quỹ Chi Trưởng')).toBeTruthy();
    expect(within(table).getByText('Có 200.000 đ từ khoản đảo')).toBeTruthy();
    expect(within(table).getByText('Có 100.000 đ từ khoản đảo')).toBeTruthy();

    // Bấm tên quỹ trong bảng -> lọc 1 quỹ, ghi fundId trên URL và hiện 3 ô tổng + biểu đồ tháng
    fireEvent.click(within(table).getByRole('button', { name: 'Quỹ Khuyến Học' }));
    await waitFor(() => {
      expect(screen.getByTestId('location-probe').textContent).toContain('fundId=fund-1');
    });
    const kpiRegion = await screen.findByRole('region', { name: 'Tổng hợp tài chính' });
    expect(within(kpiRegion).getByText('2.200.000 đ')).toBeTruthy();
    expect(within(kpiRegion).getByText('700.000 đ')).toBeTruthy();
    expect(within(kpiRegion).getByText('2.500.000 đ')).toBeTruthy();
    expect(within(kpiRegion).getByText('Đầu kỳ 1.000.000 đ')).toBeTruthy();
    expect(await screen.findByRole('heading', { level: 2, name: 'Thu và chi theo tháng' })).toBeTruthy();

    // Xuất tệp
    fireEvent.click(screen.getAllByRole('button', { name: 'Xuất tệp' })[0]);
    await waitFor(() => expect(exportSpy).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Đã tải xuống tệp bao-cao-tai-chinh-2026.csv')).toBeTruthy();

    // Nút chọn kỳ hiện dạng "{from} đến {to}" khi chọn hai ngày tự do
    const periodBtn = screen.getByRole('button', { name: 'Chọn kỳ: 01/11/2026 đến 31/12/2026' });
    fireEvent.click(periodBtn);
    const periodDialog = screen.getByRole('dialog', { name: 'Chọn kỳ' });
    const callsBeforeInvalid = finSpy.mock.calls.length;
    fireEvent.change(within(periodDialog).getByLabelText('Từ'), {
      target: { value: '2027-01-01' },
    });
    expect(screen.getByRole('alert').textContent).toContain('không được lớn hơn');
    expect(finSpy.mock.calls.length).toBe(callsBeforeInvalid);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Chọn kỳ' })).toBeNull();
    expect(document.activeElement).toBe(periodBtn);
  });

  it('Đóng góp: 3 ô tổng, phân trang bảng Từng người (>10), hồ sơ đã gỡ, tải thêm Từng khoản, lọc theo người và xuất CSV', async () => {
    session.user = clanHead;
    vi.spyOn(fundsApi, 'listFunds').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(fundsApi, 'listCampaigns').mockResolvedValue({ items: [], nextCursor: null });

    const contributors = [
      {
        contributorId: 'p-anon',
        contributorName: 'Khuyết danh',
        branchName: null,
        generation: null,
        totalAmount: 500_000,
        contributionCount: 1,
      },
      {
        contributorId: 'p-an',
        contributorName: 'Nguyễn Văn An',
        branchName: 'Chi Trưởng',
        generation: 3,
        totalAmount: 1_000_000,
        contributionCount: 1,
      },
      ...Array.from({ length: 10 }, (_, idx) => ({
        contributorId: `p-extra-${idx + 1}`,
        contributorName: `Thành viên ${idx + 1}`,
        branchName: 'Chi Thứ',
        generation: 4,
        totalAmount: 300_000,
        contributionCount: 1,
      })),
    ];

    vi.spyOn(reportsApi, 'getContributionReport').mockResolvedValue({
      groupBy: 'person',
      generatedAt: '2026-12-28T10:00:00.000Z',
      currency: 'VND',
      totalAmount: 4_500_000,
      contributionCount: 12,
      contributors,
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
                amount: 500_000,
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
              amount: 1_000_000,
            },
          ],
          nextCursor: 'contrib-page-1',
        };
      });

    const exportSpy = vi
      .spyOn(reportsApi, 'exportContributionCsv')
      .mockResolvedValue({ fileName: 'bao-cao-dong-gop.csv' });

    renderPage('/reports?tab=contributions');

    // 3 ô KPI: Tổng góp 4.500.000 đ, Người đã góp 12, Góp trung bình 375.000 đ
    const kpiRegion = await screen.findByRole('region', { name: 'Tổng hợp đóng góp' });
    expect(within(kpiRegion).getByText('4.500.000 đ')).toBeTruthy();
    expect(within(kpiRegion).getByText('12')).toBeTruthy();
    expect(within(kpiRegion).getByText('375.000 đ')).toBeTruthy();
    expect(within(kpiRegion).getByText('mỗi người đã góp')).toBeTruthy();

    // Bảng Từng người: hồ sơ đã gỡ + phân trang tại chỗ 10 trên 12 người + dòng phụ di động "Chi Trưởng, đời 3"
    const peopleSection = screen.getByRole('region', { name: 'Từng người' });
    expect(within(peopleSection).getAllByText('Nguyễn Văn An').length).toBeGreaterThan(0);
    expect(within(peopleSection).getAllByText('Hồ sơ đã gỡ').length).toBeGreaterThan(0);
    expect(within(peopleSection).getByText('Chi Trưởng, đời 3')).toBeTruthy();
    expect(within(peopleSection).getByText('10 trên 12 người')).toBeTruthy();

    // Sang trang 2 -> 2 trên 12 người, rồi quay lại trang 1
    fireEvent.click(within(peopleSection).getByRole('button', { name: 'Sau' }));
    expect(within(peopleSection).getByText('2 trên 12 người')).toBeTruthy();
    fireEvent.click(within(peopleSection).getByRole('button', { name: 'Trước' }));
    expect(within(peopleSection).getByText('10 trên 12 người')).toBeTruthy();

    // Bảng Từng khoản: tải thêm bằng cursor
    const itemsSection = screen.getByRole('region', { name: 'Từng khoản' });
    await waitFor(() => {
      expect(within(itemsSection).getAllByText('Nguyễn Văn An').length).toBeGreaterThan(0);
    });
    fireEvent.click(within(itemsSection).getByRole('button', { name: 'Xem thêm' }));
    await waitFor(() => {
      expect(within(itemsSection).getAllByText('Khuyết danh').length).toBeGreaterThan(0);
    });

    // Bấm Xem từng khoản cho Nguyễn Văn An -> lọc bảng dưới + đổi nhãn Xuất tệp
    const viewEntryBtns = within(peopleSection).getAllByRole('button', {
      name: 'Xem từng khoản',
    });
    fireEvent.click(viewEntryBtns[1]);
    await waitFor(() => {
      expect(listItemsSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ contributorId: 'p-an' }),
        expect.anything(),
      );
    });
    expect(screen.getByText('Đang lọc: Nguyễn Văn An')).toBeTruthy();

    fireEvent.click(screen.getAllByRole('button', { name: 'Xuất tệp (Nguyễn Văn An)' })[0]);
    await waitFor(() => {
      expect(exportSpy).toHaveBeenCalledWith(
        expect.objectContaining({ groupBy: 'person', contributorId: 'p-an' }),
      );
    });

    // Đổi kỳ (Tháng này) -> tự bỏ lọc người và trả nút Xuất tệp
    fireEvent.click(screen.getByRole('button', { name: /Chọn kỳ:/ }));
    const periodDialog = screen.getByRole('dialog', { name: 'Chọn kỳ' });
    fireEvent.click(within(periodDialog).getByRole('button', { name: 'Tháng này' }));
    await waitFor(() => {
      expect(screen.queryByText('Đang lọc: Nguyễn Văn An')).toBeNull();
    });
    expect(screen.getAllByRole('button', { name: 'Xuất tệp' }).length).toBeGreaterThan(0);
  });

  it('hiển thị thông báo tiếng Việt thân thiện khi mất mạng và có nút Thử lại', async () => {
    session.user = clanHead;
    vi.spyOn(fundsApi, 'listFunds').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(reportsApi, 'getFinancialReport').mockRejectedValue(
      new TypeError('Failed to fetch'),
    );

    renderPage('/reports');

    expect(
      await screen.findByText('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Thử lại' })).toBeTruthy();
  });

  it('hiển thị bản tiếng Anh đúng thuật ngữ và đơn vị VND', async () => {
    setLanguage('en');
    session.user = clanHead;
    vi.spyOn(fundsApi, 'listFunds').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(fundLedgerApi, 'getFundSummary').mockResolvedValue({
      fundId: 'fund-en',
      code: 'FUND-EN',
      name: 'Scholarship Fund',
      purpose: null,
      scope: 'CLAN',
      branchId: null,
      branchName: null,
      currency: 'VND',
      canManage: true,
      from: '2026-12-01',
      to: '2026-12-31',
      fundOpeningBalance: 500_000,
      openingBalance: 500_000,
      totalIncome: 1_500_000,
      incomeFromReversals: 0,
      totalExpense: 300_000,
      expenseFromReversals: 0,
      balance: 1_700_000,
      closingBalance: 1_700_000,
      currentBalance: 1_700_000,
      transactionCount: 2,
      incomeCount: 1,
      expenseCount: 1,
      generatedAt: '2026-12-28T10:00:00.000Z',
    });
    vi.spyOn(reportsApi, 'getFinancialReport').mockResolvedValue({
      from: '2026-12-01',
      to: '2026-12-31',
      generatedAt: '2026-12-28T10:00:00.000Z',
      currency: 'VND',
      funds: [
        {
          fundId: 'fund-en',
          code: 'FUND-EN',
          name: 'Scholarship Fund',
          scope: 'CLAN',
          branchName: null,
          openingBalance: 500_000,
          totalIncome: 1_500_000,
          incomeFromReversals: 0,
          totalExpense: 300_000,
          expenseFromReversals: 0,
          closingBalance: 1_700_000,
          transactionCount: 2,
        },
      ],
    });

    renderPage('/reports?from=2026-12-01&to=2026-12-31');

    expect(await screen.findByRole('heading', { level: 1, name: 'Reports' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Financial' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Contributions' })).toBeTruthy();
    expect(await screen.findByRole('heading', { level: 2, name: 'By fund' })).toBeTruthy();
    const kpiRegion = screen.getByRole('region', { name: 'Financial summary' });
    expect(within(kpiRegion).getByText('1,500,000 VND')).toBeTruthy();
    expect(within(kpiRegion).getByText('1,700,000 VND')).toBeTruthy();
  });
});
