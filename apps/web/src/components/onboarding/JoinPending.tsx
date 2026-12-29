import { Check, ChevronRight, Hourglass, MailOpen, Network, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { JoinRequestRecord, MyJoinRequestItem } from '../../lib/genealogy-api';
import { useLanguage, useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { Button, Modal, StatusBadge } from '../ui';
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

export interface JoinPendingProps {
  request: JoinRequestRecord;
  routedToRole: 'CLAN_HEAD' | 'BRANCH_HEAD';
  pendingInviteCount: number;
  history: MyJoinRequestItem[];
  joinError: string;
  checkingStatus: boolean;
  cancelling: boolean;
  confirmCancelOpen: boolean;
  onCheckApproval: () => void;
  onOpenCancelModal: () => void;
  onCloseCancelModal: () => void;
  onConfirmCancel: () => Promise<void>;
}

export function JoinPending({
  request,
  routedToRole,
  pendingInviteCount,
  history,
  joinError,
  checkingStatus,
  cancelling,
  confirmCancelOpen,
  onCheckApproval,
  onOpenCancelModal,
  onCloseCancelModal,
  onConfirmCancel,
}: JoinPendingProps) {
  const t = useT();
  const lang = useLanguage();

  const otherHistory = history.filter((item) => item.id !== request.id);
  const codeLine =
    request.kind === 'BY_CLAN_CODE'
      ? t('Mã gia phả {code}', { code: request.referenceCode })
      : t('Mã người thân {code}', { code: request.referenceCode });
  const relationLine = joinRelationText(t, request);

  const mainCard = (
    <section className="ob-card" aria-labelledby="pending-title">
      <div className="ob-card-head">
        <div>
          <h2 id="pending-title" className="ob-card-title">
            {routedToRole === 'BRANCH_HEAD'
              ? t('Đang chờ Trưởng chi duyệt')
              : t('Đang chờ Trưởng họ duyệt')}
          </h2>
          <p className="ob-card-sub">
            {t('Gửi lúc {time}', { time: formatDateTime(request.createdAt, lang) })}
          </p>
        </div>
        <StatusBadge status="PENDING" />
      </div>

      <ol className="ob-timeline">
        <li className="ob-timeline-item">
          <span className="ob-timeline-dot ob-timeline-dot--done" aria-hidden="true">
            <Check size={18} strokeWidth={2.5} />
          </span>
          <div className="ob-timeline-copy">
            <span className="ob-timeline-title">{t('Bạn đã gửi yêu cầu')}</span>
            <span className="ob-timeline-sub">{codeLine}</span>
            {relationLine && <span className="ob-timeline-sub">{relationLine}</span>}
          </div>
        </li>

        <li className="ob-timeline-item">
          <span className="ob-timeline-dot ob-timeline-dot--current" aria-hidden="true">
            <Hourglass size={18} />
          </span>
          <div className="ob-timeline-copy">
            <span className="ob-timeline-title">
              {routedToRole === 'BRANCH_HEAD'
                ? t('Trưởng chi đối chiếu')
                : t('Trưởng họ đối chiếu')}
            </span>
          </div>
        </li>

        <li className="ob-timeline-item">
          <span className="ob-timeline-dot ob-timeline-dot--pending" aria-hidden="true">
            <Network size={18} />
          </span>
          <div className="ob-timeline-copy">
            <span className="ob-timeline-title ob-timeline-title--muted">
              {t('Bạn có mặt trên cây')}
            </span>
          </div>
        </li>
      </ol>

      {joinError && (
        <div role="alert" className="alert alert-error">
          {translateServerMessage(t, joinError)}
        </div>
      )}

      <hr className="ob-card-divider" />

      <div className="ob-pending-footer">
        <Button
          type="button"
          variant="secondary"
          isLoading={checkingStatus}
          onClick={onCheckApproval}
        >
          <RefreshCw size={16} aria-hidden="true" />
          {t('Kiểm tra lại')}
        </Button>

        <Button
          type="button"
          variant="ghost"
          isLoading={cancelling}
          onClick={onOpenCancelModal}
        >
          {t('Hủy yêu cầu')}
        </Button>
      </div>

      <Modal
        isOpen={confirmCancelOpen}
        onClose={() => {
          if (!cancelling) onCloseCancelModal();
        }}
        title={t('Hủy yêu cầu gia nhập?')}
        footer={
          <div className="ob-form-actions">
            <Button
              type="button"
              variant="secondary"
              disabled={cancelling}
              onClick={onCloseCancelModal}
            >
              {t('Giữ yêu cầu')}
            </Button>
            <Button
              type="button"
              variant="danger"
              isLoading={cancelling}
              onClick={() => void onConfirmCancel()}
            >
              {t('Hủy yêu cầu')}
            </Button>
          </div>
        }
      >
        <p>{t('Bạn có thể gửi lại bất cứ lúc nào.')}</p>
      </Modal>
    </section>
  );

  return (
    <>
      <header className="ob-header">
        <h1 className="ob-title">{t('Yêu cầu gia nhập')}</h1>
      </header>

      {pendingInviteCount > 0 && (
        <Link to="/onboarding/invitations" className="ob-banner-link">
          <MailOpen size={20} className="ob-banner-link-icon" aria-hidden="true" />
          <span className="ob-banner-link-text">
            {t('{count} lời mời đang chờ bạn trả lời.', { count: pendingInviteCount })}
          </span>
          <ChevronRight size={20} className="ob-banner-link-icon" aria-hidden="true" />
        </Link>
      )}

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
