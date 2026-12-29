import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { useLanguage, useT } from '../../../lib/i18n';
import { formatFullDateTime, formatRelative } from '../../../lib/i18n/relative-time';
import { useMe } from '../../../lib/me';
import {
  updateRequestsApi,
  type ProfileUpdateRequestView,
} from '../../../lib/update-requests-api';
import { Button, useToast } from '../../ui';
import {
  extractRequestError,
  formatRequestErrorDisplay,
  parseMessage,
} from './request-model';
import { invalidateRequestQueries } from './use-request-lookups';
import './requests.css';

export interface RequestThreadProps {
  request: ProfileUpdateRequestView;
}

export function RequestThread({ request }: RequestThreadProps) {
  const { user } = useMe();
  const t = useT();
  const lang = useLanguage();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const messages = request.messages ?? [];
  const isPending = request.status === 'PENDING';

  const sendMutation = useMutation({
    mutationFn: (content: string) => updateRequestsApi.addMessage(request.id, content, false),
    onSuccess: () => {
      setDraft('');
      inputRef.current?.focus();
      invalidateRequestQueries(queryClient, request.id);
    },
    onError: (err) => {
      toast.show('error', formatRequestErrorDisplay(extractRequestError(err), t));
    },
  });

  if (!isPending && messages.length === 0) {
    return null;
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || !isPending || sendMutation.isPending) return;
    sendMutation.mutate(trimmed);
  }

  return (
    <section className="rq-card rq-card--aside" aria-label={t('Trao đổi')}>
      <h2 className="rq-card-title rq-card-title--aside">{t('Trao đổi')}</h2>

      {messages.length === 0 ? (
        <p className="rq-thread-empty">{t('Chưa có trao đổi nào.')}</p>
      ) : (
        <div className="rq-thread-list">
          {messages.map((msg) => {
            const isMine = Boolean(user && msg.accountId === user.id);
            const authorLabel = isMine
              ? t('Bạn')
              : msg.accountId === request.requesterId
                ? t('Người gửi')
                : t('Người duyệt');
            const parsed = parseMessage(msg.content);

            return (
              <div
                key={msg.id}
                className={`rq-msg ${isMine ? 'rq-msg--mine' : 'rq-msg--other'}`}
              >
                <div className="rq-msg-bubble">
                  {parsed.isRequestMoreInfo && (
                    <div>
                      <span className="badge badge-brand rq-status-badge">
                        {t('Cần bổ sung')}
                      </span>
                    </div>
                  )}
                  <span>{parsed.text}</span>
                </div>
                <span className="rq-msg-meta">
                  {authorLabel},{' '}
                  <time
                    dateTime={msg.createdAt}
                    title={formatFullDateTime(lang, msg.createdAt)}
                  >
                    {formatRelative(t, lang, msg.createdAt)}
                  </time>
                </span>
              </div>
            );
          })}
        </div>
      )}

      {isPending && (
        <form className="rq-thread-form" onSubmit={handleSubmit}>
          <input
            ref={inputRef}
            type="text"
            className="rq-thread-input"
            placeholder={t('Viết tin nhắn')}
            aria-label={t('Viết tin nhắn')}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            readOnly={sendMutation.isPending}
            aria-busy={sendMutation.isPending || undefined}
          />
          <Button
            type="submit"
            size="md"
            isLoading={sendMutation.isPending}
            disabled={!draft.trim() || sendMutation.isPending}
          >
            {t('Gửi')}
          </Button>
        </form>
      )}
    </section>
  );
}
