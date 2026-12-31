import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CircleAlert, Copy, Info, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../lib/api';
import { useLanguage, useT } from '../../lib/i18n';
import { formatDateDMY, formatFullDateTime } from '../../lib/i18n/relative-time';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { isTechSupport, useMe } from '../../lib/me';
import {
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_ENTRY_ACTION_LABELS,
  SUPPORT_QUERY_KEYS,
  supportApi,
  type SupportTicketStatus,
  type SupportTicketView,
} from '../../lib/support-api';
import { Avatar, Button, Spinner, StatusBadge, useToast } from '../ui';
import { isClosedTicket, needsTakeover, TICKET_STATUS_META } from './ticket-model';
import { TicketActions } from './TicketActions';
import './support.css';

const WAITING_NOTES: Partial<Record<SupportTicketStatus, string>> = {
  PENDING: 'Đang chờ Trưởng chi hoặc Trưởng họ xác nhận.',
  CONFIRMED: 'Đang chờ Kỹ thuật viên nhận xử lý.',
  IN_PROGRESS: 'Người khác đang xử lý phiếu này.',
  NEEDS_FURTHER: 'Đang chờ người gửi bổ sung.',
};

export function TicketDetail({
  ticketId,
  listHref,
  listTitle,
}: {
  ticketId: string;
  listHref: string;
  listTitle: string;
}) {
  const t = useT();
  const query = useQuery({
    queryKey: SUPPORT_QUERY_KEYS.detail(ticketId),
    queryFn: () => supportApi.get(ticketId),
  });
  const errorStatus = query.error instanceof ApiError ? query.error.status : undefined;
  // Mất quyền hoặc phiếu không còn: không hiện tiếp bản đã tải.
  const unavailable = query.isError && (errorStatus === 403 || errorStatus === 404);
  const ticket = unavailable ? undefined : query.data;

  return (
    <div className="rq-page">
      <header className="rq-page-head">
        <Link to={listHref} className="rq-back-link">
          <ArrowLeft size={18} aria-hidden="true" />
          <span>{listTitle}</span>
        </Link>
        {ticket && (
          <div className="rq-title-row">
            <h1 className="rq-title">{ticket.title}</h1>
            <StatusBadge status={ticket.status} {...TICKET_STATUS_META[ticket.status]} />
          </div>
        )}
      </header>

      {ticket ? (
        <>
          {query.isError && (
            <div role="status" className="rq-banner rq-banner--warning sp-error">
              <span>{t('Chưa làm mới được phiếu. Bạn đang xem bản đã tải trước đó.')}</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                isLoading={query.isFetching}
                onClick={() => void query.refetch()}
              >
                {t('Thử lại')}
              </Button>
            </div>
          )}
          <TicketBody ticket={ticket} />
        </>
      ) : query.isLoading ? (
        <Spinner />
      ) : (
        <div role="alert" className="rq-error-card">
          <span className="rq-error-icon" aria-hidden="true">
            <CircleAlert size={36} />
          </span>
          <h1 className="rq-error-title">
            {errorStatus === 404
              ? t('Không tìm thấy phiếu hỗ trợ')
              : errorStatus === 403
                ? t('Bạn không có quyền xem phiếu này')
                : t('Chưa tải được phiếu hỗ trợ')}
          </h1>
          {!unavailable && (
            <>
              {query.error && (
                <p className="rq-error-desc">{translateServerMessage(t, query.error.message)}</p>
              )}
              <Button type="button" onClick={() => void query.refetch()}>
                {t('Thử lại')}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function TicketBody({ ticket }: { ticket: SupportTicketView }) {
  const t = useT();
  const waitingNote =
    ticket.availableActions.length === 0 && !isClosedTicket(ticket)
      ? WAITING_NOTES[ticket.status]
      : undefined;

  return (
    <div className="rq-two-col">
      <div className="rq-col-main">
        {needsTakeover(ticket) && (
          <div role="note" className="rq-banner rq-banner--warning">
            <ShieldAlert size={20} aria-hidden="true" className="rq-banner-icon" />
            <span className="rq-banner-body">
              {t('Người nhận phiếu này không còn phụ trách dòng họ. Bạn có thể nhận tiếp.')}
            </span>
          </div>
        )}
        <section className="rq-card" aria-labelledby="ticket-content-title">
          <div className="sp-card-head">
            <h2 id="ticket-content-title" className="rq-card-title">
              {t('Nội dung')}
            </h2>
            <StatusBadge
              status={ticket.category}
              label={SUPPORT_CATEGORY_LABELS[ticket.category]}
              tone="muted"
            />
          </div>
          <p className="sp-text">{ticket.description}</p>
          <h3 className="sp-label">{t('Lý do cần hỗ trợ')}</h3>
          <p className="sp-text">{ticket.reason}</p>
        </section>
        {waitingNote && (
          <div role="note" className="rq-banner rq-banner--brand">
            <Info size={20} aria-hidden="true" className="rq-banner-icon" />
            <span className="rq-banner-body">{t(waitingNote)}</span>
          </div>
        )}
        <TicketActions ticket={ticket} />
      </div>
      <div className="rq-col-aside">
        <SenderCard ticket={ticket} />
        <HistoryCard ticket={ticket} />
      </div>
    </div>
  );
}

function SenderCard({ ticket }: { ticket: SupportTicketView }) {
  const t = useT();
  const toast = useToast();
  const { user } = useMe();
  const profileId = ticket.targetProfileId;

  async function copyProfileId(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      toast.show('success', t('Đã sao chép mã hồ sơ.'));
    } catch {
      toast.show('info', t('Mã hồ sơ: {code}', { code: id }));
    }
  }

  return (
    <section className="rq-card rq-card--aside" aria-labelledby="ticket-sender-title">
      <h2 id="ticket-sender-title" className="rq-card-title rq-card-title--aside">
        {t('Người gửi')}
      </h2>
      <div className="sp-sender">
        <Avatar name={ticket.requesterName} size={40} decorative />
        <div>
          <span className="sp-sender-name">{ticket.requesterName}</span>
          <time className="sp-sender-date" dateTime={ticket.createdAt}>
            {t('Gửi ngày {date}', { date: formatDateDMY(ticket.createdAt) })}
          </time>
        </div>
      </div>
      {(ticket.targetProfileName || profileId) && (
        <div className="sp-profile">
          <h3 className="sp-label">{t('Hồ sơ liên quan')}</h3>
          {ticket.targetProfileName && (
            <span className="sp-sender-name">{ticket.targetProfileName}</span>
          )}
          {profileId && isTechSupport(user) && (
            <div className="sp-code-row">
              <span className="sp-code">{profileId}</span>
              <Button
                type="button"
                variant="ghost"
                aria-label={t('Sao chép mã hồ sơ liên quan')}
                onClick={() => void copyProfileId(profileId)}
              >
                <Copy size={18} aria-hidden="true" />
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function HistoryCard({ ticket }: { ticket: SupportTicketView }) {
  const t = useT();
  const language = useLanguage();
  if (ticket.entries.length === 0) return null;
  return (
    <section className="rq-card rq-card--aside" aria-labelledby="ticket-history-title">
      <h2 id="ticket-history-title" className="rq-card-title rq-card-title--aside">
        {t('Quá trình xử lý')}
      </h2>
      <ol className="sp-timeline">
        {ticket.entries.map((entry) => (
          <li key={entry.id}>
            <span className="sp-step-title">
              {t(SUPPORT_ENTRY_ACTION_LABELS[entry.action] ?? 'Cập nhật phiếu')}
            </span>
            {entry.note && <p className="sp-text">{entry.note}</p>}
            <span className="sp-step-meta">
              {`${entry.actorName}, ${formatFullDateTime(language, entry.createdAt)}`}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
