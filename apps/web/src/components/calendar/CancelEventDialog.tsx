import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../lib/api';
import { eventsApi, invalidateEvents } from '../../lib/events-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { Button, Dialog, FormField, useToast } from '../ui';

const MAX_REASON = 500;

export function CancelEventDialog({
  event,
  onClose,
  onCancelled,
}: {
  event: { id: string; title: string; recurringYearly: boolean };
  onClose: () => void;
  onCancelled?: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const queryClient = useQueryClient();
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  const [reason, setReason] = useState('');

  const mutation = useMutation({
    mutationFn: () => eventsApi.cancelEvent(event.id, reason.trim() || undefined),
    onSuccess: () => {
      toast.show('success', t('Đã hủy sự kiện'));
      void invalidateEvents(queryClient);
      onClose();
      onCancelled?.();
    },
    onError: (error) => {
      // Người khác vừa hủy trước: báo câu của máy chủ rồi tải lại sự kiện.
      if (error instanceof ApiError && error.status === 409) {
        toast.show('error', translateServerMessage(t, error.message));
        void invalidateEvents(queryClient);
        onClose();
      }
    },
  });

  const handleSubmit = (submitEvent: FormEvent) => {
    submitEvent.preventDefault();
    if (!mutation.isPending) mutation.mutate();
  };

  return (
    <Dialog
      isOpen
      onClose={() => !mutation.isPending && onClose()}
      title={t('Hủy {name}?', { name: event.title })}
      mobile="card"
      initialFocusRef={reasonRef}
      footer={
        <div className="cal-dialog-actions">
          <Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            {t('Giữ sự kiện')}
          </Button>
          <Button
            variant="danger"
            type="submit"
            form="cancel-event-form"
            isLoading={mutation.isPending}
          >
            {t('Hủy sự kiện')}
          </Button>
        </div>
      }
    >
      <form id="cancel-event-form" className="cal-form" onSubmit={handleSubmit}>
        {mutation.isError && (
          <div className="alert alert-error" role="alert">
            {translateServerMessage(t, mutation.error.message)}
          </div>
        )}
        {event.recurringYearly && <p className="cal-text">{t('Mọi lần sau cũng bị hủy.')}</p>}
        <FormField label={t('Lý do hủy')} htmlFor="cancel-event-reason">
          <textarea
            ref={reasonRef}
            id="cancel-event-reason"
            className="ui-input"
            rows={3}
            maxLength={MAX_REASON}
            value={reason}
            disabled={mutation.isPending}
            onChange={(changeEvent) => setReason(changeEvent.target.value)}
          />
        </FormField>
      </form>
    </Dialog>
  );
}
