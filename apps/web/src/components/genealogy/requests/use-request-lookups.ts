import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import {
  fetchAllBranches,
  genealogyApi,
  type BranchView,
  type MemberProfile,
} from '../../../lib/genealogy-api';

export function invalidateRequestQueries(queryClient: QueryClient, requestId?: string | null) {
  void queryClient.invalidateQueries({ queryKey: ['profile-update-requests'] });
  if (requestId) {
    void queryClient.invalidateQueries({ queryKey: ['profile-update-request', requestId] });
  }
  void queryClient.invalidateQueries({ queryKey: ['profiles'] });
  void queryClient.invalidateQueries({ queryKey: ['profile-detail'] });
  void queryClient.invalidateQueries({ queryKey: ['family-tree'] });
  void queryClient.invalidateQueries({ queryKey: ['tree-unplaced'] });
  void queryClient.invalidateQueries({ queryKey: ['relationships'] });
  void queryClient.invalidateQueries({ queryKey: ['branches'] });
  void queryClient.invalidateQueries({ queryKey: ['clan', 'stats'] });
}

export function useRequestLookups(extraProfileId?: string | null) {
  const profilesQuery = useQuery({
    queryKey: ['profiles', 'all-pages'],
    queryFn: () => genealogyApi.listAllProfiles(),
  });

  const branchesQuery = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: () => fetchAllBranches(),
  });

  const listedProfiles = profilesQuery.data ?? [];
  const hasExtraInList = Boolean(
    extraProfileId && listedProfiles.some((p) => p.id === extraProfileId),
  );

  const extraProfileQuery = useQuery({
    queryKey: ['profile', extraProfileId],
    queryFn: () => genealogyApi.getProfile(extraProfileId!),
    enabled: Boolean(extraProfileId && !profilesQuery.isLoading && !hasExtraInList),
    retry: false,
  });

  const allProfiles = useMemo<MemberProfile[]>(() => {
    const extra = extraProfileQuery.data;
    if (!extra || listedProfiles.some((p) => p.id === extra.id)) {
      return listedProfiles;
    }
    return [extra, ...listedProfiles];
  }, [listedProfiles, extraProfileQuery.data]);

  const profileById = useMemo(
    () => new Map<string, MemberProfile>(allProfiles.map((p) => [p.id, p])),
    [allProfiles],
  );

  const branches = useMemo<BranchView[]>(() => branchesQuery.data ?? [], [branchesQuery.data]);

  const branchNameById = useMemo(
    () => new Map<string, string>(branches.map((b) => [b.id, b.name])),
    [branches],
  );

  return {
    allProfiles,
    profileById,
    branches,
    branchNameById,
    profilesQuery,
    branchesQuery,
    extraProfileQuery,
  };
}
