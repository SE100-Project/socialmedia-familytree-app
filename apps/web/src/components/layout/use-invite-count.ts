import { useQuery } from '@tanstack/react-query';
import { invitations, invitationsEnabled } from '../../lib/invitations';
import { isTechSupport, useMe } from '../../lib/me';

export function useInviteCount(): number {
  const { user } = useMe();
  const enabled =
    invitationsEnabled && Boolean(user?.id) && !user?.profileId && !isTechSupport(user);

  const query = useQuery({
    queryKey: ['invitations', user?.id],
    queryFn: invitations.received,
    select: (res) => (res?.items ?? []).filter((item) => item.status === 'PENDING').length,
    enabled,
    retry: false,
    staleTime: 30_000,
  });

  return query.isError ? 0 : (query.data ?? 0);
}
