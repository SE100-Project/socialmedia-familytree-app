import {
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Info,
  Receipt,
  RefreshCw,
  ShieldAlert,
  ZoomIn,
} from 'lucide-react';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../../lib/api';
import { invalidateFundLedger } from '../../lib/fund-ledger-api';
import {
  formatFileSize,
  formatIsoDateVi,
  FUND_QUERY_KEYS,
  fundsApi,
  type ContributionReceipt,
  type ContributionView,
  type FundView,
  type PaginatedResult,
} from '../../lib/funds-api';
import { useLanguage, useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { mediaApi } from '../../lib/media-api';
import { getManagedBranchIds, useMe } from '../../lib/me';
import { PhotoViewer } from '../feed/PhotoViewer';
import { Button, Dialog, FormField, useToast } from '../ui';
import {
  CONTRIBUTION_STATUS_META,
  formatFundError,
  formatMoney,
} from './fund-format';
import './funds.css';

function findCachedContribution(
  queryClient: QueryClient,
  contributionId: string,
): ContributionView | undefined {
  const cachedDetail = queryClient.getQueryData<ContributionView>(
    FUND_QUERY_KEYS.contributionDetail(contributionId),
  );
  if (cachedDetail) return cachedDetail;

  const queries = queryClient.getQueriesData<unknown>({
    queryKey: FUND_QUERY_KEYS.contributionsRoot(),
  });
  for (const [, data] of queries) {
    if (!data) continue;
    if (Array.isArray(data)) {
      const match = (data as ContributionView[]).find((item) => item?.id === contributionId);
      if (match) return match;
    } else if (typeof data === 'object') {
      const maybePages = (data as InfiniteData<PaginatedResult<ContributionView>>).pages;
      if (Array.isArray(maybePages)) {
        for (const page of maybePages) {
          const match = page?.items?.find((item) => item?.id === contributionId);
          if (match) return match;
        }
      }
      const maybeItems = (data as PaginatedResult<ContributionView>).items;
      if (Array.isArray(maybeItems)) {
        const match = maybeItems.find((item) => item?.id === contributionId);
        if (match) return match;
      }
    }
  }
  return undefined;
}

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

export interface ReviewContributionDialogProps {
  contributionId: string | null;
  initialContribution?: ContributionView | null;
  isClanHead: boolean;
  allFunds: FundView[];
  allowHonorToggle: boolean;
  onClose: () => void;
  onOpenTransaction: (transactionId: string) => void;
}

export function ReviewContributionDialog({
  contributionId,
  initialContribution,
  isClanHead,
  allFunds,
  allowHonorToggle,
  onClose,
  onOpenTransaction,
}: ReviewContributionDialogProps) {
  const { user } = useMe();
  const t = useT();
  const language = useLanguage();
  const toast = useToast();
  const queryClient = useQueryClient();
  const managedBranchIds = getManagedBranchIds(user);

  const [statementChecked, setStatementChecked] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [reviewConflict, setReviewConflict] = useState(false);

  const [receiptIndex, setReceiptIndex] = useState(0);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [pdfOpening, setPdfOpening] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const [pdfFallback, setPdfFallback] = useState<{ fileName: string; url: string } | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setStatementChecked(false);
    setRejectOpen(false);
    setRejectReason('');
    setRejectError('');
    setReviewError('');
    setReviewConflict(false);
    setReceiptIndex(0);
    setZoomOpen(false);
    setPdfError('');
    setPdfFallback(null);
    setImageFailed(false);
  }, [contributionId]);

  const cachedItem = useMemo(() => {
    if (!contributionId) return undefined;
    if (initialContribution && initialContribution.id === contributionId) {
      return initialContribution;
    }
    return findCachedContribution(queryClient, contributionId);
  }, [contributionId, initialContribution, queryClient]);

  const detailQuery = useQuery({
    queryKey: FUND_QUERY_KEYS.contributionDetail(contributionId ?? ''),
    enabled: Boolean(contributionId),
    queryFn: () => fundsApi.getContribution(contributionId!),
    placeholderData: cachedItem,
  });

  const activeItem = detailQuery.data ?? cachedItem ?? null;
  const receipts: ContributionReceipt[] = activeItem?.receipts ?? [];
  const safeReceiptIndex =
    receipts.length > 0 ? Math.min(Math.max(0, receiptIndex), receipts.length - 1) : 0;
  const currentReceipt = receipts[safeReceiptIndex] ?? null;
  const isCurrentPdf = currentReceipt?.mimeType === 'application/pdf';

  const currentMediaUrlQuery = useQuery({
    queryKey: ['media', 'voucher-url', currentReceipt?.mediaId ?? ''],
    enabled: Boolean(contributionId && currentReceipt?.mediaId && !isCurrentPdf),
    staleTime: 10 * 60_000,
    queryFn: () => mediaApi.getDownloadUrl(currentReceipt!.mediaId!, 'original'),
  });

  useEffect(() => {
    setImageFailed(false);
    setPdfError('');
    setPdfFallback(null);
  }, [safeReceiptIndex, currentReceipt?.mediaId]);

  const approveMutation = useMutation({
    mutationFn: (id: string) => fundsApi.approveContribution(id),
    onSuccess: (updated) => {
      toast.show(
        'success',
        t('Đã xác nhận đóng góp {amount} và ghi nhận khoản thu vào sổ quỹ.', {
          amount: formatMoney(updated.amount, language),
        }),
      );
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.contributionsRoot() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.contributionDetail(updated.id) }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.options() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.lists() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.summaries() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.campaignsRoot() }),
        queryClient.invalidateQueries({ queryKey: ['funds', 'honors'] }),
        invalidateFundLedger(queryClient),
      ]);
      setReviewError('');
      setReviewConflict(false);
      setRejectOpen(false);
      onClose();
    },
    onError: (err) => {
      setReviewError(formatFundError(err));
      setReviewConflict(err instanceof ApiError && err.status === 409);
    },
  });

  const rejectMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      fundsApi.rejectContribution(id, reason),
    onSuccess: (_data, variables) => {
      toast.show('success', t('Đã từ chối yêu cầu đóng góp.'));
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.contributionsRoot() }),
        queryClient.invalidateQueries({
          queryKey: FUND_QUERY_KEYS.contributionDetail(variables.id),
        }),
      ]);
      setRejectOpen(false);
      setRejectReason('');
      setRejectError('');
      setReviewError('');
      setReviewConflict(false);
      onClose();
    },
    onError: (err) => {
      setReviewError(formatFundError(err));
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

  const busy = approveMutation.isPending || rejectMutation.isPending;

  function closeDialog() {
    if (busy) return;
    setZoomOpen(false);
    setRejectOpen(false);
    setRejectReason('');
    setRejectError('');
    setReviewError('');
    setReviewConflict(false);
    onClose();
  }

  function handleRejectSubmit(event: FormEvent) {
    event.preventDefault();
    if (!activeItem) return;
    const trimmed = rejectReason.trim();
    if (!trimmed) {
      setRejectError('Vui lòng nhập lý do từ chối.');
      window.setTimeout(() => document.getElementById('reject-contrib-reason')?.focus(), 0);
      return;
    }
    if (trimmed.length > 500) {
      setRejectError('Lý do từ chối không được vượt quá 500 ký tự.');
      window.setTimeout(() => document.getElementById('reject-contrib-reason')?.focus(), 0);
      return;
    }
    setRejectError('');
    if (!rejectMutation.isPending) {
      rejectMutation.mutate({ id: activeItem.id, reason: trimmed });
    }
  }

  async function handleOpenPdf(receipt: ContributionReceipt) {
    if (!receipt.mediaId) return;
    setPdfOpening(true);
    setPdfError('');
    setPdfFallback(null);
    try {
      const res = await mediaApi.getDownloadUrl(receipt.mediaId, 'original');
      const opened = window.open(res.url, '_blank', 'noopener,noreferrer');
      if (!opened) {
        setPdfFallback({ fileName: receipt.fileName, url: res.url });
      }
    } catch (err) {
      setPdfError(formatFundError(err));
    } finally {
      setPdfOpening(false);
    }
  }

  const statusMeta = activeItem ? CONTRIBUTION_STATUS_META[activeItem.status] : null;
  const StatusIcon = statusMeta?.icon;
  const loadedImageUrl = currentMediaUrlQuery.data?.url ?? null;

  const title = activeItem?.canReview ? t('Đối chiếu khoản góp') : t('Chi tiết khoản góp');

  const footer =
    activeItem?.canReview && !rejectOpen ? (
      <div key="review" className="fd-review-footer">
        <Button
          type="button"
          variant="danger"
          disabled={approveMutation.isPending}
          onClick={() => {
            setRejectError('');
            setRejectOpen(true);
            window.setTimeout(() => document.getElementById('reject-contrib-reason')?.focus(), 0);
          }}
        >
          {t('Không khớp')}
        </Button>

        <div className="fd-review-footer-right">
          <Button type="button" variant="secondary" disabled={busy} onClick={closeDialog}>
            {t('Để sau')}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!statementChecked || approveMutation.isPending}
            isLoading={approveMutation.isPending}
            onClick={() => {
              setReviewError('');
              setReviewConflict(false);
              if (!approveMutation.isPending && statementChecked) {
                approveMutation.mutate(activeItem.id);
              }
            }}
          >
            <Check size={16} aria-hidden="true" />
            <span>{t('Xác nhận đã nhận')}</span>
          </Button>
        </div>
      </div>
    ) : activeItem?.canReview && rejectOpen ? (
      <div key="reject" className="fd-dlg-footer">
        <Button
          type="button"
          variant="secondary"
          disabled={rejectMutation.isPending}
          onClick={() => {
            setRejectOpen(false);
            setRejectError('');
          }}
        >
          {t('Quay lại')}
        </Button>
        <Button
          variant="danger"
          type="submit"
          form="reject-contrib-form"
          isLoading={rejectMutation.isPending}
        >
          {t('Xác nhận không khớp')}
        </Button>
      </div>
    ) : (
      <div key="readonly" className="fd-dlg-footer">
        <Button type="button" variant="primary" onClick={closeDialog}>
          {t('Đóng')}
        </Button>
      </div>
    );

  return (
    <>
      <Dialog
        isOpen={Boolean(contributionId)}
        onClose={() => {
          if (!zoomOpen) closeDialog();
        }}
        title={title}
        size="lg"
        mobile="full"
        footer={footer}
      >
        {detailQuery.isLoading && !activeItem ? (
          <div className="fd-empty-inline" aria-busy="true">
            <span className="fd-skel-bar fd-skel-bar--md" aria-hidden="true" />
            <p className="fd-tbl-sub">{t('Đang tải thông tin yêu cầu…')}</p>
          </div>
        ) : detailQuery.isError && !activeItem ? (
          <div className="fd-err-box" role="alert">
            <p className="fd-err-title">{t('Không tìm thấy yêu cầu đóng góp')}</p>
            <p className="fd-err-desc">
              {translateServerMessage(t, formatFundError(detailQuery.error))}
            </p>
          </div>
        ) : activeItem ? (
          <div className="fd-dlg-form">
            {reviewError && (
              <div className="alert alert-error" role="alert">
                <span>{translateServerMessage(t, reviewError)}</span>
                {reviewConflict && (
                  <div className="fd-dlg-conflict">
                    <Button
                      type="button"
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
                          invalidateFundLedger(queryClient),
                        ]);
                        closeDialog();
                      }}
                    >
                      {t('Tải lại danh sách')}
                    </Button>
                  </div>
                )}
              </div>
            )}

            <div className="fd-review-grid">
              {/* Cột trái: Biên lai */}
              <section className="fd-review-receipt" aria-label={t('Biên lai')}>
                <div className="fd-review-receipt-head">
                  <span className="fd-review-receipt-title">
                    {currentReceipt ? currentReceipt.fileName : t('Biên lai')}
                  </span>

                  {receipts.length > 1 && (
                    <div className="fd-review-pager">
                      <button
                        type="button"
                        className="fd-more-btn"
                        aria-label={t('Biên lai trước')}
                        onClick={() =>
                          setReceiptIndex((idx) => (idx - 1 + receipts.length) % receipts.length)
                        }
                      >
                        <ChevronLeft size={18} aria-hidden="true" />
                      </button>
                      <span className="fd-review-pager-count">
                        {safeReceiptIndex + 1}/{receipts.length}
                      </span>
                      <button
                        type="button"
                        className="fd-more-btn"
                        aria-label={t('Biên lai tiếp theo')}
                        onClick={() => setReceiptIndex((idx) => (idx + 1) % receipts.length)}
                      >
                        <ChevronRight size={18} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>

                {!currentReceipt ? (
                  <div className="fd-review-stage">
                    <p className="fd-tbl-sub">{t('Không có biên lai đính kèm.')}</p>
                  </div>
                ) : !currentReceipt.mediaId ? (
                  <div className="fd-review-stage">
                    <span className="badge badge-muted">{t('Không còn tệp')}</span>
                  </div>
                ) : isCurrentPdf ? (
                  <div className="fd-review-stage">
                    <div className="fd-review-pdf">
                      <FileText size={32} aria-hidden="true" />
                      <span className="fd-voucher-name">{currentReceipt.fileName}</span>
                      {currentReceipt.sizeBytes && (
                        <span className="fd-voucher-meta">
                          {formatFileSize(currentReceipt.sizeBytes)}
                        </span>
                      )}
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        isLoading={pdfOpening}
                        onClick={() => void handleOpenPdf(currentReceipt)}
                      >
                        <ExternalLink size={15} aria-hidden="true" />
                        <span>{t('Mở tệp PDF')}</span>
                      </Button>
                      {pdfError && (
                        <p className="ui-field-error" role="alert">
                          {translateServerMessage(t, pdfError)}
                        </p>
                      )}
                      {pdfFallback && (
                        <a href={pdfFallback.url} target="_blank" rel="noopener noreferrer">
                          {t('Mở tệp PDF tại đây')}
                        </a>
                      )}
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="fd-review-stage">
                      {currentMediaUrlQuery.isLoading ? (
                        <span className="fd-tbl-sub">{t('Đang tải ảnh…')}</span>
                      ) : currentMediaUrlQuery.isError || imageFailed || !loadedImageUrl ? (
                        <div className="fd-review-pdf">
                          <p className="fd-tbl-sub">{t('Không thể hiển thị ảnh')}</p>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setImageFailed(false);
                              void currentMediaUrlQuery.refetch();
                            }}
                          >
                            <RefreshCw size={14} aria-hidden="true" />
                            <span>{t('Tải lại')}</span>
                          </Button>
                        </div>
                      ) : (
                        <img
                          src={loadedImageUrl}
                          alt={currentReceipt.fileName}
                          className="fd-review-img"
                          onError={() => setImageFailed(true)}
                        />
                      )}
                    </div>

                    {loadedImageUrl && !imageFailed && (
                      <div>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => setZoomOpen(true)}
                        >
                          <ZoomIn size={15} aria-hidden="true" />
                          <span>{t('Phóng to')}</span>
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </section>

              {/* Cột phải: Thông tin khai báo */}
              <section className="fd-review-info" aria-label={t('Thông tin khai báo')}>
                <div className="fd-camp-badges">
                  <h3 className="fd-review-section-title">{t('Thông tin khai báo')}</h3>
                  {!activeItem.canReview && statusMeta && StatusIcon && (
                    <span className={`badge badge-${statusMeta.tone} fd-badge`}>
                      <StatusIcon size={14} aria-hidden="true" />
                      <span>{t(statusMeta.labelKey)}</span>
                    </span>
                  )}
                  {isProxyContribution(activeItem, isClanHead, allFunds, managedBranchIds) && (
                    <span className="badge badge-info fd-badge">{t('Thay Trưởng họ')}</span>
                  )}
                </div>

                <dl className="fd-info-list">
                  <div className="fd-info-row">
                    <dt>{t('Người góp')}</dt>
                    <dd>{activeItem.contributorName}</dd>
                  </div>
                  <div className="fd-info-row">
                    <dt>{t('Số tiền')}</dt>
                    <dd className="fd-money">{formatMoney(activeItem.amount, language)}</dd>
                  </div>
                  <div className="fd-info-row">
                    <dt>{t('Ngày chuyển')}</dt>
                    <dd>{formatIsoDateVi(activeItem.transferredDate)}</dd>
                  </div>
                  <div className="fd-info-row">
                    <dt>{t('Nội dung chuyển khoản')}</dt>
                    <dd>{activeItem.transferContent ?? '—'}</dd>
                  </div>
                  <div className="fd-info-row">
                    <dt>{t('Góp cho')}</dt>
                    <dd>{activeItem.campaignName}</dd>
                  </div>
                  <div className="fd-info-row">
                    <dt>{t('Vào quỹ')}</dt>
                    <dd>{activeItem.fundName}</dd>
                  </div>
                  <div className="fd-info-row">
                    <dt>{t('Bảng vinh danh')}</dt>
                    <dd>{activeItem.honorConsent ? t('Hiện tên') : t('Ẩn tên')}</dd>
                  </div>
                </dl>

                {activeItem.decision && (
                  <div className="fd-dlg-note">
                    <p>
                      <strong>
                        {activeItem.decision.approved
                          ? t('Đã xác nhận bởi:')
                          : t('Đã từ chối bởi:')}
                      </strong>{' '}
                      {activeItem.decision.decidedByName}
                    </p>
                    {activeItem.decision.reason && (
                      <p>
                        <strong>{t('Lý do:')}</strong> {activeItem.decision.reason}
                      </p>
                    )}
                  </div>
                )}

                {activeItem.status === 'PENDING' && !activeItem.canReview && (
                  <div className="fd-dlg-warn" role="note">
                    <ShieldAlert size={16} aria-hidden="true" />
                    <span>{t('Người khác sẽ đối chiếu')}</span>
                  </div>
                )}

                {activeItem.canReview && !rejectOpen && (
                  <>
                    <label className="fd-check-row" htmlFor="review-statement-checked">
                      <input
                        id="review-statement-checked"
                        type="checkbox"
                        checked={statementChecked}
                        disabled={approveMutation.isPending}
                        onChange={(e) => setStatementChecked(e.target.checked)}
                      />
                      <span>{t('Tôi đã thấy tiền trong sao kê')}</span>
                    </label>

                    <div className="fd-review-callout" role="note">
                      <Info size={18} aria-hidden="true" />
                      <div className="fd-review-callout-copy">
                        <strong>{t('Xác nhận xong, sổ quỹ tự ghi khoản thu')}</strong>
                        {activeItem.honorConsent && (
                          <span className="fd-tbl-sub">
                            {t('Tên người góp hiện trên bảng vinh danh.')}
                          </span>
                        )}
                      </div>
                    </div>
                  </>
                )}

                {activeItem.canReview && rejectOpen && (
                  <form
                    id="reject-contrib-form"
                    onSubmit={handleRejectSubmit}
                    noValidate
                    className="fd-dlg-form"
                  >
                    <FormField
                      label={t('Vì sao không khớp?')}
                      htmlFor="reject-contrib-reason"
                      errorId="reject-contrib-reason-error"
                      required
                      error={rejectError ? t(rejectError) : undefined}
                    >
                      <textarea
                        id="reject-contrib-reason"
                        className={`ui-input${rejectError ? ' has-error' : ''}`}
                        rows={3}
                        maxLength={500}
                        value={rejectReason}
                        aria-invalid={Boolean(rejectError)}
                        aria-describedby={rejectError ? 'reject-contrib-reason-error' : undefined}
                        placeholder={t('VD: Không tìm thấy khoản tiền tương ứng trong sao kê')}
                        onChange={(e) => {
                          setRejectReason(e.target.value);
                          if (rejectError) setRejectError('');
                        }}
                      />
                      <span className="fd-char-count" aria-hidden="true">
                        {rejectReason.length}/500
                      </span>
                    </FormField>
                  </form>
                )}

                {(activeItem.transactionId ||
                  (allowHonorToggle && activeItem.status !== 'REJECTED')) && (
                  <div className="fd-head-actions">
                    {allowHonorToggle && activeItem.status !== 'REJECTED' && (
                      <Button
                        type="button"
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
                            <EyeOff size={15} aria-hidden="true" />
                            <span>{t('Ẩn tên khỏi bảng vinh danh')}</span>
                          </>
                        ) : (
                          <>
                            <Eye size={15} aria-hidden="true" />
                            <span>{t('Hiện tên trong bảng vinh danh')}</span>
                          </>
                        )}
                      </Button>
                    )}
                    {activeItem.transactionId && (
                      <Button
                        type="button"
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
                        <Receipt size={15} aria-hidden="true" />
                        <span>{t('Xem trong sổ quỹ')}</span>
                      </Button>
                    )}
                  </div>
                )}
              </section>
            </div>
          </div>
        ) : null}
      </Dialog>

      {zoomOpen && loadedImageUrl && currentReceipt && (
        <PhotoViewer
          isOpen={zoomOpen}
          fallbackTitle={activeItem?.contributorName ?? currentReceipt.fileName}
          items={[
            {
              url: loadedImageUrl,
              caption: currentReceipt.fileName,
              mediaKey: currentReceipt.mediaId ?? undefined,
            },
          ]}
          index={0}
          onChangeIndex={() => {}}
          onClose={() => setZoomOpen(false)}
        />
      )}
    </>
  );
}
