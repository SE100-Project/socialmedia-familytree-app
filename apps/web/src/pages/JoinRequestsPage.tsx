import { Navigate, useSearchParams } from 'react-router-dom';
import { InviteForm } from '../components/join/InviteForm';
import { JOIN_STATUSES } from '../components/join/join-model';
import { JoinRequestDetail } from '../components/join/JoinRequestDetail';
import { JoinRequestList } from '../components/join/JoinRequestList';
import { SentInvitations } from '../components/join/SentInvitations';
import '../components/genealogy/requests/requests.css';
import '../components/join/join.css';
import { useT } from '../lib/i18n';
import { invitationsEnabled } from '../lib/invitations';
import { getManagedBranchIds, isClanHead, useMe } from '../lib/me';

export function JoinRequestsPage() {
  const t = useT();
  const { user } = useMe();
  const [searchParams, setSearchParams] = useSearchParams();
  const canReview = isClanHead(user) || getManagedBranchIds(user).length > 0;
  const tab = searchParams.get('tab');

  if (!user || !canReview) {
    return (
      <div className="rq-page">
        <header className="rq-page-head">
          <h1 className="rq-title">{t('Đơn gia nhập')}</h1>
        </header>
        <div role="alert" className="alert alert-error">
          {t('Chỉ Trưởng họ hoặc Trưởng chi xem và xử lý được đơn gia nhập.')}
        </div>
      </div>
    );
  }

  if (tab === 'invite' && invitationsEnabled) {
    return (
      <div className="rq-page">
        <header className="rq-page-head">
          <h1 className="rq-title">{t('Mời gia nhập')}</h1>
        </header>
        <div className="rq-two-col">
          <InviteForm key={user.id} userId={user.id} />
          <SentInvitations key={`sent-${user.id}`} userId={user.id} />
        </div>
      </div>
    );
  }

  if (tab !== 'requests') {
    const next = new URLSearchParams(searchParams);
    next.set('tab', 'requests');
    return <Navigate to={`/join-requests?${next.toString()}`} replace />;
  }

  const status = JOIN_STATUSES.find((value) => value === searchParams.get('status')) ?? 'PENDING';
  const requestId = searchParams.get('request');
  if (requestId) {
    return <JoinRequestDetail key={requestId} requestId={requestId} listStatus={status} />;
  }
  return (
    <JoinRequestList
      status={status}
      onStatusChange={(next) =>
        setSearchParams(
          { tab: 'requests', ...(next === 'PENDING' ? {} : { status: next }) },
          { replace: true },
        )
      }
    />
  );
}
