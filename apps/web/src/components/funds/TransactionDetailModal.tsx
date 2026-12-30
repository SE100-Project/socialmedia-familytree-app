import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Copy,
  History,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { invalidateFundLedger } from '../../lib/fund-ledger-api';
import {
  formatIsoDateVi,
  FUND_QUERY_KEYS,
  fundsApi,
  getTodayVietnamDateKey,
  MAX_EXPENSE_VOUCHERS,
  validateAdjustExpenseForm,
  validateReverseForm,
  type AdjustExpenseFormErrors,
  type FundTransactionView,
  type HistoryStepType,
  type ReverseFormErrors,
} from '../../lib/funds-api';
import { useLanguage, useT, type Language } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { Button, Dialog, FormField, Input, useToast } from '../ui';
import { formatFundError, formatMoney, formatSignedMoney } from './fund-format';
import { MoneyInput } from './MoneyInput';
import { VoucherListViewer } from './VoucherListViewer';
import { VoucherUploader, type UploadedVoucherItem } from './VoucherUploader';
import './funds.css';

type ActionMode = 'view' | 'reverse' | 'adjust';

const STEP_BADGE_CLASS: Record<HistoryStepType, string> = {
  ORIGINAL: 'badge-info',
  REVERSAL: 'badge-warning',
  REPLACEMENT: 'badge-success',
};

const STEP_LABEL_KEY: Record<HistoryStepType, string> = {
  ORIGINAL: 'Khoản đã ghi',
  REVERSAL: 'Khoản đảo',
  REPLACEMENT: 'Khoản thay thế',
};

function formatDateTime(iso: string, language: Language): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'vi-VN', {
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
  initialMode?: ActionMode;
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
  initialMode = 'view',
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
  const t = useT();
  const language = useLanguage();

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

  // Trạng thái đảo khoản
  const [reverseReason, setReverseReason] = useState('');
  const [reverseVouchers, setReverseVouchers] = useState<UploadedVoucherItem[]>([]);
  const reverseUploading = reverseVouchers.some((item) => item.status === 'uploading');
  const [reverseErrors, setReverseErrors] = useState<ReverseFormErrors>({});
  const [reverseSubmitError, setReverseSubmitError] = useState('');

  // Trạng thái điều chỉnh khoản chi
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustDate, setAdjustDate] = useState('');
  const [adjustBeneficiary, setAdjustBeneficiary] = useState('');
  const [adjustDescription, setAdjustDescription] = useState('');
  const [adjustVouchers, setAdjustVouchers] = useState<UploadedVoucherItem[]>([]);
  const adjustUploading = adjustVouchers.some((item) => item.status === 'uploading');
  const [adjustErrors, setAdjustErrors] = useState<AdjustExpenseFormErrors>({});
  const [adjustSubmitError, setAdjustSubmitError] = useState('');

  const appliedInitialModeRef = useRef<string | null>(null);

  useEffect(() => {
    setMode('view');
    appliedInitialModeRef.current = null;
    setReverseReason('');
    setReverseVouchers([]);
    setReverseErrors({});
    setReverseSubmitError('');
    setAdjustReason('');
    setAdjustErrors({});
    setAdjustSubmitError('');
  }, [transactionId, initialMode]);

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
      toast.show('error', t('Không thể sao chép mã giao dịch.'));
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

  useEffect(() => {
    if (!tx || initialMode === 'view') return;
    const key = `${tx.id}:${initialMode}`;
    if (appliedInitialModeRef.current === key) return;
    if (initialMode === 'reverse' && canReverse) {
      appliedInitialModeRef.current = key;
      openReverseMode();
    } else if (initialMode === 'adjust' && canAdjust) {
      appliedInitialModeRef.current = key;
      openAdjustMode();
    }
  }, [tx, initialMode, canReverse, canAdjust]);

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
        window.setTimeout(() => document.getElementById('reverse-reason')?.focus(), 0);
        throw new Error('VALIDATION_FAILED');
      }
      return fundsApi.reverseTransaction(tx.id, {
        reason: reverseReason.trim(),
        ...(readyIds.length > 0 ? { voucherMediaIds: readyIds } : {}),
      });
    },
    onSuccess: (reversal) => {
      toast.show('success', t('Đã ghi khoản đảo. Lịch sử giao dịch được giữ nguyên.'));
      const originalId = reversal.reversesId ?? tx?.id;
      const isIncome = tx?.type === 'INCOME';
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.options() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.lists() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.summaries() }),
        invalidateFundLedger(queryClient),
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
      setReverseSubmitError(formatFundError(err));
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
        t('Đã điều chỉnh khoản chi. Số dư hiện tại: {balance}.', {
          balance: formatMoney(result.fundBalance, language),
        }),
      );
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.options() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.lists() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.summaries() }),
        invalidateFundLedger(queryClient),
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
      setAdjustSubmitError(formatFundError(err));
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
  const adjustOverDiff =
    adjustExceedsBalance && adjustAvailableBalance !== undefined && parsedAdjustAmount !== null
      ? parsedAdjustAmount - adjustAvailableBalance
      : 0;

  const dialogTitle =
    mode === 'reverse'
      ? t('Đảo khoản đã ghi sai?')
      : mode === 'adjust'
        ? t('Điều chỉnh khoản chi')
        : t('Chi tiết giao dịch');

  const oppositeType = tx?.type === 'INCOME' ? 'EXPENSE' : 'INCOME';

  return (
    <Dialog
      isOpen={Boolean(transactionId)}
      onClose={() => !busy && onClose()}
      title={dialogTitle}
      size="md"
      mobile="full"
      footer={
        mode === 'reverse' ? (
          <div key="reverse" className="fd-dlg-footer">
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                if (initialMode === 'reverse') onClose();
                else setMode('view');
              }}
            >
              {t('Hủy')}
            </Button>
            <Button
              variant="danger"
              type="submit"
              form="reverse-tx-form"
              disabled={reverseUploading}
              isLoading={reverseMutation.isPending}
            >
              {t('Ghi khoản đảo')}
            </Button>
          </div>
        ) : mode === 'adjust' ? (
          <div key="adjust" className="fd-dlg-footer">
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                if (initialMode === 'adjust') onClose();
                else setMode('view');
              }}
            >
              {t('Quay lại')}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="adjust-tx-form"
              disabled={adjustUploading}
              isLoading={adjustMutation.isPending}
            >
              {t('Lưu điều chỉnh')}
            </Button>
          </div>
        ) : canReverse || canAdjust ? (
          <div key="view" className="fd-dlg-footer fd-tx-view-footer">
            {canReverse && (
              <Button type="button" variant="danger" size="sm" onClick={openReverseMode}>
                <RotateCcw size={15} aria-hidden="true" />
                <span>{t('Đảo khoản này')}</span>
              </Button>
            )}
            {canAdjust && (
              <Button type="button" variant="secondary" size="sm" onClick={openAdjustMode}>
                <SlidersHorizontal size={15} aria-hidden="true" />
                <span>{t('Điều chỉnh')}</span>
              </Button>
            )}
          </div>
        ) : (
          <div key="view-readonly" className="fd-dlg-footer">
            <Button type="button" variant="primary" size="sm" onClick={onClose}>
              {t('Đóng')}
            </Button>
          </div>
        )
      }
    >
      {txQuery.isLoading ? (
        <div className="fd-empty-inline" aria-busy="true">
          <span className="fd-skel-bar fd-skel-bar--md" aria-hidden="true" />
          <p className="fd-tbl-sub">{t('Đang tải thông tin giao dịch…')}</p>
        </div>
      ) : txQuery.isError || !tx ? (
        <div className="fd-err-box" role="alert">
          <p className="fd-err-title">{t('Không tìm thấy giao dịch')}</p>
          <p className="fd-err-desc">
            {txQuery.error
              ? translateServerMessage(t, formatFundError(txQuery.error))
              : t('Mã giao dịch không tồn tại hoặc nằm ngoài phạm vi bạn được xem.')}
          </p>
        </div>
      ) : mode === 'reverse' ? (
        <form id="reverse-tx-form" onSubmit={handleReverseSubmit} noValidate className="fd-dlg-form">
          <div className="fd-dlg-note" role="note">
            {t(
              'Sổ quỹ không xóa khoản đã ghi. Khoản đảo sẽ bù lại đúng số tiền và giữ nguyên lịch sử.',
            )}
          </div>

          <div className="fd-rev-compare">
            <div className="fd-rev-box">
              <span className="fd-rev-box-label">{t('Khoản đã ghi')}</span>
              <span
                className={`fd-rev-box-amount fd-money ${
                  tx.type === 'INCOME' ? 'fd-money--income' : 'fd-money--expense'
                }`}
              >
                {formatSignedMoney(tx.type, tx.amount, language)}
              </span>
              <span className="fd-tbl-sub">{tx.description}</span>
              <span className="fd-tbl-sub">{formatIsoDateVi(tx.occurredDate)}</span>
            </div>

            <div className="fd-rev-arrow" aria-hidden="true">
              <ArrowLeftRight size={20} />
            </div>

            <div className="fd-rev-box fd-rev-box--reversal">
              <span className="fd-rev-box-label">{t('Khoản đảo')}</span>
              <span
                className={`fd-rev-box-amount fd-money ${
                  oppositeType === 'INCOME' ? 'fd-money--income' : 'fd-money--expense'
                }`}
              >
                {formatSignedMoney(oppositeType, tx.amount, language)}
              </span>
              <span className="fd-tbl-sub">
                {t('Ghi ngày {date}', { date: formatIsoDateVi(todayKey) })}
              </span>
            </div>
          </div>

          {reverseSubmitError && (
            <div className="alert alert-error" role="alert">
              {translateServerMessage(t, reverseSubmitError)}
            </div>
          )}

          <FormField
            label={t('Lý do')}
            htmlFor="reverse-reason"
            errorId="reverse-reason-error"
            required
            error={reverseErrors.reason ? t(reverseErrors.reason) : undefined}
          >
            <textarea
              id="reverse-reason"
              className={`ui-input${reverseErrors.reason ? ' has-error' : ''}`}
              rows={3}
              maxLength={500}
              value={reverseReason}
              aria-invalid={Boolean(reverseErrors.reason)}
              aria-describedby={reverseErrors.reason ? 'reverse-reason-error' : undefined}
              placeholder={t('VD: Ghi nhầm số tiền thực tế trên hóa đơn')}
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
            <span className="fd-char-count" aria-hidden="true">
              {reverseReason.length}/500
            </span>
          </FormField>

          <VoucherUploader
            inputId="reverse-vouchers"
            label={t('Chứng từ thêm (không bắt buộc)')}
            dropzoneTitle={t('Chụp hoặc chọn chứng từ')}
            maxFiles={MAX_EXPENSE_VOUCHERS}
            value={reverseVouchers}
            error={reverseErrors.voucherMediaIds ? t(reverseErrors.voucherMediaIds) : undefined}
            disabled={reverseMutation.isPending}
            onChange={setReverseVouchers}
          />
        </form>
      ) : mode === 'adjust' ? (
        <form id="adjust-tx-form" onSubmit={handleAdjustSubmit} noValidate className="fd-dlg-form">
          {adjustSubmitError && (
            <div className="alert alert-error" role="alert">
              {translateServerMessage(t, adjustSubmitError)}
            </div>
          )}

          <FormField
            label={t('Lý do')}
            htmlFor="adjust-reason"
            errorId="adjust-reason-error"
            required
            error={adjustErrors.reason ? t(adjustErrors.reason) : undefined}
            help={{
              label: t('Giải thích cách điều chỉnh khoản chi'),
              text: t(
                'Hệ thống sẽ ghi khoản đảo cho khoản cũ và tạo khoản chi thay thế trong cùng một thao tác.',
              ),
            }}
          >
            <textarea
              id="adjust-reason"
              className={`ui-input${adjustErrors.reason ? ' has-error' : ''}`}
              rows={2}
              maxLength={500}
              value={adjustReason}
              aria-invalid={Boolean(adjustErrors.reason)}
              aria-describedby={adjustErrors.reason ? 'adjust-reason-error' : undefined}
              placeholder={t('VD: Cập nhật số tiền và người nhận theo hóa đơn')}
              onChange={(e) => {
                setAdjustReason(e.target.value);
                if (adjustErrors.reason) {
                  setAdjustErrors((prev) => ({ ...prev, reason: undefined }));
                }
              }}
              onBlur={() => validateAdjustField('reason')}
            />
            <span className="fd-char-count" aria-hidden="true">
              {adjustReason.length}/500
            </span>
          </FormField>

          <div className="fd-dlg-row">
            <FormField
              label={t('Số tiền')}
              htmlFor="adjust-amount"
              errorId="adjust-amount-error"
              required
              error={adjustErrors.amount ? t(adjustErrors.amount) : undefined}
            >
              <MoneyInput
                id="adjust-amount"
                value={adjustAmount}
                hasError={Boolean(adjustErrors.amount) || adjustExceedsBalance}
                disabled={adjustMutation.isPending}
                aria-describedby={adjustErrors.amount ? 'adjust-amount-error' : undefined}
                onChange={(digits) => {
                  setAdjustAmount(digits);
                  if (adjustErrors.amount) {
                    setAdjustErrors((prev) => ({ ...prev, amount: undefined }));
                  }
                }}
                onBlur={() => validateAdjustField('amount')}
              />
              <span className="fd-old-amount-note">
                {t('Số cũ: {amount}', { amount: formatMoney(tx.amount, language) })}
              </span>
              {adjustExceedsBalance && (
                <span className="fd-overbalance" role="alert">
                  <AlertTriangle size={15} aria-hidden="true" />
                  <span>
                    {t('Vượt số dư {diff}', { diff: formatMoney(adjustOverDiff, language) })}
                  </span>
                </span>
              )}
            </FormField>

            <FormField
              label={t('Ngày chi')}
              htmlFor="adjust-date"
              errorId="adjust-date-error"
              required
              error={adjustErrors.occurredDate ? t(adjustErrors.occurredDate) : undefined}
            >
              <Input
                id="adjust-date"
                type="date"
                max={todayKey}
                value={adjustDate}
                hasError={Boolean(adjustErrors.occurredDate)}
                aria-describedby={adjustErrors.occurredDate ? 'adjust-date-error' : undefined}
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
            label={t('Người nhận')}
            htmlFor="adjust-beneficiary"
            errorId="adjust-beneficiary-error"
            required
            error={adjustErrors.beneficiaryName ? t(adjustErrors.beneficiaryName) : undefined}
          >
            <Input
              id="adjust-beneficiary"
              maxLength={150}
              value={adjustBeneficiary}
              hasError={Boolean(adjustErrors.beneficiaryName)}
              aria-describedby={adjustErrors.beneficiaryName ? 'adjust-beneficiary-error' : undefined}
              onChange={(e) => {
                setAdjustBeneficiary(e.target.value);
                if (adjustErrors.beneficiaryName) {
                  setAdjustErrors((prev) => ({ ...prev, beneficiaryName: undefined }));
                }
              }}
              onBlur={() => validateAdjustField('beneficiaryName')}
            />
            <span className="fd-char-count" aria-hidden="true">
              {adjustBeneficiary.length}/150
            </span>
          </FormField>

          <FormField
            label={t('Nội dung chi')}
            htmlFor="adjust-description"
            errorId="adjust-description-error"
            required
            error={adjustErrors.description ? t(adjustErrors.description) : undefined}
          >
            <textarea
              id="adjust-description"
              className={`ui-input${adjustErrors.description ? ' has-error' : ''}`}
              rows={2}
              maxLength={1000}
              value={adjustDescription}
              aria-invalid={Boolean(adjustErrors.description)}
              aria-describedby={adjustErrors.description ? 'adjust-description-error' : undefined}
              onChange={(e) => {
                setAdjustDescription(e.target.value);
                if (adjustErrors.description) {
                  setAdjustErrors((prev) => ({ ...prev, description: undefined }));
                }
              }}
              onBlur={() => validateAdjustField('description')}
            />
            <span className="fd-char-count" aria-hidden="true">
              {adjustDescription.length}/1000
            </span>
          </FormField>

          <VoucherUploader
            inputId="adjust-vouchers"
            label={t('Chứng từ')}
            dropzoneTitle={t('Hóa đơn hoặc giấy nhận tiền')}
            maxFiles={MAX_EXPENSE_VOUCHERS}
            required
            value={adjustVouchers}
            reusableVouchers={tx.vouchers}
            error={adjustErrors.voucherMediaIds ? t(adjustErrors.voucherMediaIds) : undefined}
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
        <div className="fd-dlg-form">
          <div className="fd-tx-summary">
            <div className="fd-camp-badges">
              <span className={`badge ${tx.type === 'INCOME' ? 'badge-success' : 'badge-warning'}`}>
                {tx.type === 'INCOME' ? t('Khoản thu') : t('Khoản chi')}
              </span>
              <span className="badge badge-muted">{tx.fundName}</span>
              {tx.isReversal && <span className="badge badge-warning">{t('Khoản đảo')}</span>}
              {tx.isReversed && <span className="badge badge-muted">{t('Đã bị đảo')}</span>}
              {!tx.isReversed && !tx.isReversal && (
                <span className="badge badge-info">{t('Đang hiệu lực')}</span>
              )}
            </div>

            <div
              className={`fd-tx-amount fd-money ${
                tx.isReversed
                  ? 'fd-money--muted'
                  : tx.type === 'INCOME'
                    ? 'fd-money--income'
                    : 'fd-money--expense'
              }`}
            >
              {formatSignedMoney(tx.type, tx.amount, language)}
            </div>

            <dl className="fd-info-list">
              <div className="fd-info-row">
                <dt>{t('Nội dung')}</dt>
                <dd>{tx.description}</dd>
              </div>
              <div className="fd-info-row">
                <dt>{t('Ngày phát sinh')}</dt>
                <dd>{formatIsoDateVi(tx.occurredDate)}</dd>
              </div>
              {tx.beneficiaryName && (
                <div className="fd-info-row">
                  <dt>{t('Người nhận')}</dt>
                  <dd>{tx.beneficiaryName}</dd>
                </div>
              )}
              <div className="fd-info-row">
                <dt>{t('Người ghi sổ')}</dt>
                <dd>{tx.createdByName}</dd>
              </div>
              <div className="fd-info-row">
                <dt>{t('Thời điểm ghi')}</dt>
                <dd>{formatDateTime(tx.createdAt, language)}</dd>
              </div>
            </dl>
          </div>

          <section className="fd-review-info">
            <h3 className="fd-review-section-title">{t('Chứng từ')}</h3>
            <VoucherListViewer
              key={tx.id}
              items={tx.vouchers}
              emptyText={t('Giao dịch này không có chứng từ đính kèm.')}
            />
          </section>

          <section className="fd-review-info">
            <h3 className="fd-review-section-title fd-field-label-row">
              <History size={16} aria-hidden="true" />
              <span>{t('Lịch sử')}</span>
            </h3>
            {historyQuery.isLoading ? (
              <p className="fd-tbl-sub">{t('Đang tải lịch sử…')}</p>
            ) : historyQuery.isError ? (
              <p className="fd-tbl-sub">{t('Không thể tải lịch sử giao dịch.')}</p>
            ) : !historyQuery.data || historyQuery.data.entries.length === 0 ? (
              <p className="fd-tbl-sub">{t('Chưa có lịch sử điều chỉnh.')}</p>
            ) : (
              <ol className="fd-timeline" aria-label={t('Chuỗi lịch sử giao dịch')}>
                {historyQuery.data.entries.map((entry) => {
                  const isCurrent = historyQuery.data.currentTransactionId === entry.transaction.id;
                  const isViewing = entry.transaction.id === tx.id;
                  return (
                    <li
                      key={entry.transaction.id}
                      className={`fd-timeline-step${isViewing ? ' is-active' : ''}`}
                    >
                      <div className="fd-timeline-head">
                        <div className="fd-camp-badges">
                          <span className={`badge ${STEP_BADGE_CLASS[entry.stepType]}`}>
                            {t(STEP_LABEL_KEY[entry.stepType])}
                          </span>
                          {isCurrent && (
                            <span className="badge badge-success fd-badge">
                              <CheckCircle2 size={12} aria-hidden="true" />
                              <span>{t('Hiệu lực hiện tại')}</span>
                            </span>
                          )}
                        </div>
                        <strong className="fd-money">
                          {formatSignedMoney(
                            entry.transaction.type,
                            entry.transaction.amount,
                            language,
                          )}
                        </strong>
                      </div>
                      <p className="fd-tbl-title">{entry.transaction.description}</p>
                      {entry.reason && (
                        <p className="fd-tbl-sub">
                          <strong>{t('Lý do:')}</strong> {entry.reason}
                        </p>
                      )}
                      <div className="fd-timeline-meta">
                        <span>
                          {entry.actorName ?? entry.transaction.createdByName},{' '}
                          {formatDateTime(entry.transaction.createdAt, language)}
                        </span>
                        {!isViewing && onSelectTransaction && (
                          <button
                            type="button"
                            className="fd-tbl-link-btn"
                            onClick={() => onSelectTransaction(entry.transaction)}
                          >
                            {t('Xem bước này')}
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <div className="fd-tx-code-box">
            <div className="fd-tx-code-copy">
              <span className="fd-tx-code-label">{t('Mã giao dịch')}</span>
              <span className="fd-tx-code-val">{tx.id}</span>
            </div>
            <button
              type="button"
              className="fd-more-btn"
              onClick={() => void handleCopyTxId(tx.id)}
              aria-label={t('Sao chép mã giao dịch')}
              title={t('Sao chép mã giao dịch')}
            >
              {copiedTxId ? (
                <Check size={16} aria-hidden="true" />
              ) : (
                <Copy size={16} aria-hidden="true" />
              )}
            </button>
            {copiedTxId && (
              <span className="sr-only" role="status">
                {t('Đã sao chép mã giao dịch')}
              </span>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}
