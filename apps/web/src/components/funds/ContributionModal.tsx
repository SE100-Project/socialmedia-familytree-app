import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../../lib/api';
import {
  formatIsoDateVi,
  formatVnd,
  FUND_QUERY_KEYS,
  fundsApi,
  getTodayVietnamDateKey,
  MAX_RECEIPTS,
  validateContributionForm,
  type CampaignView,
  type ContributionFormErrors,
  type ContributionView,
} from '../../lib/funds-api';
import { Button, FormField, Input, Modal, useToast } from '../ui';
import { VoucherUploader, type UploadedVoucherItem } from './VoucherUploader';

const AMOUNT_PRESETS: Array<{ label: string; value: string }> = [
  { label: '200 nghìn', value: '200000' },
  { label: '500 nghìn', value: '500000' },
  { label: '1 triệu', value: '1000000' },
  { label: '2 triệu', value: '2000000' },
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
  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (!justOpened) return;
    const initialCampaign =
      openCampaigns.find((c) => c.id === defaultCampaignId) ?? openCampaigns[0];
    setCampaignId(initialCampaign?.id ?? '');
    setAmount('');
    setTransferredDate(defaultTransferDate(initialCampaign));
    setTransferContent('');
    setHonorConsent(false);
    setReceipts([]);
    setErrors({});
    setSubmitError('');
  }, [isOpen, defaultCampaignId, openCampaigns]);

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
        'Đã gửi yêu cầu ghi nhận đóng góp. Khoản tiền sẽ cộng vào sổ quỹ sau khi được đối chiếu.',
      );
      void queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.contributionsRoot() });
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
            : 'Không thể gửi yêu cầu đóng góp. Vui lòng thử lại.',
        );
      }
    },
  });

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

  const parsedPreviewAmount = /^\d+$/.test(amount.trim()) ? Number(amount.trim()) : null;
  const maxDate = (() => {
    const today = getTodayVietnamDateKey();
    const end = selectedCampaign?.endDate?.slice(0, 10);
    return end && end < today ? end : today;
  })();

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => !mutation.isPending && onClose()}
      title="Gửi ghi nhận đóng góp"
      footer={
        <div className="funds-modal-footer">
          <Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            Hủy
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="contribution-form"
            disabled={isUploading || openCampaigns.length === 0}
            isLoading={mutation.isPending}
          >
            Gửi yêu cầu đối chiếu
          </Button>
        </div>
      }
    >
      <form id="contribution-form" onSubmit={handleSubmit} noValidate className="stack-md">
        <div className="funds-notice-banner" role="note">
          <Info size={16} aria-hidden="true" className="funds-notice-icon" />
          <span>
            Ứng dụng không thu tiền trực tiếp và không gắn mã QR cá nhân. Vui lòng khai báo khoản
            đã chuyển ngoài hệ thống kèm biên lai để người quản lý quỹ đối chiếu.
          </span>
        </div>

        {submitError && (
          <div className="alert alert-error" role="alert">
            {submitError}
          </div>
        )}

        <FormField
          label="Đợt huy động"
          htmlFor="contrib-campaign"
          errorId="contrib-campaign-error"
          required
          error={errors.campaignId}
        >
          <select
            id="contrib-campaign"
            className={`ui-input${errors.campaignId ? ' has-error' : ''}`}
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
            <option value="">Chọn đợt huy động</option>
            {openCampaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} — {c.fundName}
              </option>
            ))}
          </select>
          {selectedCampaign && (
            <span className="ui-field-hint">
              Thời gian hợp lệ: {formatIsoDateVi(selectedCampaign.startDate)} –{' '}
              {formatIsoDateVi(selectedCampaign.endDate)}
              {selectedCampaign.status === 'ENDED'
                ? ' (đợt đã hết hạn nhưng vẫn nhận khai báo cho khoản chuyển trong hạn).'
                : '.'}
            </span>
          )}
        </FormField>

        <FormField
          label="Số tiền đã chuyển (VNĐ)"
          htmlFor="contrib-amount"
          errorId="contrib-amount-error"
          required
          error={errors.amount}
        >
          <Input
            id="contrib-amount"
            inputMode="numeric"
            value={amount}
            hasError={Boolean(errors.amount)}
            aria-describedby={errors.amount ? 'contrib-amount-error' : undefined}
            placeholder="VD: 500000"
            onChange={(e) => {
              const digits = e.target.value.replace(/[^\d]/g, '');
              setAmount(digits);
              if (errors.amount) setErrors((prev) => ({ ...prev, amount: undefined }));
            }}
            onBlur={() => {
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
              setErrors((prev) => ({ ...prev, amount: check.errors.amount }));
            }}
          />
          <div className="funds-preset-row">
            {AMOUNT_PRESETS.map((preset) => (
              <button
                key={preset.value}
                type="button"
                className={`funds-preset-chip${amount === preset.value ? ' is-active' : ''}`}
                onClick={() => {
                  setAmount(preset.value);
                  if (errors.amount) setErrors((prev) => ({ ...prev, amount: undefined }));
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
          {parsedPreviewAmount != null && parsedPreviewAmount > 0 && (
            <span className="ui-field-hint">Xem trước: {formatVnd(parsedPreviewAmount)}</span>
          )}
        </FormField>

        <FormField
          label="Ngày chuyển tiền"
          htmlFor="contrib-date"
          errorId="contrib-date-error"
          required
          error={errors.transferredDate}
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
            onBlur={() => {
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
              setErrors((prev) => ({ ...prev, transferredDate: check.errors.transferredDate }));
            }}
          />
        </FormField>

        <FormField
          label="Nội dung chuyển tiền"
          htmlFor="contrib-content"
          errorId="contrib-content-error"
          required
          error={errors.transferContent}
        >
          <textarea
            id="contrib-content"
            className={`ui-input${errors.transferContent ? ' has-error' : ''}`}
            rows={2}
            maxLength={500}
            value={transferContent}
            aria-invalid={Boolean(errors.transferContent)}
            aria-describedby={errors.transferContent ? 'contrib-content-error' : undefined}
            placeholder="VD: Nguyen Van A ung ho khuyen hoc 2027"
            onChange={(e) => {
              setTransferContent(e.target.value);
              if (errors.transferContent) {
                setErrors((prev) => ({ ...prev, transferContent: undefined }));
              }
            }}
            onBlur={() => {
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
              setErrors((prev) => ({ ...prev, transferContent: check.errors.transferContent }));
            }}
          />
          <span className="funds-char-count" aria-hidden="true">
            {transferContent.length}/500
          </span>
        </FormField>

        <VoucherUploader
          inputId="contrib-receipts"
          label="Biên lai chuyển tiền"
          hint={`Hỗ trợ ảnh (JPEG, PNG, WebP ≤ 5MB) hoặc PDF ≤ 10MB, tối đa ${MAX_RECEIPTS} tệp. Vui lòng tải riêng, không dùng lại ảnh bài viết hoặc ảnh đại diện.`}
          maxFiles={MAX_RECEIPTS}
          required
          value={receipts}
          error={errors.receiptMediaIds}
          disabled={mutation.isPending}
          onChange={(next) => {
            setReceipts(next);
            if (errors.receiptMediaIds) {
              setErrors((prev) => ({ ...prev, receiptMediaIds: undefined }));
            }
          }}
        />

        <label className="funds-checkbox-row">
          <input
            type="checkbox"
            checked={honorConsent}
            onChange={(e) => setHonorConsent(e.target.checked)}
          />
          <span>
            Đồng ý hiện tên trong danh sách ghi nhận đóng góp sau khi được xác nhận (không hiển thị
            số tiền, có thể bật/tắt lại bất kỳ lúc nào).
          </span>
        </label>
      </form>
    </Modal>
  );
}
