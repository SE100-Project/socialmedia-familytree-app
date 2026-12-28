import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Award,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  EyeOff,
  FileSearch,
  Plus,
  Receipt,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { FormEvent, useMemo, useState } from 'react';
import { ApiError } from '../../lib/api';
import {
  CONTRIBUTION_STATUS_LABELS,
  formatIsoDateVi,
  formatVnd,
  FUND_QUERY_KEYS,
  fundsApi,
  type CampaignView,
  type ContributionListScope,
  type ContributionStatus,
  type ContributionView,
  type FundView,
} from '../../lib/funds-api';
import { getManagedBranchIds, useMe } from '../../lib/me';
import { Button, FormField, Modal, useToast } from '../ui';
import { VoucherListViewer } from './VoucherListViewer';

const STATUS_BADGE_CLASS: Record<ContributionStatus, string> = {
  PENDING: 'badge-accent',
  APPROVED: 'badge-success',
  REJECTED: 'badge-muted',
};

interface ContributionsSectionProps {
  canReviewAny: boolean;
  isClanHead: boolean;
  allFunds: FundView[];
  allCampaigns: CampaignView[];
  scope: ContributionListScope;
  onScopeChange: (scope: ContributionListScope) => void;
  selectedContributionId: string | null;
  onSelectContribution: (id: string | null) => void;
  onOpenCreateContribution: (campaignId?: string) => void;
  onOpenHonors: (campaignId?: string) => void;
  onOpenTransaction: (transactionId: string) => void;
}

export function ContributionsSection({
  canReviewAny,
  isClanHead,
  allFunds,
  allCampaigns,
  scope,
  onScopeChange,
  selectedContributionId,
  onSelectContribution,
  onOpenCreateContribution,
  onOpenHonors,
  onOpenTransaction,
}: ContributionsSectionProps) {
  const { user } = useMe();
  const queryClient = useQueryClient();
  const toast = useToast();
  const managedBranchIds = getManagedBranchIds(user);

  const effectiveScope: ContributionListScope = canReviewAny ? scope : 'mine';
  const [statusByScope, setStatusByScope] = useState<
    Record<ContributionListScope, ContributionStatus | ''>
  >({
    managed: 'PENDING',
    mine: '',
  });
  const statusFilter = statusByScope[effectiveScope];
  const setStatusFilter = (next: ContributionStatus | '') =>
    setStatusByScope((prev) => ({ ...prev, [effectiveScope]: next }));
  const [fundFilter, setFundFilter] = useState('');
  const [campaignFilter, setCampaignFilter] = useState('');

  // Reject form inside review modal
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [reviewConflict, setReviewConflict] = useState(false);

  const listQuery = useInfiniteQuery({
    queryKey: FUND_QUERY_KEYS.contributions(
      effectiveScope,
      statusFilter,
      fundFilter,
      campaignFilter,
    ),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      fundsApi.listContributions({
        scope: effectiveScope,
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

  const detailQuery = useQuery({
    queryKey: FUND_QUERY_KEYS.contributionDetail(selectedContributionId ?? ''),
    enabled: Boolean(selectedContributionId),
    queryFn: () => fundsApi.getContribution(selectedContributionId!),
  });

  const activeItem = detailQuery.data ?? items.find((i) => i.id === selectedContributionId) ?? null;

  const approveMutation = useMutation({
    mutationFn: (id: string) => fundsApi.approveContribution(id),
    onSuccess: (updated) => {
      toast.show(
        'success',
        `Đã xác nhận đóng góp ${formatVnd(updated.amount)} và ghi nhận khoản thu vào sổ quỹ.`,
      );
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.contributionsRoot() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.contributionDetail(updated.id) }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.options() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.lists() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.summaries() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.campaignsRoot() }),
        queryClient.invalidateQueries({ queryKey: ['funds', 'honors'] }),
      ]);
      setReviewError('');
      setReviewConflict(false);
      setRejectOpen(false);
      onSelectContribution(null);
    },
    onError: (err) => {
      const msg =
        err instanceof ApiError
          ? err.message
          : 'Không thể xác nhận yêu cầu đóng góp. Vui lòng thử lại.';
      setReviewError(msg);
      setReviewConflict(err instanceof ApiError && err.status === 409);
    },
  });

  const rejectMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      fundsApi.rejectContribution(id, reason),
    onSuccess: (_data, variables) => {
      toast.show('success', 'Đã từ chối yêu cầu đóng góp.');
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.contributionsRoot() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.contributionDetail(variables.id) }),
      ]);
      setRejectOpen(false);
      setRejectReason('');
      setRejectError('');
      setReviewError('');
      setReviewConflict(false);
      onSelectContribution(null);
    },
    onError: (err) => {
      const msg =
        err instanceof ApiError
          ? err.message
          : 'Không thể từ chối yêu cầu đóng góp. Vui lòng thử lại.';
      setReviewError(msg);
      setReviewConflict(err instanceof ApiError && err.status === 409);
    },
  });

  const honorConsentMutation = useMutation({
    mutationFn: ({ id, honorConsent }: { id: string; honorConsent: boolean }) =>
      fundsApi.updateHonorConsent(id, honorConsent),
    onSuccess: (updated) => {
      toast.show(
        'success',
        updated.honorConsent
          ? 'Đã bật hiển thị tên trong danh sách ghi nhận đóng góp.'
          : 'Đã ẩn tên khỏi danh sách ghi nhận đóng góp.',
      );
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.contributionsRoot() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.contributionDetail(updated.id) }),
        queryClient.invalidateQueries({ queryKey: ['funds', 'honors'] }),
      ]);
    },
    onError: (err) => {
      toast.show(
        'error',
        err instanceof ApiError
          ? err.message
          : 'Không thể cập nhật lựa chọn hiện tên. Vui lòng thử lại.',
      );
    },
  });

  function isProxyItem(item: ContributionView): boolean {
    if (isClanHead || !item.canReview) return false;
    const fund = allFunds.find((f) => f.id === item.fundId);
    if (!fund) return false;
    return (
      fund.scope === 'CLAN' ||
      (Boolean(fund.branchId) && !managedBranchIds.includes(fund.branchId!))
    );
  }

  function handleScopeSwitch(next: ContributionListScope) {
    onScopeChange(next);
  }

  function closeDetailModal() {
    if (approveMutation.isPending || rejectMutation.isPending) return;
    setRejectOpen(false);
    setRejectReason('');
    setRejectError('');
    setReviewError('');
    setReviewConflict(false);
    onSelectContribution(null);
  }

  function handleRejectSubmit(event: FormEvent) {
    event.preventDefault();
    if (!activeItem) return;
    const trimmed = rejectReason.trim();
    if (!trimmed) {
      setRejectError('Vui lòng nhập lý do từ chối.');
      return;
    }
    if (trimmed.length > 500) {
      setRejectError('Lý do từ chối không được vượt quá 500 ký tự.');
      return;
    }
    setRejectError('');
    if (!rejectMutation.isPending) {
      rejectMutation.mutate({ id: activeItem.id, reason: trimmed });
    }
  }

  const hasFilters = Boolean(statusFilter || fundFilter || campaignFilter);
  const filteredCampaigns = fundFilter
    ? allCampaigns.filter((c) => c.fundId === fundFilter)
    : allCampaigns;

  return (
    <div className="stack-md">
      <div className="contrib-toolbar">
        {canReviewAny ? (
          <div className="contrib-segmented" role="tablist" aria-label="Góc nhìn đóng góp">
            <button
              type="button"
              role="tab"
              aria-selected={effectiveScope === 'managed'}
              className={`contrib-segment-btn${effectiveScope === 'managed' ? ' is-active' : ''}`}
              onClick={() => handleScopeSwitch('managed')}
            >
              <ClipboardCheck size={15} aria-hidden="true" />
              <span>Hàng đợi đối chiếu</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveScope === 'mine'}
              className={`contrib-segment-btn${effectiveScope === 'mine' ? ' is-active' : ''}`}
              onClick={() => handleScopeSwitch('mine')}
            >
              <Receipt size={15} aria-hidden="true" />
              <span>Đóng góp của tôi</span>
            </button>
          </div>
        ) : (
          <h2 className="funds-subsection-title">Đóng góp của tôi</h2>
        )}

        <div className="funds-page-toolbar">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onOpenHonors(campaignFilter || undefined)}
          >
            <Award size={15} aria-hidden="true" />
            <span>Danh sách ghi nhận</span>
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => onOpenCreateContribution(campaignFilter || undefined)}
          >
            <Plus size={15} aria-hidden="true" />
            <span>Gửi đóng góp</span>
          </Button>
        </div>
      </div>

      <div className="funds-filter-bar">
        <label className="funds-filter-field">
          <span>Trạng thái</span>
          <select
            className="ui-input"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ContributionStatus | '')}
          >
            <option value="">Tất cả trạng thái</option>
            <option value="PENDING">Chờ đối chiếu</option>
            <option value="APPROVED">Đã xác nhận</option>
            <option value="REJECTED">Đã từ chối</option>
          </select>
        </label>

        <label className="funds-filter-field">
          <span>Quỹ</span>
          <select
            className="ui-input"
            value={fundFilter}
            onChange={(e) => {
              setFundFilter(e.target.value);
              setCampaignFilter('');
            }}
          >
            <option value="">Tất cả quỹ</option>
            {allFunds.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>

        <label className="funds-filter-field">
          <span>Đợt huy động</span>
          <select
            className="ui-input"
            value={campaignFilter}
            onChange={(e) => setCampaignFilter(e.target.value)}
          >
            <option value="">Tất cả đợt</option>
            {filteredCampaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>

        {hasFilters && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setStatusFilter('');
              setFundFilter('');
              setCampaignFilter('');
            }}
          >
            <X size={14} aria-hidden="true" />
            <span>Xóa bộ lọc</span>
          </Button>
        )}
      </div>

      {listQuery.isLoading ? (
        <div className="funds-skeleton-grid" aria-busy="true" aria-label="Đang tải đóng góp">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="card fund-skeleton-card" aria-hidden="true">
              <span className="fund-skeleton-bar fund-skeleton-bar--short" />
              <span className="fund-skeleton-bar fund-skeleton-bar--title" />
              <span className="fund-skeleton-bar fund-skeleton-bar--long" />
            </div>
          ))}
        </div>
      ) : listQuery.isError && items.length === 0 ? (
        <div className="card funds-state-box">
          <p className="funds-state-title">Không thể tải danh sách đóng góp</p>
          <p className="muted-text">
            {listQuery.error instanceof Error ? listQuery.error.message : 'Vui lòng thử lại.'}
          </p>
          <Button variant="secondary" size="sm" onClick={() => void listQuery.refetch()}>
            Thử lại
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="card funds-state-box">
          <Receipt size={28} aria-hidden="true" className="muted-text" />
          <p className="funds-state-title">
            {effectiveScope === 'managed'
              ? statusFilter === 'PENDING'
                ? 'Không có yêu cầu đóng góp nào đang chờ đối chiếu'
                : 'Chưa có yêu cầu đóng góp nào phù hợp'
              : 'Bạn chưa gửi yêu cầu đóng góp nào'}
          </p>
          <p className="muted-text">
            {effectiveScope === 'managed'
              ? 'Khi thành viên khai báo khoản chuyển kèm biên lai, yêu cầu sẽ xuất hiện tại đây.'
              : 'Sau khi chuyển khoản ngoài hệ thống, hãy gửi thông tin và biên lai để người quản lý đối chiếu.'}
          </p>
        </div>
      ) : (
        <div className="stack-md">
          <div className="contrib-list">
            {items.map((item) => {
              const proxy = isProxyItem(item);
              const selfPending =
                effectiveScope === 'managed' && item.status === 'PENDING' && !item.canReview;
              return (
                <article key={item.id} className="card contrib-card">
                  <div className="contrib-card-top">
                    <div style={{ minWidth: 0 }}>
                      <div className="fund-card-badges">
                        <span className={`badge ${STATUS_BADGE_CLASS[item.status]}`}>
                          {CONTRIBUTION_STATUS_LABELS[item.status]}
                        </span>
                        <span className="badge badge-muted">{item.fundName}</span>
                        {proxy && (
                          <span className="badge badge-info">Xử lý thay cho Trưởng họ</span>
                        )}
                      </div>
                      <h3 className="contrib-card-title">{item.campaignName}</h3>
                      <p className="contrib-card-meta">
                        <strong>{item.contributorName}</strong> · Ngày chuyển:{' '}
                        {formatIsoDateVi(item.transferredDate)} · {item.receipts.length} biên lai
                      </p>
                    </div>
                    <div className="contrib-card-amount">{formatVnd(item.amount)}</div>
                  </div>

                  {item.transferContent && (
                    <p className="contrib-card-content">
                      Nội dung chuyển: <span>{item.transferContent}</span>
                    </p>
                  )}

                  {item.status === 'REJECTED' && item.decision?.reason && (
                    <div className="contrib-reject-note" role="note">
                      <strong>Lý do từ chối:</strong> {item.decision.reason}
                      {item.decision.decidedByName ? (
                        <span className="contrib-reject-meta">
                          {' '}
                          ({item.decision.decidedByName})
                        </span>
                      ) : null}
                    </div>
                  )}

                  {selfPending && (
                    <div className="funds-warning-box" role="note">
                      <ShieldAlert size={15} aria-hidden="true" />
                      <span>Bạn không thể tự xử lý yêu cầu của chính mình.</span>
                    </div>
                  )}

                  <div className="fund-card-actions">
                    <Button
                      variant={item.canReview ? 'primary' : 'secondary'}
                      size="sm"
                      onClick={() => {
                        setReviewError('');
                        setReviewConflict(false);
                        setRejectOpen(false);
                        onSelectContribution(item.id);
                      }}
                    >
                      <FileSearch size={14} aria-hidden="true" />
                      <span>{item.canReview ? 'Đối chiếu biên lai' : 'Xem chi tiết'}</span>
                    </Button>

                    {effectiveScope === 'mine' && item.status !== 'REJECTED' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={honorConsentMutation.isPending}
                        onClick={() =>
                          honorConsentMutation.mutate({
                            id: item.id,
                            honorConsent: !item.honorConsent,
                          })
                        }
                      >
                        {item.honorConsent ? (
                          <>
                            <EyeOff size={14} aria-hidden="true" />
                            <span>Ẩn tên ghi nhận</span>
                          </>
                        ) : (
                          <>
                            <Eye size={14} aria-hidden="true" />
                            <span>Hiện tên ghi nhận</span>
                          </>
                        )}
                      </Button>
                    )}

                    {item.transactionId && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onOpenTransaction(item.transactionId!)}
                      >
                        <Receipt size={14} aria-hidden="true" />
                        <span>Xem giao dịch thu</span>
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {listQuery.hasNextPage && (
            <div className="funds-load-more">
              <Button
                variant="secondary"
                disabled={listQuery.isFetchingNextPage}
                onClick={() => void listQuery.fetchNextPage()}
              >
                {listQuery.isFetchingNextPage ? 'Đang tải thêm…' : 'Xem thêm yêu cầu'}
              </Button>
              {listQuery.isFetchNextPageError && (
                <span className="funds-load-more-error" role="alert">
                  Không tải thêm được danh sách. Vui lòng thử lại.
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Modal chi tiết & đối chiếu đóng góp */}
      <Modal
        isOpen={Boolean(selectedContributionId)}
        onClose={closeDetailModal}
        title={activeItem?.canReview ? 'Đối chiếu yêu cầu đóng góp' : 'Chi tiết yêu cầu đóng góp'}
        footer={
          activeItem?.canReview && !rejectOpen ? (
            <div className="funds-modal-footer">
              <Button
                variant="danger"
                size="sm"
                disabled={approveMutation.isPending}
                onClick={() => {
                  setRejectError('');
                  setRejectOpen(true);
                }}
              >
                <XCircle size={14} aria-hidden="true" />
                <span>Từ chối</span>
              </Button>
              <Button
                variant="primary"
                size="sm"
                isLoading={approveMutation.isPending}
                onClick={() => {
                  setReviewError('');
                  setReviewConflict(false);
                  if (!approveMutation.isPending) approveMutation.mutate(activeItem.id);
                }}
              >
                <CheckCircle2 size={14} aria-hidden="true" />
                <span>Xác nhận đóng góp</span>
              </Button>
            </div>
          ) : (
            <div className="funds-modal-footer">
              {rejectOpen ? (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={rejectMutation.isPending}
                    onClick={() => setRejectOpen(false)}
                  >
                    Quay lại
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    type="submit"
                    form="reject-contrib-form"
                    isLoading={rejectMutation.isPending}
                  >
                    Xác nhận từ chối
                  </Button>
                </>
              ) : (
                <Button variant="primary" size="sm" onClick={closeDetailModal}>
                  Đóng
                </Button>
              )}
            </div>
          )
        }
      >
        {detailQuery.isLoading && !activeItem ? (
          <div className="funds-state-box" aria-busy="true">
            <p className="muted-text">Đang tải thông tin yêu cầu…</p>
          </div>
        ) : detailQuery.isError && !activeItem ? (
          <div className="funds-state-box">
            <p className="funds-state-title">Không tìm thấy yêu cầu đóng góp</p>
            <p className="muted-text">
              {detailQuery.error instanceof Error
                ? detailQuery.error.message
                : 'Yêu cầu không tồn tại hoặc nằm ngoài phạm vi bạn được xem.'}
            </p>
          </div>
        ) : activeItem ? (
          <div className="stack-md">
            {reviewError && (
              <div className="alert alert-error" role="alert">
                <span>{reviewError}</span>
                {reviewConflict && (
                  <div className="funds-error-actions">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        void Promise.all([
                          queryClient.invalidateQueries({
                            queryKey: FUND_QUERY_KEYS.contributionsRoot(),
                          }),
                          queryClient.invalidateQueries({
                            queryKey: FUND_QUERY_KEYS.contributionDetail(activeItem.id),
                          }),
                          queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.options() }),
                          queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.lists() }),
                          queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.summaries() }),
                          queryClient.invalidateQueries({
                            queryKey: FUND_QUERY_KEYS.campaignsRoot(),
                          }),
                          queryClient.invalidateQueries({ queryKey: ['funds', 'honors'] }),
                        ]);
                        closeDetailModal();
                      }}
                    >
                      Tải lại danh sách
                    </Button>
                  </div>
                )}
              </div>
            )}

            <div className="tx-detail-summary">
              <div className="fund-card-badges">
                <span className={`badge ${STATUS_BADGE_CLASS[activeItem.status]}`}>
                  {CONTRIBUTION_STATUS_LABELS[activeItem.status]}
                </span>
                <span className="badge badge-muted">{activeItem.fundName}</span>
                {isProxyItem(activeItem) && (
                  <span className="badge badge-info">Xử lý thay cho Trưởng họ</span>
                )}
              </div>
              <div className="tx-detail-amount">{formatVnd(activeItem.amount)}</div>
              <dl className="tx-detail-meta">
                <div>
                  <dt>Đợt huy động</dt>
                  <dd>{activeItem.campaignName}</dd>
                </div>
                <div>
                  <dt>Người đóng góp</dt>
                  <dd>{activeItem.contributorName}</dd>
                </div>
                <div>
                  <dt>Ngày chuyển tiền</dt>
                  <dd>{formatIsoDateVi(activeItem.transferredDate)}</dd>
                </div>
                <div>
                  <dt>Nội dung chuyển</dt>
                  <dd>{activeItem.transferContent ?? '—'}</dd>
                </div>
                <div>
                  <dt>Hiện tên ghi nhận</dt>
                  <dd>{activeItem.honorConsent ? 'Có đồng ý' : 'Không hiển thị tên'}</dd>
                </div>
              </dl>
            </div>

            {activeItem.decision && (
              <div
                className={
                  activeItem.decision.approved ? 'funds-readonly-note' : 'contrib-reject-note'
                }
              >
                <p>
                  <strong>
                    {activeItem.decision.approved ? 'Đã xác nhận bởi:' : 'Đã từ chối bởi:'}
                  </strong>{' '}
                  {activeItem.decision.decidedByName}
                </p>
                {activeItem.decision.reason && (
                  <p>
                    <strong>Lý do:</strong> {activeItem.decision.reason}
                  </p>
                )}
              </div>
            )}

            {activeItem.status === 'PENDING' && !activeItem.canReview && (
              <div className="funds-warning-box" role="note">
                <ShieldAlert size={16} aria-hidden="true" />
                <span>
                  {effectiveScope === 'managed'
                    ? 'Bạn không thể tự xử lý yêu cầu đóng góp của chính mình.'
                    : 'Yêu cầu đang chờ người quản lý quỹ đối chiếu biên lai.'}
                </span>
              </div>
            )}

            <section className="stack-sm">
              <h3 className="funds-subsection-title">Biên lai chuyển tiền</h3>
              <VoucherListViewer
                key={activeItem.id}
                items={activeItem.receipts}
                emptyText="Không có biên lai đính kèm."
              />
            </section>

            {(activeItem.transactionId ||
              (effectiveScope === 'mine' && activeItem.status !== 'REJECTED')) && (
              <div className="fund-card-actions">
                {effectiveScope === 'mine' && activeItem.status !== 'REJECTED' && (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={honorConsentMutation.isPending}
                    onClick={() =>
                      honorConsentMutation.mutate({
                        id: activeItem.id,
                        honorConsent: !activeItem.honorConsent,
                      })
                    }
                  >
                    {activeItem.honorConsent ? (
                      <>
                        <EyeOff size={14} aria-hidden="true" />
                        <span>Ẩn tên ghi nhận</span>
                      </>
                    ) : (
                      <>
                        <Eye size={14} aria-hidden="true" />
                        <span>Hiện tên ghi nhận</span>
                      </>
                    )}
                  </Button>
                )}
                {activeItem.transactionId && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      const txId = activeItem.transactionId!;
                      setRejectOpen(false);
                      setRejectReason('');
                      setRejectError('');
                      setReviewError('');
                      setReviewConflict(false);
                      onOpenTransaction(txId);
                    }}
                  >
                    <Receipt size={14} aria-hidden="true" />
                    <span>Xem giao dịch thu &amp; lịch sử</span>
                  </Button>
                )}
              </div>
            )}

            {rejectOpen && activeItem.canReview && (
              <form
                id="reject-contrib-form"
                onSubmit={handleRejectSubmit}
                noValidate
                className="stack-sm contrib-reject-form"
              >
                <FormField
                  label="Lý do từ chối"
                  htmlFor="reject-contrib-reason"
                  errorId="reject-contrib-reason-error"
                  required
                  error={rejectError}
                >
                  <textarea
                    id="reject-contrib-reason"
                    className={`ui-input${rejectError ? ' has-error' : ''}`}
                    rows={3}
                    maxLength={500}
                    value={rejectReason}
                    aria-invalid={Boolean(rejectError)}
                    aria-describedby={rejectError ? 'reject-contrib-reason-error' : undefined}
                    placeholder="VD: Không tìm thấy khoản tiền tương ứng trong sao kê"
                    onChange={(e) => {
                      setRejectReason(e.target.value);
                      if (rejectError) setRejectError('');
                    }}
                  />
                  <span className="funds-char-count" aria-hidden="true">
                    {rejectReason.length}/500
                  </span>
                </FormField>
              </form>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
