import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Download, Lock } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { formatFundError } from '../components/funds/fund-format';
import {
  ContributionReport,
  type SelectedContributor,
} from '../components/reports/ContributionReport';
import { DemographicReport } from '../components/reports/DemographicReport';
import { EngagementReport } from '../components/reports/EngagementReport';
import { FinancialReport } from '../components/reports/FinancialReport';
import {
  ReportDateErrorBanner,
  ReportFilters,
} from '../components/reports/ReportFilters';
import { Button, Tabs, tabPanelProps, useToast, type TabItem } from '../components/ui';
import { FUND_QUERY_KEYS, fundsApi } from '../lib/funds-api';
import { useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';
import { getManagedBranchIds, isClanHead, useMe } from '../lib/me';
import {
  getReportPeriodRange,
  REPORT_QUERY_KEYS,
  reportsApi,
  validateReportDateRange,
  type ReportPeriodPreset,
} from '../lib/reports-api';
import '../components/reports/reports.css';

type ReportsTab = 'financial' | 'contributions' | 'demographics' | 'engagement';

const ITEMS_PAGE_LIMIT = 20;

export function ReportsPage() {
  const { user } = useMe();
  const t = useT();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const clanHead = isClanHead(user);
  const managedBranchIds = useMemo(() => getManagedBranchIds(user), [user]);
  const canViewReports = clanHead || managedBranchIds.length > 0;

  const rawTab = searchParams.get('tab');
  const activeTab: ReportsTab =
    rawTab === 'contributions'
      ? 'contributions'
      : rawTab === 'demographics'
        ? 'demographics'
        : rawTab === 'engagement'
          ? 'engagement'
          : 'financial';

  useEffect(() => {
    if (
      rawTab &&
      rawTab !== 'financial' &&
      rawTab !== 'contributions' &&
      rawTab !== 'demographics' &&
      rawTab !== 'engagement'
    ) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('tab', 'financial');
          return next;
        },
        { replace: true },
      );
    }
  }, [rawTab, setSearchParams]);

  const initialYearRange = useMemo(() => getReportPeriodRange('this_year'), []);

  const fundIdParam = searchParams.get('fundId') ?? '';
  const fromParam = searchParams.get('from');
  const toParam = searchParams.get('to');

  // Cho phép người dùng xóa trống ô ngày ở tab Tài chính để thấy lỗi validateReportDateRange
  const [finClearedFrom, setFinClearedFrom] = useState(false);
  const [finClearedTo, setFinClearedTo] = useState(false);

  const activeFrom =
    activeTab === 'financial'
      ? fromParam !== null
        ? fromParam
        : finClearedFrom
          ? ''
          : initialYearRange.from
      : (fromParam ?? '');

  const activeTo =
    activeTab === 'financial'
      ? toParam !== null
        ? toParam
        : finClearedTo
          ? ''
          : initialYearRange.to
      : (toParam ?? '');

  const [campaignId, setCampaignId] = useState('');
  const [selectedContributor, setSelectedContributor] = useState<SelectedContributor | null>(null);
  const [exporting, setExporting] = useState(false);

  const updateUrlParams = useCallback(
    (mutator: (next: URLSearchParams) => void) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          mutator(next);
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const handleTabChange = useCallback(
    (nextTab: ReportsTab) => {
      setFinClearedFrom(false);
      setFinClearedTo(false);
      setSelectedContributor(null);
      updateUrlParams((next) => {
        next.set('tab', nextTab);
      });
    },
    [updateUrlParams],
  );

  const handleFundChange = useCallback(
    (nextFundId: string) => {
      setCampaignId('');
      setSelectedContributor(null);
      updateUrlParams((next) => {
        if (nextFundId) next.set('fundId', nextFundId);
        else next.delete('fundId');
      });
    },
    [updateUrlParams],
  );

  const handleCampaignChange = useCallback((nextCampaignId: string) => {
    setCampaignId(nextCampaignId);
    setSelectedContributor(null);
  }, []);

  const handleApplyPreset = useCallback(
    (preset: ReportPeriodPreset) => {
      const range = getReportPeriodRange(preset);
      setFinClearedFrom(false);
      setFinClearedTo(false);
      setSelectedContributor(null);
      updateUrlParams((next) => {
        next.set('from', range.from);
        next.set('to', range.to);
      });
    },
    [updateUrlParams],
  );

  const handleClearPeriod = useCallback(() => {
    setFinClearedFrom(false);
    setFinClearedTo(false);
    setSelectedContributor(null);
    updateUrlParams((next) => {
      next.delete('from');
      next.delete('to');
    });
  }, [updateUrlParams]);

  const handleChangeFrom = useCallback(
    (value: string) => {
      setFinClearedFrom(value === '');
      setSelectedContributor(null);
      updateUrlParams((next) => {
        if (value) {
          next.set('from', value);
        } else {
          next.delete('from');
        }
        if (activeTab === 'financial' && !next.has('to') && !finClearedTo) {
          next.set('to', initialYearRange.to);
        }
      });
    },
    [activeTab, finClearedTo, initialYearRange.to, updateUrlParams],
  );

  const handleChangeTo = useCallback(
    (value: string) => {
      setFinClearedTo(value === '');
      setSelectedContributor(null);
      updateUrlParams((next) => {
        if (value) {
          next.set('to', value);
        } else {
          next.delete('to');
        }
        if (activeTab === 'financial' && !next.has('from') && !finClearedFrom) {
          next.set('from', initialYearRange.from);
        }
      });
    },
    [activeTab, finClearedFrom, initialYearRange.from, updateUrlParams],
  );

  const fundsQuery = useQuery({
    queryKey: [...FUND_QUERY_KEYS.all, 'reports-filter', 'funds'],
    queryFn: () => fundsApi.listFunds({ limit: 100 }),
    enabled: canViewReports,
  });

  const managedFunds = useMemo(
    () => (fundsQuery.data?.items ?? []).filter((f) => f.canManage),
    [fundsQuery.data?.items],
  );

  const campaignsQuery = useQuery({
    queryKey: [...FUND_QUERY_KEYS.all, 'reports-filter', 'campaigns', fundIdParam],
    queryFn: () =>
      fundsApi.listCampaigns({
        fundId: fundIdParam || undefined,
        limit: 100,
      }),
    enabled: canViewReports && activeTab === 'contributions',
  });

  const managedCampaigns = useMemo(
    () => (campaignsQuery.data?.items ?? []).filter((c) => c.canManage),
    [campaignsQuery.data?.items],
  );

  const dateError =
    activeTab === 'engagement'
      ? null
      : validateReportDateRange(activeFrom, activeTo, {
          required: activeTab === 'financial',
        });

  const financialFilter = useMemo(
    () => ({
      from: activeFrom.trim(),
      to: activeTo.trim(),
      fundId: fundIdParam || undefined,
    }),
    [activeFrom, activeTo, fundIdParam],
  );

  const financialQuery = useQuery({
    queryKey: REPORT_QUERY_KEYS.financial(financialFilter),
    queryFn: ({ signal }) => reportsApi.getFinancialReport(financialFilter, signal),
    enabled: canViewReports && activeTab === 'financial' && !dateError,
  });

  const contributionFilter = useMemo(
    () => ({
      groupBy: 'person' as const,
      fundId: fundIdParam || undefined,
      campaignId: campaignId || undefined,
      from: activeFrom.trim() || undefined,
      to: activeTo.trim() || undefined,
    }),
    [fundIdParam, campaignId, activeFrom, activeTo],
  );

  const contributionSummaryQuery = useQuery({
    queryKey: REPORT_QUERY_KEYS.contributions(contributionFilter),
    queryFn: ({ signal }) => reportsApi.getContributionReport(contributionFilter, signal),
    enabled: canViewReports && activeTab === 'contributions' && !dateError,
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
    enabled: canViewReports && activeTab === 'contributions' && !dateError,
  });

  const contributionItems = useMemo(
    () => contributionItemsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [contributionItemsQuery.data?.pages],
  );

  const handleExport = useCallback(async () => {
    if (dateError || exporting) return;
    setExporting(true);
    try {
      const { fileName } =
        activeTab === 'financial'
          ? await reportsApi.exportFinancialCsv(financialFilter)
          : await reportsApi.exportContributionCsv({
              ...contributionFilter,
              contributorId: selectedContributor?.id,
            });
      toast.show('success', t('Đã tải xuống tệp {fileName}', { fileName }));
    } catch (err) {
      toast.show('error', translateServerMessage(t, formatFundError(err)));
    } finally {
      setExporting(false);
    }
  }, [
    activeTab,
    contributionFilter,
    dateError,
    exporting,
    financialFilter,
    selectedContributor,
    t,
    toast,
  ]);

  const handleCopyId = useCallback(
    async (value: string, label: string) => {
      try {
        await navigator.clipboard.writeText(value);
        toast.show('success', t('Đã sao chép {label}', { label }));
      } catch {
        toast.show('error', t('Không thể sao chép tự động, vui lòng chép thủ công.'));
      }
    },
    [t, toast],
  );

  const tabs: TabItem<ReportsTab>[] = useMemo(
    () => [
      { id: 'financial', label: t('Tài chính') },
      { id: 'contributions', label: t('Đóng góp') },
      { id: 'demographics', label: t('Nhân khẩu') },
      { id: 'engagement', label: t('Tương tác') },
    ],
    [t],
  );

  const exportLabel =
    activeTab === 'contributions' && selectedContributor
      ? t('Xuất tệp ({name})', { name: selectedContributor.name })
      : t('Xuất tệp');

  return (
    <div className="page-container">
      <div className="rpt-page">
        <header className="rpt-head">
          <div className="rpt-head-top">
            <h1 className="rpt-title">{t('Báo cáo')}</h1>
            {canViewReports && activeTab !== 'engagement' && activeTab !== 'demographics' && (
              <Button
                type="button"
                variant="primary"
                size="md"
                className="rpt-mobile-export-btn"
                disabled={Boolean(dateError) || exporting}
                isLoading={exporting}
                aria-label={exportLabel}
                onClick={() => void handleExport()}
              >
                {!exporting && <Download size={18} aria-hidden="true" />}
              </Button>
            )}
          </div>
        </header>

        {!canViewReports ? (
          <section className="rpt-card rpt-guard">
            <span className="rpt-guard-icon" aria-hidden="true">
              <Lock size={28} />
            </span>
            <h2 className="rpt-guard-title">
              {t('Phần này dành cho Trưởng họ và Trưởng chi')}
            </h2>
            <Link to="/funds" className="ui-btn ui-btn--primary ui-btn--md">
              {t('Xem Quỹ họ')}
            </Link>
          </section>
        ) : (
          <>
            <div className="rpt-bar">
              <div className="rpt-tabs-wrap">
                <Tabs<ReportsTab>
                  idPrefix="reports"
                  label={t('Nhóm báo cáo')}
                  tabs={tabs}
                  value={activeTab}
                  onChange={handleTabChange}
                />
              </div>

              {activeTab !== 'engagement' && activeTab !== 'demographics' && (
                <ReportFilters
                  funds={managedFunds}
                  selectedFundId={fundIdParam}
                  onChangeFundId={handleFundChange}
                  showCampaignFilter={activeTab === 'contributions'}
                  campaigns={managedCampaigns}
                  selectedCampaignId={campaignId}
                  onChangeCampaignId={handleCampaignChange}
                  from={activeFrom}
                  to={activeTo}
                  allowAllTime={activeTab === 'contributions'}
                  dateError={dateError}
                  onApplyPreset={handleApplyPreset}
                  onClearPeriod={handleClearPeriod}
                  onChangeFrom={handleChangeFrom}
                  onChangeTo={handleChangeTo}
                  exporting={exporting}
                  exportLabel={exportLabel}
                  onExport={() => void handleExport()}
                />
              )}
            </div>

            {activeTab !== 'engagement' && activeTab !== 'demographics' && (
              <ReportDateErrorBanner error={dateError} />
            )}

            {activeTab === 'financial' && !dateError && (
              <div {...tabPanelProps('reports', 'financial')}>
                <FinancialReport
                  report={financialQuery.data}
                  isLoading={financialQuery.isLoading}
                  isError={financialQuery.isError}
                  error={financialQuery.error}
                  onRetry={() => void financialQuery.refetch()}
                  onSelectFund={handleFundChange}
                />
              </div>
            )}

            {activeTab === 'contributions' && !dateError && (
              <div {...tabPanelProps('reports', 'contributions')}>
                <ContributionReport
                  summary={contributionSummaryQuery.data}
                  isLoadingSummary={contributionSummaryQuery.isLoading}
                  isErrorSummary={contributionSummaryQuery.isError}
                  summaryError={contributionSummaryQuery.error}
                  onRetrySummary={() => void contributionSummaryQuery.refetch()}
                  items={contributionItems}
                  isLoadingItems={contributionItemsQuery.isLoading}
                  isErrorItems={contributionItemsQuery.isError}
                  itemsError={contributionItemsQuery.error}
                  hasNextPage={Boolean(contributionItemsQuery.hasNextPage)}
                  isFetchingNextPage={contributionItemsQuery.isFetchingNextPage}
                  onFetchNextPage={() => void contributionItemsQuery.fetchNextPage()}
                  onRetryItems={() => void contributionItemsQuery.refetch()}
                  selectedContributor={selectedContributor}
                  onSelectContributor={setSelectedContributor}
                  onCopyId={(val, label) => void handleCopyId(val, label)}
                />
              </div>
            )}

            {activeTab === 'demographics' && (
              <div {...tabPanelProps('reports', 'demographics')}>
                <DemographicReport clanHead={clanHead} managedBranchIds={managedBranchIds} />
              </div>
            )}

            {activeTab === 'engagement' && (
              <div {...tabPanelProps('reports', 'engagement')}>
                <EngagementReport clanHead={clanHead} managedBranchIds={managedBranchIds} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
