import { useQueries, useQuery } from '@tanstack/react-query';
import { CloudOff, HandCoins, ReceiptText, RefreshCw } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  FUND_LEDGER_QUERY_KEYS,
  fundLedgerApi,
} from '../../lib/fund-ledger-api';
import {
  formatIsoDateVi,
  FUND_QUERY_KEYS,
  fundsApi,
  getTodayVietnamDateKey,
  type CampaignView,
  type FundView,
} from '../../lib/funds-api';
import { useLanguage, useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { FeedEmptyState } from '../feed/FeedStates';
import { Avatar, Button, HelpTip } from '../ui';
import { CampaignCard } from './CampaignCard';
import { formatFundError, formatMoney, formatMoneyShort } from './fund-format';
import { LedgerPanel } from './LedgerPanel';
import { MonthlyBars, type MonthlyBarItem } from './MonthlyBars';
import './funds.css';

const BAR_STALE_TIME_MS = 5 * 60_000;

function buildLastSixMonths(todayKey: string): Array<{ key: string; monthNum: number; year: number }> {
  const [yStr, mStr] = todayKey.split('-');
  const endYear = Number(yStr);
  const endMonth = Number(mStr);
  const list: Array<{ key: string; monthNum: number; year: number }> = [];
  for (let offset = 5; offset >= 0; offset -= 1) {
    const total = endYear * 12 + (endMonth - 1) - offset;
    const year = Math.floor(total / 12);
    const monthNum = (total % 12) + 1;
    list.push({
      key: `${year}-${String(monthNum).padStart(2, '0')}`,
      monthNum,
      year,
    });
  }
  return list;
}

export interface FundOverviewProps {
  funds: FundView[];
  isLoadingFunds: boolean;
  isErrorFunds: boolean;
  fundsError: unknown;
  onRetryFunds: () => void;
  selectedFundId: string;
  onSelectFundId: (fundId: string) => void;
  allCampaigns: CampaignView[];
  canCreateFund: boolean;
  onCreateFund: () => void;
  onOpenContribution: (campaignId?: string) => void;
  onOpenHonors: (campaignId?: string) => void;
  onOpenTransaction: (transactionId: string) => void;
}

export function FundOverview({
  funds,
  isLoadingFunds,
  isErrorFunds,
  fundsError,
  onRetryFunds,
  selectedFundId,
  onSelectFundId,
  allCampaigns,
  canCreateFund,
  onCreateFund,
  onOpenContribution,
  onOpenHonors,
  onOpenTransaction,
}: FundOverviewProps) {
  const t = useT();
  const language = useLanguage();
  const todayKey = getTodayVietnamDateKey();
  const currentYear = todayKey.slice(0, 4);
  const yearFrom = `${currentYear}-01-01`;
  const yearTo = `${currentYear}-12-31`;

  const activeFund = useMemo(() => {
    if (funds.length === 0) return null;
    return (
      funds.find((f) => f.id === selectedFundId) ??
      funds.find((f) => f.scope === 'CLAN') ??
      funds[0]
    );
  }, [funds, selectedFundId]);

  const hasAcceptingCampaign = useMemo(
    () => allCampaigns.some((c) => c.status === 'OPEN' || c.status === 'ENDED'),
    [allCampaigns],
  );

  const yearSummaryQuery = useQuery({
    queryKey: FUND_LEDGER_QUERY_KEYS.periodSummary(activeFund?.id ?? '', {
      from: yearFrom,
      to: yearTo,
    }),
    enabled: Boolean(activeFund),
    queryFn: ({ signal }) =>
      fundLedgerApi.getFundSummary(activeFund!.id, { from: yearFrom, to: yearTo }, signal),
  });

  const lastSixMonths = useMemo(() => buildLastSixMonths(todayKey), [todayKey]);

  const monthlyQueries = useQueries({
    queries: lastSixMonths.map((m) => ({
      queryKey: FUND_LEDGER_QUERY_KEYS.periodSummary(activeFund?.id ?? '', { month: m.key }),
      enabled: Boolean(activeFund),
      staleTime: BAR_STALE_TIME_MS,
      queryFn: ({ signal }: { signal?: AbortSignal }) =>
        fundLedgerApi.getFundSummary(activeFund!.id, { month: m.key }, signal),
    })),
  });

  const monthlyLoading = Boolean(activeFund) && monthlyQueries.some((q) => q.isLoading);
  const monthlyError = Boolean(activeFund) && monthlyQueries.some((q) => q.isError);
  const monthlyItems = useMemo<MonthlyBarItem[]>(
    () =>
      lastSixMonths.map((m, idx) => {
        const data = monthlyQueries[idx]?.data;
        return {
          key: m.key,
          label: String(m.monthNum),
          fullLabel: t('Tháng {month}/{year}', { month: m.monthNum, year: m.year }),
          income: data?.totalIncome ?? 0,
          expense: data?.totalExpense ?? 0,
        };
      }),
    [lastSixMonths, monthlyQueries, t],
  );

  const fundCampaigns = useMemo(
    () => (activeFund ? allCampaigns.filter((c) => c.fundId === activeFund.id) : []),
    [allCampaigns, activeFund],
  );
  const openFundCampaigns = useMemo(
    () => fundCampaigns.filter((c) => c.status === 'OPEN'),
    [fundCampaigns],
  );
  const visibleCampaigns = openFundCampaigns.slice(0, 2);
  const honorCampaign = openFundCampaigns[0] ?? fundCampaigns[0] ?? null;

  const honorsQuery = useQuery({
    queryKey: [...FUND_QUERY_KEYS.honors(honorCampaign?.id ?? ''), 'preview-5'] as const,
    enabled: Boolean(honorCampaign),
    queryFn: () => fundsApi.listHonors({ campaignId: honorCampaign!.id, limit: 5 }),
  });
  const honorItems = honorsQuery.data?.items ?? [];

  function handleRetryMonthly() {
    for (const q of monthlyQueries) {
      if (q.isError) void q.refetch();
    }
  }

  return (
    <div className="fd-page">
      <header className="fd-page-head">
        <div className="fd-head-top">
          <h1 className="fd-title">{t('Quỹ họ')}</h1>
          <Link
            to="/funds?tab=contributions&scope=mine"
            className="fd-mobile-mine-btn"
            aria-label={t('Đóng góp của tôi')}
            title={t('Đóng góp của tôi')}
          >
            <ReceiptText size={22} aria-hidden="true" />
          </Link>
        </div>

        <div
          className={`fd-head-bar${funds.length <= 1 ? ' fd-head-bar--actions-only' : ''}`}
        >
          {funds.length > 1 && (
            <div className="fd-pills-wrap">
              <div className="fd-pills" role="group" aria-label={t('Chọn quỹ')}>
                {funds.map((fund) => {
                  const selected = activeFund?.id === fund.id;
                  return (
                    <button
                      key={fund.id}
                      type="button"
                      className={`fd-pill${selected ? ' is-active' : ''}`}
                      aria-pressed={selected}
                      onClick={() => onSelectFundId(fund.id)}
                    >
                      {fund.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="fd-head-actions">
            <Link
              to="/funds?tab=contributions&scope=mine"
              className="ui-btn ui-btn--secondary ui-btn--md fd-overview-desktop-mine"
            >
              <ReceiptText size={16} aria-hidden="true" />
              <span>{t('Đóng góp của tôi')}</span>
            </Link>
            {hasAcceptingCampaign && (
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => onOpenContribution(openFundCampaigns[0]?.id)}
              >
                <HandCoins size={16} aria-hidden="true" />
                <span>{t('Khai báo đóng góp')}</span>
              </Button>
            )}
          </div>
        </div>
      </header>

      {isLoadingFunds ? (
        <div className="fd-2col" aria-busy="true">
          <span className="visually-hidden">{t('Đang tải thông tin quỹ')}</span>
          <div className="fd-col-main">
            <div className="fd-hero" data-surface="chrome" aria-hidden="true">
              <div className="fd-hero-primary">
                <span className="fd-skel-bar fd-skel-bar--on-chrome fd-skel-bar--sm" />
                <span className="fd-skel-bar fd-skel-bar--on-chrome fd-skel-bar--hero" />
                <span className="fd-skel-bar fd-skel-bar--on-chrome fd-skel-bar--sm" />
              </div>
            </div>
            <div className="fd-card" aria-hidden="true">
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="fd-skel-row">
                  <span className="fd-skel-bar fd-skel-bar--sm" />
                  <span className="fd-skel-bar fd-skel-bar--md" />
                  <span className="fd-skel-bar fd-skel-bar--sm" />
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : isErrorFunds ? (
        <div className="fd-card fd-err-box" role="alert">
          <span className="fd-err-icon" aria-hidden="true">
            <CloudOff size={32} />
          </span>
          <h2 className="fd-err-title">{t('Chưa tải được')}</h2>
          <p className="fd-err-desc">{translateServerMessage(t, formatFundError(fundsError))}</p>
          <Button type="button" variant="primary" onClick={onRetryFunds}>
            <RefreshCw size={16} aria-hidden="true" />
            <span>{t('Thử lại')}</span>
          </Button>
        </div>
      ) : !activeFund ? (
        <FeedEmptyState
          title={t('Chưa có quỹ nào')}
          actionLabel={canCreateFund ? t('Tạo quỹ') : undefined}
          onAction={canCreateFund ? onCreateFund : undefined}
        />
      ) : (
        <div className="fd-2col">
          <div className="fd-col-main">
            <section
              className="fd-hero"
              data-surface="chrome"
              aria-label={t('Số dư {name}', { name: activeFund.name })}
            >
              {yearSummaryQuery.isLoading ? (
                <div className="fd-hero-primary" aria-busy="true">
                  <span className="visually-hidden">{t('Đang tải số dư quỹ')}</span>
                  <span className="fd-skel-bar fd-skel-bar--on-chrome fd-skel-bar--sm" />
                  <span className="fd-skel-bar fd-skel-bar--on-chrome fd-skel-bar--hero" />
                  <span className="fd-skel-bar fd-skel-bar--on-chrome fd-skel-bar--sm" />
                </div>
              ) : yearSummaryQuery.isError || !yearSummaryQuery.data ? (
                <div className="fd-hero-error" role="alert">
                  <div className="fd-hero-error-copy">
                    <span className="fd-hero-label">{t('Số dư hiện tại')}</span>
                    <span className="fd-hero-error-title">{t('Chưa tải được')}</span>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void yearSummaryQuery.refetch()}
                  >
                    <RefreshCw size={15} aria-hidden="true" />
                    <span>{t('Thử lại')}</span>
                  </Button>
                </div>
              ) : (
                <>
                  <div className="fd-hero-primary">
                    <div className="fd-hero-label-row">
                      <span className="fd-hero-label">{t('Số dư hiện tại')}</span>
                      {activeFund.purpose && (
                        <HelpTip label={t('Mục đích quỹ')}>
                          <p>{activeFund.purpose}</p>
                        </HelpTip>
                      )}
                    </div>
                    <strong className="fd-hero-balance fd-money">
                      {formatMoney(yearSummaryQuery.data.currentBalance, language)}
                    </strong>
                    <span className="fd-hero-sub fd-money">
                      {t('Đầu năm có {amount}', {
                        amount: formatMoney(yearSummaryQuery.data.openingBalance, language),
                      })}
                    </span>
                  </div>

                  <div className="fd-hero-stats">
                    <div className="fd-hero-stat">
                      <span className="fd-hero-label">{t('Thu trong năm')}</span>
                      <strong className="fd-hero-stat-value fd-money">
                        {formatMoney(yearSummaryQuery.data.totalIncome, language)}
                      </strong>
                    </div>
                    <div className="fd-hero-stat">
                      <span className="fd-hero-label">{t('Chi trong năm')}</span>
                      <strong className="fd-hero-stat-value fd-hero-stat-value--expense fd-money">
                        {formatMoney(yearSummaryQuery.data.totalExpense, language)}
                      </strong>
                    </div>
                  </div>

                  <div className="fd-hero-mobile-stats">
                    <span className="fd-hero-mobile-income fd-money">
                      {t('Thu {amount}', {
                        amount: formatMoneyShort(yearSummaryQuery.data.totalIncome, language),
                      })}
                    </span>
                    <span className="fd-hero-mobile-expense fd-money">
                      {t('Chi {amount}', {
                        amount: formatMoneyShort(yearSummaryQuery.data.totalExpense, language),
                      })}
                    </span>
                  </div>
                </>
              )}
            </section>

            <LedgerPanel
              fund={activeFund}
              canManage={false}
              compact
              onOpenTransaction={(txId) => onOpenTransaction(txId)}
            />
          </div>

          <aside className="fd-col-aside" aria-label={t('Thông tin quỹ')}>
            {visibleCampaigns.map((campaign) => (
              <CampaignCard
                key={campaign.id}
                campaign={campaign}
                variant="compact"
                onContribute={onOpenContribution}
              />
            ))}

            {fundCampaigns.length > 0 && (
              <Link
                to={`/funds?tab=campaigns&fundId=${encodeURIComponent(activeFund.id)}`}
                className="fd-camp-all-link"
              >
                {t('Xem tất cả đợt')}
              </Link>
            )}

            <section className="fd-card fd-card--aside">
              <MonthlyBars
                title={t('Thu và chi 6 tháng gần đây')}
                months={monthlyItems}
                isLoading={monthlyLoading}
                isError={monthlyError}
                onRetry={handleRetryMonthly}
              />
            </section>

            {honorCampaign && honorItems.length > 0 && (
              <section className="fd-card fd-card--aside" aria-label={t('Bảng vinh danh')}>
                <div className="fd-card-head">
                  <h2 className="fd-card-title fd-card-title--aside">{t('Bảng vinh danh')}</h2>
                </div>
                <ul className="fd-honors-list">
                  {honorItems.map((item) => (
                    <li key={item.contributionId} className="fd-honors-item">
                      <Avatar name={item.contributorName} size="sm" decorative />
                      <div className="fd-honors-body">
                        <span className="fd-honors-name">{item.contributorName}</span>
                        <span className="fd-honors-date">
                          {formatIsoDateVi(item.transferredDate)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="fd-honors-more">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    fullWidth
                    onClick={() => onOpenHonors(honorCampaign.id)}
                  >
                    {t('Xem tất cả')}
                  </Button>
                </div>
              </section>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
