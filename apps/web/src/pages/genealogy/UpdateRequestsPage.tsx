import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  FileEdit,
  Flower2,
  MessageSquare,
  RefreshCw,
  Send,
  XCircle,
} from 'lucide-react';
import { FormEvent, useMemo, useState } from 'react';
import { Button, FormField, Input, Modal, Spinner, useToast } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { genealogyApi, type CalendarType, type MemberProfile } from '../../lib/genealogy-api';
import { getManagedBranchIds, isClanHead, useMe } from '../../lib/me';
import {
  updateRequestsApi,
  type ProfileRequestType,
  type ProfileUpdateRequestView,
  type UpdateRequestStatus,
} from '../../lib/update-requests-api';

const REQUEST_TYPE_LABELS: Record<ProfileRequestType, string> = {
  EDIT_PROFILE: 'Sửa thông tin hồ sơ',
  MARK_DECEASED: 'Ghi nhận qua đời',
  REMOVE_PROFILE: 'Đề nghị ẩn hồ sơ thành viên',
  ADD_CHILD: 'Thêm con vào cây',
  ADD_SPOUSE: 'Thêm vợ/chồng',
  ADD_RELATIVE: 'Thêm người thân',
};

const STATUS_BADGE: Record<UpdateRequestStatus, { label: string; className: string }> = {
  PENDING: { label: 'Chờ duyệt', className: 'badge-accent' },
  APPROVED: { label: 'Đã duyệt', className: 'badge-success' },
  REJECTED: { label: 'Từ chối', className: 'badge-danger' },
  CANCELLED: { label: 'Đã hủy', className: 'badge-muted' },
};

const DIFF_FIELD_LABELS: Record<string, string> = {
  fullName: 'Họ và tên',
  gender: 'Giới tính',
  birthDate: 'Ngày sinh',
  deathDate: 'Ngày mất',
  deathCalendar: 'Loại lịch ngày mất',
  burialPlace: 'Nơi an táng',
  bio: 'Tiểu sử',
  status: 'Tình trạng',
  generation: 'Đời / Thế hệ',
  branchId: 'Chi phái',
};

function formatApiError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 409) {
      return `Dữ liệu đã có thay đổi mới: ${err.message}. Vui lòng tải lại danh sách mới nhất.`;
    }
    return err.message;
  }
  return err instanceof Error && err.message ? err.message : 'Đã có lỗi xảy ra. Vui lòng thử lại.';
}

function formatDiffValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (key === 'gender') {
    if (value === 'MALE') return 'Nam';
    if (value === 'FEMALE') return 'Nữ';
    if (value === 'OTHER') return 'Khác';
  }
  if (key === 'deathCalendar') {
    if (value === 'LUNAR') return 'Âm lịch';
    if (value === 'SOLAR') return 'Dương lịch';
  }
  if (key === 'status') {
    if (value === 'ALIVE') return 'Còn sống';
    if (value === 'DECEASED') return 'Đã mất';
    if (value === 'REMOVED') return 'Khuyết danh';
  }
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function getDiffRows(
  req: ProfileUpdateRequestView,
  profileById: Map<string, MemberProfile>,
): { field: string; label: string; beforeVal: string; afterVal: string }[] {
  const { before, proposed, type } = req;

  if (type === 'REMOVE_PROFILE') {
    return [
      {
        field: 'status',
        label: 'Tình trạng hồ sơ',
        beforeVal: formatDiffValue('status', before?.status ?? 'ALIVE'),
        afterVal: 'Khuyết danh (ẩn thông tin, giữ liên kết cây)',
      },
    ];
  }

  if (type === 'ADD_RELATIVE' && proposed.operation === 'CREATE_PROFILE') {
    const profileObj =
      proposed.profile && typeof proposed.profile === 'object' && !Array.isArray(proposed.profile)
        ? (proposed.profile as Record<string, unknown>)
        : proposed;
    return Object.keys(profileObj)
      .filter((k) => k !== 'operation' && profileObj[k] !== undefined && profileObj[k] !== null && profileObj[k] !== '')
      .map((key) => ({
        field: key,
        label: DIFF_FIELD_LABELS[key] ?? key,
        beforeVal: '— (Tạo mới)',
        afterVal: formatDiffValue(key, profileObj[key]),
      }));
  }

  if (type === 'ADD_RELATIVE' && proposed.operation === 'CREATE_RELATIONSHIP') {
    const rel =
      proposed.relationship &&
      typeof proposed.relationship === 'object' &&
      !Array.isArray(proposed.relationship)
        ? (proposed.relationship as Record<string, unknown>)
        : proposed;
    const fromId = typeof rel.fromId === 'string' ? rel.fromId : '';
    const toId = typeof rel.toId === 'string' ? rel.toId : '';
    const rows = [
      {
        field: 'relType',
        label: 'Loại quan hệ',
        beforeVal: '—',
        afterVal: rel.type === 'PARENT_CHILD' ? 'Cha/Mẹ → Con' : 'Vợ ↔ Chồng',
      },
      {
        field: 'fromId',
        label: rel.type === 'PARENT_CHILD' ? 'Cha / Mẹ' : 'Người thứ nhất',
        beforeVal: '—',
        afterVal: profileById.get(fromId)?.fullName ?? fromId,
      },
      {
        field: 'toId',
        label: rel.type === 'PARENT_CHILD' ? 'Con' : 'Người thứ hai',
        beforeVal: '—',
        afterVal: profileById.get(toId)?.fullName ?? toId,
      },
    ];
    if (typeof rel.startDate === 'string' && rel.startDate) {
      rows.push({
        field: 'startDate',
        label: 'Ngày bắt đầu',
        beforeVal: '—',
        afterVal: rel.startDate,
      });
    }
    return rows;
  }

  const keys = Object.keys(proposed).filter((k) => k !== 'expectedUpdatedAt');
  return keys.map((key) => ({
    field: key,
    label: DIFF_FIELD_LABELS[key] ?? key,
    beforeVal: formatDiffValue(key, before?.[key]),
    afterVal: formatDiffValue(key, proposed[key]),
  }));
}

export function UpdateRequestsPage() {
  const { user } = useMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const clanHead = isClanHead(user);
  const canApprove = clanHead || getManagedBranchIds(user).length > 0;

  const [activeTab, setActiveTab] = useState<'mine' | 'inbox'>(canApprove ? 'inbox' : 'mine');
  const [statusFilter, setStatusFilter] = useState<UpdateRequestStatus | ''>('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Edit profile proposal modal state
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editProfileId, setEditProfileId] = useState('');
  const [editFullName, setEditFullName] = useState('');
  const [editBirthDate, setEditBirthDate] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editReason, setEditReason] = useState('');
  const [editError, setEditError] = useState('');

  // Death record proposal modal state (UC-14)
  const [deathModalOpen, setDeathModalOpen] = useState(false);
  const [deathProfileId, setDeathProfileId] = useState('');
  const [deathDate, setDeathDate] = useState('');
  const [deathCalendar, setDeathCalendar] = useState<CalendarType>('LUNAR');
  const [burialPlace, setBurialPlace] = useState('');
  const [deathReason, setDeathReason] = useState('');
  const [deathError, setDeathError] = useState('');

  // Review action state
  const [approveNote, setApproveNote] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState('');
  const [escalateReason, setEscalateReason] = useState('');
  const [escalateError, setEscalateError] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [messageText, setMessageText] = useState('');
  const [requestMoreInfo, setRequestMoreInfo] = useState(false);

  const profilesQuery = useQuery({
    queryKey: ['profiles', 'all'],
    queryFn: () => genealogyApi.listProfiles({ limit: 100 }),
  });

  const requestsQuery = useQuery({
    queryKey: ['profile-update-requests', activeTab, statusFilter],
    queryFn: () =>
      updateRequestsApi.listRequests({
        scope: activeTab,
        status: statusFilter || undefined,
        limit: 30,
      }),
  });

  const detailQuery = useQuery({
    queryKey: ['profile-update-request', selectedId],
    queryFn: () => updateRequestsApi.getRequest(selectedId!),
    enabled: Boolean(selectedId),
  });

  const allProfiles = profilesQuery.data?.items ?? [];
  const profileById = useMemo(
    () => new Map<string, MemberProfile>(allProfiles.map((p) => [p.id, p])),
    [allProfiles],
  );
  const aliveProfiles = useMemo(
    () => allProfiles.filter((p) => p.status === 'ALIVE'),
    [allProfiles],
  );

  function invalidateAll() {
    void queryClient.invalidateQueries({ queryKey: ['profile-update-requests'] });
    if (selectedId) {
      void queryClient.invalidateQueries({ queryKey: ['profile-update-request', selectedId] });
    }
    void queryClient.invalidateQueries({ queryKey: ['profiles'] });
    void queryClient.invalidateQueries({ queryKey: ['family-tree'] });
  }

  const submitEditMutation = useMutation({
    mutationFn: () => {
      const target = profileById.get(editProfileId);
      if (!target) throw new Error('Vui lòng chọn hồ sơ cần đề nghị cập nhật.');
      const proposed: Record<string, unknown> = {
        expectedUpdatedAt: target.updatedAt,
      };
      if (editFullName.trim() && editFullName.trim() !== target.fullName) {
        proposed.fullName = editFullName.trim();
      }
      const oldBirth = target.birthDate ? target.birthDate.slice(0, 10) : '';
      if (editBirthDate && editBirthDate !== oldBirth) {
        proposed.birthDate = editBirthDate;
      }
      if (editBio.trim() !== (target.bio ?? '')) {
        proposed.bio = editBio.trim() || null;
      }
      if (Object.keys(proposed).length <= 1) {
        throw new Error('Vui lòng thay đổi ít nhất một thông tin trước khi gửi đề nghị.');
      }
      return updateRequestsApi.createRequest({
        type: 'EDIT_PROFILE',
        subjectId: target.id,
        proposed,
        reason: editReason.trim(),
      });
    },
    onSuccess: () => {
      toast.show('success', 'Đã gửi đề nghị cập nhật phả hệ (chờ phê duyệt, cây chưa thay đổi).');
      setEditModalOpen(false);
      setEditReason('');
      setEditError('');
      setActiveTab('mine');
      invalidateAll();
    },
    onError: (err) => setEditError(formatApiError(err)),
  });

  const submitDeathMutation = useMutation({
    mutationFn: () => {
      const target = profileById.get(deathProfileId);
      if (!target) throw new Error('Vui lòng chọn thành viên cần ghi nhận qua đời.');
      return updateRequestsApi.createDeathRecordRequest({
        profileId: target.id,
        deathDate,
        deathCalendar,
        burialPlace: burialPlace.trim() || null,
        expectedUpdatedAt: target.updatedAt,
        reason: deathReason.trim(),
      });
    },
    onSuccess: () => {
      toast.show(
        'success',
        'Đã gửi đề nghị ghi nhận qua đời. Hồ sơ và tài khoản sẽ chỉ cập nhật sau khi được duyệt.',
      );
      setDeathModalOpen(false);
      setDeathDate('');
      setBurialPlace('');
      setDeathReason('');
      setDeathError('');
      setActiveTab('mine');
      invalidateAll();
    },
    onError: (err) => setDeathError(formatApiError(err)),
  });

  const approveMutation = useMutation({
    mutationFn: (id: string) => updateRequestsApi.approveRequest(id, approveNote),
    onSuccess: () => {
      toast.show('success', 'Đã phê duyệt và áp dụng thay đổi vào cây gia phả.');
      setApproveNote('');
      setReviewError('');
      invalidateAll();
    },
    onError: (err) => {
      const msg = formatApiError(err);
      setReviewError(msg);
      toast.show('error', msg);
    },
  });

  const rejectMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      updateRequestsApi.rejectRequest(id, reason),
    onSuccess: () => {
      toast.show('info', 'Đã từ chối đề nghị; dữ liệu cây gia phả giữ nguyên.');
      setRejectReason('');
      setRejectError('');
      setReviewError('');
      invalidateAll();
    },
    onError: (err) => {
      const msg = formatApiError(err);
      setReviewError(msg);
      toast.show('error', msg);
    },
  });

  const escalateMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      updateRequestsApi.escalateRequest(id, reason),
    onSuccess: () => {
      toast.show('info', 'Đã chuyển cấp đề nghị lên Trưởng họ xem xét.');
      setEscalateReason('');
      setEscalateError('');
      setReviewError('');
      invalidateAll();
    },
    onError: (err) => {
      const msg = formatApiError(err);
      setReviewError(msg);
      toast.show('error', msg);
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => updateRequestsApi.cancelRequest(id),
    onSuccess: () => {
      toast.show('info', 'Đã hủy yêu cầu đang chờ duyệt.');
      setReviewError('');
      invalidateAll();
    },
    onError: (err) => {
      const msg = formatApiError(err);
      setReviewError(msg);
      toast.show('error', msg);
    },
  });

  const messageMutation = useMutation({
    mutationFn: ({ id, content, askMore }: { id: string; content: string; askMore: boolean }) =>
      updateRequestsApi.addMessage(id, content, askMore),
    onSuccess: () => {
      setMessageText('');
      setRequestMoreInfo(false);
      invalidateAll();
    },
    onError: (err) => toast.show('error', formatApiError(err)),
  });

  function onSelectEditProfile(id: string) {
    setEditProfileId(id);
    const p = profileById.get(id);
    if (p) {
      setEditFullName(p.fullName);
      setEditBirthDate(p.birthDate ? p.birthDate.slice(0, 10) : '');
      setEditBio(p.bio ?? '');
    }
    setEditError('');
  }

  function onSubmitEdit(e: FormEvent) {
    e.preventDefault();
    setEditError('');
    if (!editProfileId) {
      setEditError('Vui lòng chọn hồ sơ thành viên.');
      return;
    }
    if (!editReason.trim()) {
      setEditError('Vui lòng nhập lý do hoặc minh chứng đề nghị cập nhật.');
      return;
    }
    submitEditMutation.mutate();
  }

  function onSubmitDeath(e: FormEvent) {
    e.preventDefault();
    setDeathError('');
    if (!deathProfileId) {
      setDeathError('Vui lòng chọn hồ sơ thành viên.');
      return;
    }
    if (!deathDate) {
      setDeathError('Vui lòng chọn ngày mất.');
      return;
    }
    if (!deathReason.trim()) {
      setDeathError('Vui lòng nhập lý do / căn cứ ghi nhận qua đời.');
      return;
    }
    submitDeathMutation.mutate();
  }

  const activeRequest: ProfileUpdateRequestView | null = detailQuery.data ?? null;
  const isSelfRequest = Boolean(activeRequest && user && activeRequest.requesterId === user.id);
  const canEscalate = Boolean(
    activeRequest &&
      activeRequest.status === 'PENDING' &&
      !clanHead &&
      canApprove &&
      activeTab === 'inbox' &&
      !isSelfRequest &&
      activeRequest.branchId,
  );

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1 className="page-title">Đề nghị cập nhật phả hệ &amp; Ghi nhận qua đời</h1>
          <p className="page-subtitle">
            Mọi thay đổi phả hệ đều đi qua quy trình phê duyệt. Cây gia phả không thay đổi khi yêu
            cầu đang chờ duyệt.
          </p>
        </div>

        <div className="row-wrap">
          <Button
            onClick={() => {
              setEditError('');
              setEditModalOpen(true);
            }}
          >
            <FileEdit size={16} aria-hidden="true" />
            Đề nghị sửa hồ sơ
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setDeathError('');
              setDeathModalOpen(true);
            }}
          >
            <Flower2 size={16} aria-hidden="true" />
            Ghi nhận qua đời
          </Button>
        </div>
      </div>

      {/* Scope tabs & status filter */}
      <div className="card row-wrap" style={{ justifyContent: 'space-between', padding: 14 }}>
        <div className="feed-filter-tabs" role="tablist" aria-label="Phạm vi yêu cầu phả hệ">
          {canApprove && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'inbox'}
              className={`feed-filter-pill${activeTab === 'inbox' ? ' active' : ''}`}
              onClick={() => {
                setActiveTab('inbox');
                setSelectedId(null);
              }}
            >
              Hộp duyệt phả hệ
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'mine'}
            className={`feed-filter-pill${activeTab === 'mine' ? ' active' : ''}`}
            onClick={() => {
              setActiveTab('mine');
              setSelectedId(null);
            }}
          >
            Đề nghị của tôi
          </button>
        </div>

        <select
          aria-label="Lọc trạng thái đề nghị"
          className="select-input"
          style={{ width: 'auto', minWidth: 170 }}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as UpdateRequestStatus | '')}
        >
          <option value="">Tất cả trạng thái</option>
          <option value="PENDING">Chờ duyệt</option>
          <option value="APPROVED">Đã duyệt</option>
          <option value="REJECTED">Từ chối</option>
          <option value="CANCELLED">Đã hủy</option>
        </select>
      </div>

      {/* List + Detail Split */}
      <div className="grid-2" style={{ alignItems: 'start' }}>
        <section className="stack-sm" aria-label="Danh sách đề nghị">
          {requestsQuery.isLoading ? (
            <Spinner />
          ) : requestsQuery.isError ? (
            <div role="alert" className="alert alert-error">
              {formatApiError(requestsQuery.error)}
            </div>
          ) : (requestsQuery.data?.items.length ?? 0) === 0 ? (
            <div className="card" style={{ color: 'var(--text-secondary)', textAlign: 'center' }}>
              Chưa có đề nghị cập nhật nào trong mục này.
            </div>
          ) : (
            requestsQuery.data!.items.map((req) => {
              const subject = req.subjectId ? profileById.get(req.subjectId) : null;
              const badge = STATUS_BADGE[req.status];
              const isSelected = selectedId === req.id;
              return (
                <button
                  key={req.id}
                  type="button"
                  className="card stack-sm"
                  style={{
                    textAlign: 'left',
                    cursor: 'pointer',
                    borderColor: isSelected ? 'var(--brand-primary)' : undefined,
                    boxShadow: isSelected ? '0 0 0 2px var(--brand-primary-ring)' : undefined,
                  }}
                  onClick={() => {
                    setSelectedId(req.id);
                    setRejectError('');
                    setRejectReason('');
                    setEscalateError('');
                    setEscalateReason('');
                    setReviewError('');
                    setApproveNote('');
                  }}
                >
                  <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                    <strong>{REQUEST_TYPE_LABELS[req.type]}</strong>
                    <span className={`badge ${badge.className}`}>{badge.label}</span>
                  </div>
                  <div style={{ fontSize: '0.9rem', color: 'var(--text-primary)' }}>
                    Hồ sơ: <strong>{subject?.fullName ?? req.subjectId ?? 'Hồ sơ mới'}</strong>
                  </div>
                  {req.reason && (
                    <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                      Lý do: {req.reason}
                    </p>
                  )}
                  <small style={{ color: 'var(--text-muted)' }}>
                    Gửi lúc {new Date(req.createdAt).toLocaleString('vi-VN')}
                  </small>
                </button>
              );
            })
          )}
        </section>

        {/* Detail & Before/After Comparison Panel */}
        <section className="card stack-md" aria-label="Chi tiết và phê duyệt đề nghị">
          {!selectedId ? (
            <p style={{ color: 'var(--text-secondary)', textAlign: 'center', padding: '24px 0' }}>
              Chọn một đề nghị bên trái để xem đối chiếu trước/sau và xử lý.
            </p>
          ) : detailQuery.isLoading ? (
            <Spinner />
          ) : detailQuery.isError ? (
            <div role="alert" className="alert alert-error">
              {formatApiError(detailQuery.error)}
            </div>
          ) : activeRequest ? (
            <>
              <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                <div>
                  <h2 className="card-title" style={{ marginBottom: 2 }}>
                    {REQUEST_TYPE_LABELS[activeRequest.type]}
                  </h2>
                  <small style={{ color: 'var(--text-secondary)' }}>
                    Đối tượng:{' '}
                    <strong>
                      {(activeRequest.subjectId &&
                        profileById.get(activeRequest.subjectId)?.fullName) ||
                        activeRequest.subjectId ||
                        'Hồ sơ mới'}
                    </strong>
                  </small>
                </div>
                <span className={`badge ${STATUS_BADGE[activeRequest.status].className}`}>
                  {STATUS_BADGE[activeRequest.status].label}
                </span>
              </div>

              {activeRequest.reason && (
                <div className="alert alert-info">
                  <strong>Lý do / minh chứng:</strong> {activeRequest.reason}
                </div>
              )}

              {/* Before / After Diff Table */}
              <div className="stack-sm">
                <h3 style={{ fontSize: '0.92rem', fontWeight: 700 }}>Đối chiếu Trước / Sau</h3>
                <div className="ui-table-wrap">
                  <table className="ui-table" style={{ minWidth: 320 }}>
                    <thead>
                      <tr>
                        <th>Trường thông tin</th>
                        <th>Hiện tại (Trước)</th>
                        <th>Đề nghị (Sau)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {getDiffRows(activeRequest, profileById).map((row) => (
                        <tr key={row.field}>
                          <td>
                            <strong>{row.label}</strong>
                          </td>
                          <td style={{ color: 'var(--text-secondary)' }}>{row.beforeVal}</td>
                          <td style={{ color: 'var(--brand-primary)', fontWeight: 600 }}>
                            {row.afterVal}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {activeRequest.decision && (
                <div
                  className={`alert ${activeRequest.decision.approved ? 'alert-success' : 'alert-error'}`}
                >
                  <strong>
                    {activeRequest.decision.approved ? 'Đã phê duyệt' : 'Đã từ chối'}
                  </strong>
                  {activeRequest.decision.reason ? ` · ${activeRequest.decision.reason}` : ''}
                </div>
              )}

              {/* Actions when PENDING */}
              {activeRequest.status === 'PENDING' && (
                <div className="stack-md" style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
                  {reviewError && (
                    <div role="alert" className="alert alert-error stack-sm">
                      <span>{reviewError}</span>
                      <div>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setReviewError('');
                            invalidateAll();
                          }}
                        >
                          <RefreshCw size={14} aria-hidden="true" />
                          Tải lại đề nghị
                        </Button>
                      </div>
                    </div>
                  )}

                  {canApprove && activeTab === 'inbox' && (
                    isSelfRequest ? (
                      <div role="status" className="alert alert-info row-wrap">
                        <AlertTriangle size={16} aria-hidden="true" />
                        <span>
                          Bạn là người tạo đề nghị này nên không thể tự phê duyệt hoặc từ chối.
                        </span>
                      </div>
                    ) : (
                      <div className="stack-sm">
                        <FormField label="Ghi chú duyệt (tùy chọn)" htmlFor="approve-note">
                          <Input
                            id="approve-note"
                            placeholder="Đã đối chiếu gia phả..."
                            value={approveNote}
                            onChange={(e) => setApproveNote(e.target.value)}
                          />
                        </FormField>
                        <Button
                          onClick={() => approveMutation.mutate(activeRequest.id)}
                          isLoading={approveMutation.isPending}
                        >
                          <CheckCircle2 size={16} aria-hidden="true" />
                          Phê duyệt &amp; Áp dụng vào cây
                        </Button>

                        <FormField
                          label="Lý do từ chối"
                          htmlFor="reject-reason"
                          required
                          error={rejectError}
                        >
                          <Input
                            id="reject-reason"
                            placeholder="Nhập lý do từ chối bắt buộc..."
                            value={rejectReason}
                            hasError={Boolean(rejectError)}
                            onChange={(e) => {
                              setRejectReason(e.target.value);
                              if (rejectError) setRejectError('');
                            }}
                          />
                        </FormField>
                        <Button
                          variant="danger"
                          isLoading={rejectMutation.isPending}
                          onClick={() => {
                            if (!rejectReason.trim()) {
                              setRejectError('Vui lòng nhập lý do từ chối trước khi xác nhận.');
                              return;
                            }
                            rejectMutation.mutate({
                              id: activeRequest.id,
                              reason: rejectReason.trim(),
                            });
                          }}
                        >
                          <XCircle size={16} aria-hidden="true" />
                          Từ chối đề nghị
                        </Button>

                        {canEscalate && (
                          <div
                            className="stack-sm"
                            style={{ borderTop: '1px dashed var(--border)', paddingTop: 10 }}
                          >
                            <FormField
                              label="Chuyển cấp lên Trưởng họ (tùy chọn)"
                              htmlFor="escalate-reason"
                              error={escalateError}
                            >
                              <Input
                                id="escalate-reason"
                                placeholder="Lý do chuyển cấp lên Trưởng họ..."
                                value={escalateReason}
                                hasError={Boolean(escalateError)}
                                onChange={(e) => {
                                  setEscalateReason(e.target.value);
                                  if (escalateError) setEscalateError('');
                                }}
                              />
                            </FormField>
                            <Button
                              variant="secondary"
                              size="sm"
                              isLoading={escalateMutation.isPending}
                              onClick={() => {
                                if (!escalateReason.trim()) {
                                  setEscalateError('Vui lòng nhập lý do chuyển cấp lên Trưởng họ.');
                                  return;
                                }
                                escalateMutation.mutate({
                                  id: activeRequest.id,
                                  reason: escalateReason.trim(),
                                });
                              }}
                            >
                              <ArrowUpRight size={15} aria-hidden="true" />
                              Chuyển cấp lên Trưởng họ
                            </Button>
                          </div>
                        )}
                      </div>
                    )
                  )}

                  {isSelfRequest && (
                    <Button
                      variant="ghost"
                      isLoading={cancelMutation.isPending}
                      onClick={() => cancelMutation.mutate(activeRequest.id)}
                    >
                      Hủy đề nghị của tôi
                    </Button>
                  )}

                  {/* Request Messages */}
                  <div className="stack-sm">
                    <div className="row-wrap" style={{ gap: 6 }}>
                      <MessageSquare size={15} aria-hidden="true" />
                      <strong style={{ fontSize: '0.9rem' }}>Trao đổi / Bổ sung minh chứng</strong>
                    </div>
                    {(activeRequest.messages ?? []).map((m) => (
                      <div key={m.id} className="feed-comment-bubble">
                        <div>{m.content}</div>
                        <small style={{ color: 'var(--text-muted)' }}>
                          {m.author?.accountCode ? `${m.author.accountCode} · ` : ''}
                          {new Date(m.createdAt).toLocaleString('vi-VN')}
                        </small>
                      </div>
                    ))}
                    <form
                      className="stack-sm"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!messageText.trim()) return;
                        messageMutation.mutate({
                          id: activeRequest.id,
                          content: messageText.trim(),
                          askMore: requestMoreInfo,
                        });
                      }}
                    >
                      <div className="feed-comment-form">
                        <Input
                          placeholder="Gửi trao đổi hoặc bổ sung minh chứng..."
                          value={messageText}
                          onChange={(e) => setMessageText(e.target.value)}
                        />
                        <Button
                          type="submit"
                          size="sm"
                          isLoading={messageMutation.isPending}
                          disabled={!messageText.trim()}
                        >
                          <Send size={14} aria-hidden="true" />
                          Gửi
                        </Button>
                      </div>
                      {canApprove && !isSelfRequest && (
                        <label
                          className="row-wrap"
                          style={{ gap: 6, fontSize: '0.84rem', color: 'var(--text-secondary)' }}
                        >
                          <input
                            type="checkbox"
                            checked={requestMoreInfo}
                            onChange={(e) => setRequestMoreInfo(e.target.checked)}
                          />
                          Đánh dấu là yêu cầu người gửi bổ sung minh chứng
                        </label>
                      )}
                    </form>
                  </div>
                </div>
              )}
            </>
          ) : null}
        </section>
      </div>

      {/* Modal 1: Đề nghị sửa hồ sơ (UC-10, UC-12) */}
      <Modal
        isOpen={editModalOpen}
        onClose={() => setEditModalOpen(false)}
        title="Gửi đề nghị cập nhật hồ sơ"
      >
        <form onSubmit={onSubmitEdit} className="stack-md" noValidate>
          <FormField label="Chọn hồ sơ thành viên" htmlFor="edit-req-profile" required>
            <select
              id="edit-req-profile"
              className="select-input"
              value={editProfileId}
              onChange={(e) => onSelectEditProfile(e.target.value)}
            >
              <option value="">-- Chọn hồ sơ --</option>
              {allProfiles
                .filter((p) => p.status !== 'REMOVED')
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.fullName} (Đời {p.generation ?? '?'})
                  </option>
                ))}
            </select>
          </FormField>

          <FormField label="Họ và tên đề nghị" htmlFor="edit-req-fullname">
            <Input
              id="edit-req-fullname"
              value={editFullName}
              onChange={(e) => setEditFullName(e.target.value)}
            />
          </FormField>

          <FormField label="Ngày sinh đề nghị" htmlFor="edit-req-birth">
            <Input
              id="edit-req-birth"
              type="date"
              value={editBirthDate}
              onChange={(e) => setEditBirthDate(e.target.value)}
            />
          </FormField>

          <FormField label="Tiểu sử / ghi chú" htmlFor="edit-req-bio">
            <textarea
              id="edit-req-bio"
              className="textarea-input"
              value={editBio}
              onChange={(e) => setEditBio(e.target.value)}
            />
          </FormField>

          <FormField
            label="Lý do & minh chứng đối chiếu"
            htmlFor="edit-req-reason"
            required
            hint="Ví dụ: Đối chiếu theo gia phả giấy Chi Trưởng hoặc giấy khai sinh"
          >
            <textarea
              id="edit-req-reason"
              className="textarea-input"
              value={editReason}
              onChange={(e) => setEditReason(e.target.value)}
            />
          </FormField>

          {editError && (
            <div role="alert" className="alert alert-error">
              {editError}
            </div>
          )}

          <div className="form-actions">
            <Button type="button" variant="ghost" onClick={() => setEditModalOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" isLoading={submitEditMutation.isPending}>
              Gửi đề nghị duyệt
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal 2: Ghi nhận qua đời (UC-14) */}
      <Modal
        isOpen={deathModalOpen}
        onClose={() => setDeathModalOpen(false)}
        title="Gửi đề nghị ghi nhận qua đời"
      >
        <form onSubmit={onSubmitDeath} className="stack-md" noValidate>
          <div className="alert alert-info">
            Đề nghị sẽ đi qua quy trình phê duyệt. Tài khoản và hồ sơ trên cây{' '}
            <strong>chưa thay đổi</strong> cho đến khi được duyệt.
          </div>

          <FormField label="Thành viên cần ghi nhận" htmlFor="death-req-profile" required>
            <select
              id="death-req-profile"
              className="select-input"
              value={deathProfileId}
              onChange={(e) => setDeathProfileId(e.target.value)}
            >
              <option value="">-- Chọn thành viên còn sống --</option>
              {aliveProfiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.fullName} (Đời {p.generation ?? '?'})
                </option>
              ))}
            </select>
          </FormField>

          <div className="grid-2">
            <FormField label="Ngày mất" htmlFor="death-req-date" required>
              <Input
                id="death-req-date"
                type="date"
                max={new Date().toISOString().slice(0, 10)}
                value={deathDate}
                onChange={(e) => setDeathDate(e.target.value)}
              />
            </FormField>

            <FormField label="Loại lịch" htmlFor="death-req-calendar">
              <select
                id="death-req-calendar"
                className="select-input"
                value={deathCalendar}
                onChange={(e) => setDeathCalendar(e.target.value as CalendarType)}
              >
                <option value="LUNAR">Âm lịch</option>
                <option value="SOLAR">Dương lịch</option>
              </select>
            </FormField>
          </div>

          <FormField label="Nơi an táng (tùy chọn)" htmlFor="death-req-burial">
            <Input
              id="death-req-burial"
              placeholder="Ví dụ: Nghĩa trang gia tộc..."
              value={burialPlace}
              onChange={(e) => setBurialPlace(e.target.value)}
            />
          </FormField>

          <FormField label="Lý do / căn cứ xác nhận" htmlFor="death-req-reason" required>
            <textarea
              id="death-req-reason"
              className="textarea-input"
              placeholder="Gia đình báo tin buồn và cung cấp thông tin đối chiếu..."
              value={deathReason}
              onChange={(e) => setDeathReason(e.target.value)}
            />
          </FormField>

          {deathError && (
            <div role="alert" className="alert alert-error">
              {deathError}
            </div>
          )}

          <div className="form-actions">
            <Button type="button" variant="ghost" onClick={() => setDeathModalOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" isLoading={submitDeathMutation.isPending}>
              Gửi đề nghị ghi nhận
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
