import { useEffect, useMemo, useState } from 'react';
import { SendInvitation } from '../components/Invitations';
import { invitationsEnabled } from '../lib/invitations';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ProfilePicker } from '../components/genealogy/ProfilePicker';
import { Button, FormField, Input, Modal, Table, useToast } from '../components/ui';
import {
  genealogyApi,
  type Gender,
  type JoinRequestInboxItem,
  type RequestStatus,
} from '../lib/genealogy-api';
import { getManagedBranchIds, isClanHead, useMe } from '../lib/me';

type DecisionMode = 'approve' | 'reject' | null;
type ApprovalMode = 'existing' | 'new';

const STATUS_OPTIONS: Array<{ value: RequestStatus | ''; label: string }> = [
  { value: 'PENDING', label: 'Chờ duyệt' },
  { value: 'APPROVED', label: 'Đã duyệt' },
  { value: 'REJECTED', label: 'Đã từ chối' },
  { value: 'CANCELLED', label: 'Đã hủy' },
  { value: '', label: 'Tất cả trạng thái' },
];

function statusLabel(status: RequestStatus): string {
  if (status === 'PENDING') return 'Chờ duyệt';
  if (status === 'APPROVED') return 'Đã duyệt';
  if (status === 'REJECTED') return 'Đã từ chối';
  return 'Đã hủy';
}

function statusBadgeClass(status: RequestStatus): string {
  if (status === 'PENDING') return 'badge badge-accent';
  if (status === 'APPROVED') return 'badge badge-success';
  if (status === 'REJECTED') return 'badge badge-danger';
  return 'badge badge-muted';
}

function requesterLabel(request: JoinRequestInboxItem): string {
  const name = request.requester.displayName?.trim();
  const codeOrContact =
    request.requester.accountCode ?? request.requester.phone ?? request.requester.email ?? '—';
  return name ? `${name} (${codeOrContact})` : codeOrContact;
}

export function JoinRequestsPage() {
  const { user } = useMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const canReview = isClanHead(user) || getManagedBranchIds(user).length > 0;
  const [statusFilter, setStatusFilter] = useState<RequestStatus | ''>('PENDING');
  const [selectedRequestId, setSelectedRequestId] = useState('');
  const [decisionTargetId, setDecisionTargetId] = useState('');
  const [decisionMode, setDecisionMode] = useState<DecisionMode>(null);
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>('existing');
  const [profileId, setProfileId] = useState('');
  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileGender, setNewProfileGender] = useState<Gender>('MALE');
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
    requestItems.find((request) => request.id === selectedRequestId) ??
    requestItems[0] ??
    null;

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

  const eligibleProfiles =
    profilesQuery.data?.items.filter(
      (profile) =>
        profile.clanId === decisionRequest?.targetScope.clanId &&
        (!requestBranchId || profile.branchId === requestBranchId) &&
        profile.accountId === null &&
        profile.status === 'ALIVE',
    ) ?? [];

  const branchNameById = useMemo(
    () => new Map((branchesQuery.data?.items ?? []).map((b) => [b.id, b.name])),
    [branchesQuery.data],
  );

  const branchName =
    branchesQuery.data?.items.find((branch) => branch.id === selectedRequest?.targetScope.branchId)
      ?.name ?? null;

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
      setApprovalMode('existing');
      setProfileId('');
      setNewProfileName(selectedRequest.requester.displayName?.trim() ?? '');
      setNewProfileGender('MALE');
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
        ...(generation !== undefined ? { generation } : {}),
        ...(selectedRequest?.targetScope.branchId
          ? { branchId: selectedRequest.targetScope.branchId }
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
            <h1 className="page-title">Hộp duyệt gia nhập</h1>
          </div>
        </div>
        <div role="alert" className="alert alert-error">
          Chỉ Trưởng họ hoặc Trưởng chi mới có quyền xem và xử lý yêu cầu gia nhập.
        </div>
      </div>
    );
  }

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1 className="page-title">Hộp duyệt gia nhập</h1>
          <p className="page-subtitle">
            Xem chi tiết yêu cầu, liên kết hồ sơ phả hệ hoặc từ chối với lý do.
          </p>
        </div>
        <Button
          variant="secondary"
          onClick={() => void requestsQuery.refetch()}
          isLoading={requestsQuery.isFetching && !requestsQuery.isFetchingNextPage}
        >
          Làm mới
        </Button>
      </div>

      {invitationsEnabled && user && <SendInvitation key={user.id} userId={user.id} />}

      {requestsQuery.isError && (
        <div role="alert" className="alert alert-error">
          Không tải được hộp duyệt: {(requestsQuery.error as Error).message}
        </div>
      )}

      <section className="card filter-bar">
        <FormField label="Lọc trạng thái" htmlFor="join-request-status-filter">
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
      </section>

      <div className="card">
        <Table
          isLoading={requestsQuery.isLoading}
          data={requestItems}
          rowKey={(request) => request.id}
          emptyText="Chưa có yêu cầu gia nhập phù hợp."
          columns={[
            {
              key: 'requester',
              header: 'Người gửi',
              render: (request) => (
                <div>
                  <strong>{requesterLabel(request)}</strong>
                  <div className="tree-node-meta">
                    {request.requester.phone ?? request.requester.email ?? 'Tài khoản'}
                  </div>
                </div>
              ),
            },
            {
              key: 'reference',
              header: 'Mã tham chiếu',
              render: (request) => (
                <div>
                  <code>{request.referenceCode}</code>
                  <div className="tree-node-meta">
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
              render: (request) => (
                <span className={statusBadgeClass(request.status)}>
                  {statusLabel(request.status)}
                </span>
              ),
            },
            {
              key: 'details',
              header: 'Chi tiết',
              render: (request) => (
                <Button
                  size="sm"
                  variant={selectedRequest?.id === request.id ? 'secondary' : 'ghost'}
                  aria-pressed={selectedRequest?.id === request.id}
                  onClick={() => setSelectedRequestId(request.id)}
                >
                  Xem
                </Button>
              ),
            },
          ]}
        />
        {requestsQuery.hasNextPage && (
          <div style={{ display: 'flex', justifyContent: 'center', marginTop: '0.75rem' }}>
            <Button
              type="button"
              variant="secondary"
              isLoading={requestsQuery.isFetchingNextPage}
              onClick={() => void requestsQuery.fetchNextPage()}
            >
              Xem thêm
            </Button>
          </div>
        )}
      </div>

      {selectedRequest && (
        <section className="card stack-md" aria-labelledby="join-request-details-title">
          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <h2 id="join-request-details-title" className="card-title" style={{ marginBottom: 0 }}>
              Chi tiết yêu cầu
            </h2>
            <span className={statusBadgeClass(selectedRequest.status)}>
              {statusLabel(selectedRequest.status)}
            </span>
          </div>
          <dl className="join-request-details">
            <div>
              <dt>Tài khoản</dt>
              <dd>{requesterLabel(selectedRequest)}</dd>
            </div>
            <div>
              <dt>Liên hệ</dt>
              <dd>{selectedRequest.requester.phone ?? selectedRequest.requester.email ?? '—'}</dd>
            </div>
            <div>
              <dt>Hình thức</dt>
              <dd>
                {selectedRequest.kind === 'BY_CLAN_CODE'
                  ? 'Theo mã gia phả'
                  : 'Theo mã tài khoản người thân'}
              </dd>
            </div>
            <div>
              <dt>Mã tham chiếu</dt>
              <dd>
                <code>{selectedRequest.referenceCode}</code>
              </dd>
            </div>
            <div>
              <dt>Quan hệ khai báo</dt>
              <dd>{selectedRequest.declaredRelation || 'Không cung cấp'}</dd>
            </div>
            <div>
              <dt>Phạm vi</dt>
              <dd>{branchName ?? 'Toàn họ'}</dd>
            </div>
            <div>
              <dt>Thời gian gửi</dt>
              <dd>{new Date(selectedRequest.createdAt).toLocaleString('vi-VN')}</dd>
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
            <div className="row-wrap">
              <Button onClick={() => openDecision('approve')}>Chấp thuận</Button>
              <Button variant="danger" onClick={() => openDecision('reject')}>
                Từ chối
              </Button>
            </div>
          )}
        </section>
      )}

      <Modal
        isOpen={decisionMode !== null}
        onClose={() => setDecisionMode(null)}
        title={decisionMode === 'approve' ? 'Chấp thuận yêu cầu' : 'Từ chối yêu cầu'}
        footer={
          <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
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
            <FormField label="Cách liên kết hồ sơ" htmlFor="join-approval-mode">
              <select
                id="join-approval-mode"
                className="select-input"
                value={approvalMode}
                onChange={(event) => {
                  setApprovalMode(event.target.value as ApprovalMode);
                  setFormError('');
                }}
              >
                <option
                  value="existing"
                  disabled={profilesQuery.isSuccess && eligibleProfiles.length === 0}
                >
                  Chọn hồ sơ có sẵn
                </option>
                <option value="new">Tạo hồ sơ mới</option>
              </select>
            </FormField>

            {approvalMode === 'existing' ? (
              <div className="stack-sm">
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
                  <small style={{ color: 'var(--text-secondary)' }}>
                    Đang tải danh sách hồ sơ phù hợp...
                  </small>
                )}
                {profilesQuery.isError && (
                  <small role="alert" style={{ color: 'var(--danger)' }}>
                    Không tải được hồ sơ: {(profilesQuery.error as Error).message}
                  </small>
                )}
              </div>
            ) : (
              <div className="stack-sm">
                {profilesQuery.isSuccess && eligibleProfiles.length === 0 && (
                  <div className="alert alert-info">
                    Chưa có hồ sơ trống nào trong phạm vi này — bạn có thể tạo hồ sơ mới cho thành
                    viên.
                  </div>
                )}
                <FormField label="Họ và tên" htmlFor="join-new-profile-name" required>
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
                <div className="grid-2">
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
                  <FormField label="Đời / thế hệ (tùy chọn)" htmlFor="join-new-profile-generation">
                    <Input
                      id="join-new-profile-generation"
                      type="number"
                      min={1}
                      max={50}
                      value={newProfileGeneration}
                      onChange={(event) => setNewProfileGeneration(event.target.value)}
                    />
                  </FormField>
                </div>
                <p className="page-subtitle">
                  Hồ sơ mới sẽ được gán vào {branchName ?? 'phạm vi toàn họ'}.
                </p>
              </div>
            )}

            <FormField label="Ghi chú phê duyệt (tùy chọn)" htmlFor="join-approval-reason">
              <textarea
                id="join-approval-reason"
                className="textarea-input"
                rows={3}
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
              hint="Người gửi cần biết lý do yêu cầu không được chấp thuận."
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
