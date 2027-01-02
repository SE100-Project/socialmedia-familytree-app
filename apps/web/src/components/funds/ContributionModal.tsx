import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatIsoDateVi,
  FUND_QUERY_KEYS,
  fundsApi,
  getTodayVietnamDateKey,
  MAX_RECEIPTS,
  validateContributionForm,
  type CampaignView,
  type ContributionFormErrors,
  type ContributionView,
} from '../../lib/funds-api';
import { useLanguage, useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { Button, Dialog, FormField, HelpTip, Input, useToast } from '../ui';
import { formatFundError } from './fund-format';
import { MoneyInput } from './MoneyInput';
import { VoucherUploader, type UploadedVoucherItem } from './VoucherUploader';
import './funds.css';

const AMOUNT_PRESETS: Array<{ labelVi: string; labelEn: string; value: string }> = [
  { labelVi: '200 nghìn', labelEn: '200K', value: '200000' },
  { labelVi: '500 nghìn', labelEn: '500K', value: '500000' },
  { labelVi: '1 triệu', labelEn: '1M', value: '1000000' },
  { labelVi: '2 triệu', labelEn: '2M', value: '2000000' },
];

interface ContributionModalProps {
  isOpen: boolean;
  onClose: () => void;
  campaigns: CampaignView[];
  defaultCampaignId?: string;
  onCreated?: (created: ContributionView) => void;
}

function defaultTransferDate(campaign: CampaignView | undefined): string {
  const today = getTodayVietnamDateKey();
  if (!campaign) return today;
  const end = campaign.endDate ? campaign.endDate.slice(0, 10) : null;
  if (end && end < today) return end;
  return today;
}

function focusFirst(ids: Array<string | false | undefined | null>) {
  const firstId = ids.find((id): id is string => Boolean(id));
  if (!firstId) return;
  window.setTimeout(() => document.getElementById(firstId)?.focus(), 0);
}

export function ContributionModal({
  isOpen,
  onClose,
  campaigns,
  defaultCampaignId,
  onCreated,
}: ContributionModalProps) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const t = useT();
  const language = useLanguage();

  const openCampaigns = useMemo(
    () => campaigns.filter((c) => c.status === 'OPEN' || c.status === 'ENDED'),
    [campaigns],
  );

  const [campaignId, setCampaignId] = useState('');
  const [amount, setAmount] = useState('');
  const [transferredDate, setTransferredDate] = useState('');
  const [transferContent, setTransferContent] = useState('');
  const [honorConsent, setHonorConsent] = useState(false);
  const [receipts, setReceipts] = useState<UploadedVoucherItem[]>([]);
  const isUploading = receipts.some((item) => item.status === 'uploading');
  const [errors, setErrors] = useState<ContributionFormErrors>({});
  const [submitError, setSubmitError] = useState('');

  const wasOpenRef = useRef(false);
  const hasAutoSelectedRef = useRef(false);
  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (!justOpened) return;
    const initialCampaign =
      openCampaigns.find((c) => c.id === defaultCampaignId) ?? openCampaigns[0];
    hasAutoSelectedRef.current = Boolean(initialCampaign);
    setCampaignId(initialCampaign?.id ?? '');
    setAmount('');
    setTransferredDate(defaultTransferDate(initialCampaign));
    setTransferContent('');
    setHonorConsent(false);
    setReceipts([]);
    setErrors({});
    setSubmitError('');
  }, [isOpen, defaultCampaignId, openCampaigns]);

  useEffect(() => {
    if (!isOpen || hasAutoSelectedRef.current || campaignId || openCampaigns.length === 0) {
      return;
    }
    const fallback =
      openCampaigns.find((c) => c.id === defaultCampaignId) ?? openCampaigns[0];
    if (!fallback) return;
    hasAutoSelectedRef.current = true;
    setCampaignId(fallback.id);
    setTransferredDate(defaultTransferDate(fallback));
  }, [isOpen, campaignId, defaultCampaignId, openCampaigns]);

  const selectedCampaign = useMemo(
    () => openCampaigns.find((c) => c.id === campaignId),
    [openCampaigns, campaignId],
  );

  const mutation = useMutation({
    mutationFn: async () => {
      const readyMediaIds = receipts
        .filter((item) => item.status === 'ready' && item.mediaId)
        .map((item) => item.mediaId!);
      const validation = validateContributionForm(
        {
          campaignId,
          amount,
          transferredDate,
          transferContent,
          receiptMediaIds: readyMediaIds,
        },
        {
          campaignStartDate: selectedCampaign?.startDate ?? null,
          campaignEndDate: selectedCampaign?.endDate ?? null,
        },
      );
      if (!validation.valid) {
        setErrors(validation.errors);
        focusFirst([
          validation.errors.campaignId && 'contrib-campaign',
          validation.errors.amount && 'contrib-amount',
          validation.errors.transferredDate && 'contrib-date',
          validation.errors.transferContent && 'contrib-content',
          validation.errors.receiptMediaIds && 'contrib-receipts',
        ]);
        throw new Error('VALIDATION_FAILED');
      }
      return fundsApi.createContribution({
        campaignId,
        amount: validation.parsedAmount,
        transferredDate: transferredDate.trim(),
        transferContent: transferContent.trim(),
        receiptMediaIds: readyMediaIds,
        honorConsent,
      });
    },
    onSuccess: (created) => {
      toast.show(
        'success',
        t('Đã gửi khai báo đóng góp. Khoản tiền sẽ cộng vào sổ quỹ sau khi được đối chiếu.'),
      );
      void queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.contributionsRoot() });
      onCreated?.(created);
      onClose();
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'VALIDATION_FAILED') return;
      setSubmitError(formatFundError(err));
    },
  });

  function validateField(field: keyof ContributionFormErrors) {
    const readyMediaIds = receipts
      .filter((item) => item.status === 'ready' && item.mediaId)
      .map((item) => item.mediaId!);
    const check = validateContributionForm(
      { campaignId, amount, transferredDate, transferContent, receiptMediaIds: readyMediaIds },
      {
        campaignStartDate: selectedCampaign?.startDate ?? null,
        campaignEndDate: selectedCampaign?.endDate ?? null,
      },
    );
    setErrors((prev) => ({ ...prev, [field]: check.errors[field] }));
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    setSubmitError('');
    if (isUploading) {
      setSubmitError('Vui lòng đợi biên lai tải lên hoàn tất trước khi gửi.');
      return;
    }
    if (!mutation.isPending) mutation.mutate();
  }

  const maxDate = (() => {
    const today = getTodayVietnamDateKey();
    const end = selectedCampaign?.endDate?.slice(0, 10);
    return end && end < today ? end : today;
  })();

  const showDateRangeHint = Boolean(
    selectedCampaign && (errors.transferredDate || selectedCampaign.status === 'ENDED'),
  );

  return (
    <Dialog
      isOpen={isOpen}
      onClose={() => !mutation.isPending && onClose()}
      title={t('Khai báo đóng góp')}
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
            form="contribution-form"
            disabled={isUploading || openCampaigns.length === 0}
            isLoading={mutation.isPending}
          >
            {t('Gửi khai báo')}
          </Button>
        </div>
      }
    >
      <form id="contribution-form" onSubmit={handleSubmit} noValidate className="fd-dlg-form">
        {submitError && (
          <div className="alert alert-error" role="alert">
            {translateServerMessage(t, submitError)}
          </div>
        )}

        <FormField
          label={t('Góp cho')}
          htmlFor="contrib-campaign"
          errorId="contrib-campaign-error"
          required
          error={errors.campaignId ? t(errors.campaignId) : undefined}
          help={{
            label: t('Giải thích cách khai báo đóng góp'),
            text: t(
              'Bạn chuyển tiền ngoài ứng dụng. Người giữ quỹ đối chiếu xong thì khoản góp mới được cộng vào quỹ.',
            ),
          }}
        >
          <select
            id="contrib-campaign"
            className={`select-input${errors.campaignId ? ' has-error' : ''}`}
            value={campaignId}
            aria-invalid={Boolean(errors.campaignId)}
            aria-describedby={errors.campaignId ? 'contrib-campaign-error' : undefined}
            onChange={(e) => {
              const nextId = e.target.value;
              setCampaignId(nextId);
              const nextCampaign = openCampaigns.find((c) => c.id === nextId);
              if (nextCampaign) {
                const start = nextCampaign.startDate?.slice(0, 10) ?? null;
                const end = nextCampaign.endDate?.slice(0, 10) ?? null;
                const outOfRange =
                  !transferredDate ||
                  Boolean(start && transferredDate < start) ||
                  Boolean(end && transferredDate > end);
                if (outOfRange) {
                  setTransferredDate(defaultTransferDate(nextCampaign));
                  if (errors.transferredDate) {
                    setErrors((prev) => ({ ...prev, transferredDate: undefined }));
                  }
                }
              }
              if (errors.campaignId) setErrors((prev) => ({ ...prev, campaignId: undefined }));
            }}
          >
            <option value="">{t('Chọn đợt vận động')}</option>
            {openCampaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.fundName})
              </option>
            ))}
          </select>
        </FormField>

        <div className="fd-dlg-row">
          <FormField
            label={t('Số tiền')}
            htmlFor="contrib-amount"
            errorId="contrib-amount-error"
            required
            error={errors.amount ? t(errors.amount) : undefined}
          >
            <MoneyInput
              id="contrib-amount"
              value={amount}
              hasError={Boolean(errors.amount)}
              disabled={mutation.isPending}
              aria-describedby={errors.amount ? 'contrib-amount-error' : undefined}
              placeholder="500.000"
              onChange={(digits) => {
                setAmount(digits);
                if (errors.amount) setErrors((prev) => ({ ...prev, amount: undefined }));
              }}
              onBlur={() => validateField('amount')}
            />
          </FormField>

          <FormField
            label={t('Ngày chuyển')}
            htmlFor="contrib-date"
            errorId="contrib-date-error"
            required
            error={errors.transferredDate ? t(errors.transferredDate) : undefined}
            hint={
              showDateRangeHint && selectedCampaign
                ? selectedCampaign.status === 'ENDED'
                  ? t('Thời gian hợp lệ: {start} – {end} (đợt đã hết hạn).', {
                      start: formatIsoDateVi(selectedCampaign.startDate),
                      end: formatIsoDateVi(selectedCampaign.endDate),
                    })
                  : t('Thời gian hợp lệ: {start} – {end}.', {
                      start: formatIsoDateVi(selectedCampaign.startDate),
                      end: formatIsoDateVi(selectedCampaign.endDate),
                    })
                : undefined
            }
          >
            <Input
              id="contrib-date"
              type="date"
              max={maxDate}
              min={selectedCampaign?.startDate?.slice(0, 10) ?? undefined}
              value={transferredDate}
              hasError={Boolean(errors.transferredDate)}
              aria-describedby={errors.transferredDate ? 'contrib-date-error' : undefined}
              onChange={(e) => {
                setTransferredDate(e.target.value);
                if (errors.transferredDate) {
                  setErrors((prev) => ({ ...prev, transferredDate: undefined }));
                }
              }}
              onBlur={() => validateField('transferredDate')}
            />
          </FormField>
        </div>

        <div className="fd-preset-row" aria-label={t('Gợi ý số tiền')}>
          {AMOUNT_PRESETS.map((preset) => (
            <button
              key={preset.value}
              type="button"
              disabled={mutation.isPending}
              className={`fd-preset-chip${amount === preset.value ? ' is-active' : ''}`}
              onClick={() => {
                setAmount(preset.value);
                if (errors.amount) setErrors((prev) => ({ ...prev, amount: undefined }));
              }}
            >
              {language === 'en' ? preset.labelEn : preset.labelVi}
            </button>
          ))}
        </div>

        <FormField
          label={t('Nội dung chuyển khoản')}
          htmlFor="contrib-content"
          errorId="contrib-content-error"
          required
          error={errors.transferContent ? t(errors.transferContent) : undefined}
        >
          <textarea
            id="contrib-content"
            className={`ui-input${errors.transferContent ? ' has-error' : ''}`}
            rows={2}
            maxLength={500}
            value={transferContent}
            aria-invalid={Boolean(errors.transferContent)}
            aria-describedby={errors.transferContent ? 'contrib-content-error' : undefined}
            placeholder={t('VD: Nguyen Van A ung ho khuyen hoc 2027')}
            onChange={(e) => {
              setTransferContent(e.target.value);
              if (errors.transferContent) {
                setErrors((prev) => ({ ...prev, transferContent: undefined }));
              }
            }}
            onBlur={() => validateField('transferContent')}
          />
          <span className="fd-char-count" aria-hidden="true">
            {transferContent.length}/500
          </span>
        </FormField>

        <VoucherUploader
          inputId="contrib-receipts"
          label={t('Biên lai')}
          dropzoneTitle={t('Chụp hoặc chọn biên lai')}
          maxFiles={MAX_RECEIPTS}
          required
          value={receipts}
          error={errors.receiptMediaIds ? t(errors.receiptMediaIds) : undefined}
          disabled={mutation.isPending}
          onChange={(next) => {
            setReceipts(next);
            if (errors.receiptMediaIds) {
              setErrors((prev) => ({ ...prev, receiptMediaIds: undefined }));
            }
          }}
        />

        <div className="fd-check-row">
          <input
            id="contrib-honor-consent"
            type="checkbox"
            checked={honorConsent}
            disabled={mutation.isPending}
            onChange={(e) => setHonorConsent(e.target.checked)}
          />
          <div className="fd-check-label">
            <label htmlFor="contrib-honor-consent">
              {t('Hiện tên tôi trong bảng vinh danh')}
            </label>
            <HelpTip label={t('Giải thích về bảng vinh danh')}>
              {t('Chỉ hiện tên, không hiện số tiền.')}
            </HelpTip>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
