import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Copy,
  Download,
  FileSpreadsheet,
  HeartHandshake,
  Info,
  Lock,
  RefreshCw,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FinancialBarChart } from '../components/reports/FinancialBarChart';
import {
  Button,
  Spinner,
  Tabs,
  tabPanelProps,
  useToast,
  type TabItem,
} from '../components/ui';
import { ApiError } from '../lib/api';
import { formatIsoDateVi, formatVnd, FUND_QUERY_KEYS, fundsApi } from '../lib/funds-api';
import { getManagedBranchIds, isClanHead, useMe } from '../lib/me';
import {
  getReportPeriodRange,
  REPORT_QUERY_KEYS,
  reportsApi,
  validateReportDateRange,
  type ReportPeriodPreset,
} from '../lib/reports-api';
import './reports-page.css';

type ReportsTab = 'financial' | 'contributions' | 'demographics' | 'engagement';

const PERIOD_PRESETS: Array<{ id: ReportPeriodPreset; label: string }> = [
  { id: 'this_month', label: 'Tháng này' },
  { id: 'this_quarter', label: 'Quý này' },
  { id: 'this_year', label: 'Năm nay' },
  { id: 'last_year', label: 'Năm trước' },
];

const REPORT_TABS: TabItem<ReportsTab>[] = [
  { id: 'financial', label: 'Tài chính', icon: <Wallet size={16} aria-hidden="true" /> },
  { id: 'contributions', label: 'Đóng góp', icon: <HeartHandshake size={16} aria-hidden="true" /> },
  { id: 'demographics', label: 'Nhân khẩu', icon: <Users size={16} aria-hidden="true" /> },
  { id: 'engagement', label: 'Tương tác', icon: <Activity size={16} aria-hidden="true" /> },
];

const ITEMS_PAGE_LIMIT = 20;

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatGeneratedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return DATE_TIME_FORMATTER.format(date);
}

function shortenId(id: string): string {
  if (id.length <= 14) return id;
  return `${id.slice(0, 8)}…${id.slice(-4)}`;
}

function getErrorMessage(err: unknown): string {
  if (err instanceof TypeError || (err instanceof Error && err.message === 'Failed to fetch')) {
    return 'Không thể kết nối đến máy chủ. Vui lòng kiểm tra lại mạng.';
  }
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return 'Không thể tải dữ liệu báo cáo. Vui lòng thử lại.';
}

function parseTabParam(raw: string | null): ReportsTab {
  if (
    raw === 'contributions' ||
    raw === 'demographics' ||
    raw === 'engagement'
  ) {
    return raw;
  }
  return 'financial';
}

export function ReportsPage() {
  const { user } = useMe();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const clanHead = isClanHead(user);
  const managedBranchIds = useMemo(() => getManagedBranchIds(user), [user]);
  const canViewFinancialReports = clanHead || managedBranchIds.length > 0;

  const activeTab = parseTabParam(searchParams.get('tab'));

  const initialYearRange = useMemo(() => getReportPeriodRange('this_year'), []);

  // Bộ lọc Tài chính
  const [finFundId, setFinFundId] = useState('');
  const [finFrom, setFinFrom] = useState(initialYearRange.from);
  const [finTo, setFinTo] = useState(initialYearRange.to);
  const [finPreset, setFinPreset] = useState<ReportPeriodPreset | null>('this_year');
  const [finExporting, setFinExporting] = useState(false);

  // Bộ lọc Đóng góp
  const [contribFundId, setContribFundId] = useState('');
  const [contribCampaignId, setContribCampaignId] = useState('');
  const [contribFrom, setContribFrom] = useState('');
  const [contribTo, setContribTo] = useState('');
  const [contribPreset, setContribPreset] = useState<ReportPeriodPreset | null>(null);
  const [selectedContributor, setSelectedContributor] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [contribExporting, setContribExporting] = useState(false);

  const handleTabChange = useCallback(
    (next: ReportsTab) => {
      const params = new URLSearchParams(searchParams);
      params.set('tab', next);
      setSearchParams(params, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  // Danh sách quỹ người dùng quản lý để chọn bộ lọc
  const fundsQuery = useQuery({
    queryKey: [...FUND_QUERY_KEYS.all, 'reports-filter', 'funds'],
    queryFn: () => fundsApi.listFunds({ limit: 100 }),
    enabled: canViewFinancialReports,
  });

  const managedFunds = useMemo(
    () => (fundsQuery.data?.items ?? []).filter((f) => f.canManage),
    [fundsQuery.data?.items],
  );

  // Danh sách đợt huy động cho bộ lọc tab Đóng góp
  const campaignsQuery = useQuery({
    queryKey: [...FUND_QUERY_KEYS.all, 'reports-filter', 'campaigns', contribFundId],
    queryFn: () =>
      fundsApi.listCampaigns({
        fundId: contribFundId || undefined,
        limit: 100,
      }),
    enabled: canViewFinancialReports && activeTab === 'contributions',
  });

  const managedCampaigns = useMemo(
    () => (campaignsQuery.data?.items ?? []).filter((c) => c.canManage),
    [campaignsQuery.data?.items],
  );

  // Validation ngày
  const finDateError = validateReportDateRange(finFrom, finTo, { required: true });
  const contribDateError = validateReportDateRange(contribFrom, contribTo, { required: false });

  const financialFilter = useMemo(
    () => ({
      from: finFrom.trim(),
      to: finTo.trim(),
      fundId: finFundId || undefined,
    }),
    [finFrom, finTo, finFundId],
  );

  const financialQuery = useQuery({
    queryKey: REPORT_QUERY_KEYS.financial(financialFilter),
    queryFn: ({ signal }) => reportsApi.getFinancialReport(financialFilter, signal),
    enabled: canViewFinancialReports && activeTab === 'financial' && !finDateError,
  });

  const contributionFilter = useMemo(
    () => ({
      groupBy: 'person' as const,
      fundId: contribFundId || undefined,
      campaignId: contribCampaignId || undefined,
      from: contribFrom.trim() || undefined,
      to: contribTo.trim() || undefined,
    }),
    [contribFundId, contribCampaignId, contribFrom, contribTo],
  );

  const contributionSummaryQuery = useQuery({
    queryKey: REPORT_QUERY_KEYS.contributions(contributionFilter),
    queryFn: ({ signal }) => reportsApi.getContributionReport(contributionFilter, signal),
    enabled: canViewFinancialReports && activeTab === 'contributions' && !contribDateError,
  });

  const contributionItemsFilter = useMemo(
    () => ({
      ...contributionFilter,
      contributorId: selectedContributor?.id,
      limit: ITEMS_PAGE_LIMIT,
    }),
    [contributionFilter, selectedContributor],
  );

  const contributionItemsQuery = useInfiniteQuery({
    queryKey: REPORT_QUERY_KEYS.contributionItems(contributionItemsFilter),
    queryFn: ({ pageParam, signal }) =>
      reportsApi.listContributionItems(
        {
          ...contributionItemsFilter,
          cursor: pageParam,
        },
        signal,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: canViewFinancialReports && activeTab === 'contributions' && !contribDateError,
  });

  const contributionItems = useMemo(
    () => contributionItemsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [contributionItemsQuery.data?.pages],
  );

  const applyFinancialPreset = useCallback((preset: ReportPeriodPreset) => {
    const range = getReportPeriodRange(preset);
    setFinFrom(range.from);
    setFinTo(range.to);
    setFinPreset(preset);
  }, []);

  const applyContributionPreset = useCallback((preset: ReportPeriodPreset) => {
    const range = getReportPeriodRange(preset);
    setContribFrom(range.from);
    setContribTo(range.to);
    setContribPreset(preset);
    setSelectedContributor(null);
  }, []);

  const handleClearContributionDates = useCallback(() => {
    setContribFrom('');
    setContribTo('');
    setContribPreset(null);
    setSelectedContributor(null);
  }, []);

  const handleContribFundChange = useCallback((nextFundId: string) => {
    setContribFundId(nextFundId);
    setContribCampaignId('');
    setSelectedContributor(null);
  }, []);

  const handleExportFinancial = useCallback(async () => {
    if (finDateError || finExporting) return;
    setFinExporting(true);
    try {
      const { fileName } = await reportsApi.exportFinancialCsv(financialFilter);
      toast.show('success', `Đã tải xuống tệp ${fileName}`);
    } catch (err) {
      toast.show('error', getErrorMessage(err));
    } finally {
      setFinExporting(false);
    }
  }, [finDateError, finExporting, financialFilter, toast]);

  const handleExportContributions = useCallback(async () => {
    if (contribDateError || contribExporting) return;
    setContribExporting(true);
    try {
      const { fileName } = await reportsApi.exportContributionCsv({
        ...contributionFilter,
        contributorId: selectedContributor?.id,
      });
      toast.show('success', `Đã tải xuống tệp ${fileName}`);
    } catch (err) {
      toast.show('error', getErrorMessage(err));
    } finally {
      setContribExporting(false);
    }
  }, [contribDateError, contribExporting, contributionFilter, selectedContributor, toast]);

  const handleCopyId = useCallback(
    async (value: string, label: string) => {
      try {
        await navigator.clipboard.writeText(value);
        toast.show('success', `Đã sao chép ${label}`);
      } catch {
        toast.show('error', 'Không thể sao chép tự động, vui lòng chép thủ công.');
      }
    },
    [toast],
  );

  const financialFunds = financialQuery.data?.funds ?? [];
  const contributorRows = contributionSummaryQuery.data?.contributors ?? [];

  return (
    <div className="rp-page">
      <header className="rp-header">
        <div className="rp-title-wrap">
          <h1 className="rp-title">
            <span className="rp-title-icon" aria-hidden="true">
              <BarChart3 size={20} />
            </span>
            <span>Báo cáo dòng họ</span>
          </h1>
          <p className="rp-subtitle">
            Đối chiếu thu chi theo từng quỹ, tổng hợp đóng góp đã xác nhận và theo dõi các báo cáo sắp mở.
          </p>
        </div>
        <div className="rp-header-actions">
          <Link to="/funds" className="rp-link-btn">
            <Wallet size={16} aria-hidden="true" />
            <span>Mở sổ quỹ</span>
          </Link>
        </div>
      </header>

      <Tabs
        idPrefix="reports"
        label="Nhóm báo cáo"
        tabs={REPORT_TABS}
        value={activeTab}
        onChange={handleTabChange}
      />

      {activeTab === 'financial' && (
        <div className="rp-panel" {...tabPanelProps('reports', 'financial')}>
          {!canViewFinancialReports ? (
            <section className="rp-card rp-empty">
              <span className="rp-empty-icon rp-empty-icon--neutral" aria-hidden="true">
                <Lock size={22} />
              </span>
              <h2 className="rp-empty-title">Báo cáo tài chính dành cho người quản lý quỹ</h2>
              <p className="rp-empty-desc">
                Chỉ Trưởng họ và Trưởng chi (đối với quỹ thuộc chi mình) mới có thể xem và xuất báo cáo tài chính chi tiết. Bạn vẫn có thể xem sổ quỹ công khai trong phạm vi của mình.
              </p>
              <div className="rp-empty-actions">
                <Link to="/funds" className="rp-link-btn rp-link-btn--primary">
                  Xem quỹ dòng họ
                </Link>
                <Link to="/" className="rp-link-btn">
                  Về bảng tin
                </Link>
              </div>
            </section>
          ) : (
            <>
              <section className="rp-card rp-filter-card" aria-label="Bộ lọc báo cáo tài chính">
                <div className="rp-filter-grid">
                  <div className="rp-field">
                    <label htmlFor="rp-fin-fund" className="rp-label">
                      Quỹ
                    </label>
                    <select
                      id="rp-fin-fund"
                      className="rp-control"
                      value={finFundId}
                      onChange={(e) => setFinFundId(e.target.value)}
                    >
                      <option value="">Tất cả quỹ quản lý</option>
                      {managedFunds.map((fund) => (
                        <option key={fund.id} value={fund.id}>
                          {fund.name} ({fund.scope === 'CLAN' ? 'Toàn họ' : (fund.branchName ?? 'Chi')})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="rp-field">
                    <label htmlFor="rp-fin-from" className="rp-label">
                      Từ ngày
                    </label>
                    <input
                      id="rp-fin-from"
                      type="date"
                      className="rp-control"
                      value={finFrom}
                      onChange={(e) => {
                        setFinFrom(e.target.value);
                        setFinPreset(null);
                      }}
                    />
                  </div>

                  <div className="rp-field">
                    <label htmlFor="rp-fin-to" className="rp-label">
                      Đến ngày
                    </label>
                    <input
                      id="rp-fin-to"
                      type="date"
                      className="rp-control"
                      value={finTo}
                      onChange={(e) => {
                        setFinTo(e.target.value);
                        setFinPreset(null);
                      }}
                    />
                  </div>

                  <div className="rp-filter-actions">
                    <Button
                      variant="secondary"
                      onClick={() => void financialQuery.refetch()}
                      disabled={Boolean(finDateError) || financialQuery.isFetching}
                      aria-label="Làm mới báo cáo tài chính"
                    >
                      <RefreshCw size={16} aria-hidden="true" />
                      <span>Làm mới</span>
                    </Button>
                    <Button
                      variant="primary"
                      onClick={() => void handleExportFinancial()}
                      disabled={Boolean(finDateError) || finExporting}
                    >
                      {finExporting ? (
                        <Spinner size="sm" />
                      ) : (
                        <Download size={16} aria-hidden="true" />
                      )}
                      <span>{finExporting ? 'Đang xuất…' : 'Xuất CSV'}</span>
                    </Button>
                  </div>
                </div>

                <div className="rp-filter-footer">
                  <div className="rp-presets" role="group" aria-label="Chọn nhanh kỳ báo cáo tài chính">
                    <span className="rp-preset-label">Chọn nhanh:</span>
                    {PERIOD_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className={`rp-chip${finPreset === preset.id ? ' is-active' : ''}`}
                        aria-pressed={finPreset === preset.id}
                        onClick={() => applyFinancialPreset(preset.id)}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                {finDateError && (
                  <div className="rp-alert rp-alert-error" role="alert">
                    <AlertTriangle size={18} aria-hidden="true" />
                    <span>{finDateError}</span>
                  </div>
                )}
              </section>

              {!finDateError && financialQuery.isLoading && (
                <div className="rp-card rp-loading-box" aria-live="polite">
                  <Spinner size="sm" />
                  <span>Đang tải báo cáo tài chính…</span>
                </div>
              )}

              {!finDateError && financialQuery.isError && (
                <div className="rp-card rp-alert rp-alert-error" role="alert">
                  <AlertTriangle size={18} aria-hidden="true" />
                  <div className="rp-alert-body">
                    <strong>Không thể tải báo cáo tài chính.</strong>{' '}
                    {getErrorMessage(financialQuery.error)}
                  </div>
                  <div className="rp-alert-action">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void financialQuery.refetch()}
                      disabled={financialQuery.isFetching}
                    >
                      Thử lại
                    </Button>
                  </div>
                </div>
              )}

              {!finDateError && financialQuery.data && (
                <>
                  {financialFunds.length === 0 ? (
                    <section className="rp-card rp-empty">
                      <span className="rp-empty-icon rp-empty-icon--neutral" aria-hidden="true">
                        <FileSpreadsheet size={22} />
                      </span>
                      <h2 className="rp-empty-title">Chưa có quỹ phù hợp trong phạm vi quản lý</h2>
                      <p className="rp-empty-desc">
                        Hãy tạo quỹ ở trang Quỹ dòng họ hoặc thay đổi bộ lọc quỹ để xem số liệu.
                      </p>
                    </section>
                  ) : (
                    <>
                      <FinancialBarChart funds={financialFunds} />

                      <section className="rp-card" aria-labelledby="rp-fin-table-title">
                        <div className="rp-section-head">
                          <div>
                            <h2 id="rp-fin-table-title" className="rp-card-title">
                              Bảng đối chiếu theo từng quỹ
                            </h2>
                            <p className="rp-card-subtitle">
                              Kỳ {formatIsoDateVi(financialQuery.data.from)} –{' '}
                              {formatIsoDateVi(financialQuery.data.to)} (tính cả hai đầu, giờ Việt Nam).
                            </p>
                          </div>
                        </div>

                        <div className="rp-alert rp-alert-info" style={{ marginBottom: 12 }}>
                          <Info size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                          <span>
                            Số liệu mỗi quỹ được báo cáo <strong>riêng biệt</strong>, không cộng gộp giữa các quỹ. Khi có bút toán đảo, phần đảo sẽ được tách rõ ngay dưới tổng thu hoặc tổng chi.
                          </span>
                        </div>

                        <div className="rp-table-wrap">
                          <table className="rp-table">
                            <thead>
                              <tr>
                                <th scope="col">Quỹ</th>
                                <th scope="col">Phạm vi</th>
                                <th scope="col" className="rp-num">Đầu kỳ</th>
                                <th scope="col" className="rp-num">Tổng thu</th>
                                <th scope="col" className="rp-num">Tổng chi</th>
                                <th scope="col" className="rp-num">Cuối kỳ</th>
                                <th scope="col" className="rp-num">Giao dịch</th>
                              </tr>
                            </thead>
                            <tbody>
                              {financialFunds.map((fund) => (
                                <tr key={fund.fundId}>
                                  <td>
                                    <strong>{fund.name}</strong>
                                    <span className="rp-cell-sub rp-fund-code">{fund.code}</span>
                                  </td>
                                  <td>
                                    <span
                                      className={`rp-scope-pill${fund.scope === 'CLAN' ? ' rp-scope-pill--clan' : ''}`}
                                    >
                                      {fund.scope === 'CLAN'
                                        ? 'Toàn họ'
                                        : (fund.branchName ?? 'Chi phái')}
                                    </span>
                                  </td>
                                  <td className="rp-num">{formatVnd(fund.openingBalance)}</td>
                                  <td className="rp-num rp-text-success">
                                    <strong>{formatVnd(fund.totalIncome)}</strong>
                                    {fund.incomeFromReversals > 0 && (
                                      <span className="rp-reversal-note">
                                        Gồm bút toán đảo: {formatVnd(fund.incomeFromReversals)}
                                      </span>
                                    )}
                                  </td>
                                  <td className="rp-num rp-text-danger">
                                    <strong>{formatVnd(fund.totalExpense)}</strong>
                                    {fund.expenseFromReversals > 0 && (
                                      <span className="rp-reversal-note">
                                        Gồm bút toán đảo: {formatVnd(fund.expenseFromReversals)}
                                      </span>
                                    )}
                                  </td>
                                  <td
                                    className={`rp-num${fund.closingBalance < 0 ? ' rp-text-danger' : ''}`}
                                  >
                                    <strong>{formatVnd(fund.closingBalance)}</strong>
                                  </td>
                                  <td className="rp-num">{fund.transactionCount}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        <p className="rp-meta-note">
                          Cập nhật lúc {formatGeneratedAt(financialQuery.data.generatedAt)} · Đơn vị tính: VND.
                        </p>
                      </section>
                    </>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}

      {activeTab === 'contributions' && (
        <div className="rp-panel" {...tabPanelProps('reports', 'contributions')}>
          {!canViewFinancialReports ? (
            <section className="rp-card rp-empty">
              <span className="rp-empty-icon rp-empty-icon--neutral" aria-hidden="true">
                <Lock size={22} />
              </span>
              <h2 className="rp-empty-title">Báo cáo đóng góp dành cho người quản lý quỹ</h2>
              <p className="rp-empty-desc">
                Chỉ Trưởng họ và Trưởng chi (trong phạm vi quỹ chi mình) mới được xem tổng hợp và xuất tệp đối chiếu đóng góp.
              </p>
              <div className="rp-empty-actions">
                <Link to="/funds?tab=contributions" className="rp-link-btn rp-link-btn--primary">
                  Xem đóng góp của tôi
                </Link>
              </div>
            </section>
          ) : (
            <>
              <section className="rp-card rp-filter-card" aria-label="Bộ lọc báo cáo đóng góp">
                <div className="rp-filter-grid rp-filter-grid--contrib">
                  <div className="rp-field">
                    <label htmlFor="rp-contrib-fund" className="rp-label">
                      Quỹ
                    </label>
                    <select
                      id="rp-contrib-fund"
                      className="rp-control"
                      value={contribFundId}
                      onChange={(e) => handleContribFundChange(e.target.value)}
                    >
                      <option value="">Tất cả quỹ quản lý</option>
                      {managedFunds.map((fund) => (
                        <option key={fund.id} value={fund.id}>
                          {fund.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="rp-field">
                    <label htmlFor="rp-contrib-campaign" className="rp-label">
                      Đợt huy động
                    </label>
                    <select
                      id="rp-contrib-campaign"
                      className="rp-control"
                      value={contribCampaignId}
                      onChange={(e) => {
                        setContribCampaignId(e.target.value);
                        setSelectedContributor(null);
                      }}
                    >
                      <option value="">Tất cả đợt huy động</option>
                      {managedCampaigns.map((campaign) => (
                        <option key={campaign.id} value={campaign.id}>
                          {campaign.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="rp-field">
                    <label htmlFor="rp-contrib-from" className="rp-label">
                      Từ ngày chuyển
                    </label>
                    <input
                      id="rp-contrib-from"
                      type="date"
                      className="rp-control"
                      value={contribFrom}
                      onChange={(e) => {
                        setContribFrom(e.target.value);
                        setContribPreset(null);
                        setSelectedContributor(null);
                      }}
                    />
                  </div>

                  <div className="rp-field">
                    <label htmlFor="rp-contrib-to" className="rp-label">
                      Đến ngày chuyển
                    </label>
                    <input
                      id="rp-contrib-to"
                      type="date"
                      className="rp-control"
                      value={contribTo}
                      onChange={(e) => {
                        setContribTo(e.target.value);
                        setContribPreset(null);
                        setSelectedContributor(null);
                      }}
                    />
                  </div>

                  <div className="rp-field">
                    <label htmlFor="rp-contrib-group" className="rp-label">
                      Nhóm theo
                    </label>
                    <select
                      id="rp-contrib-group"
                      className="rp-control"
                      value="person"
                      onChange={() => {}}
                    >
                      <option value="person">Cá nhân</option>
                      <option value="household" disabled>
                        Hộ gia đình — chưa hỗ trợ
                      </option>
                    </select>
                  </div>
                </div>

                <div className="rp-filter-footer">
                  <div className="rp-presets" role="group" aria-label="Chọn nhanh kỳ đóng góp">
                    <span className="rp-preset-label">Chọn nhanh:</span>
                    {PERIOD_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className={`rp-chip${contribPreset === preset.id ? ' is-active' : ''}`}
                        aria-pressed={contribPreset === preset.id}
                        onClick={() => applyContributionPreset(preset.id)}
                      >
                        {preset.label}
                      </button>
                    ))}
                    {(contribFrom || contribTo) && (
                      <button
                        type="button"
                        className="rp-chip"
                        onClick={handleClearContributionDates}
                      >
                        <X size={14} aria-hidden="true" />
                        <span>Tất cả thời gian</span>
                      </button>
                    )}
                  </div>

                  <div className="rp-filter-actions">
                    <Button
                      variant="secondary"
                      onClick={() => {
                        void contributionSummaryQuery.refetch();
                        void contributionItemsQuery.refetch();
                      }}
                      disabled={
                        Boolean(contribDateError) ||
                        contributionSummaryQuery.isFetching ||
                        contributionItemsQuery.isFetching
                      }
                    >
                      <RefreshCw size={16} aria-hidden="true" />
                      <span>Làm mới</span>
                    </Button>
                    <Button
                      variant="primary"
                      onClick={() => void handleExportContributions()}
                      disabled={Boolean(contribDateError) || contribExporting}
                    >
                      {contribExporting ? (
                        <Spinner size="sm" />
                      ) : (
                        <Download size={16} aria-hidden="true" />
                      )}
                      <span>
                        {contribExporting
                          ? 'Đang xuất…'
                          : selectedContributor
                            ? `Xuất CSV (${selectedContributor.name})`
                            : 'Xuất CSV'}
                      </span>
                    </Button>
                  </div>
                </div>

                {contribDateError && (
                  <div className="rp-alert rp-alert-error" role="alert">
                    <AlertTriangle size={18} aria-hidden="true" />
                    <span>{contribDateError}</span>
                  </div>
                )}
              </section>

              {!contribDateError && contributionSummaryQuery.isLoading && (
                <div className="rp-card rp-loading-box" aria-live="polite">
                  <Spinner size="sm" />
                  <span>Đang tải báo cáo đóng góp…</span>
                </div>
              )}

              {!contribDateError && contributionSummaryQuery.isError && (
                <div className="rp-card rp-alert rp-alert-error" role="alert">
                  <AlertTriangle size={18} aria-hidden="true" />
                  <div className="rp-alert-body">
                    <strong>Không thể tải báo cáo đóng góp.</strong>{' '}
                    {getErrorMessage(contributionSummaryQuery.error)}
                  </div>
                  <div className="rp-alert-action">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void contributionSummaryQuery.refetch()}
                      disabled={contributionSummaryQuery.isFetching}
                    >
                      Thử lại
                    </Button>
                  </div>
                </div>
              )}

              {!contribDateError && contributionSummaryQuery.data && (
                <>
                  <section className="rp-kpi-grid" aria-label="Tóm tắt đóng góp đã xác nhận">
                    <div className="rp-kpi-card">
                      <span className="rp-kpi-label">Tổng đóng góp đã xác nhận</span>
                      <span className="rp-kpi-value rp-kpi-value--brand">
                        {formatVnd(contributionSummaryQuery.data.totalAmount)}
                      </span>
                    </div>
                    <div className="rp-kpi-card">
                      <span className="rp-kpi-label">Số khoản đóng góp</span>
                      <span className="rp-kpi-value">
                        {contributionSummaryQuery.data.contributionCount}
                      </span>
                    </div>
                    <div className="rp-kpi-card">
                      <span className="rp-kpi-label">Số người đóng góp</span>
                      <span className="rp-kpi-value">{contributorRows.length}</span>
                    </div>
                  </section>

                  <section className="rp-card" aria-labelledby="rp-contrib-summary-title">
                    <div className="rp-section-head">
                      <div>
                        <h2 id="rp-contrib-summary-title" className="rp-card-title">
                          Tổng hợp theo cá nhân
                        </h2>
                        <p className="rp-card-subtitle">
                          Chỉ gồm các khoản đã xác nhận và chưa bị đảo. Danh sách xếp theo tên, không xếp hạng.
                        </p>
                      </div>
                    </div>

                    {contributorRows.length === 0 ? (
                      <div className="rp-empty" style={{ padding: '24px 12px' }}>
                        <p className="rp-empty-desc">
                          Chưa có khoản đóng góp nào khớp bộ lọc hiện tại.
                        </p>
                      </div>
                    ) : (
                      <div className="rp-table-wrap">
                        <table className="rp-table rp-table--compact">
                          <thead>
                            <tr>
                              <th scope="col">Người đóng góp</th>
                              <th scope="col" className="rp-num">Số khoản</th>
                              <th scope="col" className="rp-num">Tổng tiền</th>
                              <th scope="col" className="rp-num">Thao tác</th>
                            </tr>
                          </thead>
                          <tbody>
                            {contributorRows.map((row) => {
                              const isSelected = selectedContributor?.id === row.contributorId;
                              const isAnonymous = row.contributorName === 'Khuyết danh';
                              return (
                                <tr
                                  key={row.contributorId}
                                  className={isSelected ? 'is-selected' : undefined}
                                >
                                  <td>
                                    <strong>{row.contributorName}</strong>
                                    {isAnonymous ? (
                                      <span className="rp-cell-sub">
                                        <span className="rp-scope-pill rp-scope-pill--muted">
                                          Hồ sơ đã gỡ
                                        </span>
                                      </span>
                                    ) : (
                                      (row.branchName || row.generation !== null) && (
                                        <span className="rp-cell-sub">
                                          {[
                                            row.branchName,
                                            row.generation !== null
                                              ? `Đời ${row.generation}`
                                              : null,
                                          ]
                                            .filter(Boolean)
                                            .join(' · ')}
                                        </span>
                                      )
                                    )}
                                  </td>
                                  <td className="rp-num">{row.contributionCount}</td>
                                  <td className="rp-num rp-text-success">
                                    <strong>{formatVnd(row.totalAmount)}</strong>
                                  </td>
                                  <td className="rp-num">
                                    <Button
                                      variant={isSelected ? 'primary' : 'secondary'}
                                      size="sm"
                                      onClick={() =>
                                        setSelectedContributor(
                                          isSelected
                                            ? null
                                            : { id: row.contributorId, name: row.contributorName },
                                        )
                                      }
                                    >
                                      {isSelected ? 'Đang lọc' : 'Đối chiếu'}
                                    </Button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>

                  <section className="rp-card" aria-labelledby="rp-contrib-items-title">
                    <div className="rp-section-head">
                      <div>
                        <h2 id="rp-contrib-items-title" className="rp-card-title">
                          Chi tiết từng khoản để đối chiếu
                        </h2>
                        <p className="rp-card-subtitle">
                          Dùng mã đóng góp và mã giao dịch để đối chiếu trực tiếp với sổ quỹ.
                        </p>
                      </div>
                      {selectedContributor && (
                        <span className="rp-chip rp-chip-removable">
                          <span>Đang lọc: {selectedContributor.name}</span>
                          <button
                            type="button"
                            className="rp-chip-clear"
                            aria-label={`Bỏ lọc ${selectedContributor.name}`}
                            onClick={() => setSelectedContributor(null)}
                          >
                            <X size={14} aria-hidden="true" />
                          </button>
                        </span>
                      )}
                    </div>

                    {contributionItemsQuery.isLoading ? (
                      <div className="rp-loading-box" aria-live="polite">
                        <Spinner size="sm" />
                        <span>Đang tải danh sách khoản đóng góp…</span>
                      </div>
                    ) : contributionItemsQuery.isError ? (
                      <div className="rp-alert rp-alert-error" role="alert">
                        <AlertTriangle size={18} aria-hidden="true" />
                        <span className="rp-alert-body">
                          {getErrorMessage(contributionItemsQuery.error)}
                        </span>
                        <div className="rp-alert-action">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void contributionItemsQuery.refetch()}
                            disabled={contributionItemsQuery.isFetching}
                          >
                            Thử lại
                          </Button>
                        </div>
                      </div>
                    ) : contributionItems.length === 0 ? (
                      <div className="rp-empty" style={{ padding: '24px 12px' }}>
                        <p className="rp-empty-desc">
                          Không có khoản đóng góp chi tiết nào khớp bộ lọc hiện tại.
                        </p>
                      </div>
                    ) : (
                      <>
                        <div className="rp-table-wrap">
                          <table className="rp-table">
                            <thead>
                              <tr>
                                <th scope="col">Ngày chuyển</th>
                                <th scope="col">Người đóng góp</th>
                                <th scope="col">Quỹ / Đợt huy động</th>
                                <th scope="col" className="rp-num">Số tiền</th>
                                <th scope="col">Mã đóng góp</th>
                                <th scope="col">Mã giao dịch</th>
                              </tr>
                            </thead>
                            <tbody>
                              {contributionItems.map((item) => (
                                <tr key={item.contributionId}>
                                  <td style={{ whiteSpace: 'nowrap' }}>
                                    {formatIsoDateVi(item.transferredDate)}
                                  </td>
                                  <td>
                                    <strong>{item.contributorName}</strong>
                                  </td>
                                  <td>
                                    <span>{item.fundName}</span>
                                    <span className="rp-cell-sub">{item.campaignName}</span>
                                  </td>
                                  <td className="rp-num rp-text-success">
                                    <strong>{formatVnd(item.amount)}</strong>
                                  </td>
                                  <td>
                                    <span className="rp-id-cell" title={item.contributionId}>
                                      {shortenId(item.contributionId)}
                                      <button
                                        type="button"
                                        className="rp-copy-btn"
                                        aria-label={`Sao chép mã đóng góp ${item.contributionId}`}
                                        onClick={() =>
                                          void handleCopyId(item.contributionId, 'mã đóng góp')
                                        }
                                      >
                                        <Copy size={13} aria-hidden="true" />
                                      </button>
                                    </span>
                                  </td>
                                  <td>
                                    <span className="rp-id-cell" title={item.transactionId}>
                                      {shortenId(item.transactionId)}
                                      <button
                                        type="button"
                                        className="rp-copy-btn"
                                        aria-label={`Sao chép mã giao dịch ${item.transactionId}`}
                                        onClick={() =>
                                          void handleCopyId(item.transactionId, 'mã giao dịch')
                                        }
                                      >
                                        <Copy size={13} aria-hidden="true" />
                                      </button>
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        {contributionItemsQuery.hasNextPage && (
                          <div className="rp-load-more">
                            <Button
                              variant="secondary"
                              onClick={() => void contributionItemsQuery.fetchNextPage()}
                              disabled={contributionItemsQuery.isFetchingNextPage}
                            >
                              {contributionItemsQuery.isFetchingNextPage ? (
                                <Spinner size="sm" />
                              ) : null}
                              <span>
                                {contributionItemsQuery.isFetchingNextPage
                                  ? 'Đang tải…'
                                  : 'Tải thêm khoản đóng góp'}
                              </span>
                            </Button>
                          </div>
                        )}
                      </>
                    )}

                    <p className="rp-meta-note">
                      Cập nhật lúc {formatGeneratedAt(contributionSummaryQuery.data.generatedAt)} · Đơn vị tính: VND.
                    </p>
                  </section>
                </>
              )}
            </>
          )}
        </div>
      )}

      {activeTab === 'demographics' && (
        <div className="rp-panel" {...tabPanelProps('reports', 'demographics')}>
          <section className="rp-card rp-empty">
            <span className="rp-empty-icon" aria-hidden="true">
              <Users size={24} />
            </span>
            <h2 className="rp-empty-title">Báo cáo nhân khẩu và biến động sắp có</h2>
            <p className="rp-empty-desc">
              Tính năng thống kê nhân khẩu đang được hoàn thiện. Khi ra mắt, mục này sẽ tổng hợp số hồ sơ chính thức tách biệt khỏi tài khoản, không tính các đề nghị đang chờ duyệt.
            </p>
            <ul className="rp-pending-list" aria-label="Các chỉ số dự kiến">
              <li className="rp-pending-tag">Phân bố theo thế hệ</li>
              <li className="rp-pending-tag">Phân bố theo chi phái</li>
              <li className="rp-pending-tag">Biến động sinh / kết hôn theo năm</li>
              <li className="rp-pending-tag">Thành viên còn sống / đã mất</li>
            </ul>
            <div className="rp-empty-actions">
              <Link to="/profiles" className="rp-link-btn rp-link-btn--primary">
                Xem danh sách thành viên
              </Link>
              <Link to="/tree" className="rp-link-btn">
                Mở cây gia phả
              </Link>
            </div>
          </section>
        </div>
      )}

      {activeTab === 'engagement' && (
        <div className="rp-panel" {...tabPanelProps('reports', 'engagement')}>
          <section className="rp-card rp-empty">
            <span className="rp-empty-icon" aria-hidden="true">
              <Activity size={24} />
            </span>
            <h2 className="rp-empty-title">Thống kê tương tác cộng đồng sắp có</h2>
            <p className="rp-empty-desc">
              Tính năng thống kê bài viết, bình luận và cảm xúc theo tháng đang được hoàn thiện. Khi ra mắt, trang sẽ hiển thị biểu đồ xu hướng theo đúng phạm vi quyền xem.
            </p>
            <ul className="rp-pending-list" aria-label="Các chỉ số dự kiến">
              <li className="rp-pending-tag">Bài viết mới theo tháng</li>
              <li className="rp-pending-tag">Lượt bình luận &amp; trả lời</li>
              <li className="rp-pending-tag">Lượt thả cảm xúc</li>
              <li className="rp-pending-tag">Lọc theo phạm vi toàn họ / chi</li>
            </ul>
            <div className="rp-empty-actions">
              <Link to="/" className="rp-link-btn rp-link-btn--primary">
                Mở bảng tin
              </Link>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
