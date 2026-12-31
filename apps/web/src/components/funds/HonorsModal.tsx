import { useInfiniteQuery } from '@tanstack/react-query';
import { Award } from 'lucide-react';
import { useMemo } from 'react';
import {
  formatIsoDateVi,
  FUND_QUERY_KEYS,
  fundsApi,
  type CampaignView,
} from '../../lib/funds-api';
import { useT } from '../../lib/i18n';
import { Avatar, Button, Dialog, FormField } from '../ui';
import './funds.css';

interface HonorsModalProps {
  isOpen: boolean;
  onClose: () => void;
  campaigns: CampaignView[];
  selectedCampaignId: string;
  onChangeCampaignId: (campaignId: string) => void;
}

export function HonorsModal({
  isOpen,
  onClose,
  campaigns,
  selectedCampaignId,
  onChangeCampaignId,
}: HonorsModalProps) {
  const t = useT();

  const honorsQuery = useInfiniteQuery({
    queryKey: FUND_QUERY_KEYS.honors(selectedCampaignId),
    initialPageParam: undefined as string | undefined,
    enabled: isOpen,
    queryFn: ({ pageParam }) =>
      fundsApi.listHonors({
        campaignId: selectedCampaignId || undefined,
        cursor: pageParam,
        limit: 20,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const items = useMemo(
    () => honorsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [honorsQuery.data],
  );

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={t('Bảng vinh danh')}
      size="md"
      mobile="full"
    >
      <div className="fd-dlg-form">
        <FormField
          label={t('Đợt vận động')}
          htmlFor="honors-campaign-filter"
          help={{
            label: t('Giải thích về bảng vinh danh'),
            text: t(
              'Chỉ hiện tên người đã đồng ý công khai, sắp xếp theo thời gian, không hiện số tiền và không xếp hạng.',
            ),
          }}
        >
          <select
            id="honors-campaign-filter"
            className="select-input"
            value={selectedCampaignId}
            onChange={(e) => onChangeCampaignId(e.target.value)}
          >
            <option value="">{t('Tất cả đợt vận động')}</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </FormField>

        {honorsQuery.isLoading ? (
          <div className="fd-empty-inline" aria-busy="true">
            <span className="fd-skel-bar fd-skel-bar--md" aria-hidden="true" />
            <p className="fd-tbl-sub">{t('Đang tải bảng vinh danh…')}</p>
          </div>
        ) : honorsQuery.isError ? (
          <div className="fd-err-box" role="alert">
            <p className="fd-err-title">{t('Không thể tải bảng vinh danh')}</p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void honorsQuery.refetch()}
            >
              {t('Thử lại')}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className="fd-empty-inline">
            <Award size={28} aria-hidden="true" />
            <p className="fd-tbl-sub">{t('Chưa có lượt ghi nhận nào trong phạm vi này.')}</p>
          </div>
        ) : (
          <ul className="fd-honors-list" aria-label={t('Bảng vinh danh')}>
            {items.map((item) => (
              <li key={item.contributionId} className="fd-honors-item">
                <Avatar name={item.contributorName} size="sm" decorative />
                <div className="fd-honors-body">
                  <span className="fd-honors-name">{item.contributorName}</span>
                  {!selectedCampaignId && (
                    <span className="fd-honors-date">{item.campaignName}</span>
                  )}
                  <span className="fd-honors-date">
                    {formatIsoDateVi(item.transferredDate)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}

        {honorsQuery.hasNextPage && (
          <div className="fd-honors-more">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              fullWidth
              disabled={honorsQuery.isFetchingNextPage}
              onClick={() => void honorsQuery.fetchNextPage()}
            >
              {honorsQuery.isFetchingNextPage ? t('Đang tải thêm…') : t('Xem thêm')}
            </Button>
          </div>
        )}
      </div>
    </Dialog>
  );
}
