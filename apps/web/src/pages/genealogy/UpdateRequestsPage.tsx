import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  FileEdit,
  Flower2,
  Inbox,
  MessageSquare,
  RefreshCw,
  Send,
  XCircle,
} from 'lucide-react';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ProfilePicker } from '../../components/genealogy/ProfilePicker';
import {
  Avatar,
  Button,
  FormField,
  Input,
  Modal,
  Spinner,
  StatusBadge,
  Tabs,
  tabPanelProps,
  useToast,
} from '../../components/ui';
import { ApiError } from '../../lib/api';
import { getTodayVietnamDateKey } from '../../lib/date';
import {
  fetchAllBranches,
  genealogyApi,
  type CalendarType,
  type MemberProfile,
} from '../../lib/genealogy-api';
import { getManagedBranchIds, isClanHead, useMe } from '../../lib/me';
import { mediaApi } from '../../lib/media-api';
import {
  updateRequestsApi,
  type ProfileRequestType,
  type ProfileUpdateRequestView,
  type UpdateRequestStatus,
} from '../../lib/update-requests-api';

type PageTab = 'mine' | 'inbox';
type ReviewActionMode = 'approve' | 'reject' | 'escalate' | null;

const REQUEST_TYPE_LABELS: Record<ProfileRequestType, string> = {
  EDIT_PROFILE: 'Sửa thông tin hồ sơ',
  MARK_DECEASED: 'Ghi nhận qua đời',
  REMOVE_PROFILE: 'Đề nghị ẩn hồ sơ thành viên',
  ADD_CHILD: 'Thêm con vào cây',
  ADD_SPOUSE: 'Thêm vợ/chồng',
  ADD_RELATIVE: 'Thêm hồ sơ / quan hệ phả hệ',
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
  portraitMediaId: 'Ảnh chân dung',
};

const PREVIEWABLE_MEDIA_ID_RE =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|mock-media-[\w-]+)$/i;

function PortraitDiffPreview({ mediaId }: { mediaId: string | null }) {
  const validId = mediaId && PREVIEWABLE_MEDIA_ID_RE.test(mediaId) ? mediaId : null;
  const urlQuery = useQuery({
    queryKey: ['media-thumb', validId],
    queryFn: () => mediaApi.getDownloadUrl(validId!, 'thumb'),
    enabled: Boolean(validId),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });

  if (!mediaId) return <span className="muted-text">Chưa có ảnh</span>;
  if (!validId) return <span className="muted-text">Ảnh đã tải lên</span>;
  if (urlQuery.isLoading) return <span className="muted-text">Đang tải ảnh…</span>;
  if (urlQuery.isError || !urlQuery.data?.url) {
    return <span className="muted-text">Ảnh đã tải lên</span>;
  }
  return <Avatar src={urlQuery.data.url} name="Ảnh chân dung" size="lg" />;
}

function formatApiError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 409) {
      return `Dữ liệu đã có thay đổi mới: ${err.message}. Vui lòng tải lại danh sách mới nhất.`;
    }
    return err.message;
  }
  return err instanceof Error && err.message ? err.message : 'Đã có lỗi xảy ra. Vui lòng thử lại.';
}

function formatDiffValue(
  key: string,
  value: unknown,
  branchNameById: Map<string, string>,
): string {
  if (value === null || value === undefined || value === '') return '—';
  if (key === 'branchId' && typeof value === 'string') {
    return branchNameById.get(value) ?? value;
  }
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
  branchNameById: Map<string, string>,
): { field: string; label: string; beforeVal: string; afterVal: string; changed: boolean }[] {
  const { before, proposed, type } = req;

  if (type === 'REMOVE_PROFILE') {
    return [
      {
        field: 'status',
        label: 'Tình trạng hồ sơ',
        beforeVal: formatDiffValue('status', before?.status ?? 'ALIVE', branchNameById),
        afterVal: 'Khuyết danh (ẩn thông tin, giữ liên kết cây)',
        changed: true,
      },
    ];
  }

  if (type === 'ADD_RELATIVE' && proposed.operation === 'CREATE_PROFILE') {
    const profileObj =
      proposed.profile && typeof proposed.profile === 'object' && !Array.isArray(proposed.profile)
        ? (proposed.profile as Record<string, unknown>)
        : proposed;
    return Object.keys(profileObj)
      .filter(
        (k) =>
          k !== 'operation' &&
          profileObj[k] !== undefined &&
          profileObj[k] !== null &&
          profileObj[k] !== '',
      )
      .map((key) => ({
        field: key,
        label: DIFF_FIELD_LABELS[key] ?? key,
        beforeVal: '— (Tạo mới)',
        afterVal: formatDiffValue(key, profileObj[key], branchNameById),
        changed: true,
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
        changed: true,
      },
      {
        field: 'fromId',
        label: rel.type === 'PARENT_CHILD' ? 'Cha / Mẹ' : 'Người thứ nhất',
        beforeVal: '—',
        afterVal: profileById.get(fromId)?.fullName ?? fromId,
        changed: true,
      },
      {
        field: 'toId',
        label: rel.type === 'PARENT_CHILD' ? 'Con' : 'Người thứ hai',
        beforeVal: '—',
        afterVal: profileById.get(toId)?.fullName ?? toId,
        changed: true,
      },
    ];
    if (typeof rel.startDate === 'string' && rel.startDate) {
      rows.push({
        field: 'startDate',
        label: 'Ngày bắt đầu',
        beforeVal: '—',
        afterVal: rel.startDate,
        changed: true,
      });
    }
    return rows;
  }

  const keys = Object.keys(proposed).filter((k) => k !== 'expectedUpdatedAt');
  return keys.map((key) => {
    const beforeVal = formatDiffValue(key, before?.[key], branchNameById);
    const afterVal = formatDiffValue(key, proposed[key], branchNameById);
    return {
      field: key,
      label: DIFF_FIELD_LABELS[key] ?? key,
      beforeVal,
      afterVal,
      changed: beforeVal !== afterVal,
    };
  });
}

export function UpdateRequestsPage() {
  const { user } = useMe();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();
  const queryClient = useQueryClient();
  const clanHead = isClanHead(user);
  const canApprove = clanHead || getManagedBranchIds(user).length > 0;
  const tabParam = searchParams.get('tab');

  const [activeTab, setActiveTab] = useState<PageTab>(() => {
    if (tabParam === 'mine') return 'mine';
    if (tabParam === 'inbox' && canApprove) return 'inbox';
    return canApprove ? 'inbox' : 'mine';
  });

  useEffect(() => {
    if (tabParam === 'mine') {
      setActiveTab('mine');
    } else if (tabParam === 'inbox' && canApprove) {
      setActiveTab('inbox');
    }
  }, [tabParam, canApprove]);

  function handleTabChange(next: PageTab) {
    setActiveTab(next);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', next);
    setSearchParams(nextParams, { replace: true });
  }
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
  const editReasonRef = useRef<HTMLTextAreaElement>(null);

  // Death record proposal modal state (UC-14)
  const [deathModalOpen, setDeathModalOpen] = useState(false);
  const [deathProfileId, setDeathProfileId] = useState('');
  const [deathDate, setDeathDate] = useState('');
  const [deathCalendar, setDeathCalendar] = useState<CalendarType>('LUNAR');
  const [burialPlace, setBurialPlace] = useState('');
  const [deathReason, setDeathReason] = useState('');
  const [deathError, setDeathError] = useState('');
  const deathDateRef = useRef<HTMLInputElement>(null);
  const deathReasonRef = useRef<HTMLTextAreaElement>(null);

  // Review action state (progressive disclosure)
  const [reviewMode, setReviewMode] = useState<ReviewActionMode>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [approveNote, setApproveNote] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState('');
  const [escalateReason, setEscalateReason] = useState('');
  const [escalateError, setEscalateError] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [messageText, setMessageText] = useState('');
  const [requestMoreInfo, setRequestMoreInfo] = useState(false);

  const rejectReasonRef = useRef<HTMLInputElement>(null);
  const escalateReasonRef = useRef<HTMLInputElement>(null);

  const profilesQuery = useQuery({
    queryKey: ['profiles', 'all'],
    queryFn: () => genealogyApi.listProfiles({ limit: 100 }),
  });

  const branchesQuery = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: () => fetchAllBranches(),
  });

  const requestsQuery = useQuery({
    queryKey: ['profile-update-requests', activeTab, statusFilter],
    queryFn: () =>
      updateRequestsApi.listRequests({
        scope: activeTab,
        status: statusFilter || undefined,
        limit: 30,
      }),
    refetchOnMount: 'always',
  });

  const detailQuery = useQuery({
    queryKey: ['profile-update-request', selectedId],
    queryFn: () => updateRequestsApi.getRequest(selectedId!),
    enabled: Boolean(selectedId),
    staleTime: 0,
  });

  const allProfiles = profilesQuery.data?.items ?? [];
  const profileById = useMemo(
    () => new Map<string, MemberProfile>(allProfiles.map((p) => [p.id, p])),
    [allProfiles],
  );
  const branchNameById = useMemo(
    () => new Map((branchesQuery.data ?? []).map((b) => [b.id, b.name])),
    [branchesQuery.data],
  );
  const editableProfiles = useMemo(
    () => allProfiles.filter((p) => p.status !== 'REMOVED'),
    [allProfiles],
  );
  const aliveProfiles = useMemo(
    () => allProfiles.filter((p) => p.status === 'ALIVE'),
    [allProfiles],
  );

  function resetReviewState() {
    setReviewMode(null);
    setConfirmCancel(false);
    setRejectError('');
    setRejectReason('');
    setEscalateError('');
    setEscalateReason('');
    setReviewError('');
    setApproveNote('');
  }

  function invalidateAll() {
    void queryClient.invalidateQueries({ queryKey: ['profile-update-requests'] });
    if (selectedId) {
      void queryClient.invalidateQueries({ queryKey: ['profile-update-request', selectedId] });
    }
    void queryClient.invalidateQueries({ queryKey: ['profiles'] });
    void queryClient.invalidateQueries({ queryKey: ['profile-detail'] });
    void queryClient.invalidateQueries({ queryKey: ['family-tree'] });
    void queryClient.invalidateQueries({ queryKey: ['tree-unplaced'] });
    void queryClient.invalidateQueries({ queryKey: ['relationships'] });
    void queryClient.invalidateQueries({ queryKey: ['branches'] });
    void queryClient.invalidateQueries({ queryKey: ['clan', 'stats'] });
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
      handleTabChange('mine');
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
      handleTabChange('mine');
      invalidateAll();
    },
    onError: (err) => setDeathError(formatApiError(err)),
  });

  const approveMutation = useMutation({
    mutationFn: (id: string) => updateRequestsApi.approveRequest(id, approveNote),
    onSuccess: () => {
      toast.show('success', 'Đã phê duyệt và áp dụng thay đổi vào cây gia phả.');
      resetReviewState();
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
      resetReviewState();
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
      resetReviewState();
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
      resetReviewState();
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
      document.getElementById('edit-req-profile')?.focus();
      return;
    }
    if (!editReason.trim()) {
      setEditError('Vui lòng nhập lý do hoặc minh chứng đề nghị cập nhật.');
      editReasonRef.current?.focus();
      return;
    }
    submitEditMutation.mutate();
  }

  function onSubmitDeath(e: FormEvent) {
    e.preventDefault();
    setDeathError('');
    if (!deathProfileId) {
      setDeathError('Vui lòng chọn hồ sơ thành viên.');
      document.getElementById('death-req-profile')?.focus();
      return;
    }
    if (!deathDate) {
      setDeathError('Vui lòng chọn ngày mất.');
      deathDateRef.current?.focus();
      return;
    }
    if (!deathReason.trim()) {
      setDeathError('Vui lòng nhập lý do / căn cứ ghi nhận qua đời.');
      deathReasonRef.current?.focus();
      return;
    }
    submitDeathMutation.mutate();
  }

  const requestItems = requestsQuery.data?.items ?? [];
  const pendingInboxCount =
    activeTab === 'inbox' && requestsQuery.isSuccess
      ? requestItems.filter((item) => item.status === 'PENDING').length
      : null;

  const activeRequest: ProfileUpdateRequestView | null = detailQuery.data ?? null;
  const isSelfRequest = Boolean(activeRequest && user && activeRequest.requesterId === user.id);
  const managedBranchIds = getManagedBranchIds(user);
  const canEscalate = Boolean(
    activeRequest &&
      activeRequest.status === 'PENDING' &&
      !clanHead &&
      canApprove &&
      activeTab === 'inbox' &&
      !isSelfRequest &&
      activeRequest.branchId &&
      managedBranchIds.includes(activeRequest.branchId) &&
      !activeRequest.routing?.escalated,
  );

  const tabItems = [
    ...(canApprove
      ? [
          {
            id: 'inbox' as const,
            label: 'Hộp duyệt phả hệ',
            icon: <Inbox size={16} aria-hidden="true" />,
            badge: pendingInboxCount,
          },
        ]
      : []),
    {
      id: 'mine' as const,
      label: 'Đề nghị của tôi',
      icon: <FileEdit size={16} aria-hidden="true" />,
    },
  ];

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

      <Tabs<PageTab>
        idPrefix="update-req"
        label="Phạm vi đề nghị cập nhật phả hệ"
        value={activeTab}
        onChange={(next) => {
          handleTabChange(next);
          setSelectedId(null);
          resetReviewState();
        }}
        tabs={tabItems}
      />

      <div {...tabPanelProps('update-req', activeTab)} className="stack-md">
        <div className="review-layout">
          {/* Cột trái: Bộ lọc + danh sách đề nghị */}
          <section className="card stack-md" aria-label="Danh sách đề nghị">
            <div className="toolbar">
              <FormField label="Trạng thái" htmlFor="update-req-status-filter">
                <select
                  id="update-req-status-filter"
                  className="select-input"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value as UpdateRequestStatus | '');
                    setSelectedId(null);
                    resetReviewState();
                  }}
                >
                  <option value="">Tất cả trạng thái</option>
                  <option value="PENDING">Chờ duyệt</option>
                  <option value="APPROVED">Đã duyệt</option>
                  <option value="REJECTED">Từ chối</option>
                  <option value="CANCELLED">Đã hủy</option>
                </select>
              </FormField>
              <button
                type="button"
                className="icon-btn toolbar-refresh"
                aria-label="Làm mới danh sách đề nghị"
                title="Làm mới"
                disabled={requestsQuery.isFetching}
                onClick={() => void requestsQuery.refetch()}
              >
                <RefreshCw
                  size={16}
                  aria-hidden="true"
                  className={requestsQuery.isFetching ? 'spin' : undefined}
                />
              </button>
            </div>

            {requestsQuery.isLoading ? (
              <Spinner />
            ) : requestsQuery.isError ? (
              <div role="alert" className="alert alert-error">
                {formatApiError(requestsQuery.error)}
              </div>
            ) : requestItems.length === 0 ? (
              <div className="empty-state-box">
                <strong>Chưa có đề nghị cập nhật nào</strong>
                <p>
                  {activeTab === 'inbox'
                    ? 'Hiện chưa có đề nghị nào cần xét duyệt trong phạm vi quản lý của bạn.'
                    : 'Bạn chưa gửi đề nghị cập nhật nào. Bạn có thể đề nghị sửa hồ sơ hoặc ghi nhận qua đời ngay phía trên.'}
                </p>
              </div>
            ) : (
              <div className="stack-sm">
                {requestItems.map((req) => {
                  const subject = req.subjectId ? profileById.get(req.subjectId) : null;
                  const isSelected = selectedId === req.id;
                  return (
                    <button
                      key={req.id}
                      type="button"
                      aria-pressed={isSelected}
                      className={`req-list-card${isSelected ? ' is-selected' : ''}`}
                      onClick={() => {
                        setSelectedId(req.id);
                        resetReviewState();
                      }}
                    >
                      <div className="row-wrap" style={{ justifyContent: 'space-between', width: '100%' }}>
                        <strong>{REQUEST_TYPE_LABELS[req.type]}</strong>
                        <StatusBadge status={req.status} />
                      </div>
                      <div className="req-list-card-subject">
                        Hồ sơ: <strong>{subject?.fullName ?? req.subjectId ?? 'Hồ sơ mới'}</strong>
                      </div>
                      {req.reason && <p className="req-list-card-reason">{req.reason}</p>}
                      <span className="list-row-meta">
                        Gửi lúc {new Date(req.createdAt).toLocaleString('vi-VN')}
                        {req.branchId ? ` · ${branchNameById.get(req.branchId) ?? 'Chi'}` : ' · Toàn họ'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Cột phải: Chi tiết, đối chiếu Trước/Sau và hộp duyệt */}
          <section className="card stack-md review-detail" aria-label="Chi tiết và phê duyệt đề nghị">
            {!selectedId ? (
              <div className="empty-state-box">
                <strong>Chọn một đề nghị để xem chi tiết</strong>
                <p>
                  Nhấn vào một đề nghị ở danh sách bên trái để xem bảng đối chiếu Trước / Sau, trao
                  đổi minh chứng và thực hiện phê duyệt.
                </p>
              </div>
            ) : detailQuery.isLoading ? (
              <Spinner />
            ) : detailQuery.isError ? (
              <div role="alert" className="alert alert-error">
                {formatApiError(detailQuery.error)}
              </div>
            ) : activeRequest ? (
              <>
                <div className="section-head">
                  <span
                    className={`section-head-icon${
                      activeRequest.type === 'MARK_DECEASED' ? ' section-head-icon--accent' : ''
                    }`}
                    aria-hidden="true"
                  >
                    {activeRequest.type === 'MARK_DECEASED' ? (
                      <Flower2 size={18} />
                    ) : (
                      <FileEdit size={18} />
                    )}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <h2 className="card-title">{REQUEST_TYPE_LABELS[activeRequest.type]}</h2>
                    <p className="section-head-desc">
                      Gửi lúc {new Date(activeRequest.createdAt).toLocaleString('vi-VN')}
                    </p>
                  </div>
                  <StatusBadge status={activeRequest.status} />
                </div>

                <dl className="detail-grid">
                  <div>
                    <dt>Hồ sơ đối tượng</dt>
                    <dd>
                      {(activeRequest.subjectId &&
                        profileById.get(activeRequest.subjectId)?.fullName) ||
                        activeRequest.subjectId ||
                        'Hồ sơ mới'}
                    </dd>
                  </div>
                  <div>
                    <dt>Phạm vi xử lý</dt>
                    <dd>
                      {activeRequest.branchId
                        ? (branchNameById.get(activeRequest.branchId) ?? 'Cấp Chi')
                        : activeRequest.routing?.routedToRole === 'BRANCH_HEAD'
                          ? 'Toàn họ (một Trưởng chi duyệt)'
                          : 'Toàn họ (Trưởng họ duyệt)'}
                    </dd>
                  </div>
                </dl>

                {activeRequest.reason && (
                  <div className="alert alert-info">
                    <strong>Lý do / minh chứng:</strong> {activeRequest.reason}
                  </div>
                )}

                {/* Bảng đối chiếu Trước / Sau */}
                <div className="stack-sm">
                  <h3 className="detail-group-title">Đối chiếu Trước / Sau</h3>
                  <div className="ui-table-wrap">
                    <table className="compare-table" aria-label="Đối chiếu trước và sau">
                      <thead>
                        <tr>
                          <th scope="col">Trường thông tin</th>
                          <th scope="col">Hiện tại (Trước)</th>
                          <th scope="col">Đề nghị (Sau)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {getDiffRows(activeRequest, profileById, branchNameById).map((row) => (
                          <tr key={row.field} className={row.changed ? 'is-diff' : undefined}>
                            <th scope="row">{row.label}</th>
                            <td className="muted-text">
                              {row.field === 'portraitMediaId' ? (
                                <PortraitDiffPreview
                                  mediaId={
                                    row.beforeVal !== '—' && !row.beforeVal.startsWith('—')
                                      ? row.beforeVal
                                      : null
                                  }
                                />
                              ) : (
                                row.beforeVal
                              )}
                            </td>
                            <td style={{ color: 'var(--brand-primary)', fontWeight: 600 }}>
                              {row.field === 'portraitMediaId' ? (
                                <PortraitDiffPreview
                                  mediaId={row.afterVal !== '—' ? row.afterVal : null}
                                />
                              ) : (
                                row.afterVal
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {activeRequest.decision && (
                  <div
                    role="status"
                    className={`alert ${activeRequest.decision.approved ? 'alert-success' : 'alert-error'}`}
                  >
                    <strong>
                      {activeRequest.decision.approved ? 'Đã phê duyệt' : 'Đã từ chối'}
                    </strong>
                    {activeRequest.decision.reason ? ` · ${activeRequest.decision.reason}` : ''}
                  </div>
                )}

                {/* Khu vực hành động khi PENDING */}
                {activeRequest.status === 'PENDING' && (
                  <div className="stack-md review-actions-section">
                    {activeRequest.routing?.noReviewer && (
                      <div role="status" className="alert alert-info row-wrap">
                        <AlertTriangle size={16} aria-hidden="true" />
                        <span>
                          Chưa có ai duyệt được đề nghị này vì dòng họ chưa có Trưởng chi nào khác
                          đang hoạt động. Hãy bổ nhiệm một Trưởng chi ở trang Chi nhánh.
                        </span>
                      </div>
                    )}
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
                          <div className="row-wrap" role="group" aria-label="Hành động xét duyệt">
                            <Button
                              type="button"
                              variant={reviewMode === 'approve' ? 'primary' : 'primary'}
                              onClick={() => {
                                setReviewMode((prev) => (prev === 'approve' ? null : 'approve'));
                                setRejectError('');
                                setEscalateError('');
                              }}
                            >
                              <CheckCircle2 size={16} aria-hidden="true" />
                              Phê duyệt
                            </Button>
                            <Button
                              type="button"
                              variant="danger"
                              onClick={() => {
                                setReviewMode((prev) => (prev === 'reject' ? null : 'reject'));
                                setRejectError('');
                                setEscalateError('');
                                window.setTimeout(() => rejectReasonRef.current?.focus(), 0);
                              }}
                            >
                              <XCircle size={16} aria-hidden="true" />
                              Từ chối
                            </Button>
                            {canEscalate && (
                              <Button
                                type="button"
                                variant="secondary"
                                onClick={() => {
                                  setReviewMode((prev) => (prev === 'escalate' ? null : 'escalate'));
                                  setRejectError('');
                                  setEscalateError('');
                                  window.setTimeout(() => escalateReasonRef.current?.focus(), 0);
                                }}
                              >
                                <ArrowUpRight size={15} aria-hidden="true" />
                                Chuyển cấp lên Trưởng họ
                              </Button>
                            )}
                          </div>

                          {reviewMode === 'approve' && (
                            <div className="review-action-panel stack-sm">
                              <FormField label="Ghi chú duyệt (tùy chọn)" htmlFor="approve-note">
                                <Input
                                  id="approve-note"
                                  placeholder="Đã đối chiếu gia phả..."
                                  value={approveNote}
                                  onChange={(e) => setApproveNote(e.target.value)}
                                />
                              </FormField>
                              <div className="form-actions form-actions--plain">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setReviewMode(null)}
                                >
                                  Đóng
                                </Button>
                                <Button
                                  type="button"
                                  isLoading={approveMutation.isPending}
                                  onClick={() => approveMutation.mutate(activeRequest.id)}
                                >
                                  <CheckCircle2 size={16} aria-hidden="true" />
                                  Phê duyệt &amp; Áp dụng vào cây
                                </Button>
                              </div>
                            </div>
                          )}

                          {reviewMode === 'reject' && (
                            <div className="review-action-panel stack-sm">
                              <FormField
                                label="Lý do từ chối"
                                htmlFor="reject-reason"
                                errorId="reject-reason-error"
                                required
                                error={rejectError}
                              >
                                <Input
                                  ref={rejectReasonRef}
                                  id="reject-reason"
                                  placeholder="Nhập lý do từ chối bắt buộc..."
                                  value={rejectReason}
                                  hasError={Boolean(rejectError)}
                                  aria-invalid={Boolean(rejectError)}
                                  aria-describedby={rejectError ? 'reject-reason-error' : undefined}
                                  onChange={(e) => {
                                    setRejectReason(e.target.value);
                                    if (rejectError) setRejectError('');
                                  }}
                                />
                              </FormField>
                              <div className="form-actions form-actions--plain">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setReviewMode(null)}
                                >
                                  Đóng
                                </Button>
                                <Button
                                  type="button"
                                  variant="danger"
                                  isLoading={rejectMutation.isPending}
                                  onClick={() => {
                                    if (!rejectReason.trim()) {
                                      setRejectError(
                                        'Vui lòng nhập lý do từ chối trước khi xác nhận.',
                                      );
                                      rejectReasonRef.current?.focus();
                                      return;
                                    }
                                    rejectMutation.mutate({
                                      id: activeRequest.id,
                                      reason: rejectReason.trim(),
                                    });
                                  }}
                                >
                                  <XCircle size={16} aria-hidden="true" />
                                  Xác nhận từ chối
                                </Button>
                              </div>
                            </div>
                          )}

                          {reviewMode === 'escalate' && canEscalate && (
                            <div className="review-action-panel stack-sm">
                              <FormField
                                label="Lý do chuyển cấp lên Trưởng họ"
                                htmlFor="escalate-reason"
                                errorId="escalate-reason-error"
                                required
                                error={escalateError}
                              >
                                <Input
                                  ref={escalateReasonRef}
                                  id="escalate-reason"
                                  placeholder="Ví dụ: Thay đổi liên quan đến nhiều chi..."
                                  value={escalateReason}
                                  hasError={Boolean(escalateError)}
                                  aria-invalid={Boolean(escalateError)}
                                  aria-describedby={
                                    escalateError ? 'escalate-reason-error' : undefined
                                  }
                                  onChange={(e) => {
                                    setEscalateReason(e.target.value);
                                    if (escalateError) setEscalateError('');
                                  }}
                                />
                              </FormField>
                              <div className="form-actions form-actions--plain">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setReviewMode(null)}
                                >
                                  Đóng
                                </Button>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  isLoading={escalateMutation.isPending}
                                  onClick={() => {
                                    if (!escalateReason.trim()) {
                                      setEscalateError(
                                        'Vui lòng nhập lý do chuyển cấp lên Trưởng họ.',
                                      );
                                      escalateReasonRef.current?.focus();
                                      return;
                                    }
                                    escalateMutation.mutate({
                                      id: activeRequest.id,
                                      reason: escalateReason.trim(),
                                    });
                                  }}
                                >
                                  <ArrowUpRight size={15} aria-hidden="true" />
                                  Xác nhận chuyển cấp
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      )
                    )}

                    {isSelfRequest && (
                      confirmCancel ? (
                        <div className="review-action-panel row-wrap" style={{ justifyContent: 'space-between' }}>
                          <span style={{ fontSize: '0.88rem' }}>
                            Bạn chắc chắn muốn hủy đề nghị đang chờ duyệt này?
                          </span>
                          <div className="row-wrap">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setConfirmCancel(false)}
                            >
                              Giữ lại
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="danger"
                              isLoading={cancelMutation.isPending}
                              onClick={() => cancelMutation.mutate(activeRequest.id)}
                            >
                              Xác nhận hủy
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setConfirmCancel(true)}
                          >
                            Hủy đề nghị của tôi
                          </Button>
                        </div>
                      )
                    )}

                    {/* Trao đổi / Bổ sung minh chứng */}
                    <div className="stack-sm">
                      <div className="row-wrap" style={{ gap: 6 }}>
                        <MessageSquare size={15} aria-hidden="true" />
                        <h3 className="detail-group-title">Trao đổi / Bổ sung minh chứng</h3>
                      </div>
                      {(activeRequest.messages ?? []).length === 0 && (
                        <p className="muted-text" style={{ margin: 0, fontSize: '0.85rem' }}>
                          Chưa có trao đổi nào trên đề nghị này.
                        </p>
                      )}
                      {(activeRequest.messages ?? []).map((m) => (
                        <div key={m.id} className="feed-comment-bubble">
                          <div>{m.content}</div>
                          <small className="list-row-meta">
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
                            aria-label="Nội dung trao đổi hoặc bổ sung minh chứng"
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
                          <label className="row-wrap muted-text" style={{ gap: 6, fontSize: '0.84rem' }}>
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
      </div>

      {/* Modal 1: Đề nghị sửa hồ sơ (UC-10, UC-12) */}
      <Modal
        isOpen={editModalOpen}
        onClose={() => setEditModalOpen(false)}
        title="Gửi đề nghị cập nhật hồ sơ"
        footer={
          <div className="form-actions form-actions--plain">
            <Button type="button" variant="secondary" onClick={() => setEditModalOpen(false)}>
              Hủy
            </Button>
            <Button
              type="submit"
              form="update-req-edit-form"
              isLoading={submitEditMutation.isPending}
            >
              Gửi đề nghị duyệt
            </Button>
          </div>
        }
      >
        <form id="update-req-edit-form" onSubmit={onSubmitEdit} className="stack-md" noValidate>
          <div className="alert alert-info">
            Đề nghị sẽ được gửi tới Trưởng chi / Trưởng họ. Dữ liệu trên cây{' '}
            <strong>chưa thay đổi</strong> khi đang chờ duyệt.
          </div>

          <ProfilePicker
            id="edit-req-profile"
            label="Chọn hồ sơ thành viên"
            required
            profiles={editableProfiles}
            branchNameById={branchNameById}
            value={editProfileId}
            onChange={onSelectEditProfile}
          />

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
              ref={editReasonRef}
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
        </form>
      </Modal>

      {/* Modal 2: Ghi nhận qua đời (UC-14) */}
      <Modal
        isOpen={deathModalOpen}
        onClose={() => setDeathModalOpen(false)}
        title="Gửi đề nghị ghi nhận qua đời"
        footer={
          <div className="form-actions form-actions--plain">
            <Button type="button" variant="secondary" onClick={() => setDeathModalOpen(false)}>
              Hủy
            </Button>
            <Button
              type="submit"
              form="update-req-death-form"
              isLoading={submitDeathMutation.isPending}
            >
              Gửi đề nghị ghi nhận
            </Button>
          </div>
        }
      >
        <form id="update-req-death-form" onSubmit={onSubmitDeath} className="stack-md" noValidate>
          <div className="alert alert-info">
            Đề nghị sẽ đi qua quy trình phê duyệt. Tài khoản và hồ sơ trên cây{' '}
            <strong>chưa thay đổi</strong> cho đến khi được duyệt.
          </div>

          <ProfilePicker
            id="death-req-profile"
            label="Thành viên cần ghi nhận"
            required
            profiles={aliveProfiles}
            branchNameById={branchNameById}
            value={deathProfileId}
            onChange={(val) => {
              setDeathProfileId(val);
              if (deathError) setDeathError('');
            }}
          />

          <div className="grid-2">
            <FormField label="Ngày mất" htmlFor="death-req-date" required>
              <Input
                ref={deathDateRef}
                id="death-req-date"
                type="date"
                max={getTodayVietnamDateKey()}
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
              ref={deathReasonRef}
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
        </form>
      </Modal>
    </div>
  );
}
