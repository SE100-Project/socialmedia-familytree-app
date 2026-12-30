import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { ApiError } from '../../lib/api';
import {
  computeExpectedGeneration,
  fetchAllBranches,
  genealogyApi,
  type ApproveJoinRequestPayload,
  type JoinRequestInboxItem,
} from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { getManagedBranchIds, isClanHead, useMe } from '../../lib/me';
import { clearTreeFallbackCache, treeApi } from '../../lib/tree-api';
import { useToast } from '../ui';
import {
  autoProfileId,
  buildApproval,
  defaultBranch,
  eligibleProfiles,
  initialDraft,
  isDeclaredRelativeOutOfScope,
  relativeCandidates,
  suggestedProfiles,
  type JoinDraft,
  type JoinField,
} from './join-model';

const AFTER_APPROVE_KEYS = [
  ['join-requests'],
  ['profiles'],
  ['profile-detail'],
  ['relationships'],
  ['branches'],
  ['family-tree'],
  ['tree-unplaced'],
  ['clan', 'stats'],
] as const;

export function useJoinDecision(request: JoinRequestInboxItem, onDone: () => void) {
  const t = useT();
  const { user } = useMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const clanHead = isClanHead(user);
  const scope = useMemo(
    () => ({ clanHead, managedBranchIds: getManagedBranchIds(user) }),
    [clanHead, user],
  );
  const { clanId, branchId: requestBranchId } = request.targetScope;
  const enabled = request.status === 'PENDING';

  const [draft, setDraft] = useState<JoinDraft>(() => initialDraft(request, scope));
  const [error, setError] = useState<{ message: string; field?: JoinField } | null>(null);

  const branchesQuery = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: () => fetchAllBranches(),
  });
  const profilesQuery = useQuery({
    queryKey: ['profiles', 'join-request-eligible', clanId, requestBranchId],
    queryFn: () =>
      genealogyApi.listAllProfiles({
        status: 'ALIVE',
        unlinkedOnly: true,
        ...(requestBranchId ? { branchId: requestBranchId } : {}),
      }),
    enabled,
  });
  const relativesQuery = useQuery({
    queryKey: ['profiles', 'join-request-relatives', clanId],
    queryFn: () => genealogyApi.listAllProfiles(),
    enabled,
  });
  const unplacedQuery = useQuery({
    queryKey: ['tree-unplaced', 'join-approve', user?.id, clanId],
    queryFn: () => treeApi.listAllUnplacedProfiles(),
    enabled,
  });

  const branches = useMemo(() => branchesQuery.data ?? [], [branchesQuery.data]);
  const branchNameById = useMemo(
    () => new Map(branches.map((branch) => [branch.id, branch.name])),
    [branches],
  );
  const unplacedIds = useMemo(
    () => new Set((unplacedQuery.data ?? []).map((profile) => profile.id)),
    [unplacedQuery.data],
  );
  const eligible = useMemo(
    () => eligibleProfiles(request, profilesQuery.data ?? []),
    [request, profilesQuery.data],
  );
  const relatives = useMemo(
    () => relativeCandidates(request, relativesQuery.data ?? [], scope),
    [request, relativesQuery.data, scope],
  );

  const noEligible = profilesQuery.isSuccess && eligible.length === 0;
  const mode = noEligible ? 'new' : (draft.mode ?? 'existing');
  const profileId = draft.profileId ?? autoProfileId(request, eligible);
  const chosenProfile =
    mode === 'existing' ? (eligible.find((item) => item.id === profileId) ?? null) : null;

  // Chỉ bỏ bước chọn vị trí khi đã tải được danh sách chờ xếp và hồ sơ không nằm trong đó.
  const alreadyPlaced =
    mode === 'existing' &&
    Boolean(profileId) &&
    unplacedQuery.isSuccess &&
    !unplacedIds.has(profileId);

  const selectedRelative = relatives.find((item) => item.id === draft.relativeId) ?? null;
  const relative =
    selectedRelative ??
    (draft.relativeId && request.relativeProfile?.id === draft.relativeId
      ? request.relativeProfile
      : null);
  const expectedGeneration = selectedRelative
    ? computeExpectedGeneration(draft.relation, selectedRelative.generation)
    : null;

  const fallbackBranch = defaultBranch(request, draft.placementMode, relative?.branchId);
  const newBranchId = draft.branchId ?? fallbackBranch.branchId;
  const blockedByBranches = mode === 'new' && clanHead && !branchesQuery.isSuccess;

  function update(patch: Partial<JoinDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  function onError(failure: Error) {
    const message = translateServerMessage(t, failure.message);
    setError({ message });
    if (failure instanceof ApiError && failure.status === 409) {
      toast.show('error', message);
      void queryClient.invalidateQueries({ queryKey: ['join-requests'] });
    }
  }

  function finish(keys: readonly (readonly string[])[], tone: 'success' | 'info', message: string) {
    toast.show(tone, translateServerMessage(t, message));
    onDone();
    for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey: [...queryKey] });
  }

  const approve = useMutation({
    mutationFn: (payload: ApproveJoinRequestPayload) =>
      genealogyApi.approveJoinRequest(request.id, payload),
    onSuccess: (result) => {
      clearTreeFallbackCache();
      finish(AFTER_APPROVE_KEYS, 'success', result.message);
    },
    onError,
  });
  const reject = useMutation({
    mutationFn: (reason: string) => genealogyApi.rejectJoinRequest(request.id, reason),
    onSuccess: (result) => finish([['join-requests']], 'info', result.message),
    onError,
  });
  const escalate = useMutation({
    mutationFn: (reason: string) => genealogyApi.escalateJoinRequest(request.id, reason),
    onSuccess: (result) => finish([['join-requests']], 'info', result.message),
    onError,
  });

  /** Trả về ô cần đưa con trỏ tới khi dữ liệu chưa hợp lệ. */
  function submit(): JoinField | undefined {
    setError(null);
    if (blockedByBranches) {
      setError({
        message: branchesQuery.isError
          ? t('Chưa tải được danh sách chi nên chưa thể tạo hồ sơ mới. Vui lòng tải lại.')
          : t('Đang tải danh sách chi, vui lòng đợi rồi thử lại.'),
      });
      return undefined;
    }
    const result = buildApproval({
      mode,
      profileId,
      draft,
      branchId: clanHead ? newBranchId : (requestBranchId ?? ''),
      alreadyPlaced,
    });
    if (!result.ok) {
      setError({ message: t(result.error), field: result.field });
      return result.field;
    }
    approve.mutate(result.payload);
    return undefined;
  }

  return {
    clanHead,
    draft,
    update,
    error,
    clearError: () => setError(null),
    branches,
    branchNameById,
    branchesQuery,
    profilesQuery,
    relativesQuery,
    unplacedQuery,
    eligible,
    suggestions: suggestedProfiles(request, eligible),
    relatives,
    noEligible,
    mode,
    profileId,
    chosenProfile,
    alreadyPlaced,
    relative,
    relativeUnplaced: Boolean(selectedRelative && unplacedIds.has(selectedRelative.id)),
    expectedGeneration,
    newBranchId,
    branchFromRelative: draft.branchId === null && fallbackBranch.fromRelative,
    declaredRelativeOutOfScope: isDeclaredRelativeOutOfScope(request, scope),
    canEscalate: !clanHead && Boolean(requestBranchId),
    blockedByBranches,
    approve,
    reject,
    escalate,
    submit,
  };
}

export type JoinDecision = ReturnType<typeof useJoinDecision>;
