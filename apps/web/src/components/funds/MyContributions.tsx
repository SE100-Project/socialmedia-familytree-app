import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  CloudOff,
  Eye,
  EyeOff,
  FileSearch,
  HandCoins,
  MoreHorizontal,
  Receipt,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import {
  formatIsoDateVi,
  FUND_QUERY_KEYS,
  fundsApi,
  getTodayVietnamDateKey,
  type CampaignView,
  type ContributionView,
} from '../../lib/funds-api';
import { useLanguage, useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { FeedEmptyState } from '../feed/FeedStates';
import {
  Avatar,
  Button,
  DropdownMenu,
  DropdownMenuItem,
  useDropdownMenu,
  useToast,
} from '../ui';
import {
  CONTRIBUTION_STATUS_META,
  formatFundError,
  formatMoney,
  type ContributionDisplayStatus,
} from './fund-format';
import './funds.css';

const MINE_ALL_KEY = ['funds', 'contributions', 'mine-all'] as const;

async function fetchAllMyContributions(): Promise<ContributionView[]> {
  const all: ContributionView[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;

  for (;;) {
    const page = await fundsApi.listContributions({
      scope: 'mine',
      limit: 50,
      cursor,
    });
    all.push(...page.items);
    if (!page.nextCursor || seenCursors.has(page.nextCursor)) {
      break;
    }
    seenCursors.add(page.nextCursor);
    cursor = page.nextCursor;
  }

  return all;
}

function MenuAction({
  icon,
  selected,
  disabled,
  onSelect,
  children,
}: {
  icon?: ReactNode;
  selected?: boolean;
  disabled?: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  const menu = useDropdownMenu();
  return (
    <DropdownMenuItem
      icon={icon}
      disabled={disabled}
      trailing={selected ? <Check size={16} aria-hidden="true" /> : undefined}
      onSelect={() => {
        menu?.close();
        onSelect();
      }}
    >
      {children}
    </DropdownMenuItem>
  );
}

export interface MyContributionsProps {
  allCampaigns: CampaignView[];
  onOpenContribution: (campaignId?: string) => void;
  onOpenHonors: (campaignId?: string) => void;
  onSelectContribution: (id: string, item?: ContributionView) => void;
  onOpenTransaction: (transactionId: string) => void;
}

export function MyContributions({
  allCampaigns,
  onOpenContribution,
  onOpenHonors,
  onSelectContribution,
  onOpenTransaction,
}: MyContributionsProps) {
  const t = useT();
  const language = useLanguage();
  const toast = useToast();
  const queryClient = useQueryClient();
  const currentYear = getTodayVietnamDateKey().slice(0, 4);

  const [statusFilter, setStatusFilter] = useState<ContributionDisplayStatus | ''>('');

  const mineQuery = useQuery({
    queryKey: MINE_ALL_KEY,
    queryFn: fetchAllMyContributions,
    refetchOnMount: 'always',
  });

  const items = useMemo(() => mineQuery.data ?? [], [mineQuery.data]);

  const approvedTxIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of items) {
      if (item.status === 'APPROVED' && item.transactionId) {
        ids.add(item.transactionId);
      }
    }
    return Array.from(ids);
  }, [items]);

  const txQueries = useQueries({
    queries: approvedTxIds.map((txId) => ({
      queryKey: FUND_QUERY_KEYS.transaction(txId),
      queryFn: () => fundsApi.getTransaction(txId),
    })),
  });

  const txReversedById = useMemo(() => {
    const map = new Map<string, boolean>();
    approvedTxIds.forEach((txId, idx) => {
      const tx = txQueries[idx]?.data;
      if (tx) map.set(txId, tx.isReversed);
    });
    return map;
  }, [approvedTxIds, txQueries]);

  const totalsLoading = mineQuery.isLoading || txQueries.some((q) => q.isLoading);
  const totalsError = mineQuery.isError || txQueries.some((q) => q.isError);

  function getDisplayStatus(item: ContributionView): ContributionDisplayStatus {
    if (
      item.status === 'APPROVED' &&
      item.transactionId &&
      txReversedById.get(item.transactionId)
    ) {
      return 'REVERSED';
    }
    return item.status;
  }

  const kpis = useMemo(() => {
    let yearAmount = 0;
    let yearCount = 0;
    let pendingAmount = 0;
    let pendingCount = 0;
    let allTimeAmount = 0;
    let earliestYear: string | null = null;

    for (const item of items) {
      if (item.status === 'PENDING') {
        pendingAmount += item.amount;
        pendingCount += 1;
        continue;
      }
      if (item.status !== 'APPROVED') continue;
      if (item.transactionId && txReversedById.get(item.transactionId)) continue;

      allTimeAmount += item.amount;
      const itemYear = item.transferredDate.slice(0, 4);
      if (itemYear && (!earliestYear || itemYear < earliestYear)) {
        earliestYear = itemYear;
      }
      if (itemYear === currentYear) {
        yearAmount += item.amount;
        yearCount += 1;
      }
    }

    return {
      yearAmount,
      yearCount,
      pendingAmount,
      pendingCount,
      allTimeAmount,
      earliestYear,
    };
  }, [items, txReversedById, currentYear]);

  const filteredItems = useMemo(() => {
    if (!statusFilter) return items;
    return items.filter((item) => getDisplayStatus(item) === statusFilter);
  }, [items, statusFilter, txReversedById]);

  const honorConsentMutation = useMutation({
    mutationFn: ({ id, honorConsent }: { id: string; honorConsent: boolean }) =>
      fundsApi.updateHonorConsent(id, honorConsent),
    onSuccess: (updated) => {
      toast.show(
        'success',
        updated.honorConsent
          ? t('Đã bật hiển thị tên trong bảng vinh danh.')
          : t('Đã ẩn tên khỏi bảng vinh danh.'),
      );
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.contributionsRoot() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.contributionDetail(updated.id) }),
        queryClient.invalidateQueries({ queryKey: ['funds', 'honors'] }),
      ]);
    },
    onError: (err) => {
      toast.show('error', translateServerMessage(t, formatFundError(err)));
    },
  });

  const hasAcceptingCampaign = useMemo(
    () => allCampaigns.some((c) => c.status === 'OPEN' || c.status === 'ENDED'),
    [allCampaigns],
  );

  const honorCampaign = useMemo(
    () => allCampaigns.find((c) => c.status === 'OPEN') ?? allCampaigns[0] ?? null,
    [allCampaigns],
  );

  const honorsQuery = useQuery({
    queryKey: [...FUND_QUERY_KEYS.honors(honorCampaign?.id ?? ''), 'preview-5'] as const,
    enabled: Boolean(honorCampaign),
    queryFn: () => fundsApi.listHonors({ campaignId: honorCampaign!.id, limit: 5 }),
  });
  const honorItems = honorsQuery.data?.items ?? [];

  function handleRetryAll() {
    if (mineQuery.isError) void mineQuery.refetch();
    for (const q of txQueries) {
      if (q.isError) void q.refetch();
    }
  }

  const filterLabel = statusFilter
    ? t(CONTRIBUTION_STATUS_META[statusFilter].labelKey)
    : t('Tất cả trạng thái');

  function renderRowActions(item: ContributionView) {
    return (
      <DropdownMenu
        align="end"
        floating
        label={t('Thao tác cho khoản góp {name}', { name: item.campaignName })}
        panelClassName="fd-menu-panel"
        trigger={(props) => (
          <button
            {...props}
            type="button"
            className="fd-more-btn"
            aria-label={t('Thao tác cho khoản góp {name}', { name: item.campaignName })}
          >
            <MoreHorizontal size={20} aria-hidden="true" />
          </button>
        )}
      >
        <MenuAction
          icon={<FileSearch size={16} />}
          onSelect={() => onSelectContribution(item.id, item)}
        >
          {t('Xem chi tiết')}
        </MenuAction>
        {item.transactionId && (
          <MenuAction
            icon={<Receipt size={16} />}
            onSelect={() => onOpenTransaction(item.transactionId!)}
          >
            {t('Xem trong sổ quỹ')}
          </MenuAction>
        )}
        {item.status !== 'REJECTED' && getDisplayStatus(item) !== 'REVERSED' && (
          <MenuAction
            icon={item.honorConsent ? <EyeOff size={16} /> : <Eye size={16} />}
            disabled={honorConsentMutation.isPending}
            onSelect={() =>
              honorConsentMutation.mutate({
                id: item.id,
                honorConsent: !item.honorConsent,
              })
            }
          >
            {item.honorConsent
              ? t('Ẩn tên khỏi bảng vinh danh')
              : t('Hiện tên trong bảng vinh danh')}
          </MenuAction>
        )}
      </DropdownMenu>
    );
  }

  return (
    <div className="fd-page">
      <header className="fd-page-head">
        <div className="fd-head-top">
          <h1 className="fd-title">{t('Đóng góp của tôi')}</h1>
          {hasAcceptingCampaign && (
            <Button
              type="button"
              variant="primary"
              size="lg"
              onClick={() => onOpenContribution()}
            >
              <HandCoins size={18} aria-hidden="true" />
              <span>{t('Khai báo đóng góp')}</span>
            </Button>
          )}
        </div>
      </header>

      <section
        className="fd-kpi-grid fd-kpi-grid--compact-mobile"
        aria-label={t('Tổng hợp đóng góp của tôi')}
      >
        {totalsLoading ? (
          <>
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="fd-kpi-card" aria-busy="true">
                <span className="fd-skel-bar fd-skel-bar--sm" />
                <span className="fd-skel-bar fd-skel-bar--kpi" />
                <span className="fd-skel-bar fd-skel-bar--sm" />
              </div>
            ))}
          </>
        ) : totalsError ? (
          <div className="fd-kpi-card" role="alert">
            <span className="fd-kpi-label">{t('Tổng hợp đóng góp')}</span>
            <strong className="fd-err-title">{t('Chưa tải được')}</strong>
            <div>
              <Button type="button" variant="secondary" size="sm" onClick={handleRetryAll}>
                <RefreshCw size={15} aria-hidden="true" />
                <span>{t('Thử lại')}</span>
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="fd-kpi-card">
              <div className="fd-kpi-left">
                <span className="fd-kpi-label">
                  {t('Đã ghi nhận năm {year}', { year: currentYear })}
                </span>
                <span className="fd-kpi-sub">
                  {t('{count} lần góp', { count: kpis.yearCount })}
                </span>
              </div>
              <strong className="fd-kpi-value fd-money">
                {formatMoney(kpis.yearAmount, language)}
              </strong>
            </div>

            <div className="fd-kpi-card">
              <div className="fd-kpi-left">
                <span className="fd-kpi-label">{t('Đang chờ đối chiếu')}</span>
                <span className="fd-kpi-sub">
                  {t('{count} khoản', { count: kpis.pendingCount })}
                </span>
              </div>
              <strong className="fd-kpi-value fd-money fd-money--warning">
                {formatMoney(kpis.pendingAmount, language)}
              </strong>
            </div>

            <div className="fd-kpi-card">
              <div className="fd-kpi-left">
                <span className="fd-kpi-label">{t('Tổng từ trước tới nay')}</span>
                {kpis.earliestYear && (
                  <span className="fd-kpi-sub">
                    {t('Từ năm {year}', { year: kpis.earliestYear })}
                  </span>
                )}
              </div>
              <strong className="fd-kpi-value fd-money">
                {formatMoney(kpis.allTimeAmount, language)}
              </strong>
            </div>
          </>
        )}
      </section>

      <div className={honorItems.length > 0 ? 'fd-2col' : 'fd-col-main'}>
        <section className="fd-card" aria-label={t('Các lần góp')}>
          <div className="fd-card-head">
            <h2 className="fd-card-title">{t('Các lần góp')}</h2>

            <DropdownMenu
              align="end"
              label={t('Lọc theo trạng thái')}
              panelClassName="fd-menu-panel"
              trigger={(props) => (
                <button {...props} type="button" className="fd-filter-trigger">
                  <SlidersHorizontal size={16} aria-hidden="true" />
                  <span>{filterLabel}</span>
                </button>
              )}
            >
              <MenuAction selected={statusFilter === ''} onSelect={() => setStatusFilter('')}>
                {t('Tất cả trạng thái')}
              </MenuAction>
              {(['PENDING', 'APPROVED', 'REJECTED', 'REVERSED'] as const).map((status) => (
                <MenuAction
                  key={status}
                  selected={statusFilter === status}
                  onSelect={() => setStatusFilter(status)}
                >
                  {t(CONTRIBUTION_STATUS_META[status].labelKey)}
                </MenuAction>
              ))}
            </DropdownMenu>
          </div>

          {mineQuery.isLoading ? (
            <div aria-busy="true">
              <span className="visually-hidden">{t('Đang tải đóng góp của tôi')}</span>
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="fd-skel-row" aria-hidden="true">
                  <span className="fd-skel-bar fd-skel-bar--sm" />
                  <span className="fd-skel-bar fd-skel-bar--md" />
                  <span className="fd-skel-bar fd-skel-bar--sm" />
                </div>
              ))}
            </div>
          ) : mineQuery.isError ? (
            <div className="fd-err-box" role="alert">
              <span className="fd-err-icon" aria-hidden="true">
                <CloudOff size={30} />
              </span>
              <h3 className="fd-err-title">{t('Chưa tải được')}</h3>
              <p className="fd-err-desc">
                {translateServerMessage(t, formatFundError(mineQuery.error))}
              </p>
              <Button type="button" variant="primary" size="sm" onClick={() => void mineQuery.refetch()}>
                <RefreshCw size={15} aria-hidden="true" />
                <span>{t('Thử lại')}</span>
              </Button>
            </div>
          ) : items.length === 0 ? (
            <FeedEmptyState
              title={t('Bạn chưa khai báo khoản nào')}
              actionLabel={hasAcceptingCampaign ? t('Khai báo đóng góp') : undefined}
              onAction={hasAcceptingCampaign ? () => onOpenContribution() : undefined}
            />
          ) : filteredItems.length === 0 ? (
            <div className="fd-empty-inline">
              <p className="fd-empty-inline-title">{t('Không có khoản nào phù hợp')}</p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setStatusFilter('')}
              >
                {t('Xóa bộ lọc')}
              </Button>
            </div>
          ) : (
            <>
              <div className="fd-table-wrap">
                <table className="fd-tbl">
                  <thead>
                    <tr>
                      <th scope="col">{t('Ngày')}</th>
                      <th scope="col">{t('Góp cho')}</th>
                      <th scope="col" className="fd-tbl-num">
                        {t('Số tiền')}
                      </th>
                      <th scope="col">{t('Trạng thái')}</th>
                      <th scope="col" className="fd-tbl-act" aria-label={t('Thao tác')} />
                    </tr>
                  </thead>
                  <tbody>
                    {filteredItems.map((item) => {
                      const displayStatus = getDisplayStatus(item);
                      const meta = CONTRIBUTION_STATUS_META[displayStatus];
                      const StatusIcon = meta.icon;

                      return (
                        <tr key={item.id}>
                          <td className="fd-tbl-date">
                            {formatIsoDateVi(item.transferredDate)}
                          </td>
                          <td>
                            <div className="fd-tbl-main">
                              <span className="fd-tbl-title">{item.campaignName}</span>
                              <span className="fd-tbl-sub">{item.fundName}</span>
                            </div>
                          </td>
                          <td className="fd-tbl-num">
                            <strong className="fd-money">{formatMoney(item.amount, language)}</strong>
                          </td>
                          <td>
                            <div className="fd-tbl-main">
                              <span>
                                <span className={`badge badge-${meta.tone} fd-badge`}>
                                  <StatusIcon size={14} aria-hidden="true" />
                                  <span>{t(meta.labelKey)}</span>
                                </span>
                              </span>
                              {item.status === 'REJECTED' && item.decision?.reason && (
                                <span className="fd-tbl-reason">{item.decision.reason}</span>
                              )}
                            </div>
                          </td>
                          <td className="fd-tbl-act">{renderRowActions(item)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="fd-mobile-list">
                {filteredItems.map((item) => {
                  const displayStatus = getDisplayStatus(item);
                  const meta = CONTRIBUTION_STATUS_META[displayStatus];
                  const StatusIcon = meta.icon;

                  return (
                    <div key={item.id} className="fd-mobile-item">
                      <div className="fd-mobile-top">
                        <div className="fd-tbl-main">
                          <span className="fd-tbl-title">{item.campaignName}</span>
                          <span className="fd-tbl-sub">{item.fundName}</span>
                        </div>
                        <strong className="fd-money">{formatMoney(item.amount, language)}</strong>
                      </div>
                      <div className="fd-mobile-bottom">
                        <span className="fd-tbl-date">
                          {formatIsoDateVi(item.transferredDate)}
                        </span>
                        <div className="fd-row-actions">
                          <span className={`badge badge-${meta.tone} fd-badge`}>
                            <StatusIcon size={13} aria-hidden="true" />
                            <span>{t(meta.labelKey)}</span>
                          </span>
                          {renderRowActions(item)}
                        </div>
                      </div>
                      {item.status === 'REJECTED' && item.decision?.reason && (
                        <span className="fd-tbl-reason">{item.decision.reason}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>

        {honorCampaign && honorItems.length > 0 && (
          <aside className="fd-col-aside" aria-label={t('Bảng vinh danh')}>
            <section className="fd-card fd-card--aside">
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
          </aside>
        )}
      </div>
    </div>
  );
}
