import { useInfiniteQuery } from '@tanstack/react-query';
import { CloudOff, RefreshCw, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  formatIsoDateVi,
  FUND_QUERY_KEYS,
  fundsApi,
  type CampaignView,
  type ContributionStatus,
  type ContributionView,
  type FundView,
} from '../../lib/funds-api';
import { useLanguage, useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { getManagedBranchIds, useMe } from '../../lib/me';
import { Avatar, Button } from '../ui';
import {
  CONTRIBUTION_STATUS_META,
  formatFundError,
  formatMoney,
} from './fund-format';
import './funds.css';

function isProxyContribution(
  item: ContributionView,
  isClanHead: boolean,
  allFunds: FundView[],
  managedBranchIds: string[],
): boolean {
  if (isClanHead || !item.canReview) return false;
  const fund = allFunds.find((f) => f.id === item.fundId);
  if (!fund) return false;
  return (
    fund.scope === 'CLAN' ||
    (Boolean(fund.branchId) && !managedBranchIds.includes(fund.branchId!))
  );
}

export interface ContributionsSectionProps {
  isClanHead: boolean;
  allFunds: FundView[];
  allCampaigns: CampaignView[];
  onSelectContribution: (id: string, item?: ContributionView) => void;
}

export function ContributionsSection({
  isClanHead,
  allFunds,
  allCampaigns,
  onSelectContribution,
}: ContributionsSectionProps) {
  const { user } = useMe();
  const t = useT();
  const language = useLanguage();
  const managedBranchIds = getManagedBranchIds(user);

  const [statusFilter, setStatusFilter] = useState<ContributionStatus | ''>('PENDING');
  const [fundFilter, setFundFilter] = useState('');
  const [campaignFilter, setCampaignFilter] = useState('');

  const listQuery = useInfiniteQuery({
    queryKey: FUND_QUERY_KEYS.contributions('managed', statusFilter, fundFilter, campaignFilter),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      fundsApi.listContributions({
        scope: 'managed',
        status: statusFilter || undefined,
        fundId: fundFilter || undefined,
        campaignId: campaignFilter || undefined,
        cursor: pageParam,
        limit: 20,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    refetchOnMount: 'always',
  });

  const items = useMemo(
    () => listQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [listQuery.data],
  );

  const filteredCampaigns = fundFilter
    ? allCampaigns.filter((c) => c.fundId === fundFilter)
    : allCampaigns;

  const hasFilters = Boolean(statusFilter !== 'PENDING' || fundFilter || campaignFilter);

  function clearFilters() {
    setStatusFilter('PENDING');
    setFundFilter('');
    setCampaignFilter('');
  }

  return (
    <section className="fd-card" aria-label={t('Chờ đối chiếu')}>
      <div className="fd-filter-row">
        <select
          className="select-input fd-filter-select"
          aria-label={t('Trạng thái')}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as ContributionStatus | '')}
        >
          <option value="">{t('Tất cả trạng thái')}</option>
          <option value="PENDING">{t('Chờ đối chiếu')}</option>
          <option value="APPROVED">{t('Đã ghi nhận')}</option>
          <option value="REJECTED">{t('Không khớp')}</option>
        </select>

        <select
          className="select-input fd-filter-select"
          aria-label={t('Quỹ')}
          value={fundFilter}
          onChange={(e) => {
            setFundFilter(e.target.value);
            setCampaignFilter('');
          }}
        >
          <option value="">{t('Tất cả quỹ')}</option>
          {allFunds.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>

        <select
          className="select-input fd-filter-select"
          aria-label={t('Đợt vận động')}
          value={campaignFilter}
          onChange={(e) => setCampaignFilter(e.target.value)}
        >
          <option value="">{t('Tất cả đợt')}</option>
          {filteredCampaigns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        {hasFilters && (
          <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
            <X size={15} aria-hidden="true" />
            <span>{t('Xóa bộ lọc')}</span>
          </Button>
        )}
      </div>

      {listQuery.isLoading ? (
        <div aria-busy="true">
          <span className="visually-hidden">{t('Đang tải đóng góp')}</span>
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="fd-skel-row" aria-hidden="true">
              <span className="fd-skel-bar fd-skel-bar--md" />
              <span className="fd-skel-bar fd-skel-bar--sm" />
              <span className="fd-skel-bar fd-skel-bar--sm" />
            </div>
          ))}
        </div>
      ) : listQuery.isError && items.length === 0 ? (
        <div className="fd-err-box" role="alert">
          <span className="fd-err-icon" aria-hidden="true">
            <CloudOff size={30} />
          </span>
          <h3 className="fd-err-title">{t('Chưa tải được')}</h3>
          <p className="fd-err-desc">
            {translateServerMessage(t, formatFundError(listQuery.error))}
          </p>
          <Button type="button" variant="primary" size="sm" onClick={() => void listQuery.refetch()}>
            <RefreshCw size={15} aria-hidden="true" />
            <span>{t('Thử lại')}</span>
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="fd-empty-inline">
          <p className="fd-empty-inline-title">
            {statusFilter === 'PENDING'
              ? t('Không có khoản góp nào đang chờ đối chiếu')
              : t('Không có khoản góp nào phù hợp')}
          </p>
          {hasFilters && (
            <Button type="button" variant="secondary" size="sm" onClick={clearFilters}>
              {t('Xóa bộ lọc')}
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="fd-table-wrap">
            <table className="fd-tbl">
              <thead>
                <tr>
                  <th scope="col">{t('Người góp')}</th>
                  <th scope="col">{t('Góp cho')}</th>
                  <th scope="col">{t('Ngày chuyển')}</th>
                  <th scope="col" className="fd-tbl-num">
                    {t('Số tiền')}
                  </th>
                  <th scope="col">{t('Biên lai')}</th>
                  <th scope="col" className="fd-tbl-act" aria-label={t('Thao tác')} />
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const proxy = isProxyContribution(item, isClanHead, allFunds, managedBranchIds);
                  const selfPending = item.status === 'PENDING' && !item.canReview;
                  const statusMeta = CONTRIBUTION_STATUS_META[item.status];
                  const StatusIcon = statusMeta.icon;

                  return (
                    <tr key={item.id}>
                      <td>
                        <div className="fd-tbl-person">
                          <Avatar name={item.contributorName} size="sm" decorative />
                          <div className="fd-tbl-main">
                            <span className="fd-tbl-person-name">{item.contributorName}</span>
                            {proxy && (
                              <span>
                                <span className="badge badge-info fd-badge">
                                  {t('Thay Trưởng họ')}
                                </span>
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="fd-tbl-main">
                          <span className="fd-tbl-title">{item.campaignName}</span>
                          <span className="fd-tbl-sub">{item.fundName}</span>
                        </div>
                      </td>
                      <td className="fd-tbl-date">{formatIsoDateVi(item.transferredDate)}</td>
                      <td className="fd-tbl-num">
                        <strong className="fd-money">{formatMoney(item.amount, language)}</strong>
                      </td>
                      <td>
                        <span className="fd-tbl-sub">
                          {t('{count} tệp', { count: item.receipts.length })}
                        </span>
                      </td>
                      <td className="fd-tbl-act">
                        {item.status === 'PENDING' && item.canReview ? (
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            onClick={() => onSelectContribution(item.id, item)}
                          >
                            {t('Đối chiếu')}
                          </Button>
                        ) : selfPending ? (
                          <span className="fd-self-note">{t('Người khác sẽ đối chiếu')}</span>
                        ) : (
                          <div className="fd-row-actions">
                            <span className={`badge badge-${statusMeta.tone} fd-badge`}>
                              <StatusIcon size={13} aria-hidden="true" />
                              <span>{t(statusMeta.labelKey)}</span>
                            </span>
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => onSelectContribution(item.id, item)}
                            >
                              {t('Xem')}
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="fd-mobile-list">
            {items.map((item) => {
              const proxy = isProxyContribution(item, isClanHead, allFunds, managedBranchIds);
              const selfPending = item.status === 'PENDING' && !item.canReview;
              const statusMeta = CONTRIBUTION_STATUS_META[item.status];
              const StatusIcon = statusMeta.icon;

              return (
                <div key={item.id} className="fd-mobile-item">
                  <div className="fd-mobile-top">
                    <div className="fd-tbl-person">
                      <Avatar name={item.contributorName} size="sm" decorative />
                      <div className="fd-tbl-main">
                        <span className="fd-tbl-person-name">{item.contributorName}</span>
                        <span className="fd-tbl-sub">{item.campaignName}</span>
                      </div>
                    </div>
                    <strong className="fd-money">{formatMoney(item.amount, language)}</strong>
                  </div>
                  <div className="fd-mobile-bottom">
                    <span className="fd-tbl-date">
                      {formatIsoDateVi(item.transferredDate)},{' '}
                      {t('{count} tệp', { count: item.receipts.length })}
                    </span>
                    <div className="fd-row-actions">
                      {proxy && (
                        <span className="badge badge-info fd-badge">{t('Thay Trưởng họ')}</span>
                      )}
                      {item.status === 'PENDING' && item.canReview ? (
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          onClick={() => onSelectContribution(item.id, item)}
                        >
                          {t('Đối chiếu')}
                        </Button>
                      ) : selfPending ? (
                        <span className="fd-self-note">{t('Người khác sẽ đối chiếu')}</span>
                      ) : (
                        <>
                          <span className={`badge badge-${statusMeta.tone} fd-badge`}>
                            <StatusIcon size={13} aria-hidden="true" />
                            <span>{t(statusMeta.labelKey)}</span>
                          </span>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => onSelectContribution(item.id, item)}
                          >
                            {t('Xem')}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {listQuery.hasNextPage && (
            <div className="fd-tbl-foot">
              <span />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={listQuery.isFetchingNextPage}
                onClick={() => void listQuery.fetchNextPage()}
              >
                {listQuery.isFetchingNextPage ? t('Đang tải thêm…') : t('Xem thêm')}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
