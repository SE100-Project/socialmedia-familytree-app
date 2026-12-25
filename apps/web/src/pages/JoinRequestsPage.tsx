import { ArrowUpRight, Check, Inbox, RefreshCw, UserPlus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { SendInvitation } from '../components/Invitations';
import { ProfilePicker } from '../components/genealogy/ProfilePicker';
import {
  Button,
  FormField,
  Input,
  Modal,
  StatusBadge,
  Table,
  Tabs,
  tabPanelProps,
  useToast,
} from '../components/ui';
import { api } from '../lib/api';
import {
  computeExpectedGeneration,
  genealogyApi,
  PLACEMENT_RELATION_LABELS,
  type BranchView,
  type Gender,
  type JoinPlacementPayload,
  type JoinRequestInboxItem,
  type MemberProfile,
  type PaginatedResult,
  type PlacementMode,
  type PlacementRelation,
  type RequestStatus,
} from '../lib/genealogy-api';
import { invitationsEnabled } from '../lib/invitations';
import { getManagedBranchIds, isClanHead, useMe } from '../lib/me';
import { normalizeSearchText } from '../lib/text';
import { clearTreeFallbackCache, treeApi } from '../lib/tree-api';

type DecisionMode = 'approve' | 'reject' | 'escalate' | null;
type ApprovalMode = 'existing' | 'new';
type PageTab = 'requests' | 'invite';

const PLACEMENT_RELATION_OPTIONS: Array<{ value: PlacementRelation; label: string }> = [
  { value: 'CHILD_OF', label: PLACEMENT_RELATION_LABELS.CHILD_OF },
  { value: 'PARENT_OF', label: PLACEMENT_RELATION_LABELS.PARENT_OF },
  { value: 'SPOUSE_OF', label: PLACEMENT_RELATION_LABELS.SPOUSE_OF },
];

function formatStructuredRelation(request: JoinRequestInboxItem): string {
  const kind = request.relationKind;
  if (kind && kind !== 'OTHER') {
    const prefix = PLACEMENT_RELATION_LABELS[kind];
    if (request.relativeProfile) {
      const genText =
        request.relativeProfile.generation != null
          ? ` (Đời ${request.relativeProfile.generation})`
          : '';
      return `${prefix} ${request.relativeProfile.fullName}${genText}`;
    }
    if (request.relativeName) {
      return `${prefix} ${request.relativeName}`;
    }
    if (request.kind === 'BY_ACCOUNT_CODE') {
      return `${prefix} người thân (${request.referenceCode})`;
    }
    return prefix;
  }
  return request.declaredRelation || 'Không khai quan hệ';
}

const STATUS_OPTIONS: Array<{ value: RequestStatus | ''; label: string }> = [
  { value: 'PENDING', label: 'Chờ duyệt' },
  { value: 'APPROVED', label: 'Đã duyệt' },
  { value: 'REJECTED', label: 'Đã từ chối' },
  { value: 'CANCELLED', label: 'Đã hủy' },
  { value: '', label: 'Tất cả trạng thái' },
];

const GENDER_LABEL: Record<Gender, string> = { MALE: 'Nam', FEMALE: 'Nữ', OTHER: 'Khác' };

function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const iso = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '—';
  return iso.split('-').reverse().join('/');
}

function requesterName(request: JoinRequestInboxItem): string {
  return (
    request.requester.displayName?.trim() ||
    request.requester.accountCode ||
    request.requester.phone ||
    request.requester.email ||
    '—'
  );
}

/** Mức độ trùng khớp giữa thông tin người xin và hồ sơ trên cây (để gợi ý). */
function matchScore(request: JoinRequestInboxItem, profile: MemberProfile): number {
  const name = normalizeSearchText(request.requester.displayName ?? '');
  if (!name) return 0;
  const profileName = normalizeSearchText(profile.fullName);
  let score = 0;
  if (profileName === name) score += 3;
  else {
    const lastWord = name.split(/\s+/).pop() ?? '';
    if (lastWord && profileName.split(/\s+/).pop() === lastWord) score += 1;
  }
  if (request.requester.birthDate && profile.birthDate) {
    if (request.requester.birthDate.slice(0, 10) === profile.birthDate.slice(0, 10)) score += 2;
    else if (request.requester.birthDate.slice(0, 4) === profile.birthDate.slice(0, 4)) score += 1;
  }
  if (request.requester.gender && request.requester.gender === profile.gender) score += 0.5;
  return score;
}

async function listAllBranches(): Promise<BranchView[]> {
  const all: BranchView[] = [];
  const seenIds = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | undefined;

  for (let page = 0; page < 200; page++) {
    const qs = new URLSearchParams();
    qs.set('limit', '100');
    if (cursor) qs.set('cursor', cursor);
    const res = await api<PaginatedResult<BranchView>>(`/branches?${qs.toString()}`);
    for (const item of res.items ?? []) {
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id);
        all.push(item);
      }
    }
    if (!res.nextCursor || seenCursors.has(res.nextCursor)) break;
    seenCursors.add(res.nextCursor);
    cursor = res.nextCursor;
  }
  return all;
}

export function JoinRequestsPage() {
  const { user } = useMe();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();
  const queryClient = useQueryClient();
  const clanHead = isClanHead(user);
  const managedBranchIds = useMemo(() => getManagedBranchIds(user), [user]);
  const canReview = clanHead || managedBranchIds.length > 0;
  const tabParam = searchParams.get('tab');
  const [tab, setTab] = useState<PageTab>(() =>
    tabParam === 'invite' && invitationsEnabled ? 'invite' : 'requests',
  );

  useEffect(() => {
    if (tabParam === 'invite' && invitationsEnabled) {
      setTab('invite');
    } else if (tabParam === 'requests') {
      setTab('requests');
    }
  }, [tabParam]);

  function handleTabChange(next: PageTab) {
    setTab(next);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', next);
    setSearchParams(nextParams, { replace: true });
  }
  const [statusFilter, setStatusFilter] = useState<RequestStatus | ''>('PENDING');
  const [selectedRequestId, setSelectedRequestId] = useState('');
  const [decisionTargetId, setDecisionTargetId] = useState('');
  const [decisionMode, setDecisionMode] = useState<DecisionMode>(null);
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>('existing');
  const [profileId, setProfileId] = useState('');
  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileGender, setNewProfileGender] = useState<Gender>('MALE');
  const [newProfileBirthDate, setNewProfileBirthDate] = useState('');
  const [newProfileGeneration, setNewProfileGeneration] = useState('');
  const [branchManuallyChosen, setBranchManuallyChosen] = useState(false);
  const [manualBranchId, setManualBranchId] = useState('');
  const [placementMode, setPlacementMode] = useState<PlacementMode | ''>('');
  const [placementRelation, setPlacementRelation] = useState<PlacementRelation>('CHILD_OF');
  const [placementRelativeId, setPlacementRelativeId] = useState('');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState('');

  const requestsQuery = useInfiniteQuery({
    queryKey: ['join-requests', statusFilter],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      genealogyApi.listJoinRequests({
        status: statusFilter || undefined,
        limit: 20,
        cursor: pageParam,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: canReview,
  });
  const branchesQuery = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: listAllBranches,
    enabled: canReview,
  });

  const requestItems = useMemo(
    () => requestsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [requestsQuery.data],
  );

  const selectedRequest =
    requestItems.find((request) => request.id === selectedRequestId) ?? requestItems[0] ?? null;

  const decisionRequest =
    requestItems.find((request) => request.id === decisionTargetId) ?? selectedRequest;

  const requestBranchId = decisionRequest?.targetScope.branchId ?? null;
  const profilesQuery = useQuery({
    queryKey: [
      'profiles',
      'join-request-eligible',
      decisionRequest?.targetScope.clanId,
      requestBranchId,
    ],
    queryFn: () =>
      genealogyApi.listAllProfiles({
        status: 'ALIVE',
        unlinkedOnly: true,
        ...(requestBranchId ? { branchId: requestBranchId } : {}),
      }),
    enabled: Boolean(canReview && decisionRequest && decisionMode === 'approve'),
  });

  const allProfilesQuery = useQuery({
    queryKey: ['profiles', 'join-request-relatives', decisionRequest?.targetScope.clanId],
    queryFn: () => genealogyApi.listAllProfiles(),
    enabled: Boolean(canReview && decisionRequest && decisionMode === 'approve'),
  });

  const unplacedQuery = useQuery({
    queryKey: ['tree-unplaced', 'join-approve', user?.id, decisionRequest?.targetScope.clanId],
    queryFn: () => treeApi.listAllUnplacedProfiles(),
    enabled: Boolean(canReview && decisionRequest && decisionMode === 'approve'),
  });

  const unplacedIdSet = useMemo(
    () => new Set((unplacedQuery.data ?? []).map((p) => p.id)),
    [unplacedQuery.data],
  );

  const eligibleProfiles = useMemo(() => {
    const list =
      profilesQuery.data?.filter(
        (profile) =>
          profile.clanId === decisionRequest?.targetScope.clanId &&
          (!requestBranchId || profile.branchId === requestBranchId) &&
          !(profile.hasAccount ?? Boolean(profile.accountId)) &&
          profile.status === 'ALIVE',
      ) ?? [];
    if (!decisionRequest) return list;
    // Hồ sơ trùng tên / ngày sinh với người xin được đưa lên đầu để gợi ý.
    return [...list].sort(
      (a, b) => matchScore(decisionRequest, b) - matchScore(decisionRequest, a),
    );
  }, [profilesQuery.data, decisionRequest, requestBranchId]);

  const relativeCandidates = useMemo(() => {
    const list = allProfilesQuery.data ?? [];
    return list.filter((profile) => {
      if (profile.status === 'REMOVED') return false;
      if (decisionRequest && profile.clanId !== decisionRequest.targetScope.clanId) return false;
      if (!clanHead) {
        return Boolean(profile.branchId && managedBranchIds.includes(profile.branchId));
      }
      return true;
    });
  }, [allProfilesQuery.data, decisionRequest, clanHead, managedBranchIds]);

  const selectedRelative = useMemo(
    () => relativeCandidates.find((p) => p.id === placementRelativeId) ?? null,
    [relativeCandidates, placementRelativeId],
  );

  const expectedGeneration = useMemo(
    () =>
      selectedRelative
        ? computeExpectedGeneration(placementRelation, selectedRelative.generation)
        : null,
    [placementRelation, selectedRelative],
  );

  // Chỉ ẩn bước chọn vị trí khi danh sách GET /tree/unplaced đã tải thành công
  // và hồ sơ có sẵn KHÔNG nằm trong danh sách chờ xếp vị trí.
  // Khi chưa tải xong hoặc lỗi thì KHÔNG đoán: vẫn hiện bước chọn vị trí.
  const existingProfileAlreadyPlaced =
    approvalMode === 'existing' &&
    Boolean(profileId) &&
    unplacedQuery.isSuccess &&
    !unplacedIdSet.has(profileId);

  const prefilledRelativeOutOfBranch =
    !clanHead &&
    Boolean(decisionRequest?.relativeProfile) &&
    (!decisionRequest?.relativeProfile?.branchId ||
      !managedBranchIds.includes(decisionRequest.relativeProfile.branchId));

  const suggestedProfiles = useMemo(
    () =>
      decisionRequest
        ? eligibleProfiles.filter((p) => matchScore(decisionRequest, p) >= 3).slice(0, 3)
        : [],
    [eligibleProfiles, decisionRequest],
  );

  const allBranches = useMemo(() => branchesQuery.data ?? [], [branchesQuery.data]);

  const branchNameById = useMemo(
    () => new Map(allBranches.map((b) => [b.id, b.name])),
    [allBranches],
  );

  const activeRelative =
    selectedRelative ??
    (placementRelativeId &&
    decisionRequest?.relativeProfile &&
    decisionRequest.relativeProfile.id === placementRelativeId
      ? decisionRequest.relativeProfile
      : null);
  const activeRelativeBranchId = activeRelative?.branchId ?? null;

  const defaultNewProfileBranchId = requestBranchId
    ? requestBranchId
    : placementMode === 'CONNECT' && activeRelativeBranchId
      ? activeRelativeBranchId
      : '';
  const isBranchFromRelative =
    !requestBranchId && placementMode === 'CONNECT' && Boolean(activeRelativeBranchId);
  const effectiveNewProfileBranchId = branchManuallyChosen
    ? manualBranchId
    : defaultNewProfileBranchId;
  const showRelativeBranchHint = !branchManuallyChosen && isBranchFromRelative;
  const blockSubmitForBranches =
    decisionMode === 'approve' &&
    clanHead &&
    approvalMode === 'new' &&
    !branchesQuery.isSuccess;

  const branchNameOf = (request: JoinRequestInboxItem | null) =>
    request?.targetScope.branchId
      ? (branchNameById.get(request.targetScope.branchId) ?? 'Chi')
      : 'Toàn họ';

  const chosenProfile = eligibleProfiles.find((p) => p.id === profileId) ?? null;

  useEffect(() => {
    if (decisionMode === 'approve' && profilesQuery.isSuccess && eligibleProfiles.length === 0) {
      setApprovalMode('new');
    }
  }, [decisionMode, profilesQuery.isSuccess, eligibleProfiles.length]);

  const approveMutation = useMutation({
    mutationFn: (payload: Parameters<typeof genealogyApi.approveJoinRequest>[1]) => {
      if (!decisionTargetId) throw new Error('Vui lòng chọn yêu cầu cần duyệt.');
      return genealogyApi.approveJoinRequest(decisionTargetId, payload);
    },
    onSuccess: async (result) => {
      clearTreeFallbackCache();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['join-requests'] }),
        queryClient.invalidateQueries({ queryKey: ['profiles'] }),
        queryClient.invalidateQueries({ queryKey: ['branches'] }),
        queryClient.invalidateQueries({ queryKey: ['family-tree'] }),
        queryClient.invalidateQueries({ queryKey: ['tree-unplaced'] }),
      ]);
      toast.show('success', result.message);
      setDecisionMode(null);
      setDecisionTargetId('');
      setSelectedRequestId('');
    },
    onError: (error: Error) => setFormError(error.message),
  });

  const rejectMutation = useMutation({
    mutationFn: () => {
      if (!decisionTargetId) throw new Error('Vui lòng chọn yêu cầu cần từ chối.');
      return genealogyApi.rejectJoinRequest(decisionTargetId, reason.trim());
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ['join-requests'] });
      toast.show('info', result.message);
      setDecisionMode(null);
      setDecisionTargetId('');
      setSelectedRequestId('');
    },
    onError: (error: Error) => setFormError(error.message),
  });

  const escalateMutation = useMutation({
    mutationFn: () => {
      if (!decisionTargetId) throw new Error('Vui lòng chọn yêu cầu cần chuyển cấp.');
      return genealogyApi.escalateJoinRequest(decisionTargetId, reason.trim());
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ['join-requests'] });
      toast.show('info', result.message);
      setDecisionMode(null);
      setDecisionTargetId('');
      setSelectedRequestId('');
    },
    onError: (error: Error) => setFormError(error.message),
  });

  function openDecision(mode: Exclude<DecisionMode, null>) {
    if (!selectedRequest) return;
    setDecisionTargetId(selectedRequest.id);
    setSelectedRequestId(selectedRequest.id);
    setFormError('');
    setReason('');
    setDecisionMode(mode);
    if (mode === 'approve') {
      const r = selectedRequest.requester;
      setApprovalMode('existing');
      setProfileId('');
      // Điền sẵn hồ sơ mới từ thông tin người xin tự khai khi đăng ký.
      setNewProfileName(r.displayName?.trim() ?? '');
      setNewProfileGender(r.gender ?? 'MALE');
      setNewProfileBirthDate(r.birthDate ? r.birthDate.slice(0, 10) : '');
      setNewProfileGeneration('');
      setBranchManuallyChosen(false);
      setManualBranchId('');

      // Điền sẵn quan hệ & người thân từ yêu cầu nếu người xin đã khai có cấu trúc.
      const relKind = selectedRequest.relationKind;
      if (relKind && relKind !== 'OTHER') {
        setPlacementMode('CONNECT');
        setPlacementRelation(relKind);
        const relProf = selectedRequest.relativeProfile;
        const canUsePrefilledRelative =
          Boolean(selectedRequest.relativeProfileId) &&
          relProf?.status !== 'REMOVED' &&
          (clanHead ||
            Boolean(relProf?.branchId && managedBranchIds.includes(relProf.branchId)));
        setPlacementRelativeId(
          canUsePrefilledRelative && selectedRequest.relativeProfileId
            ? selectedRequest.relativeProfileId
            : '',
        );
      } else {
        setPlacementMode('');
        setPlacementRelation('CHILD_OF');
        setPlacementRelativeId('');
      }
    }
  }

  function buildPlacementForSubmit(): JoinPlacementPayload | undefined | null {
    if (existingProfileAlreadyPlaced) {
      return undefined;
    }
    if (!placementMode) {
      setFormError('Vui lòng chọn "Nối vào cây" hoặc "Chưa xác định vị trí".');
      return null;
    }
    if (placementMode === 'UNDETERMINED') {
      return { mode: 'UNDETERMINED' };
    }
    if (!placementRelativeId) {
      setFormError('Vui lòng chọn hồ sơ người thân để nối vào cây.');
      document.getElementById('join-placement-relative')?.focus();
      return null;
    }
    if (approvalMode === 'existing' && placementRelativeId === profileId) {
      setFormError('Hồ sơ người thân phải khác hồ sơ được liên kết.');
      document.getElementById('join-placement-relative')?.focus();
      return null;
    }
    return {
      mode: 'CONNECT',
      relation: placementRelation,
      relativeProfileId: placementRelativeId,
    };
  }

  function submitApproval(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');
    if (approvalMode === 'existing') {
      if (!profileId) {
        setFormError('Vui lòng chọn hồ sơ thành viên để liên kết.');
        document.getElementById('join-request-profile')?.focus();
        return;
      }
      const placement = buildPlacementForSubmit();
      if (placement === null) return;
      approveMutation.mutate({
        profileId,
        ...(placement ? { placement } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      return;
    }

    if (clanHead && !branchesQuery.isSuccess) {
      setFormError(
        branchesQuery.isError
          ? 'Không tải được danh sách chi nên chưa thể duyệt tạo hồ sơ mới. Vui lòng thử tải lại.'
          : 'Đang tải danh sách chi, vui lòng đợi tải xong rồi thử lại.',
      );
      return;
    }

    const fullName = newProfileName.trim();
    if (!fullName) {
      setFormError('Vui lòng nhập họ tên cho hồ sơ mới.');
      document.getElementById('join-new-profile-name')?.focus();
      return;
    }
    if (fullName.length > 120) {
      setFormError('Họ và tên không được vượt quá 120 ký tự.');
      document.getElementById('join-new-profile-name')?.focus();
      return;
    }

    const placement = buildPlacementForSubmit();
    if (placement === null) return;

    const isConnect = placement?.mode === 'CONNECT';
    const generation =
      !isConnect && newProfileGeneration.trim() ? Number(newProfileGeneration) : undefined;
    if (
      generation !== undefined &&
      (!Number.isInteger(generation) || generation < 1 || generation > 50)
    ) {
      setFormError('Đời / thế hệ phải là số nguyên từ 1 đến 50.');
      document.getElementById('join-new-profile-generation')?.focus();
      return;
    }

    const resolvedBranchId = clanHead
      ? effectiveNewProfileBranchId || undefined
      : (decisionRequest?.targetScope.branchId ?? undefined);

    approveMutation.mutate({
      newProfileData: {
        fullName,
        gender: newProfileGender,
        ...(newProfileBirthDate ? { birthDate: newProfileBirthDate } : {}),
        // CONNECT: không gửi generation, server tự tính theo người thân
        ...(!isConnect && generation !== undefined ? { generation } : {}),
        ...(resolvedBranchId ? { branchId: resolvedBranchId } : {}),
      },
      ...(placement ? { placement } : {}),
      ...(reason.trim() ? { reason: reason.trim() } : {}),
    });
  }

  function submitRejection(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');
    if (!reason.trim()) {
      setFormError('Vui lòng nhập lý do từ chối.');
      document.getElementById('join-request-rejection-reason')?.focus();
      return;
    }
    rejectMutation.mutate();
  }

  function submitEscalation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');
    if (!reason.trim()) {
      setFormError('Vui lòng nhập lý do chuyển lên Trưởng họ.');
      document.getElementById('join-request-escalate-reason')?.focus();
      return;
    }
    escalateMutation.mutate();
  }

  if (!canReview) {
    return (
      <div className="stack-md">
        <div className="page-header">
          <div>
            <h1 className="page-title">Quản lý gia nhập</h1>
          </div>
        </div>
        <div role="alert" className="alert alert-error">
          Chỉ Trưởng họ hoặc Trưởng chi mới có quyền xem và xử lý yêu cầu gia nhập.
        </div>
      </div>
    );
  }

  const pendingBadge =
    statusFilter === 'PENDING' && requestsQuery.isSuccess ? requestItems.length : null;

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1 className="page-title">Quản lý gia nhập</h1>
          <p className="page-subtitle">
            Duyệt yêu cầu người mới gửi đến, hoặc chủ động mời người thân vào hồ sơ có sẵn.
          </p>
        </div>
      </div>

      <Tabs<PageTab>
        idPrefix="join-admin"
        label="Quản lý gia nhập"
        value={tab}
        onChange={handleTabChange}
        tabs={[
          {
            id: 'requests',
            label: 'Yêu cầu gia nhập',
            icon: <Inbox size={16} aria-hidden="true" />,
            badge: pendingBadge,
          },
          ...(invitationsEnabled
            ? [
                {
                  id: 'invite' as const,
                  label: 'Mời thành viên',
                  icon: <UserPlus size={16} aria-hidden="true" />,
                },
              ]
            : []),
        ]}
      />

      {tab === 'invite' && invitationsEnabled && user ? (
        <div {...tabPanelProps('join-admin', 'invite')}>
          <SendInvitation key={user.id} userId={user.id} />
        </div>
      ) : (
        <div {...tabPanelProps('join-admin', 'requests')} className="stack-md">
          {requestsQuery.isError && (
            <div role="alert" className="alert alert-error">
              Không tải được danh sách yêu cầu: {(requestsQuery.error as Error).message}
            </div>
          )}

          <div className={`review-layout${selectedRequest ? '' : ' review-layout--single'}`}>
            <section className="card stack-md review-list" aria-label="Danh sách yêu cầu">
              <div className="toolbar">
                <FormField label="Trạng thái" htmlFor="join-request-status-filter">
                  <select
                    id="join-request-status-filter"
                    className="select-input"
                    value={statusFilter}
                    onChange={(event) => {
                      setStatusFilter(event.target.value as RequestStatus | '');
                      setSelectedRequestId('');
                    }}
                  >
                    {STATUS_OPTIONS.map((option) => (
                      <option key={option.value || 'ALL'} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </FormField>
                <button
                  type="button"
                  className="icon-btn toolbar-refresh"
                  aria-label="Làm mới danh sách"
                  title="Làm mới"
                  disabled={requestsQuery.isFetching}
                  onClick={() => void requestsQuery.refetch()}
                >
                  <RefreshCw
                    size={16}
                    aria-hidden="true"
                    className={
                      requestsQuery.isFetching && !requestsQuery.isFetchingNextPage
                        ? 'spin'
                        : undefined
                    }
                  />
                </button>
              </div>

              <Table
                isLoading={requestsQuery.isLoading}
                data={requestItems}
                rowKey={(request) => request.id}
                emptyText={
                  statusFilter === 'PENDING'
                    ? 'Không có yêu cầu nào đang chờ duyệt.'
                    : 'Chưa có yêu cầu gia nhập phù hợp.'
                }
                columns={[
                  {
                    key: 'requester',
                    header: 'Người xin gia nhập',
                    render: (request) => (
                      <button
                        type="button"
                        className={`row-select${selectedRequest?.id === request.id ? ' is-selected' : ''}`}
                        aria-pressed={selectedRequest?.id === request.id}
                        onClick={() => setSelectedRequestId(request.id)}
                      >
                        <strong>{requesterName(request)}</strong>
                        <span className="list-row-meta">{formatStructuredRelation(request)}</span>
                      </button>
                    ),
                  },
                  {
                    key: 'reference',
                    header: 'Mã tham chiếu',
                    render: (request) => (
                      <div>
                        <code>{request.referenceCode}</code>
                        <div className="list-row-meta">
                          {request.kind === 'BY_CLAN_CODE' ? 'Mã gia phả' : 'Mã người thân'}
                        </div>
                      </div>
                    ),
                  },
                  {
                    key: 'createdAt',
                    header: 'Ngày gửi',
                    render: (request) => new Date(request.createdAt).toLocaleDateString('vi-VN'),
                  },
                  {
                    key: 'status',
                    header: 'Trạng thái',
                    render: (request) => <StatusBadge status={request.status} />,
                  },
                ]}
              />
              {requestsQuery.hasNextPage && (
                <div
                  className="form-actions form-actions--plain"
                  style={{ justifyContent: 'center' }}
                >
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    isLoading={requestsQuery.isFetchingNextPage}
                    onClick={() => void requestsQuery.fetchNextPage()}
                  >
                    Xem thêm
                  </Button>
                </div>
              )}
            </section>

            {selectedRequest && (
              <section
                className="card stack-md review-detail"
                aria-labelledby="join-request-details-title"
              >
                <div className="section-head">
                  <span className="section-head-icon" aria-hidden="true">
                    <UserPlus size={18} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <h2 id="join-request-details-title" className="card-title">
                      {requesterName(selectedRequest)}
                    </h2>
                    <p className="section-head-desc">
                      Mã TK <code>{selectedRequest.requester.accountCode ?? '—'}</code> · gửi lúc{' '}
                      {new Date(selectedRequest.createdAt).toLocaleString('vi-VN')}
                    </p>
                  </div>
                  <StatusBadge status={selectedRequest.status} />
                </div>

                <h3 className="detail-group-title">Người xin tự khai</h3>
                <dl className="detail-grid">
                  <div>
                    <dt>Họ và tên</dt>
                    <dd>{selectedRequest.requester.displayName || 'Chưa khai'}</dd>
                  </div>
                  <div>
                    <dt>Giới tính</dt>
                    <dd>
                      {selectedRequest.requester.gender
                        ? GENDER_LABEL[selectedRequest.requester.gender]
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt>Ngày sinh</dt>
                    <dd>{formatDate(selectedRequest.requester.birthDate)}</dd>
                  </div>
                  <div>
                    <dt>Liên hệ</dt>
                    <dd>
                      {selectedRequest.requester.phone ?? selectedRequest.requester.email ?? '—'}
                    </dd>
                  </div>
                </dl>

                <h3 className="detail-group-title">Yêu cầu</h3>
                <dl className="detail-grid">
                  <div>
                    <dt>Quan hệ khai báo</dt>
                    <dd>{formatStructuredRelation(selectedRequest)}</dd>
                  </div>
                  {selectedRequest.relationKind &&
                    selectedRequest.relationKind !== 'OTHER' &&
                    selectedRequest.declaredRelation && (
                      <div>
                        <dt>Mô tả thêm</dt>
                        <dd>{selectedRequest.declaredRelation}</dd>
                      </div>
                    )}
                  <div>
                    <dt>Cách gửi</dt>
                    <dd>
                      {selectedRequest.kind === 'BY_CLAN_CODE' ? 'Mã gia phả' : 'Mã người thân'}{' '}
                      <code>{selectedRequest.referenceCode}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>Phạm vi</dt>
                    <dd>{branchNameOf(selectedRequest)}</dd>
                  </div>
                  {selectedRequest.decision?.reason && (
                    <div>
                      <dt>
                        {selectedRequest.decision.approved ? 'Ghi chú phê duyệt' : 'Lý do từ chối'}
                      </dt>
                      <dd>{selectedRequest.decision.reason}</dd>
                    </div>
                  )}
                </dl>

                {selectedRequest.status === 'PENDING' && (
                  <div className="form-actions">
                    {!clanHead && selectedRequest.targetScope.branchId && (
                      <Button variant="ghost" onClick={() => openDecision('escalate')}>
                        <ArrowUpRight size={16} aria-hidden="true" />
                        Chuyển lên Trưởng họ
                      </Button>
                    )}
                    <Button variant="secondary" onClick={() => openDecision('reject')}>
                      <X size={16} aria-hidden="true" />
                      Từ chối
                    </Button>
                    <Button onClick={() => openDecision('approve')}>
                      <Check size={16} aria-hidden="true" />
                      Chấp thuận
                    </Button>
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      )}

      <Modal
        isOpen={decisionMode !== null}
        onClose={() => setDecisionMode(null)}
        title={
          decisionMode === 'approve'
            ? `Chấp thuận: ${decisionRequest ? requesterName(decisionRequest) : ''}`
            : decisionMode === 'escalate'
              ? 'Chuyển yêu cầu lên Trưởng họ'
              : 'Từ chối yêu cầu'
        }
        footer={
          <div className="form-actions form-actions--plain">
            <Button
              variant="secondary"
              onClick={() => setDecisionMode(null)}
              disabled={
                approveMutation.isPending ||
                rejectMutation.isPending ||
                escalateMutation.isPending
              }
            >
              Hủy
            </Button>
            <Button
              type="submit"
              form="join-request-decision-form"
              variant={decisionMode === 'reject' ? 'danger' : 'primary'}
              disabled={blockSubmitForBranches}
              isLoading={
                approveMutation.isPending ||
                rejectMutation.isPending ||
                escalateMutation.isPending
              }
            >
              {decisionMode === 'approve'
                ? 'Xác nhận chấp thuận'
                : decisionMode === 'escalate'
                  ? 'Xác nhận chuyển cấp'
                  : 'Xác nhận từ chối'}
            </Button>
          </div>
        }
      >
        {decisionMode === 'approve' ? (
          <form
            id="join-request-decision-form"
            onSubmit={submitApproval}
            noValidate
            className="stack-md"
          >
            <fieldset className="ui-fieldset">
              <legend className="ui-field-label">Liên kết người này với</legend>
              <div className="choice-card-grid">
                <button
                  type="button"
                  className="choice-card"
                  aria-pressed={approvalMode === 'existing'}
                  disabled={profilesQuery.isSuccess && eligibleProfiles.length === 0}
                  onClick={() => {
                    setApprovalMode('existing');
                    setFormError('');
                  }}
                >
                  <strong>Hồ sơ có sẵn trên cây</strong>
                  <span>
                    {profilesQuery.isSuccess && eligibleProfiles.length === 0
                      ? 'Chưa có hồ sơ trống trong phạm vi này'
                      : 'Người này đã được ghi trên cây nhưng chưa có tài khoản'}
                  </span>
                </button>
                <button
                  type="button"
                  className="choice-card"
                  aria-pressed={approvalMode === 'new'}
                  onClick={() => {
                    setApprovalMode('new');
                    setFormError('');
                  }}
                >
                  <strong>Tạo hồ sơ mới</strong>
                  <span>Điền sẵn từ thông tin người xin tự khai</span>
                </button>
              </div>
            </fieldset>

            {approvalMode === 'existing' ? (
              <div className="stack-sm">
                {suggestedProfiles.length > 0 && (
                  <div className="suggest-row" aria-label="Gợi ý hồ sơ trùng khớp">
                    <span>Gợi ý trùng khớp:</span>
                    {suggestedProfiles.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`suggest-chip${profileId === p.id ? ' is-active' : ''}`}
                        onClick={() => {
                          setProfileId(p.id);
                          setFormError('');
                        }}
                      >
                        {p.fullName}
                        {p.generation ? ` · Đời ${p.generation}` : ''}
                      </button>
                    ))}
                  </div>
                )}
                <ProfilePicker
                  id="join-request-profile"
                  label="Hồ sơ thành viên"
                  required
                  profiles={eligibleProfiles}
                  branchNameById={branchNameById}
                  value={profileId}
                  onChange={(val) => {
                    setProfileId(val);
                    if (formError) setFormError('');
                  }}
                />
                {profilesQuery.isLoading && (
                  <small className="muted-text">Đang tải danh sách hồ sơ phù hợp...</small>
                )}
                {profilesQuery.isError && (
                  <small role="alert" className="ui-field-error">
                    Không tải được hồ sơ: {(profilesQuery.error as Error).message}
                  </small>
                )}

                {chosenProfile && decisionRequest && (
                  <table className="compare-table" aria-label="So sánh thông tin">
                    <thead>
                      <tr>
                        <th scope="col" />
                        <th scope="col">Người xin khai</th>
                        <th scope="col">Hồ sơ trên cây</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        {
                          label: 'Họ tên',
                          a: decisionRequest.requester.displayName || '—',
                          b: chosenProfile.fullName,
                          same:
                            normalizeSearchText(decisionRequest.requester.displayName ?? '') ===
                            normalizeSearchText(chosenProfile.fullName),
                        },
                        {
                          label: 'Giới tính',
                          a: decisionRequest.requester.gender
                            ? GENDER_LABEL[decisionRequest.requester.gender]
                            : '—',
                          b: chosenProfile.gender ? GENDER_LABEL[chosenProfile.gender] : '—',
                          same: decisionRequest.requester.gender === chosenProfile.gender,
                        },
                        {
                          label: 'Ngày sinh',
                          a: formatDate(decisionRequest.requester.birthDate),
                          b: formatDate(chosenProfile.birthDate),
                          same:
                            formatDate(decisionRequest.requester.birthDate) ===
                            formatDate(chosenProfile.birthDate),
                        },
                      ].map((row) => (
                        <tr key={row.label} className={row.same ? undefined : 'is-diff'}>
                          <th scope="row">{row.label}</th>
                          <td>{row.a}</td>
                          <td>{row.b}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {chosenProfile && (
                  <small className="muted-text">
                    Thông tin trên cây giữ nguyên. Nếu cần sửa, hãy tạo đề nghị cập nhật sau khi
                    liên kết.
                  </small>
                )}
              </div>
            ) : (
              <div className="stack-md">
                <FormField
                  label="Họ và tên"
                  htmlFor="join-new-profile-name"
                  required
                  hint={
                    decisionRequest?.requester.displayName
                      ? 'Đã điền sẵn từ thông tin người xin'
                      : 'Người xin chưa khai họ tên — hãy hỏi lại trước khi tạo hồ sơ'
                  }
                >
                  <Input
                    id="join-new-profile-name"
                    maxLength={120}
                    value={newProfileName}
                    hasError={Boolean(formError && !newProfileName.trim())}
                    onChange={(event) => {
                      setNewProfileName(event.target.value);
                      if (formError) setFormError('');
                    }}
                  />
                </FormField>
                <div className={placementMode === 'CONNECT' ? 'grid-2' : 'grid-3'}>
                  <FormField label="Giới tính" htmlFor="join-new-profile-gender">
                    <select
                      id="join-new-profile-gender"
                      className="select-input"
                      value={newProfileGender}
                      onChange={(event) => setNewProfileGender(event.target.value as Gender)}
                    >
                      <option value="MALE">Nam</option>
                      <option value="FEMALE">Nữ</option>
                      <option value="OTHER">Khác</option>
                    </select>
                  </FormField>
                  <FormField label="Ngày sinh" htmlFor="join-new-profile-birthdate">
                    <Input
                      id="join-new-profile-birthdate"
                      type="date"
                      value={newProfileBirthDate}
                      max={new Date().toISOString().slice(0, 10)}
                      onChange={(event) => setNewProfileBirthDate(event.target.value)}
                    />
                  </FormField>
                  {placementMode !== 'CONNECT' && (
                    <FormField label="Đời / thế hệ" htmlFor="join-new-profile-generation">
                      <Input
                        id="join-new-profile-generation"
                        type="number"
                        min={1}
                        max={50}
                        placeholder="Tùy chọn"
                        value={newProfileGeneration}
                        onChange={(event) => setNewProfileGeneration(event.target.value)}
                      />
                    </FormField>
                  )}
                </div>
                {clanHead ? (
                  <div className="stack-xs">
                    <FormField
                      label="Chi của hồ sơ mới"
                      htmlFor="join-new-profile-branch"
                      errorId={branchesQuery.isError ? 'join-new-profile-branch-error' : undefined}
                      error={
                        branchesQuery.isError
                          ? `Không tải được danh sách chi: ${(branchesQuery.error as Error).message}`
                          : undefined
                      }
                      hint={
                        branchesQuery.isLoading
                          ? 'Đang tải danh sách chi...'
                          : showRelativeBranchHint
                            ? 'Điền theo chi của người thân, bạn có thể đổi.'
                            : undefined
                      }
                    >
                      <select
                        id="join-new-profile-branch"
                        className="select-input"
                        value={effectiveNewProfileBranchId}
                        disabled={!branchesQuery.isSuccess}
                        aria-invalid={branchesQuery.isError || undefined}
                        aria-describedby={
                          branchesQuery.isError ? 'join-new-profile-branch-error' : undefined
                        }
                        onChange={(event) => {
                          setBranchManuallyChosen(true);
                          setManualBranchId(event.target.value);
                          if (formError) setFormError('');
                        }}
                      >
                        {!requestBranchId && (
                          <option value="">Không thuộc chi nào (toàn họ)</option>
                        )}
                        {allBranches.map((branch) => (
                          <option key={branch.id} value={branch.id}>
                            {branch.name}
                          </option>
                        ))}
                      </select>
                    </FormField>
                    {branchesQuery.isError && (
                      <div>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          isLoading={branchesQuery.isFetching}
                          onClick={() => void branchesQuery.refetch()}
                        >
                          Thử tải lại chi
                        </Button>
                      </div>
                    )}
                  </div>
                ) : (
                  <small className="muted-text">
                    Hồ sơ mới sẽ thuộc {branchNameOf(decisionRequest)}.
                  </small>
                )}
              </div>
            )}

            {existingProfileAlreadyPlaced ? (
              <div role="status" className="alert alert-info">
                Hồ sơ đã chọn hiện đã có vị trí trên cây gia phả.
              </div>
            ) : (
              <div className="stack-sm">
                <fieldset className="ui-fieldset">
                  <legend className="ui-field-label">
                    Xếp vị trí trên cây gia phả <span aria-hidden="true">*</span>
                  </legend>
                  <div className="choice-card-grid">
                    <button
                      type="button"
                      className="choice-card"
                      aria-pressed={placementMode === 'CONNECT'}
                      onClick={() => {
                        setPlacementMode('CONNECT');
                        if (formError) setFormError('');
                      }}
                    >
                      <strong>Nối vào cây</strong>
                      <span>Nối quan hệ với người thân ngay khi duyệt</span>
                    </button>
                    <button
                      type="button"
                      className="choice-card"
                      aria-pressed={placementMode === 'UNDETERMINED'}
                      onClick={() => {
                        setPlacementMode('UNDETERMINED');
                        if (formError) setFormError('');
                      }}
                    >
                      <strong>Chưa xác định vị trí</strong>
                      <span>Duyệt gia nhập trước, xếp vị trí trên cây sau</span>
                    </button>
                  </div>
                </fieldset>

                {approvalMode === 'existing' && profileId && unplacedQuery.isError && (
                  <small role="status" className="muted-text">
                    Chưa kiểm tra được trạng thái vị trí hiện tại của hồ sơ; vui lòng chọn phương án
                    xếp vị trí bên trên.
                  </small>
                )}

                {placementMode === 'CONNECT' && (
                  <div className="stack-sm">
                    {decisionRequest?.relativeName && !decisionRequest.relativeProfileId && (
                      <small className="muted-text">
                        Người xin khai người thân: <strong>{decisionRequest.relativeName}</strong>.
                      </small>
                    )}

                    {prefilledRelativeOutOfBranch && (
                      <div role="status" className="alert alert-info">
                        Người thân người xin khai thuộc chi khác hoặc chưa thuộc chi. Vui lòng
                        chuyển yêu cầu lên Trưởng họ để duyệt.
                      </div>
                    )}

                    <FormField
                      label="Quan hệ với người thân"
                      htmlFor="join-placement-relation"
                      required
                    >
                      <select
                        id="join-placement-relation"
                        className="select-input"
                        value={placementRelation}
                        onChange={(event) =>
                          setPlacementRelation(event.target.value as PlacementRelation)
                        }
                      >
                        {PLACEMENT_RELATION_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </FormField>

                    <ProfilePicker
                      id="join-placement-relative"
                      label="Người thân trên cây"
                      required
                      profiles={relativeCandidates}
                      branchNameById={branchNameById}
                      value={placementRelativeId}
                      excludeId={approvalMode === 'existing' ? profileId : undefined}
                      hint={
                        !clanHead
                          ? 'Chỉ hiển thị hồ sơ trong chi bạn quản lý. Nếu người thân ở chi khác, hãy chuyển yêu cầu lên Trưởng họ.'
                          : undefined
                      }
                      onChange={(val) => {
                        setPlacementRelativeId(val);
                        if (formError) setFormError('');
                      }}
                    />

                    {allProfilesQuery.isLoading && (
                      <small className="muted-text">Đang tải danh sách người thân...</small>
                    )}
                    {allProfilesQuery.isError && (
                      <small role="alert" className="ui-field-error">
                        Không tải được danh sách người thân:{' '}
                        {(allProfilesQuery.error as Error).message}
                      </small>
                    )}

                    {selectedRelative && unplacedIdSet.has(selectedRelative.id) && (
                      <div role="status" className="alert alert-info">
                        Người thân này chưa có vị trí trên cây, nên sau khi duyệt hồ sơ vẫn chờ xếp
                        vị trí.
                      </div>
                    )}

                    {selectedRelative && (
                      <p className="muted-text" role="status">
                        Đời dự kiến:{' '}
                        <strong>
                          {expectedGeneration !== null
                            ? `Đời ${expectedGeneration}`
                            : 'chưa xác định'}
                        </strong>
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            <FormField label="Ghi chú phê duyệt (tùy chọn)" htmlFor="join-approval-reason">
              <textarea
                id="join-approval-reason"
                className="textarea-input"
                rows={2}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </FormField>
            {formError && (
              <div role="alert" className="alert alert-error">
                {formError}
              </div>
            )}
          </form>
        ) : decisionMode === 'escalate' ? (
          <form
            id="join-request-decision-form"
            onSubmit={submitEscalation}
            noValidate
            className="stack-md"
          >
            <FormField
              label="Lý do chuyển lên Trưởng họ"
              htmlFor="join-request-escalate-reason"
              required
              hint="Ví dụ: Người thân thuộc chi khác hoặc chưa thuộc chi."
            >
              <textarea
                id="join-request-escalate-reason"
                className="textarea-input"
                rows={4}
                maxLength={500}
                required
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                  if (formError) setFormError('');
                }}
                aria-invalid={Boolean(formError)}
                aria-describedby={formError ? 'join-request-escalate-error' : undefined}
              />
            </FormField>
            {formError && (
              <div id="join-request-escalate-error" role="alert" className="alert alert-error">
                {formError}
              </div>
            )}
          </form>
        ) : (
          <form
            id="join-request-decision-form"
            onSubmit={submitRejection}
            noValidate
            className="stack-md"
          >
            <FormField
              label="Lý do từ chối"
              htmlFor="join-request-rejection-reason"
              required
              hint="Người gửi sẽ thấy lý do này để sửa và gửi lại."
            >
              <textarea
                id="join-request-rejection-reason"
                className="textarea-input"
                rows={4}
                required
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                aria-invalid={Boolean(formError)}
                aria-describedby={formError ? 'join-request-rejection-error' : undefined}
              />
            </FormField>
            {formError && (
              <div id="join-request-rejection-error" role="alert" className="alert alert-error">
                {formError}
              </div>
            )}
          </form>
        )}
      </Modal>
    </div>
  );
}
