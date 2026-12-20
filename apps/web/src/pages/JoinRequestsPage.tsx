import { Check, Inbox, RefreshCw, UserPlus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
import {
  genealogyApi,
  type Gender,
  type JoinRequestInboxItem,
  type MemberProfile,
  type RequestStatus,
} from '../lib/genealogy-api';
import { invitationsEnabled } from '../lib/invitations';
import { getManagedBranchIds, isClanHead, useMe } from '../lib/me';
import { normalizeSearchText } from '../lib/text';

type DecisionMode = 'approve' | 'reject' | null;
type ApprovalMode = 'existing' | 'new';
type PageTab = 'requests' | 'invite';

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

export function JoinRequestsPage() {
  const { user } = useMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const canReview = isClanHead(user) || getManagedBranchIds(user).length > 0;
  const [tab, setTab] = useState<PageTab>('requests');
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
    queryKey: ['branches'],
    queryFn: () => genealogyApi.listBranches(50),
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
      genealogyApi.listProfiles({
        limit: 100,
        status: 'ALIVE',
        unlinkedOnly: true,
        ...(requestBranchId ? { branchId: requestBranchId } : {}),
      }),
    enabled: Boolean(canReview && decisionRequest && decisionMode === 'approve'),
  });

  const eligibleProfiles = useMemo(() => {
    const list =
      profilesQuery.data?.items.filter(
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

  const suggestedProfiles = useMemo(
    () =>
      decisionRequest
        ? eligibleProfiles.filter((p) => matchScore(decisionRequest, p) >= 3).slice(0, 3)
        : [],
    [eligibleProfiles, decisionRequest],
  );

  const branchNameById = useMemo(
    () => new Map((branchesQuery.data?.items ?? []).map((b) => [b.id, b.name])),
    [branchesQuery.data],
  );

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
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['join-requests'] }),
        queryClient.invalidateQueries({ queryKey: ['profiles'] }),
        queryClient.invalidateQueries({ queryKey: ['branches'] }),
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
    }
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
      approveMutation.mutate({ profileId, ...(reason.trim() ? { reason: reason.trim() } : {}) });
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

    const generation = newProfileGeneration.trim() ? Number(newProfileGeneration) : undefined;
    if (
      generation !== undefined &&
      (!Number.isInteger(generation) || generation < 1 || generation > 50)
    ) {
      setFormError('Đời / thế hệ phải là số nguyên từ 1 đến 50.');
      document.getElementById('join-new-profile-generation')?.focus();
      return;
    }

    approveMutation.mutate({
      newProfileData: {
        fullName,
        gender: newProfileGender,
        ...(newProfileBirthDate ? { birthDate: newProfileBirthDate } : {}),
        ...(generation !== undefined ? { generation } : {}),
        ...(decisionRequest?.targetScope.branchId
          ? { branchId: decisionRequest.targetScope.branchId }
          : {}),
      },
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
        onChange={setTab}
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
                        <span className="list-row-meta">
                          {request.declaredRelation || 'Không khai quan hệ'}
                        </span>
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
                    <dt>Quan hệ / vai vế</dt>
                    <dd>{selectedRequest.declaredRelation || 'Không cung cấp'}</dd>
                  </div>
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
            : 'Từ chối yêu cầu'
        }
        footer={
          <div className="form-actions form-actions--plain">
            <Button
              variant="secondary"
              onClick={() => setDecisionMode(null)}
              disabled={approveMutation.isPending || rejectMutation.isPending}
            >
              Hủy
            </Button>
            <Button
              type="submit"
              form="join-request-decision-form"
              variant={decisionMode === 'reject' ? 'danger' : 'primary'}
              isLoading={approveMutation.isPending || rejectMutation.isPending}
            >
              {decisionMode === 'approve' ? 'Xác nhận chấp thuận' : 'Xác nhận từ chối'}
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
                <div className="grid-3">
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
                </div>
                <small className="muted-text">
                  Hồ sơ mới sẽ thuộc {branchNameOf(decisionRequest)}.
                </small>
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
