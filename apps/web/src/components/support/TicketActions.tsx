import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '../../lib/api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import {
  SUPPORT_QUERY_KEYS,
  supportApi,
  validateTicketNote,
  type SupportTicketView,
  type TicketAction,
} from '../../lib/support-api';
import { Button, Dialog, FormField, useToast } from '../ui';
import { ProfileCorrectionForm } from './ProfileCorrectionForm';
import { needsTakeover } from './ticket-model';

type NoteAction = Extract<TicketAction, 'reject' | 'needs-further' | 'supplement' | 'resolve'>;
type SimpleAction = Extract<TicketAction, 'confirm' | 'cancel' | 'accept'>;
type Mode = 'view' | 'correct' | 'cancel' | NoteAction;

const NOTE_FORMS: Record<
  NoteAction,
  { title: string; label: string; submit: string; danger?: boolean; send: typeof supportApi.reject }
> = {
  reject: {
    title: 'Từ chối phiếu',
    label: 'Lý do từ chối',
    submit: 'Từ chối phiếu',
    danger: true,
    send: supportApi.reject,
  },
  'needs-further': {
    title: 'Yêu cầu bổ sung',
    label: 'Cần người gửi bổ sung gì',
    submit: 'Gửi yêu cầu',
    send: supportApi.needsFurther,
  },
  supplement: {
    title: 'Bổ sung thông tin',
    label: 'Nội dung bổ sung',
    submit: 'Gửi bổ sung',
    send: supportApi.supplement,
  },
  resolve: {
    title: 'Hoàn tất xử lý',
    label: 'Kết quả xử lý',
    submit: 'Xác nhận hoàn tất',
    send: supportApi.resolve,
  },
};

const SIMPLE_DONE: Record<SimpleAction, string> = {
  confirm: 'Đã xác nhận phiếu và chuyển tới Kỹ thuật viên.',
  cancel: 'Đã hủy phiếu hỗ trợ.',
  accept: 'Bạn đã nhận xử lý phiếu này.',
};

const isNoteAction = (mode: Mode): mode is NoteAction => mode in NOTE_FORMS;
const isStale = (error: Error) =>
  error instanceof ApiError && [403, 404, 409].includes(error.status);

interface Failure {
  message: string;
  stale: boolean;
}

/** Việc người xem được làm với phiếu, theo đúng `availableActions` máy chủ trả về. */
export function TicketActions({ ticket }: { ticket: SupportTicketView }) {
  const t = useT();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>('view');
  const [failure, setFailure] = useState<Failure | null>(null);
  const actions = ticket.availableActions;
  const correctable = ticket.correctableProfile;

  function open(next: Mode) {
    setFailure(null);
    setMode(next);
  }

  function onUpdated(updated: SupportTicketView, message: string) {
    toast.show('success', message);
    queryClient.setQueryData(SUPPORT_QUERY_KEYS.detail(updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: SUPPORT_QUERY_KEYS.lists() });
    void queryClient.invalidateQueries({ queryKey: ['support-tickets', 'work-queue'] });
    open('view');
  }

  function onFailed(error: Error) {
    setFailure({
      message:
        error instanceof ApiError
          ? translateServerMessage(t, error.message)
          : t('Chưa làm được việc này. Thử lại.'),
      stale: isStale(error),
    });
  }

  function reload() {
    void queryClient.invalidateQueries({ queryKey: SUPPORT_QUERY_KEYS.all });
    open('view');
  }

  const simple = useMutation({
    mutationFn: (action: SimpleAction) => supportApi[action](ticket.id),
    onSuccess: (updated, action) => onUpdated(updated, t(SIMPLE_DONE[action])),
    onError: onFailed,
  });
  const withNote = useMutation({
    mutationFn: ({ action, note }: { action: NoteAction; note: string }) =>
      NOTE_FORMS[action].send(ticket.id, note),
    onSuccess: (updated) => onUpdated(updated, t('Đã cập nhật phiếu.')),
    onError: onFailed,
  });

  useEffect(() => {
    if (mode === 'correct' && !correctable) {
      toast.show('info', t('Hồ sơ này không còn sửa được theo phiếu.'));
      setMode('view');
    }
  }, [mode, correctable, toast, t]);

  const errorBox = failure && (
    <div role="alert" className="alert alert-error sp-error">
      <span>{failure.message}</span>
      {failure.stale && (
        <Button type="button" variant="secondary" size="sm" onClick={reload}>
          {t('Tải lại phiếu')}
        </Button>
      )}
    </div>
  );

  if (mode === 'correct' && correctable) {
    return (
      <ProfileCorrectionForm
        ticketId={ticket.id}
        profile={correctable}
        onSuccess={(updated) => {
          queryClient.setQueryData(SUPPORT_QUERY_KEYS.detail(updated.id), updated);
          open('view');
        }}
        onConflict={reload}
        onCancel={() => open('view')}
      />
    );
  }

  if (isNoteAction(mode)) {
    return (
      <NoteForm
        key={mode}
        action={mode}
        isPending={withNote.isPending}
        errorBox={errorBox}
        onSubmit={(note) => {
          setFailure(null);
          withNote.mutate({ action: mode, note });
        }}
        onCancel={() => open('view')}
      />
    );
  }

  if (actions.length === 0) return errorBox;

  const pending = (action: SimpleAction) => simple.isPending && simple.variables === action;
  const run = (action: SimpleAction) => {
    setFailure(null);
    simple.mutate(action);
  };

  return (
    <section className="rq-card sp-stack" aria-label={t('Xử lý phiếu')}>
      {mode === 'view' && errorBox}
      <div className="sp-actions">
        {actions.includes('cancel') && (
          <Button
            type="button"
            variant="secondary"
            className="sp-danger"
            disabled={simple.isPending}
            onClick={() => open('cancel')}
          >
            {t('Hủy phiếu')}
          </Button>
        )}
        {actions.includes('reject') && (
          <Button
            type="button"
            variant="secondary"
            className="sp-danger"
            disabled={simple.isPending}
            onClick={() => open('reject')}
          >
            {t('Từ chối')}
          </Button>
        )}
        <div className="sp-actions-main">
          {actions.includes('needs-further') && (
            <Button
              type="button"
              variant="secondary"
              disabled={simple.isPending}
              onClick={() => open('needs-further')}
            >
              {t('Yêu cầu bổ sung')}
            </Button>
          )}
          {actions.includes('profile-correction') && correctable && (
            <Button
              type="button"
              variant="secondary"
              disabled={simple.isPending}
              onClick={() => open('correct')}
            >
              {t('Sửa hồ sơ đã mất')}
            </Button>
          )}
          {actions.includes('supplement') && (
            <Button type="button" disabled={simple.isPending} onClick={() => open('supplement')}>
              {t('Bổ sung thông tin')}
            </Button>
          )}
          {actions.includes('confirm') && (
            <Button
              type="button"
              disabled={simple.isPending}
              isLoading={pending('confirm')}
              onClick={() => run('confirm')}
            >
              {t('Xác nhận phiếu')}
            </Button>
          )}
          {actions.includes('accept') && (
            <Button
              type="button"
              disabled={simple.isPending}
              isLoading={pending('accept')}
              onClick={() => run('accept')}
            >
              {needsTakeover(ticket) ? t('Tiếp quản xử lý') : t('Nhận xử lý')}
            </Button>
          )}
          {actions.includes('resolve') && (
            <Button type="button" disabled={simple.isPending} onClick={() => open('resolve')}>
              {t('Hoàn tất xử lý')}
            </Button>
          )}
        </div>
      </div>

      <Dialog
        isOpen={mode === 'cancel'}
        onClose={() => !simple.isPending && open('view')}
        title={t('Hủy phiếu này?')}
        mobile="card"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={simple.isPending}
              onClick={() => open('view')}
            >
              {t('Quay lại')}
            </Button>
            <Button
              type="button"
              variant="danger"
              isLoading={pending('cancel')}
              onClick={() => run('cancel')}
            >
              {t('Hủy phiếu')}
            </Button>
          </>
        }
      >
        <div className="sp-stack">
          {errorBox}
          <p className="sp-text">{t('Phiếu đã hủy thì không mở lại được.')}</p>
        </div>
      </Dialog>
    </section>
  );
}

function NoteForm({
  action,
  isPending,
  errorBox,
  onSubmit,
  onCancel,
}: {
  action: NoteAction;
  isPending: boolean;
  errorBox: React.ReactNode;
  onSubmit: (note: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const form = NOTE_FORMS[action];

  function submit(event: FormEvent) {
    event.preventDefault();
    const problem = validateTicketNote(note);
    if (problem) {
      setError(t(problem));
      document.getElementById('ticket-note-input')?.focus();
      return;
    }
    onSubmit(note.trim());
  }

  return (
    <form className="rq-card sp-form" noValidate onSubmit={submit}>
      <h2 className="rq-card-title">{t(form.title)}</h2>
      {errorBox}
      <FormField
        label={t(form.label)}
        htmlFor="ticket-note-input"
        errorId="ticket-note-error"
        required
        error={error || undefined}
      >
        <textarea
          id="ticket-note-input"
          className={`textarea-input${error ? ' has-error' : ''}`}
          rows={4}
          maxLength={2000}
          autoFocus
          value={note}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={error ? 'ticket-note-error' : undefined}
          onChange={(event) => {
            setNote(event.target.value);
            setError('');
          }}
        />
      </FormField>
      <div className="sp-actions">
        <div className="sp-actions-main">
          <Button type="button" variant="secondary" disabled={isPending} onClick={onCancel}>
            {t('Quay lại')}
          </Button>
          <Button type="submit" variant={form.danger ? 'danger' : 'primary'} isLoading={isPending}>
            {t(form.submit)}
          </Button>
        </div>
      </div>
    </form>
  );
}
