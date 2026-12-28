import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  History,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../lib/api';
import {
  formatIsoDateVi,
  formatVnd,
  FUND_QUERY_KEYS,
  fundsApi,
  getTodayVietnamDateKey,
  HISTORY_STEP_LABELS,
  MAX_EXPENSE_VOUCHERS,
  TRANSACTION_TYPE_LABELS,
  validateAdjustExpenseForm,
  validateReverseForm,
  type AdjustExpenseFormErrors,
  type FundTransactionView,
  type HistoryStepType,
  type ReverseFormErrors,
} from '../../lib/funds-api';
import { Button, FormField, Input, Modal, useToast } from '../ui';
import { VoucherListViewer } from './VoucherListViewer';
import { VoucherUploader, type UploadedVoucherItem } from './VoucherUploader';

type ActionMode = 'view' | 'reverse' | 'adjust';

const STEP_BADGE_CLASS: Record<HistoryStepType, string> = {
  ORIGINAL: 'badge-info',
  REVERSAL: 'badge-accent',
  REPLACEMENT: 'badge-success',
};

function formatDateTimeVi(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

interface TransactionDetailModalProps {
  transactionId: string | null;
  manageableFundIds: Set<string>;
  fundBalancesById?: Map<string, number>;
  onClose: () => void;
  onSelectTransaction?: (transaction: FundTransactionView) => void;
  onLoadedTransaction?: (transaction: FundTransactionView) => void;
  onRememberTransaction?: (transaction: FundTransactionView) => void;
  onTransactionReversed?: (originalId: string) => void;
}

export function TransactionDetailModal({
  transactionId,
  manageableFundIds,
  fundBalancesById,
  onClose,
  onSelectTransaction,
  onLoadedTransaction,
  onRememberTransaction,
  onTransactionReversed,
}: TransactionDetailModalProps) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [mode, setMode] = useState<ActionMode>('view');
  const [copiedTxId, setCopiedTxId] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Reverse state
  const [reverseReason, setReverseReason] = useState('');
  const [reverseVouchers, setReverseVouchers] = useState<UploadedVoucherItem[]>([]);
  const reverseUploading = reverseVouchers.some((item) => item.status === 'uploading');
  const [reverseErrors, setReverseErrors] = useState<ReverseFormErrors>({});
  const [reverseSubmitError, setReverseSubmitError] = useState('');

  // Adjust state
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustDate, setAdjustDate] = useState('');
  const [adjustBeneficiary, setAdjustBeneficiary] = useState('');
  const [adjustDescription, setAdjustDescription] = useState('');
  const [adjustVouchers, setAdjustVouchers] = useState<UploadedVoucherItem[]>([]);
  const adjustUploading = adjustVouchers.some((item) => item.status === 'uploading');
  const [adjustErrors, setAdjustErrors] = useState<AdjustExpenseFormErrors>({});
  const [adjustSubmitError, setAdjustSubmitError] = useState('');

  useEffect(() => {
    setMode('view');
    setReverseReason('');
    setReverseVouchers([]);
    setReverseErrors({});
    setReverseSubmitError('');
    setAdjustReason('');
    setAdjustErrors({});
    setAdjustSubmitError('');
  }, [transactionId]);

  const txQuery = useQuery({
    queryKey: FUND_QUERY_KEYS.transaction(transactionId ?? ''),
    enabled: Boolean(transactionId),
    queryFn: () => fundsApi.getTransaction(transactionId!),
  });

  const historyQuery = useQuery({
    queryKey: FUND_QUERY_KEYS.transactionHistory(transactionId ?? ''),
    enabled: Boolean(transactionId),
    queryFn: () => fundsApi.getTransactionHistory(transactionId!),
  });

  const tx = txQuery.data;
  useEffect(() => {
    if (tx) {
      onLoadedTransaction?.(tx);
    }
  }, [tx, onLoadedTransaction]);

  async function handleCopyTxId(id: string) {
    try {
      await navigator.clipboard?.writeText(id);
      setCopiedTxId(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedTxId(false), 2000);
    } catch {
      toast.show('error', 'Không thể sao chép mã giao dịch.');
    }
  }

  function validateAdjustField(field: keyof AdjustExpenseFormErrors) {
    const readyIds = adjustVouchers
      .filter((item) => item.status === 'ready' && item.mediaId)
      .map((item) => item.mediaId!);
    const check = validateAdjustExpenseForm({
      reason: adjustReason,
      amount: adjustAmount,
      occurredDate: adjustDate,
      beneficiaryName: adjustBeneficiary,
      description: adjustDescription,
      voucherMediaIds: readyIds,
    });
    setAdjustErrors((prev) => ({ ...prev, [field]: check.errors[field] }));
  }
  const canManageTx = Boolean(tx && manageableFundIds.has(tx.fundId));
  const canReverse = Boolean(canManageTx && tx && !tx.isReversed && !tx.isReversal);
  const canAdjust = Boolean(canReverse && tx && tx.type === 'EXPENSE');

  function openAdjustMode() {
    if (!tx) return;
    setAdjustReason('');
    setAdjustAmount(String(tx.amount));
    setAdjustDate(tx.occurredDate.slice(0, 10));
    setAdjustBeneficiary(tx.beneficiaryName ?? '');
    setAdjustDescription(tx.description);
    setAdjustVouchers(
      tx.vouchers
        .filter((v) => Boolean(v.mediaId))
        .map((v) => ({
          localId: `reused-${v.mediaId}`,
          mediaId: v.mediaId!,
          fileName: v.fileName,
          mimeType: v.mimeType,
          sizeBytes: v.sizeBytes,
          status: 'ready' as const,
          progress: 100,
          reused: true,
        })),
    );
    setAdjustErrors({});
    setAdjustSubmitError('');
    setMode('adjust');
  }

  function openReverseMode() {
    setReverseReason('');
    setReverseVouchers([]);
    setReverseErrors({});
    setReverseSubmitError('');
    setMode('reverse');
  }

  const reverseMutation = useMutation({
    mutationFn: async () => {
      if (!tx) throw new Error('NO_TX');
      const readyIds = reverseVouchers
        .filter((item) => item.status === 'ready' && item.mediaId)
        .map((item) => item.mediaId!);
      const validation = validateReverseForm({
        reason: reverseReason,
        voucherMediaIds: readyIds,
      });
      if (!validation.valid) {
        setReverseErrors(validation.errors);
        throw new Error('VALIDATION_FAILED');
      }
      return fundsApi.reverseTransaction(tx.id, {
        reason: reverseReason.trim(),
        ...(readyIds.length > 0 ? { voucherMediaIds: readyIds } : {}),
      });
    },
    onSuccess: (reversal) => {
      toast.show('success', 'Đã lập bút toán đảo thành công. Lịch sử giao dịch được giữ nguyên.');
      const originalId = reversal.reversesId ?? tx?.id;
      const isIncome = tx?.type === 'INCOME';
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.options() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.lists() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.summaries() }),
        ...(isIncome
          ? [
              queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.campaignsRoot() }),
              queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.contributionsRoot() }),
              queryClient.invalidateQueries({ queryKey: ['funds', 'honors'] }),
            ]
          : []),
        ...(originalId
          ? [
              queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.transaction(originalId) }),
              queryClient.invalidateQueries({
                queryKey: FUND_QUERY_KEYS.transactionHistory(originalId),
              }),
            ]
          : []),
      ]);
      setMode('view');
      if (originalId) onTransactionReversed?.(originalId);
      onSelectTransaction?.(reversal);
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'VALIDATION_FAILED') return;
      setReverseSubmitError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error && err.message
            ? err.message
            : 'Không thể lập bút toán đảo. Vui lòng thử lại.',
      );
    },
  });

  const adjustMutation = useMutation({
    mutationFn: async () => {
      if (!tx) throw new Error('NO_TX');
      const readyIds = adjustVouchers
        .filter((item) => item.status === 'ready' && item.mediaId)
        .map((item) => item.mediaId!);
      const validation = validateAdjustExpenseForm({
        reason: adjustReason,
        amount: adjustAmount,
        occurredDate: adjustDate,
        beneficiaryName: adjustBeneficiary,
        description: adjustDescription,
        voucherMediaIds: readyIds,
      });
      if (!validation.valid) {
        setAdjustErrors(validation.errors);
        throw new Error('VALIDATION_FAILED');
      }
      return fundsApi.adjustExpense(tx.id, {
        reason: adjustReason.trim(),
        amount: validation.parsedAmount,
        occurredDate: adjustDate.trim(),
        beneficiaryName: adjustBeneficiary.trim(),
        description: adjustDescription.trim(),
        voucherMediaIds: readyIds,
      });
    },
    onSuccess: (result) => {
      toast.show(
        'success',
        `Đã điều chỉnh khoản chi. Số dư quỹ hiện tại: ${formatVnd(result.fundBalance)}.`,
      );
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.options() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.lists() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.summaries() }),
        queryClient.invalidateQueries({
          queryKey: FUND_QUERY_KEYS.transaction(result.originalTransactionId),
        }),
        queryClient.invalidateQueries({
          queryKey: FUND_QUERY_KEYS.transactionHistory(result.originalTransactionId),
        }),
        queryClient.invalidateQueries({
          queryKey: FUND_QUERY_KEYS.transaction(result.replacementTransaction.id),
        }),
        queryClient.invalidateQueries({
          queryKey: FUND_QUERY_KEYS.transactionHistory(result.replacementTransaction.id),
        }),
      ]);
      setMode('view');
      onTransactionReversed?.(result.originalTransactionId);
      onRememberTransaction?.(result.reversalTransaction);
      onSelectTransaction?.(result.replacementTransaction);
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'VALIDATION_FAILED') return;
      setAdjustSubmitError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error && err.message
            ? err.message
            : 'Không thể điều chỉnh khoản chi. Vui lòng thử lại.',
      );
    },
  });

  const busy = reverseMutation.isPending || adjustMutation.isPending;

  function handleReverseSubmit(event: FormEvent) {
    event.preventDefault();
    setReverseErrors({});
    setReverseSubmitError('');
    if (reverseUploading) {
      setReverseSubmitError('Vui lòng đợi chứng từ tải lên hoàn tất.');
      return;
    }
    if (!reverseMutation.isPending) reverseMutation.mutate();
  }

  function handleAdjustSubmit(event: FormEvent) {
    event.preventDefault();
    setAdjustErrors({});
    setAdjustSubmitError('');
    if (adjustUploading) {
      setAdjustSubmitError('Vui lòng đợi chứng từ tải lên hoàn tất.');
      return;
    }
    if (!adjustMutation.isPending) adjustMutation.mutate();
  }

  const todayKey = getTodayVietnamDateKey();
  const parsedAdjustAmount = /^\d+$/.test(adjustAmount.trim()) ? Number(adjustAmount.trim()) : null;
  const currentFundBalance = tx ? fundBalancesById?.get(tx.fundId) : undefined;
  const adjustAvailableBalance =
    tx && currentFundBalance !== undefined ? currentFundBalance + tx.amount : undefined;
  const adjustExceedsBalance =
    adjustAvailableBalance !== undefined &&
    parsedAdjustAmount !== null &&
    parsedAdjustAmount > adjustAvailableBalance;

  return (
    <Modal
      isOpen={Boolean(transactionId)}
      onClose={() => !busy && onClose()}
      title={
        mode === 'reverse'
          ? 'Lập bút toán đảo giao dịch'
          : mode === 'adjust'
            ? 'Điều chỉnh khoản chi'
            : 'Chi tiết giao dịch & Lịch sử'
      }
      footer={
        mode === 'reverse' ? (
          <div className="funds-modal-footer">
            <Button variant="secondary" disabled={busy} onClick={() => setMode('view')}>
              Quay lại
            </Button>
            <Button
              variant="danger"
              type="submit"
              form="reverse-tx-form"
              disabled={reverseUploading}
              isLoading={reverseMutation.isPending}
            >
              Xác nhận lập bút toán đảo
            </Button>
          </div>
        ) : mode === 'adjust' ? (
          <div className="funds-modal-footer">
            <Button variant="secondary" disabled={busy} onClick={() => setMode('view')}>
              Quay lại
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="adjust-tx-form"
              disabled={adjustUploading}
              isLoading={adjustMutation.isPending}
            >
              Lưu điều chỉnh
            </Button>
          </div>
        ) : (
          <div className="funds-modal-footer">
            {canReverse && (
              <Button variant="danger" size="sm" onClick={openReverseMode}>
                <RotateCcw size={14} aria-hidden="true" />
                <span>Lập bút toán đảo</span>
              </Button>
            )}
            {canAdjust && (
              <Button variant="secondary" size="sm" onClick={openAdjustMode}>
                <SlidersHorizontal size={14} aria-hidden="true" />
                <span>Điều chỉnh khoản chi</span>
              </Button>
            )}
            <Button variant="primary" size="sm" onClick={onClose}>
              Đóng
            </Button>
          </div>
        )
      }
    >
      {txQuery.isLoading ? (
        <div className="funds-state-box" aria-busy="true">
          <p className="muted-text">Đang tải thông tin giao dịch…</p>
        </div>
      ) : txQuery.isError || !tx ? (
        <div className="funds-state-box">
          <p className="funds-state-title">Không tìm thấy giao dịch</p>
          <p className="muted-text">
            {txQuery.error instanceof Error
              ? txQuery.error.message
              : 'Mã giao dịch không tồn tại hoặc nằm ngoài phạm vi bạn được xem.'}
          </p>
        </div>
      ) : mode === 'reverse' ? (
        <form id="reverse-tx-form" onSubmit={handleReverseSubmit} noValidate className="stack-md">
          <div className="funds-warning-box" role="note">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>
              Hệ thống không xóa cứng giao dịch. Bút toán đảo sẽ tạo một giao dịch đối ứng{' '}
              <strong>{formatVnd(tx.amount)}</strong> và giữ nguyên toàn bộ lịch sử đối chiếu.
            </span>
          </div>

          {reverseSubmitError && (
            <div className="alert alert-error" role="alert">
              {reverseSubmitError}
            </div>
          )}

          <FormField
            label="Lý do lập bút toán đảo"
            htmlFor="reverse-reason"
            errorId="reverse-reason-error"
            required
            error={reverseErrors.reason}
          >
            <textarea
              id="reverse-reason"
              className={`ui-input${reverseErrors.reason ? ' has-error' : ''}`}
              rows={3}
              maxLength={500}
              value={reverseReason}
              aria-invalid={Boolean(reverseErrors.reason)}
              aria-describedby={reverseErrors.reason ? 'reverse-reason-error' : undefined}
              placeholder="VD: Ghi nhầm số tiền thực tế trên hóa đơn"
              onChange={(e) => {
                setReverseReason(e.target.value);
                if (reverseErrors.reason) {
                  setReverseErrors((prev) => ({ ...prev, reason: undefined }));
                }
              }}
              onBlur={() => {
                const readyIds = reverseVouchers
                  .filter((item) => item.status === 'ready' && item.mediaId)
                  .map((item) => item.mediaId!);
                const check = validateReverseForm({
                  reason: reverseReason,
                  voucherMediaIds: readyIds,
                });
                setReverseErrors((prev) => ({ ...prev, reason: check.errors.reason }));
              }}
            />
            <span className="funds-char-count" aria-hidden="true">
              {reverseReason.length}/500
            </span>
          </FormField>

          <VoucherUploader
            inputId="reverse-vouchers"
            label="Chứng từ bổ sung (tùy chọn)"
            hint={`Tối đa ${MAX_EXPENSE_VOUCHERS} tệp (ảnh ≤ 5MB hoặc PDF ≤ 10MB).`}
            maxFiles={MAX_EXPENSE_VOUCHERS}
            value={reverseVouchers}
            error={reverseErrors.voucherMediaIds}
            disabled={reverseMutation.isPending}
            onChange={setReverseVouchers}
          />
        </form>
      ) : mode === 'adjust' ? (
        <form id="adjust-tx-form" onSubmit={handleAdjustSubmit} noValidate className="stack-md">
          <div className="funds-readonly-note">
            Điều chỉnh khoản chi sẽ tạo đồng thời <strong>bút toán đảo</strong> cho giao dịch cũ (
            <strong>{formatVnd(tx.amount)}</strong>) và <strong>khoản chi thay thế</strong> trong
            cùng một thao tác.
          </div>

          {adjustSubmitError && (
            <div className="alert alert-error" role="alert">
              {adjustSubmitError}
            </div>
          )}

          <FormField
            label="Lý do điều chỉnh"
            htmlFor="adjust-reason"
            errorId="adjust-reason-error"
            required
            error={adjustErrors.reason}
          >
            <textarea
              id="adjust-reason"
              className={`ui-input${adjustErrors.reason ? ' has-error' : ''}`}
              rows={2}
              maxLength={500}
              value={adjustReason}
              aria-invalid={Boolean(adjustErrors.reason)}
              aria-describedby={adjustErrors.reason ? 'adjust-reason-error' : undefined}
              placeholder="VD: Cập nhật số tiền và người thụ hưởng theo hóa đơn đỏ"
              onChange={(e) => {
                setAdjustReason(e.target.value);
                if (adjustErrors.reason) {
                  setAdjustErrors((prev) => ({ ...prev, reason: undefined }));
                }
              }}
              onBlur={() => validateAdjustField('reason')}
            />
            <span className="funds-char-count" aria-hidden="true">
              {adjustReason.length}/500
            </span>
          </FormField>

          <div className="funds-form-row">
            <FormField
              label="Số tiền thay thế (VNĐ)"
              htmlFor="adjust-amount"
              errorId="adjust-amount-error"
              required
              error={adjustErrors.amount}
            >
              <Input
                id="adjust-amount"
                inputMode="numeric"
                value={adjustAmount}
                hasError={Boolean(adjustErrors.amount)}
                onChange={(e) => {
                  setAdjustAmount(e.target.value.replace(/[^\d]/g, ''));
                  if (adjustErrors.amount) {
                    setAdjustErrors((prev) => ({ ...prev, amount: undefined }));
                  }
                }}
                onBlur={() => validateAdjustField('amount')}
              />
              {adjustExceedsBalance && adjustAvailableBalance !== undefined && (
                <div className="funds-warning-box" role="alert">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <span>
                    Số tiền thay thế vượt quá số dư khả dụng sau khi đảo khoản cũ (
                    {formatVnd(adjustAvailableBalance)}).
                  </span>
                </div>
              )}
            </FormField>

            <FormField
              label="Ngày chi thay thế"
              htmlFor="adjust-date"
              errorId="adjust-date-error"
              required
              error={adjustErrors.occurredDate}
            >
              <Input
                id="adjust-date"
                type="date"
                max={todayKey}
                value={adjustDate}
                hasError={Boolean(adjustErrors.occurredDate)}
                onChange={(e) => {
                  setAdjustDate(e.target.value);
                  if (adjustErrors.occurredDate) {
                    setAdjustErrors((prev) => ({ ...prev, occurredDate: undefined }));
                  }
                }}
                onBlur={() => validateAdjustField('occurredDate')}
              />
            </FormField>
          </div>

          <FormField
            label="Người thụ hưởng mới"
            htmlFor="adjust-beneficiary"
            errorId="adjust-beneficiary-error"
            required
            error={adjustErrors.beneficiaryName}
          >
            <Input
              id="adjust-beneficiary"
              maxLength={150}
              value={adjustBeneficiary}
              hasError={Boolean(adjustErrors.beneficiaryName)}
              onChange={(e) => {
                setAdjustBeneficiary(e.target.value);
                if (adjustErrors.beneficiaryName) {
                  setAdjustErrors((prev) => ({ ...prev, beneficiaryName: undefined }));
                }
              }}
              onBlur={() => validateAdjustField('beneficiaryName')}
            />
            <span className="funds-char-count" aria-hidden="true">
              {adjustBeneficiary.length}/150
            </span>
          </FormField>

          <FormField
            label="Nội dung chi thay thế"
            htmlFor="adjust-description"
            errorId="adjust-description-error"
            required
            error={adjustErrors.description}
          >
            <textarea
              id="adjust-description"
              className={`ui-input${adjustErrors.description ? ' has-error' : ''}`}
              rows={2}
              maxLength={1000}
              value={adjustDescription}
              onChange={(e) => {
                setAdjustDescription(e.target.value);
                if (adjustErrors.description) {
                  setAdjustErrors((prev) => ({ ...prev, description: undefined }));
                }
              }}
              onBlur={() => validateAdjustField('description')}
            />
            <span className="funds-char-count" aria-hidden="true">
              {adjustDescription.length}/1000
            </span>
          </FormField>

          <VoucherUploader
            inputId="adjust-vouchers"
            label="Chứng từ khoản chi thay thế"
            hint={`Bắt buộc tối thiểu 1 tệp, tối đa ${MAX_EXPENSE_VOUCHERS} tệp. Bạn có thể giữ lại chứng từ từ bản gốc hoặc tải thêm tệp mới.`}
            maxFiles={MAX_EXPENSE_VOUCHERS}
            required
            value={adjustVouchers}
            reusableVouchers={tx.vouchers}
            error={adjustErrors.voucherMediaIds}
            disabled={adjustMutation.isPending}
            onChange={(next) => {
              setAdjustVouchers(next);
              if (adjustErrors.voucherMediaIds) {
                setAdjustErrors((prev) => ({ ...prev, voucherMediaIds: undefined }));
              }
            }}
          />
        </form>
      ) : (
        <div className="stack-md">
          <div className="tx-detail-summary">
            <div className="fund-card-badges">
              <span className={`badge ${tx.type === 'INCOME' ? 'badge-success' : 'badge-accent'}`}>
                {TRANSACTION_TYPE_LABELS[tx.type]}
              </span>
              <span className="badge badge-muted">{tx.fundName}</span>
              {tx.isReversal && <span className="badge badge-accent">Bút toán đảo</span>}
              {tx.isReversed && <span className="badge badge-muted">Đã bị đảo</span>}
              {!tx.isReversed && !tx.isReversal && (
                <span className="badge badge-brand">Đang hiệu lực</span>
              )}
            </div>
            <div className="tx-detail-amount">{formatVnd(tx.amount)}</div>
            <p className="tx-detail-desc">{tx.description}</p>
            <dl className="tx-detail-meta">
              <div>
                <dt>Mã giao dịch</dt>
                <dd className="tx-code-row">
                  <span className="tx-code">{tx.id}</span>
                  <button
                    type="button"
                    className="tx-copy-btn"
                    onClick={() => void handleCopyTxId(tx.id)}
                    aria-label="Sao chép mã giao dịch"
                    title="Sao chép mã giao dịch"
                  >
                    {copiedTxId ? (
                      <Check size={14} aria-hidden="true" />
                    ) : (
                      <Copy size={14} aria-hidden="true" />
                    )}
                  </button>
                  {copiedTxId && (
                    <span className="sr-only" role="status">
                      Đã sao chép mã giao dịch
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Ngày phát sinh</dt>
                <dd>{formatIsoDateVi(tx.occurredDate)}</dd>
              </div>
              {tx.beneficiaryName && (
                <div>
                  <dt>Người thụ hưởng</dt>
                  <dd>{tx.beneficiaryName}</dd>
                </div>
              )}
              <div>
                <dt>Người ghi sổ</dt>
                <dd>{tx.createdByName}</dd>
              </div>
              <div>
                <dt>Thời điểm ghi</dt>
                <dd>{formatDateTimeVi(tx.createdAt)}</dd>
              </div>
            </dl>
          </div>

          <section className="stack-sm">
            <h3 className="funds-subsection-title">Chứng từ đính kèm</h3>
            <VoucherListViewer
              key={tx.id}
              items={tx.vouchers}
              emptyText="Giao dịch này không có chứng từ đính kèm."
            />
          </section>

          <section className="stack-sm">
            <h3 className="funds-subsection-title">
              <History size={16} aria-hidden="true" />
              <span>Lịch sử đảo &amp; điều chỉnh</span>
            </h3>
            {historyQuery.isLoading ? (
              <p className="muted-text">Đang tải lịch sử…</p>
            ) : historyQuery.isError ? (
              <p className="muted-text">Không thể tải lịch sử giao dịch.</p>
            ) : !historyQuery.data || historyQuery.data.entries.length === 0 ? (
              <p className="muted-text">Chưa có lịch sử điều chỉnh.</p>
            ) : (
              <ol className="tx-history-timeline" aria-label="Chuỗi lịch sử giao dịch">
                {historyQuery.data.entries.map((entry) => {
                  const isCurrent = historyQuery.data.currentTransactionId === entry.transaction.id;
                  const isViewing = entry.transaction.id === tx.id;
                  return (
                    <li
                      key={entry.transaction.id}
                      className={`tx-history-step${isViewing ? ' is-active' : ''}`}
                    >
                      <div className="tx-history-step-head">
                        <div className="fund-card-badges">
                          <span className={`badge ${STEP_BADGE_CLASS[entry.stepType]}`}>
                            {HISTORY_STEP_LABELS[entry.stepType]}
                          </span>
                          {isCurrent && (
                            <span className="badge badge-success">
                              <CheckCircle2 size={12} aria-hidden="true" />
                              <span>Hiệu lực hiện tại</span>
                            </span>
                          )}
                        </div>
                        <strong>{formatVnd(entry.transaction.amount)}</strong>
                      </div>
                      <p className="tx-history-desc">{entry.transaction.description}</p>
                      {entry.reason && (
                        <p className="tx-history-reason">
                          <strong>Lý do:</strong> {entry.reason}
                        </p>
                      )}
                      <div className="tx-history-meta">
                        <span>
                          {entry.actorName ?? entry.transaction.createdByName} ·{' '}
                          {formatDateTimeVi(entry.transaction.createdAt)}
                        </span>
                        {!isViewing && onSelectTransaction && (
                          <button
                            type="button"
                            className="tx-history-link"
                            onClick={() => onSelectTransaction(entry.transaction)}
                          >
                            Xem bước này
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}
