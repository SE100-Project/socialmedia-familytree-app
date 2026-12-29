import { Navigate, useNavigate } from 'react-router-dom';
import { ReceivedInvitations } from '../components/Invitations';
import '../components/onboarding/onboarding.css';
import { invitationsEnabled } from '../lib/invitations';
import { useMe } from '../lib/me';

function clearPendingJoin(userId: string) {
  try {
    sessionStorage.removeItem(`onboarding:pendingJoin:${userId}`);
  } catch {
    /* bỏ qua nếu bộ nhớ phiên bị chặn */
  }
}

export function InvitationsPage() {
  const { user, refreshMe } = useMe();
  const navigate = useNavigate();

  if (!invitationsEnabled) {
    return <Navigate to="/onboarding" replace />;
  }

  if (!user) {
    return null;
  }

  return (
    <div className="ob-page">
      <ReceivedInvitations
        key={user.id}
        userId={user.id}
        onAccepted={async () => {
          clearPendingJoin(user.id);
          await refreshMe();
          navigate('/', { replace: true });
        }}
      />
    </div>
  );
}
