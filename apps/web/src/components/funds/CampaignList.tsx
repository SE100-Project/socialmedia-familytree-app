import { useInfiniteQuery } from '@tanstack/react-query';
import { CloudOff, RefreshCw, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  FUND_QUERY_KEYS,
  fundsApi,
  type CampaignStatus,
  type CampaignView,
  type FundView,
} from '../../lib/funds-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { FeedEmptyState } from '../feed/FeedStates';
import { Button } from '../ui';
import { CampaignCard } from './CampaignCard';
import { formatFundError } from './fund-format';
import './funds.css';

const PAGE_LIMIT = 20;

export interface CampaignListProps {
  allFunds: FundView[];
  fundIdFilter: string;
  onFundIdFilterChange: (fundId: string) => void;
  canCreateCampaign?: boolean;
  onCreateCampaign?: (fundId?: string) => void;
  onContribute: (campaignId: string) => void;
  onOpenHonors: (campaignId: string) => void;
  onEditCampaign?: (campaign: CampaignView) => void;
  onCloseCampaign?: (campaign: CampaignView) => void;
}

export function CampaignList({
  allFunds,
  fundIdFilter,
  onFundIdFilterChange,
  canCreateCampaign = false,
  onCreateCampaign,
  onContribute,
  onOpenHonors,
  onEditCampaign,
  onCloseCampaign,
}: CampaignListProps) {
  const t = useT();
  const [statusFilter, setStatusFilter] = useState<CampaignStatus | ''>('');

  const campaignsQuery = useInfiniteQuery({
    queryKey: FUND_QUERY_KEYS.campaigns(fundIdFilter, statusFilter),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      fundsApi.listCampaigns({
        fundId: fundIdFilter || undefined,
        status: statusFilter || undefined,
        cursor: pageParam,
        limit: PAGE_LIMIT,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const items = useMemo(
    () => campaignsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [campaignsQuery.data],
  );

  const hasFilters = Boolean(fundIdFilter || statusFilter);

  function clearFilters() {
    setStatusFilter('');
    onFundIdFilterChange('');
  }

  return (
    <div className="fd-page">
      <div className="fd-filter-row">
        <select
          className="select-input fd-filter-select"
          aria-label={t('Quỹ áp dụng')}
          value={fundIdFilter}
          onChange={(e) => onFundIdFilterChange(e.target.value)}
        >
          <option value="">{t('Tất cả quỹ')}</option>
          {allFunds.map((fund) => (
            <option key={fund.id} value={fund.id}>
              {fund.name}
            </option>
          ))}
        </select>

        <select
          className="select-input fd-filter-select"
          aria-label={t('Trạng thái')}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as CampaignStatus | '')}
        >
          <option value="">{t('Tất cả trạng thái')}</option>
          <option value="OPEN">{t('Đang vận động')}</option>
          <option value="UPCOMING">{t('Sắp bắt đầu')}</option>
          <option value="ENDED">{t('Đã hết hạn')}</option>
          <option value="CLOSED">{t('Đã đóng')}</option>
        </select>

        {hasFilters && (
          <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
            <X size={15} aria-hidden="true" />
            <span>{t('Xóa bộ lọc')}</span>
          </Button>
        )}
      </div>

      {campaignsQuery.isLoading ? (
        <div className="fd-camp-grid" aria-busy="true">
          <span className="visually-hidden">{t('Đang tải đợt vận động')}</span>
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="fd-camp-card fd-camp-card--full" aria-hidden="true">
              <span className="fd-skel-bar fd-skel-bar--sm" />
              <span className="fd-skel-bar fd-skel-bar--md" />
              <span className="fd-skel-bar" />
            </div>
          ))}
        </div>
      ) : campaignsQuery.isError && items.length === 0 ? (
        <div className="fd-card fd-err-box" role="alert">
          <span className="fd-err-icon" aria-hidden="true">
            <CloudOff size={32} />
          </span>
          <h2 className="fd-err-title">{t('Chưa tải được')}</h2>
          <p className="fd-err-desc">
            {translateServerMessage(t, formatFundError(campaignsQuery.error))}
          </p>
          <Button type="button" variant="primary" onClick={() => void campaignsQuery.refetch()}>
            <RefreshCw size={16} aria-hidden="true" />
            <span>{t('Thử lại')}</span>
          </Button>
        </div>
      ) : items.length === 0 ? (
        <FeedEmptyState
          title={hasFilters ? t('Không có đợt vận động phù hợp') : t('Chưa có đợt vận động nào')}
          actionLabel={
            hasFilters
              ? t('Xóa bộ lọc')
              : canCreateCampaign && onCreateCampaign
                ? t('Mở đợt vận động')
                : undefined
          }
          onAction={
            hasFilters
              ? clearFilters
              : canCreateCampaign && onCreateCampaign
                ? () => onCreateCampaign(fundIdFilter || undefined)
                : undefined
          }
        />
      ) : (
        <>
          <div className="fd-camp-grid">
            {items.map((campaign) => (
              <CampaignCard
                key={campaign.id}
                campaign={campaign}
                variant="full"
                showFundName
                onContribute={onContribute}
                onOpenHonors={onOpenHonors}
                onEdit={onEditCampaign}
                onCloseCampaign={onCloseCampaign}
              />
            ))}
          </div>

          {campaignsQuery.hasNextPage && (
            <div className="fd-tbl-foot">
              <span />
              <Button
                type="button"
                variant="secondary"
                disabled={campaignsQuery.isFetchingNextPage}
                onClick={() => void campaignsQuery.fetchNextPage()}
              >
                {campaignsQuery.isFetchingNextPage ? t('Đang tải thêm…') : t('Xem thêm')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
