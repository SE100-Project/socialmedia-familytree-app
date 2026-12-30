import { useState, type FormEvent } from 'react';
import { useT } from '../../lib/i18n';
import { Button, Dialog, FormField } from '../ui';
import { REASON_MAX } from './join-model';

export function EscalateJoinDialog({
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
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!reason.trim()) {
      setError(t('Nhập lý do chuyển lên Trưởng họ.'));
      document.getElementById('join-request-escalate-reason')?.focus();
      return;
    }
    onSubmit(reason.trim());
  }

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('Chuyển đơn lên Trưởng họ')}
      mobile="card"
      footer={
        <>
          <Button type="button" variant="secondary" disabled={isPending} onClick={onClose}>
            {t('Quay lại')}
          </Button>
          <Button type="submit" form="join-escalate-form" isLoading={isPending}>
            {t('Chuyển lên')}
          </Button>
        </>
      }
    >
      <form id="join-escalate-form" className="jr-fields" noValidate onSubmit={submit}>
        <FormField
          label={t('Lý do')}
          htmlFor="join-request-escalate-reason"
          errorId="join-request-escalate-error"
          error={error || undefined}
          required
        >
          <textarea
            id="join-request-escalate-reason"
            className="textarea-input"
            rows={4}
            maxLength={REASON_MAX}
            value={reason}
            aria-invalid={Boolean(error) || undefined}
            aria-describedby={error ? 'join-request-escalate-error' : undefined}
            onChange={(event) => {
              setReason(event.target.value);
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
