import { useQuery } from '@tanstack/react-query';
import { useMe } from './me';
import { profileDetailApi } from './profile-detail-api';

export function useMyProfile() {
  const { user } = useMe();
  const profileId = user?.profileId ?? null;

  return useQuery({
    queryKey: ['profile-detail', 'page', profileId],
    queryFn: () =>
      profileDetailApi.getProfileDetail(profileId!, {
        profileId,
      }),
    enabled: Boolean(profileId),
    staleTime: 5 * 60_000,
  });
}
