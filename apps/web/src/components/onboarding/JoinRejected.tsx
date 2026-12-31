import type { MyJoinRequestItem } from '../../lib/genealogy-api';
import { useLanguage, useT } from '../../lib/i18n';
import { Button, StatusBadge } from '../ui';
import { JoinHistory } from './JoinHistory';
import { joinRelationText } from './join-relation';

function formatDateTime(iso: string, lang: 'vi' | 'en'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(lang === 'en' ? 'en-GB' : 'vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface JoinRejectedProps {
  request: MyJoinRequestItem;
  history: MyJoinRequestItem[];
  onEditAndResend: () => void;
  onUseAnotherCode: () => void;
  onOtherOptions: () => void;
}

export function JoinRejected({
  request,
  history,
  onEditAndResend,
  onUseAnotherCode,
  onOtherOptions,
}: JoinRejectedProps) {
  const t = useT();
  const lang = useLanguage();

  const otherHistory = history.filter((item) => item.id !== request.id);
  const sentTime = formatDateTime(request.createdAt, lang);
  const decidedTime = request.decision?.decidedAt
    ? formatDateTime(request.decision.decidedAt, lang)
    : null;

  const relationDisplay = joinRelationText(t, request) ?? '—';

  const mainCard = (
    <section className="ob-card" aria-labelledby="rejected-title">
      <div className="ob-card-head">
        <div>
          <h2 id="rejected-title" className="ob-card-title">
            {t('Yêu cầu chưa được duyệt')}
          </h2>
          <p className="ob-card-sub">
            {decidedTime
              ? t('Gửi lúc {sent}, trả lời lúc {decided}', {
                  sent: sentTime,
                  decided: decidedTime,
                })
              : t('Gửi lúc {time}', { time: sentTime })}
          </p>
        </div>
        <StatusBadge status="REJECTED" />
      </div>

      {request.decision?.reason && (
        <div className="ob-feedback-box">
          <span className="ob-feedback-label">{t('Phản hồi của người duyệt')}</span>
          <p className="ob-feedback-text">{request.decision.reason}</p>
        </div>
      )}

      <div className="ob-sent-section">
        <h3 className="ob-sent-heading">{t('Thông tin bạn đã gửi')}</h3>
        <dl className="ob-sent-list">
          <div className="ob-sent-row">
            <dt>
              {request.kind === 'BY_CLAN_CODE'
                ? t('Mã gia phả')
                : t('Mã tài khoản người thân')}
            </dt>
            <dd>{request.referenceCode}</dd>
          </div>
          <div className="ob-sent-row">
            <dt>{t('Quan hệ')}</dt>
            <dd>{relationDisplay}</dd>
          </div>
        </dl>
      </div>

      <div className="ob-rejected-actions">
        <Button type="button" onClick={onEditAndResend}>
          {t('Sửa và gửi lại')}
        </Button>
        <Button type="button" variant="secondary" onClick={onUseAnotherCode}>
          {t('Dùng mã khác')}
        </Button>
        <Button type="button" variant="ghost" onClick={onOtherOptions}>
          {t('Cách tham gia khác')}
        </Button>
      </div>
    </section>
  );

  return (
    <>
      <header className="ob-header">
        <h1 className="ob-title">{t('Yêu cầu gia nhập')}</h1>
      </header>

      {otherHistory.length > 0 ? (
        <div className="ob-grid">
          {mainCard}
          <JoinHistory items={otherHistory} />
        </div>
      ) : (
        mainCard
      )}
    </>
  );
}
