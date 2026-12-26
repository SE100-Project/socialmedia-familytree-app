import { useInfiniteQuery } from '@tanstack/react-query';
import { Award, Calendar } from 'lucide-react';
import { useMemo } from 'react';
import {
  formatIsoDateVi,
  FUND_QUERY_KEYS,
  fundsApi,
  type CampaignView,
} from '../../lib/funds-api';
import { Button, Modal } from '../ui';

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
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Danh sách ghi nhận đóng góp"
      footer={
        <div className="funds-modal-footer">
          <Button variant="primary" size="sm" onClick={onClose}>
            Đóng
          </Button>
        </div>
      }
    >
      <div className="stack-md">
        <p className="muted-text">
          Chỉ hiển thị các khoản đóng góp đã xác nhận và được người đóng góp đồng ý công khai tên,
          sắp xếp theo thời gian — không hiển thị số tiền và không xếp hạng.
        </p>

        <label className="funds-filter-field">
          <span>Lọc theo đợt huy động</span>
          <select
            className="ui-input"
            value={selectedCampaignId}
            onChange={(e) => onChangeCampaignId(e.target.value)}
          >
            <option value="">Tất cả đợt huy động</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>

        {honorsQuery.isLoading ? (
          <div className="funds-state-box" aria-busy="true">
            <p className="muted-text">Đang tải danh sách ghi nhận…</p>
          </div>
        ) : honorsQuery.isError ? (
          <div className="funds-state-box">
            <p className="funds-state-title">Không thể tải danh sách ghi nhận</p>
            <Button variant="secondary" size="sm" onClick={() => void honorsQuery.refetch()}>
              Thử lại
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className="funds-state-box">
            <Award size={24} aria-hidden="true" className="muted-text" />
            <p className="muted-text">Chưa có lượt ghi nhận nào trong phạm vi này.</p>
          </div>
        ) : (
          <ul className="honors-list" aria-label="Danh sách thành viên đóng góp">
            {items.map((item) => (
              <li key={item.contributionId} className="honors-item">
                <span className="honors-icon" aria-hidden="true">
                  <Award size={16} />
                </span>
                <div className="honors-body">
                  <strong>{item.contributorName}</strong>
                  <span className="muted-text">{item.campaignName}</span>
                </div>
                <span className="honors-date">
                  <Calendar size={13} aria-hidden="true" />
                  <span>{formatIsoDateVi(item.transferredDate)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}

        {honorsQuery.hasNextPage && (
          <div className="funds-load-more">
            <Button
              variant="secondary"
              size="sm"
              disabled={honorsQuery.isFetchingNextPage}
              onClick={() => void honorsQuery.fetchNextPage()}
            >
              {honorsQuery.isFetchingNextPage ? 'Đang tải thêm…' : 'Xem thêm'}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
