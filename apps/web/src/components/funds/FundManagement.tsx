import { useQuery } from '@tanstack/react-query';
import {
  CloudOff,
  Megaphone,
  MoreHorizontal,
  Pencil,
  Plus,
  ReceiptText,
  RefreshCw,
} from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  FUND_LEDGER_QUERY_KEYS,
  fundLedgerApi,
} from '../../lib/fund-ledger-api';
import {
  fundsApi,
  getTodayVietnamDateKey,
  type CampaignView,
  type ContributionView,
  type FundView,
} from '../../lib/funds-api';
import { useLanguage, useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { FeedEmptyState } from '../feed/FeedStates';
import {
  Button,
  DropdownMenu,
  DropdownMenuItem,
  Tabs,
  tabPanelProps,
  useDropdownMenu,
} from '../ui';
import { CampaignList } from './CampaignList';
import { ContributionsSection } from './ContributionsSection';
import { formatFundError, formatMoney } from './fund-format';
import { LedgerPanel, type LedgerTransactionMode } from './LedgerPanel';
import './funds.css';

export type FundManagementTab = 'contributions' | 'expenses' | 'campaigns';

const MANAGED_PENDING_KPI_KEY = ['funds', 'contributions', 'managed-pending-kpi'] as const;

function TileMenuAction({
  icon,
  onSelect,
  children,
}: {
  icon?: ReactNode;
  onSelect: () => void;
  children: ReactNode;
}) {
  const menu = useDropdownMenu();
  return (
    <DropdownMenuItem
      icon={icon}
      onSelect={() => {
        menu?.close();
        onSelect();
      }}
    >
      {children}
    </DropdownMenuItem>
  );
}

export interface FundManagementProps {
  activeTab: FundManagementTab;
  onTabChange: (tab: FundManagementTab) => void;
  allFunds: FundView[];
  manageableFunds: FundView[];
  isLoadingFunds: boolean;
  isErrorFunds: boolean;
  fundsError: unknown;
  onRetryFunds: () => void;
  allCampaigns: CampaignView[];
  canCreateFund: boolean;
  isClanHead: boolean;
  fundIdFilter: string;
  onFundIdFilterChange: (fundId: string) => void;
  onCreateFund: () => void;
  onEditFund: (fund: FundView) => void;
  onOpenExpense: (fundId?: string) => void;
  onCreateCampaign: (fundId?: string) => void;
  onEditCampaign: (campaign: CampaignView) => void;
  onCloseCampaign: (campaign: CampaignView) => void;
  onOpenContribution: (campaignId?: string) => void;
  onOpenHonors: (campaignId?: string) => void;
  onSelectContribution: (id: string, item?: ContributionView) => void;
  onOpenTransaction: (transactionId: string, mode?: LedgerTransactionMode) => void;
}

export function FundManagement({
  activeTab,
  onTabChange,
  allFunds,
  manageableFunds,
  isLoadingFunds,
  isErrorFunds,
  fundsError,
  onRetryFunds,
  allCampaigns,
  canCreateFund,
  isClanHead,
  fundIdFilter,
  onFundIdFilterChange,
  onCreateFund,
  onEditFund,
  onOpenExpense,
  onCreateCampaign,
  onEditCampaign,
  onCloseCampaign,
  onOpenContribution,
  onOpenHonors,
  onSelectContribution,
  onOpenTransaction,
}: FundManagementProps) {
  const t = useT();
  const language = useLanguage();
  const currentMonth = getTodayVietnamDateKey().slice(0, 7);

  const [selectedLedgerFundId, setSelectedLedgerFundId] = useState<string>('');

  useEffect(() => {
    if (manageableFunds.length === 0) return;
    if (
      fundIdFilter &&
      manageableFunds.some((f) => f.id === fundIdFilter) &&
      activeTab === 'expenses'
    ) {
      setSelectedLedgerFundId(fundIdFilter);
      return;
    }
    if (!manageableFunds.some((f) => f.id === selectedLedgerFundId)) {
      const preferred =
        manageableFunds.find((f) => f.scope === 'CLAN') ?? manageableFunds[0];
      setSelectedLedgerFundId(preferred.id);
    }
  }, [manageableFunds, selectedLedgerFundId, fundIdFilter, activeTab]);

  const selectedLedgerFund = useMemo(
    () =>
      manageableFunds.find((f) => f.id === selectedLedgerFundId) ?? manageableFunds[0] ?? null,
    [manageableFunds, selectedLedgerFundId],
  );

  const singleFund = manageableFunds.length === 1 ? manageableFunds[0] : null;

  const pendingKpiQuery = useQuery({
    queryKey: MANAGED_PENDING_KPI_KEY,
    queryFn: () =>
      fundsApi.listContributions({
        scope: 'managed',
        status: 'PENDING',
        limit: 50,
      }),
    refetchOnMount: 'always',
  });

  const singleFundMonthQuery = useQuery({
    queryKey: FUND_LEDGER_QUERY_KEYS.periodSummary(singleFund?.id ?? '', {
      month: currentMonth,
    }),
    enabled: Boolean(singleFund),
    queryFn: ({ signal }) =>
      fundLedgerApi.getFundSummary(singleFund!.id, { month: currentMonth }, signal),
  });

  const pendingItems = pendingKpiQuery.data?.items ?? [];
  const pendingHasMore = Boolean(pendingKpiQuery.data?.nextCursor);
  const pendingTotal = useMemo(
    () => pendingItems.reduce((sum, item) => sum + item.amount, 0),
    [pendingItems],
  );

  const pendingBadge =
    pendingKpiQuery.isSuccess && !pendingHasMore ? pendingItems.length : null;

  const tabs = useMemo(
    () => [
      { id: 'contributions' as const, label: t('Chờ đối chiếu'), badge: pendingBadge },
      { id: 'expenses' as const, label: t('Sổ thu chi') },
      { id: 'campaigns' as const, label: t('Đợt vận động') },
    ],
    [t, pendingBadge],
  );

  function handleSelectFundTile(fundId: string) {
    setSelectedLedgerFundId(fundId);
    if (activeTab !== 'expenses') {
      onTabChange('expenses');
    }
  }

  return (
    <div className="fd-page">
      <header className="fd-page-head">
        <div className="fd-head-top">
          <h1 className="fd-title">{t('Quỹ và đợt góp')}</h1>

          {singleFund && (
            <DropdownMenu
              align="end"
              label={t('Thao tác quỹ')}
              panelClassName="fd-menu-panel"
              trigger={(props) => (
                <button
                  {...props}
                  type="button"
                  className="fd-more-btn"
                  aria-label={t('Thao tác quỹ')}
                >
                  <MoreHorizontal size={22} aria-hidden="true" />
                </button>
              )}
            >
              <TileMenuAction icon={<Pencil size={16} />} onSelect={() => onEditFund(singleFund)}>
                {t('Sửa quỹ')}
              </TileMenuAction>
              {canCreateFund && (
                <TileMenuAction icon={<Plus size={16} />} onSelect={onCreateFund}>
                  {t('Tạo quỹ')}
                </TileMenuAction>
              )}
            </DropdownMenu>
          )}
        </div>
      </header>

      {isLoadingFunds ? (
        <div className="fd-kpi-grid" aria-busy="true">
          <span className="visually-hidden">{t('Đang tải danh sách quỹ')}</span>
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="fd-kpi-card" aria-hidden="true">
              <span className="fd-skel-bar fd-skel-bar--sm" />
              <span className="fd-skel-bar fd-skel-bar--kpi" />
              <span className="fd-skel-bar fd-skel-bar--sm" />
            </div>
          ))}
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
      ) : manageableFunds.length === 0 ? (
        <FeedEmptyState
          title={t('Chưa có quỹ nào')}
          actionLabel={canCreateFund ? t('Tạo quỹ') : undefined}
          onAction={canCreateFund ? onCreateFund : undefined}
        />
      ) : singleFund ? (
        <section className="fd-kpi-grid" aria-label={t('Tổng quan quỹ quản lý')}>
          <div className="fd-kpi-card">
            <span className="fd-kpi-label">
              {t('Số dư {name}', { name: singleFund.name })}
            </span>
            <strong className="fd-kpi-value fd-money">
              {formatMoney(singleFund.balance, language)}
            </strong>
          </div>

          <div className="fd-kpi-card">
            <span className="fd-kpi-label">{t('Chờ đối chiếu')}</span>
            {pendingKpiQuery.isLoading ? (
              <span className="fd-skel-bar fd-skel-bar--kpi" aria-hidden="true" />
            ) : pendingKpiQuery.isError ? (
              <div role="alert">
                <strong className="fd-err-title">{t('Chưa tải được')}</strong>
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void pendingKpiQuery.refetch()}
                  >
                    {t('Thử lại')}
                  </Button>
                </div>
              </div>
            ) : pendingHasMore ? (
              <strong className="fd-kpi-value fd-money--warning">
                {t('Hơn 50 khoản')}
              </strong>
            ) : (
              <>
                <strong className="fd-kpi-value fd-money--warning">
                  {t('{count} khoản', { count: pendingItems.length })}
                </strong>
                <span className="fd-kpi-sub fd-money">
                  {t('Tổng {amount}', { amount: formatMoney(pendingTotal, language) })}
                </span>
              </>
            )}
          </div>

          <div className="fd-kpi-card">
            <span className="fd-kpi-label">{t('Chi trong tháng')}</span>
            {singleFundMonthQuery.isLoading ? (
              <span className="fd-skel-bar fd-skel-bar--kpi" aria-hidden="true" />
            ) : singleFundMonthQuery.isError || !singleFundMonthQuery.data ? (
              <div role="alert">
                <strong className="fd-err-title">{t('Chưa tải được')}</strong>
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void singleFundMonthQuery.refetch()}
                  >
                    {t('Thử lại')}
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <strong className="fd-kpi-value fd-money">
                  {formatMoney(singleFundMonthQuery.data.totalExpense, language)}
                </strong>
                <span className="fd-kpi-sub">
                  {t('{count} phiếu chi', { count: singleFundMonthQuery.data.expenseCount })}
                </span>
              </>
            )}
          </div>
        </section>
      ) : (
        <section className="fd-funds-grid" aria-label={t('Danh sách quỹ quản lý')}>
          {manageableFunds.map((fund) => {
            const isSelected = activeTab === 'expenses' && selectedLedgerFund?.id === fund.id;
            const scopeLabel =
              fund.scope === 'CLAN' ? t('Toàn họ') : (fund.branchName ?? t('Theo chi'));

            return (
              <article
                key={fund.id}
                className={`fd-fund-tile${isSelected ? ' is-selected' : ''}`}
              >
                <div className="fd-fund-tile-head">
                  <button
                    type="button"
                    className="fd-fund-tile-select"
                    aria-pressed={isSelected}
                    onClick={() => handleSelectFundTile(fund.id)}
                  >
                    <span className="fd-fund-tile-name">{fund.name}</span>
                    <strong className="fd-fund-tile-balance fd-money">
                      {formatMoney(fund.balance, language)}
                    </strong>
                    <span className="fd-fund-tile-sub">{scopeLabel}</span>
                  </button>

                  <div className="fd-fund-tile-menu">
                    <DropdownMenu
                      align="end"
                      label={t('Thao tác cho {name}', { name: fund.name })}
                      panelClassName="fd-menu-panel"
                      trigger={(props) => (
                        <button
                          {...props}
                          type="button"
                          className="fd-more-btn"
                          aria-label={t('Thao tác cho {name}', { name: fund.name })}
                        >
                          <MoreHorizontal size={20} aria-hidden="true" />
                        </button>
                      )}
                    >
                      <TileMenuAction
                        icon={<ReceiptText size={16} />}
                        onSelect={() => onOpenExpense(fund.id)}
                      >
                        {t('Lập phiếu chi')}
                      </TileMenuAction>
                      <TileMenuAction
                        icon={<Megaphone size={16} />}
                        onSelect={() => onCreateCampaign(fund.id)}
                      >
                        {t('Mở đợt vận động')}
                      </TileMenuAction>
                      <TileMenuAction
                        icon={<Pencil size={16} />}
                        onSelect={() => onEditFund(fund)}
                      >
                        {t('Sửa quỹ')}
                      </TileMenuAction>
                    </DropdownMenu>
                  </div>
                </div>
              </article>
            );
          })}

          {canCreateFund && (
            <button type="button" className="fd-fund-add-tile" onClick={onCreateFund}>
              <Plus size={22} aria-hidden="true" />
              <span>{t('Tạo quỹ')}</span>
            </button>
          )}
        </section>
      )}

      {(manageableFunds.length > 0 || activeTab === 'contributions') && (
        <>
          <div className="fd-mgmt-bar">
            <div className="fd-tabs-wrap">
              <Tabs<FundManagementTab>
                idPrefix="fd-mgmt"
                label={t('Quản lý quỹ và đợt vận động')}
                tabs={tabs}
                value={activeTab}
                onChange={onTabChange}
              />
            </div>

            {manageableFunds.length > 0 && (
              <div className="fd-mgmt-actions">
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  onClick={() => onOpenExpense(selectedLedgerFund?.id)}
                >
                  <ReceiptText size={16} aria-hidden="true" />
                  <span>{t('Lập phiếu chi')}</span>
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="lg"
                  onClick={() => onCreateCampaign(fundIdFilter || selectedLedgerFund?.id)}
                >
                  <Megaphone size={16} aria-hidden="true" />
                  <span>{t('Mở đợt vận động')}</span>
                </Button>
              </div>
            )}
          </div>

          {activeTab === 'contributions' && (
            <div {...tabPanelProps('fd-mgmt', 'contributions')}>
              <ContributionsSection
                isClanHead={isClanHead}
                allFunds={allFunds}
                allCampaigns={allCampaigns}
                onSelectContribution={onSelectContribution}
              />
            </div>
          )}

          {activeTab === 'expenses' && (
            <div {...tabPanelProps('fd-mgmt', 'expenses')} className="fd-page">
              {manageableFunds.length >= 2 && (
                <div className="fd-pills-wrap">
                  <div className="fd-pills" role="group" aria-label={t('Chọn quỹ xem sổ')}>
                    {manageableFunds.map((fund) => {
                      const active = selectedLedgerFund?.id === fund.id;
                      return (
                        <button
                          key={fund.id}
                          type="button"
                          className={`fd-pill${active ? ' is-active' : ''}`}
                          aria-pressed={active}
                          onClick={() => setSelectedLedgerFundId(fund.id)}
                        >
                          {fund.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {selectedLedgerFund && (
                <LedgerPanel
                  fund={selectedLedgerFund}
                  canManage={selectedLedgerFund.canManage}
                  compact={false}
                  onOpenTransaction={onOpenTransaction}
                />
              )}
            </div>
          )}

          {activeTab === 'campaigns' && (
            <div {...tabPanelProps('fd-mgmt', 'campaigns')}>
              <CampaignList
                allFunds={allFunds}
                fundIdFilter={fundIdFilter}
                onFundIdFilterChange={onFundIdFilterChange}
                canCreateCampaign={manageableFunds.length > 0}
                onCreateCampaign={onCreateCampaign}
                onContribute={onOpenContribution}
                onOpenHonors={onOpenHonors}
                onEditCampaign={onEditCampaign}
                onCloseCampaign={onCloseCampaign}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
