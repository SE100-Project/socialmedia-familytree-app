import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { invalidateFundLedger } from '../../lib/fund-ledger-api';
import {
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
import { useLanguage, useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { Button, Dialog, FormField, Input, useToast } from '../ui';
import { formatFundError, formatMoney } from './fund-format';
import { MoneyInput } from './MoneyInput';
import { VoucherUploader, type UploadedVoucherItem } from './VoucherUploader';
import './funds.css';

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
  const t = useT();
  const language = useLanguage();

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
      toast.show(
        'success',
        t('Đã lập phiếu chi {amount}.', { amount: formatMoney(created.amount, language) }),
      );
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.options() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.lists() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.summaries() }),
        invalidateFundLedger(queryClient),
      ]);
      onCreated?.(created);
      onClose();
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'VALIDATION_FAILED') return;
      setSubmitError(formatFundError(err));
    },
  });

  function validateField(field: keyof ExpenseFormErrors) {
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
    setErrors((prev) => ({ ...prev, [field]: check.errors[field] }));
  }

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
  const overBalanceDiff =
    exceedsBalance && selectedFund != null && parsedPreviewAmount != null
      ? parsedPreviewAmount - selectedFund.balance
      : 0;
  const todayKey = getTodayVietnamDateKey();

  return (
    <Dialog
      isOpen={isOpen}
      onClose={() => !mutation.isPending && onClose()}
      title={t('Lập phiếu chi')}
      size="md"
      mobile="full"
      footer={
        <div className="fd-dlg-footer">
          <Button type="button" variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="expense-form"
            disabled={isUploading || manageableFunds.length === 0}
            isLoading={mutation.isPending}
          >
            {t('Lập phiếu chi')}
          </Button>
        </div>
      }
    >
      <form id="expense-form" onSubmit={handleSubmit} noValidate className="fd-dlg-form">
        {submitError && (
          <div className="alert alert-error" role="alert">
            {translateServerMessage(t, submitError)}
          </div>
        )}

        {manageableFunds.length === 1 && selectedFund ? (
          <div className="fd-dlg-note">
            {t('Lấy từ {name}, còn {balance}', {
              name: selectedFund.name,
              balance: formatMoney(selectedFund.balance, language),
            })}
          </div>
        ) : (
          <FormField
            label={t('Lấy từ quỹ')}
            htmlFor="expense-fund"
            errorId="expense-fund-error"
            required
            error={errors.fundId ? t(errors.fundId) : undefined}
            hint={
              selectedFund
                ? t('còn {balance}', { balance: formatMoney(selectedFund.balance, language) })
                : undefined
            }
          >
            <select
              id="expense-fund"
              className={`select-input${errors.fundId ? ' has-error' : ''}`}
              value={fundId}
              aria-invalid={Boolean(errors.fundId)}
              aria-describedby={errors.fundId ? 'expense-fund-error' : undefined}
              onChange={(e) => {
                setFundId(e.target.value);
                if (errors.fundId) setErrors((prev) => ({ ...prev, fundId: undefined }));
              }}
            >
              <option value="">{t('Chọn quỹ')}</option>
              {manageableFunds.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} ({f.code})
                </option>
              ))}
            </select>
          </FormField>
        )}

        <div className="fd-dlg-row">
          <FormField
            label={t('Số tiền')}
            htmlFor="expense-amount"
            errorId="expense-amount-error"
            required
            error={errors.amount ? t(errors.amount) : undefined}
          >
            <MoneyInput
              id="expense-amount"
              value={amount}
              hasError={Boolean(errors.amount) || exceedsBalance}
              disabled={mutation.isPending}
              aria-describedby={errors.amount ? 'expense-amount-error' : undefined}
              placeholder="500.000"
              onChange={(digits) => {
                setAmount(digits);
                if (errors.amount) setErrors((prev) => ({ ...prev, amount: undefined }));
              }}
              onBlur={() => validateField('amount')}
            />
            {exceedsBalance && (
              <span className="fd-overbalance" role="alert">
                <AlertTriangle size={15} aria-hidden="true" />
                <span>
                  {t('Vượt số dư {diff}', { diff: formatMoney(overBalanceDiff, language) })}
                </span>
              </span>
            )}
          </FormField>

          <FormField
            label={t('Ngày chi')}
            htmlFor="expense-date"
            errorId="expense-date-error"
            required
            error={errors.occurredDate ? t(errors.occurredDate) : undefined}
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
                if (errors.occurredDate) {
                  setErrors((prev) => ({ ...prev, occurredDate: undefined }));
                }
              }}
              onBlur={() => validateField('occurredDate')}
            />
          </FormField>
        </div>

        <FormField
          label={t('Người nhận')}
          htmlFor="expense-beneficiary"
          errorId="expense-beneficiary-error"
          required
          error={errors.beneficiaryName ? t(errors.beneficiaryName) : undefined}
        >
          <Input
            id="expense-beneficiary"
            maxLength={150}
            value={beneficiaryName}
            hasError={Boolean(errors.beneficiaryName)}
            aria-describedby={errors.beneficiaryName ? 'expense-beneficiary-error' : undefined}
            placeholder={t('VD: Nhà sách Fahasa')}
            onChange={(e) => {
              setBeneficiaryName(e.target.value);
              if (errors.beneficiaryName) {
                setErrors((prev) => ({ ...prev, beneficiaryName: undefined }));
              }
            }}
            onBlur={() => validateField('beneficiaryName')}
          />
          <span className="fd-char-count" aria-hidden="true">
            {beneficiaryName.length}/150
          </span>
        </FormField>

        <FormField
          label={t('Nội dung chi')}
          htmlFor="expense-description"
          errorId="expense-description-error"
          required
          error={errors.description ? t(errors.description) : undefined}
        >
          <textarea
            id="expense-description"
            className={`ui-input${errors.description ? ' has-error' : ''}`}
            rows={3}
            maxLength={1000}
            value={description}
            aria-invalid={Boolean(errors.description)}
            aria-describedby={errors.description ? 'expense-description-error' : undefined}
            placeholder={t('VD: Mua vở khen thưởng học sinh giỏi năm học 2026')}
            onChange={(e) => {
              setDescription(e.target.value);
              if (errors.description) setErrors((prev) => ({ ...prev, description: undefined }));
            }}
            onBlur={() => validateField('description')}
          />
          <span className="fd-char-count" aria-hidden="true">
            {description.length}/1000
          </span>
        </FormField>

        <VoucherUploader
          inputId="expense-vouchers"
          label={t('Chứng từ')}
          dropzoneTitle={t('Hóa đơn hoặc giấy nhận tiền')}
          maxFiles={MAX_EXPENSE_VOUCHERS}
          required
          value={vouchers}
          error={errors.voucherMediaIds ? t(errors.voucherMediaIds) : undefined}
          disabled={mutation.isPending}
          onChange={(next) => {
            setVouchers(next);
            if (errors.voucherMediaIds) {
              setErrors((prev) => ({ ...prev, voucherMediaIds: undefined }));
            }
          }}
        />
      </form>
    </Dialog>
  );
}
