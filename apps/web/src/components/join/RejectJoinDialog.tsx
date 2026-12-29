import { useState, type FormEvent } from 'react';
import { useT } from '../../lib/i18n';
import { Button, Dialog, FormField } from '../ui';
import { buildRejectReason, REASON_MAX, REJECT_PRESETS } from './join-model';

export function RejectJoinDialog({
  isPending,
  serverError,
  onSubmit,
  onClose,
}: {
  isPending: boolean;
  serverError?: string;
  onSubmit: (reason: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [preset, setPreset] = useState('');
  const [detail, setDetail] = useState('');
  const [error, setError] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    const reason = buildRejectReason(preset, detail);
    if (!reason) {
      setError(t('Chọn một lý do hoặc nói rõ hơn.'));
      document.getElementById('join-request-rejection-reason')?.focus();
      return;
    }
    onSubmit(reason);
  }

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('Từ chối đơn gia nhập')}
      mobile="card"
      footer={
        <>
          <Button type="button" variant="secondary" disabled={isPending} onClick={onClose}>
            {t('Quay lại')}
          </Button>
          <Button type="submit" form="join-reject-form" variant="danger" isLoading={isPending}>
            {t('Từ chối đơn')}
          </Button>
        </>
      }
    >
      <form id="join-reject-form" className="jr-fields" noValidate onSubmit={submit}>
        <div className="jr-suggest" role="group" aria-label={t('Lý do hay gặp')}>
          {REJECT_PRESETS.map((value) => (
            <button
              key={value}
              type="button"
              className="jr-chip"
              aria-pressed={preset === value}
              onClick={() => {
                setPreset(preset === value ? '' : value);
                setError('');
              }}
            >
              {t(value)}
            </button>
          ))}
        </div>
        <FormField
          label={t('Nói rõ hơn')}
          htmlFor="join-request-rejection-reason"
          errorId="join-request-rejection-error"
          error={error || undefined}
          help={{
            label: t('Ai thấy lý do này'),
            text: t('Người xin sẽ thấy lý do này và có thể gửi lại đơn.'),
          }}
        >
          <textarea
            id="join-request-rejection-reason"
            className="textarea-input"
            rows={4}
            maxLength={REASON_MAX - (preset ? preset.length + 2 : 0)}
            value={detail}
            aria-invalid={Boolean(error) || undefined}
            aria-describedby={error ? 'join-request-rejection-error' : undefined}
            onChange={(event) => {
              setDetail(event.target.value);
              setError('');
            }}
          />
        </FormField>
        {serverError && (
          <p role="alert" className="alert alert-error">
            {serverError}
          </p>
        )}
      </form>
    </Dialog>
  );
}
