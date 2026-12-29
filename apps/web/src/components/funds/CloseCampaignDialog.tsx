import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { invalidateFundLedger } from '../../lib/fund-ledger-api';
import {
  formatIsoDateVi,
  FUND_QUERY_KEYS,
  fundsApi,
  isClosingCampaignEarly,
  type CampaignView,
} from '../../lib/funds-api';
import { useLanguage, useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { Button, Dialog, FormField, useToast } from '../ui';
import { formatFundError, formatMoney } from './fund-format';
import './funds.css';

export interface CloseCampaignDialogProps {
  campaign: CampaignView | null;
  onClose: () => void;
  onClosed?: (closed: CampaignView) => void;
}

export function CloseCampaignDialog({
  campaign,
  onClose,
  onClosed,
}: CloseCampaignDialogProps) {
  const t = useT();
  const language = useLanguage();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!campaign) return;
    setReason('');
    setError('');
  }, [campaign]);

  const earlyClose = campaign ? isClosingCampaignEarly(campaign) : false;

  const mutation = useMutation({
    mutationFn: async () => {
      if (!campaign) throw new Error('VALIDATION_FAILED');
      const trimmedReason = reason.trim();
      if (earlyClose && !trimmedReason) {
        setError('Vui lòng nhập lý do khi đóng đợt huy động sớm hơn ngày kết thúc.');
        window.setTimeout(() => document.getElementById('close-campaign-reason')?.focus(), 0);
        throw new Error('VALIDATION_FAILED');
      }
      if (trimmedReason.length > 500) {
        setError('Lý do không được vượt quá 500 ký tự.');
        window.setTimeout(() => document.getElementById('close-campaign-reason')?.focus(), 0);
        throw new Error('VALIDATION_FAILED');
      }
      return fundsApi.closeCampaign(
        campaign.id,
        trimmedReason ? { reason: trimmedReason } : {},
      );
    },
    onSuccess: (closed) => {
      toast.show('success', t('Đã đóng đợt vận động "{name}".', { name: closed.name }));
      void queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.options() });
      void queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.lists() });
      void queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.summaries() });
      void queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.campaignsRoot() });
      void invalidateFundLedger(queryClient);
      setReason('');
      setError('');
      onClosed?.(closed);
      onClose();
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'VALIDATION_FAILED') return;
      setError(formatFundError(err));
    },
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (!mutation.isPending) mutation.mutate();
  }

  return (
    <Dialog
      isOpen={Boolean(campaign)}
      onClose={() => !mutation.isPending && onClose()}
      title={t('Đóng đợt vận động')}
      size="md"
      mobile="card"
      footer={
        <div className="fd-dlg-footer">
          <Button
            type="button"
            variant="secondary"
            disabled={mutation.isPending}
            onClick={onClose}
          >
            {t('Hủy')}
          </Button>
          <Button
            variant="danger"
            type="submit"
            form="close-campaign-form"
            isLoading={mutation.isPending}
          >
            {t('Xác nhận đóng đợt')}
          </Button>
        </div>
      }
    >
      {campaign && (
        <form
          id="close-campaign-form"
          onSubmit={handleSubmit}
          noValidate
          className="fd-dlg-form"
        >
          <div className="fd-dlg-note">
            {t('Đang đóng đợt "{name}" (đã ghi nhận {amount}, hạn kết thúc {date}).', {
              name: campaign.name,
              amount: formatMoney(campaign.raisedAmount, language),
              date: formatIsoDateVi(campaign.endDate),
            })}
          </div>

          {earlyClose && (
            <div className="fd-dlg-warn" role="note">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>
                {t('Đợt vận động này chưa đến ngày kết thúc. Vui lòng ghi rõ lý do đóng sớm.')}
              </span>
            </div>
          )}

          <FormField
            label={earlyClose ? t('Lý do đóng sớm') : t('Ghi chú đóng đợt (không bắt buộc)')}
            htmlFor="close-campaign-reason"
            errorId="close-campaign-reason-error"
            required={earlyClose}
            error={error ? translateServerMessage(t, error) : undefined}
          >
            <textarea
              id="close-campaign-reason"
              className={`ui-input${error ? ' has-error' : ''}`}
              rows={3}
              maxLength={500}
              value={reason}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'close-campaign-reason-error' : undefined}
              placeholder={
                earlyClose
                  ? t('VD: Đã đạt đủ kinh phí sớm hơn kế hoạch...')
                  : t('Nhập ghi chú tổng kết (nếu có)...')
              }
              onChange={(e) => {
                setReason(e.target.value);
                if (error) setError('');
              }}
            />
          </FormField>
        </form>
      )}
    </Dialog>
  );
}
