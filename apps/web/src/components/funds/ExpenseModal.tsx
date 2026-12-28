import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../../lib/api';
import {
  formatVnd,
  FUND_QUERY_KEYS,
  fundsApi,
  generateIdempotencyKey,
  getTodayVietnamDateKey,
  MAX_EXPENSE_VOUCHERS,
  validateExpenseForm,
  type ExpenseFormErrors,
  type FundTransactionView,
  type FundView,
} from '../../lib/funds-api';
import { Button, FormField, Input, Modal, useToast } from '../ui';
import { VoucherUploader, type UploadedVoucherItem } from './VoucherUploader';

interface ExpenseModalProps {
  isOpen: boolean;
  onClose: () => void;
  manageableFunds: FundView[];
  defaultFundId?: string;
  onCreated?: (transaction: FundTransactionView) => void;
}

function focusFirst(ids: Array<string | false | undefined | null>) {
  const firstId = ids.find((id): id is string => Boolean(id));
  if (!firstId) return;
  window.setTimeout(() => document.getElementById(firstId)?.focus(), 0);
}

export function ExpenseModal({
  isOpen,
  onClose,
  manageableFunds,
  defaultFundId,
  onCreated,
}: ExpenseModalProps) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [fundId, setFundId] = useState('');
  const [amount, setAmount] = useState('');
  const [occurredDate, setOccurredDate] = useState('');
  const [beneficiaryName, setBeneficiaryName] = useState('');
  const [description, setDescription] = useState('');
  const [vouchers, setVouchers] = useState<UploadedVoucherItem[]>([]);
  const isUploading = vouchers.some((item) => item.status === 'uploading');
  const [errors, setErrors] = useState<ExpenseFormErrors>({});
  const [submitError, setSubmitError] = useState('');

  // Giữ Idempotency-Key cố định theo payload bản nháp để retry lỗi mạng không trừ tiền 2 lần
  const idempotencyRef = useRef<{ fingerprint: string; key: string } | null>(null);

  const wasOpenRef = useRef(false);
  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (!justOpened) return;
    const initialFund =
      manageableFunds.find((f) => f.id === defaultFundId) ?? manageableFunds[0];
    setFundId(initialFund?.id ?? '');
    setAmount('');
    setOccurredDate(getTodayVietnamDateKey());
    setBeneficiaryName('');
    setDescription('');
    setVouchers([]);
    setErrors({});
    setSubmitError('');
    idempotencyRef.current = null;
  }, [isOpen, defaultFundId, manageableFunds]);

  const selectedFund = useMemo(
    () => manageableFunds.find((f) => f.id === fundId),
    [manageableFunds, fundId],
  );

  const mutation = useMutation({
    mutationFn: async () => {
      const readyMediaIds = vouchers
        .filter((item) => item.status === 'ready' && item.mediaId)
        .map((item) => item.mediaId!);
      const validation = validateExpenseForm({
        fundId,
        amount,
        occurredDate,
        beneficiaryName,
        description,
        voucherMediaIds: readyMediaIds,
      });
      if (!validation.valid) {
        setErrors(validation.errors);
        focusFirst([
          validation.errors.fundId && 'expense-fund',
          validation.errors.amount && 'expense-amount',
          validation.errors.occurredDate && 'expense-date',
          validation.errors.beneficiaryName && 'expense-beneficiary',
          validation.errors.description && 'expense-description',
          validation.errors.voucherMediaIds && 'expense-vouchers',
        ]);
        throw new Error('VALIDATION_FAILED');
      }

      const payload = {
        fundId,
        amount: validation.parsedAmount,
        occurredDate: occurredDate.trim(),
        beneficiaryName: beneficiaryName.trim(),
        description: description.trim(),
        voucherMediaIds: readyMediaIds,
      };
      const fingerprint = JSON.stringify({
        ...payload,
        voucherMediaIds: [...payload.voucherMediaIds].sort(),
      });
      if (!idempotencyRef.current || idempotencyRef.current.fingerprint !== fingerprint) {
        idempotencyRef.current = { fingerprint, key: generateIdempotencyKey() };
      }

      return fundsApi.createExpense(payload, idempotencyRef.current.key);
    },
    onSuccess: (created) => {
      idempotencyRef.current = null;
      toast.show('success', `Đã ghi nhận khoản chi ${formatVnd(created.amount)}.`);
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.options() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.lists() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.summaries() }),
      ]);
      onCreated?.(created);
      onClose();
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'VALIDATION_FAILED') return;
      if (err instanceof ApiError) {
        setSubmitError(err.message);
      } else {
        setSubmitError(
          err instanceof Error && err.message
            ? err.message
            : 'Không thể ghi nhận khoản chi. Vui lòng thử lại.',
        );
      }
    },
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    setSubmitError('');
    if (isUploading) {
      setSubmitError('Vui lòng đợi chứng từ tải lên hoàn tất trước khi lưu.');
      return;
    }
    if (!mutation.isPending) mutation.mutate();
  }

  const parsedPreviewAmount = /^\d+$/.test(amount.trim()) ? Number(amount.trim()) : null;
  const exceedsBalance =
    selectedFund != null &&
    parsedPreviewAmount != null &&
    parsedPreviewAmount > selectedFund.balance;
  const todayKey = getTodayVietnamDateKey();

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => !mutation.isPending && onClose()}
      title="Ghi nhận khoản chi"
      footer={
        <div className="funds-modal-footer">
          <Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            Hủy
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="expense-form"
            disabled={isUploading || manageableFunds.length === 0}
            isLoading={mutation.isPending}
          >
            Ghi nhận khoản chi
          </Button>
        </div>
      }
    >
      <form id="expense-form" onSubmit={handleSubmit} noValidate className="stack-md">
        {submitError && (
          <div className="alert alert-error" role="alert">
            {submitError}
          </div>
        )}

        <FormField
          label="Quỹ chi"
          htmlFor="expense-fund"
          errorId="expense-fund-error"
          required
          error={errors.fundId}
        >
          <select
            id="expense-fund"
            className={`ui-input${errors.fundId ? ' has-error' : ''}`}
            value={fundId}
            aria-invalid={Boolean(errors.fundId)}
            aria-describedby={errors.fundId ? 'expense-fund-error' : undefined}
            onChange={(e) => {
              setFundId(e.target.value);
              if (errors.fundId) setErrors((prev) => ({ ...prev, fundId: undefined }));
            }}
          >
            <option value="">Chọn quỹ chi</option>
            {manageableFunds.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name} ({f.code}) — Số dư: {formatVnd(f.balance)}
              </option>
            ))}
          </select>
          {selectedFund && (
            <span className="ui-field-hint">
              Số dư hiện có: <strong>{formatVnd(selectedFund.balance)}</strong>
            </span>
          )}
        </FormField>

        <FormField
          label="Số tiền chi (VNĐ)"
          htmlFor="expense-amount"
          errorId="expense-amount-error"
          required
          error={errors.amount}
        >
          <Input
            id="expense-amount"
            inputMode="numeric"
            value={amount}
            hasError={Boolean(errors.amount)}
            aria-describedby={errors.amount ? 'expense-amount-error' : undefined}
            placeholder="VD: 500000"
            onChange={(e) => {
              const digits = e.target.value.replace(/[^\d]/g, '');
              setAmount(digits);
              if (errors.amount) setErrors((prev) => ({ ...prev, amount: undefined }));
            }}
            onBlur={() => {
              const readyMediaIds = vouchers
                .filter((item) => item.status === 'ready' && item.mediaId)
                .map((item) => item.mediaId!);
              const check = validateExpenseForm({
                fundId,
                amount,
                occurredDate,
                beneficiaryName,
                description,
                voucherMediaIds: readyMediaIds,
              });
              setErrors((prev) => ({ ...prev, amount: check.errors.amount }));
            }}
          />
          {parsedPreviewAmount != null && parsedPreviewAmount > 0 && (
            <span className="ui-field-hint">Xem trước: {formatVnd(parsedPreviewAmount)}</span>
          )}
          {exceedsBalance && (
            <div className="funds-warning-box" role="alert">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>
                Số tiền chi vượt quá số dư hiện có của quỹ ({formatVnd(selectedFund.balance)}). Hệ
                thống sẽ từ chối ghi nhận nếu không đủ số dư.
              </span>
            </div>
          )}
        </FormField>

        <FormField
          label="Ngày chi"
          htmlFor="expense-date"
          errorId="expense-date-error"
          required
          error={errors.occurredDate}
        >
          <Input
            id="expense-date"
            type="date"
            max={todayKey}
            value={occurredDate}
            hasError={Boolean(errors.occurredDate)}
            aria-describedby={errors.occurredDate ? 'expense-date-error' : undefined}
            onChange={(e) => {
              setOccurredDate(e.target.value);
              if (errors.occurredDate) setErrors((prev) => ({ ...prev, occurredDate: undefined }));
            }}
            onBlur={() => {
              const readyMediaIds = vouchers
                .filter((item) => item.status === 'ready' && item.mediaId)
                .map((item) => item.mediaId!);
              const check = validateExpenseForm({
                fundId,
                amount,
                occurredDate,
                beneficiaryName,
                description,
                voucherMediaIds: readyMediaIds,
              });
              setErrors((prev) => ({ ...prev, occurredDate: check.errors.occurredDate }));
            }}
          />
        </FormField>

        <FormField
          label="Người / đơn vị thụ hưởng"
          htmlFor="expense-beneficiary"
          errorId="expense-beneficiary-error"
          required
          error={errors.beneficiaryName}
          hint="Chỉ ghi tên cá nhân hoặc đơn vị, không nhập số điện thoại hay số tài khoản."
        >
          <Input
            id="expense-beneficiary"
            maxLength={150}
            value={beneficiaryName}
            hasError={Boolean(errors.beneficiaryName)}
            aria-describedby={errors.beneficiaryName ? 'expense-beneficiary-error' : undefined}
            placeholder="VD: Nhà sách Fahasa"
            onChange={(e) => {
              setBeneficiaryName(e.target.value);
              if (errors.beneficiaryName) {
                setErrors((prev) => ({ ...prev, beneficiaryName: undefined }));
              }
            }}
            onBlur={() => {
              const readyMediaIds = vouchers
                .filter((item) => item.status === 'ready' && item.mediaId)
                .map((item) => item.mediaId!);
              const check = validateExpenseForm({
                fundId,
                amount,
                occurredDate,
                beneficiaryName,
                description,
                voucherMediaIds: readyMediaIds,
              });
              setErrors((prev) => ({ ...prev, beneficiaryName: check.errors.beneficiaryName }));
            }}
          />
          <span className="funds-char-count" aria-hidden="true">
            {beneficiaryName.length}/150
          </span>
        </FormField>

        <FormField
          label="Nội dung chi"
          htmlFor="expense-description"
          errorId="expense-description-error"
          required
          error={errors.description}
        >
          <textarea
            id="expense-description"
            className={`ui-input${errors.description ? ' has-error' : ''}`}
            rows={3}
            maxLength={1000}
            value={description}
            aria-invalid={Boolean(errors.description)}
            aria-describedby={errors.description ? 'expense-description-error' : undefined}
            placeholder="VD: Mua vở khen thưởng học sinh giỏi năm học 2026"
            onChange={(e) => {
              setDescription(e.target.value);
              if (errors.description) setErrors((prev) => ({ ...prev, description: undefined }));
            }}
            onBlur={() => {
              const readyMediaIds = vouchers
                .filter((item) => item.status === 'ready' && item.mediaId)
                .map((item) => item.mediaId!);
              const check = validateExpenseForm({
                fundId,
                amount,
                occurredDate,
                beneficiaryName,
                description,
                voucherMediaIds: readyMediaIds,
              });
              setErrors((prev) => ({ ...prev, description: check.errors.description }));
            }}
          />
          <span className="funds-char-count" aria-hidden="true">
            {description.length}/1000
          </span>
        </FormField>

        <VoucherUploader
          inputId="expense-vouchers"
          label="Chứng từ / hóa đơn chi"
          hint={`Bắt buộc ít nhất 1 tệp, tối đa ${MAX_EXPENSE_VOUCHERS} tệp (ảnh ≤ 5MB hoặc PDF ≤ 10MB).`}
          maxFiles={MAX_EXPENSE_VOUCHERS}
          required
          value={vouchers}
          error={errors.voucherMediaIds}
          disabled={mutation.isPending}
          onChange={(next) => {
            setVouchers(next);
            if (errors.voucherMediaIds) {
              setErrors((prev) => ({ ...prev, voucherMediaIds: undefined }));
            }
          }}
        />
      </form>
    </Modal>
  );
}
