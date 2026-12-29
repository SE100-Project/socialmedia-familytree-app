import { Copy, FileEdit, Flower2, Trash2, Upload } from 'lucide-react';
import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { ProfileDetailDrawer } from '../../components/genealogy/ProfileDetailDrawer';
import { Avatar, Button, FormField, Input, Modal, Table, useToast } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { getTodayVietnamDateKey } from '../../lib/date';
import {
  genealogyApi,
  type CalendarType,
  type Gender,
  type MemberProfile,
  type MemberStatus,
} from '../../lib/genealogy-api';
import { isClanHead, useMe } from '../../lib/me';
import { mediaApi, validateImageFile } from '../../lib/media-api';
import { updateRequestsApi } from '../../lib/update-requests-api';
import { useCreateIntent } from '../../lib/use-create-intent';

function formatDateInput(iso: string | null): string {
  if (!iso) return '';
  return iso.slice(0, 10);
}

function genderLabel(gender: Gender | null): string {
  if (gender === null) return '—';
  if (gender === 'MALE') return 'Nam';
  if (gender === 'FEMALE') return 'Nữ';
  return 'Khác';
}

export function ProfilesPage() {
  const { user } = useMe();
  const clanHead = isClanHead(user);
  const toast = useToast();
  const queryClient = useQueryClient();

  const [searchParams, setSearchParams] = useSearchParams();
  const focusProfileId = searchParams.get('focus');

  function closeFocusDrawer() {
    const next = new URLSearchParams(searchParams);
    next.delete('focus');
    setSearchParams(next, { replace: true });
  }

  async function copyProfileId(profileId: string) {
    try {
      await navigator.clipboard.writeText(profileId);
      toast.show('success', 'Đã sao chép mã hồ sơ.');
    } catch {
      toast.show('info', `Mã hồ sơ: ${profileId}`);
    }
  }

  function openFocusDrawer(id: string) {
    const next = new URLSearchParams(searchParams);
    next.set('focus', id);
    setSearchParams(next, { replace: true });
  }
  const [search, setSearch] = useState(() => searchParams.get('q') ?? '');
  const [debouncedSearch, setDebouncedSearch] = useState(() => (searchParams.get('q') ?? '').trim());

  useEffect(() => {
    const q = searchParams.get('q');
    if (q !== null) {
      setSearch(q);
    }
  }, [searchParams]);

  useEffect(() => {
    const trimmed = search.trim();
    if (!trimmed) {
      setDebouncedSearch('');
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const todayVnDate = getTodayVietnamDateKey();
  const [branchFilter, setBranchFilter] = useState('');
  const [generationFilter, setGenerationFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<MemberStatus | ''>('');

  // Create / Edit proposal modal state
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingProfile, setEditingProfile] = useState<MemberProfile | null>(null);
  const [fullName, setFullName] = useState('');
  const [gender, setGender] = useState<Gender>('MALE');
  const [branchId, setBranchId] = useState('');
  const [generation, setGeneration] = useState('');
  const [status, setStatus] = useState<'ALIVE' | 'DECEASED'>('ALIVE');
  const [birthDate, setBirthDate] = useState('');
  const [deathDate, setDeathDate] = useState('');
  const [deathCalendar, setDeathCalendar] = useState<CalendarType>('LUNAR');
  const [bio, setBio] = useState('');
  const [portraitMediaId, setPortraitMediaId] = useState<string | null | undefined>(undefined);
  const [portraitPreviewUrl, setPortraitPreviewUrl] = useState<string | null>(null);
  const [existingPortraitUrl, setExistingPortraitUrl] = useState<string | null>(null);
  const [uploadingPortrait, setUploadingPortrait] = useState(false);
  const [proposalReason, setProposalReason] = useState('');
  const portraitInputRef = useRef<HTMLInputElement>(null);
  const modalSessionRef = useRef(0);
  const [nameError, setNameError] = useState<string | undefined>();
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [conflictDetected, setConflictDetected] = useState(false);
  const [reloadingLatest, setReloadingLatest] = useState(false);
  const [formError, setFormError] = useState('');

  // Soft-delete (REMOVE_PROFILE) proposal modal state
  const [removingProfile, setRemovingProfile] = useState<MemberProfile | null>(null);
  const [removeReason, setRemoveReason] = useState('');
  const [removeError, setRemoveError] = useState('');

  // Death record (MARK_DECEASED) proposal modal state
  const [deathProfile, setDeathProfile] = useState<MemberProfile | null>(null);
  const [deathRecordDate, setDeathRecordDate] = useState('');
  const [deathRecordCalendar, setDeathRecordCalendar] = useState<CalendarType>('LUNAR');
  const [deathBurialPlace, setDeathBurialPlace] = useState('');
  const [deathRecordReason, setDeathRecordReason] = useState('');
  const [deathRecordError, setDeathRecordError] = useState('');

  const fullNameRef = useRef<HTMLInputElement>(null);
  const proposalReasonRef = useRef<HTMLTextAreaElement>(null);
  const deathDateRef = useRef<HTMLInputElement>(null);
  const deathReasonRef = useRef<HTMLTextAreaElement>(null);
  const removeReasonRef = useRef<HTMLTextAreaElement>(null);

  const branchesQuery = useQuery({
    queryKey: ['branches'],
    queryFn: () => genealogyApi.listBranches(50),
  });

  const parsedGenerationFilter = useMemo(() => {
    if (!generationFilter.trim()) return undefined;
    const num = Number(generationFilter);
    return Number.isInteger(num) && num >= 1 && num <= 50 ? num : undefined;
  }, [generationFilter]);
  const generationFilterError =
    generationFilter.trim() && parsedGenerationFilter === undefined
      ? 'Đời phải là số nguyên từ 1 đến 50.'
      : undefined;

  const profilesQuery = useInfiniteQuery({
    queryKey: [
      'profiles',
      {
        search: debouncedSearch,
        branchFilter,
        generationFilter: parsedGenerationFilter,
        statusFilter,
      },
    ],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      genealogyApi.listProfiles(
        {
          limit: 50,
          cursor: pageParam,
          search: debouncedSearch || undefined,
          branchId: branchFilter || undefined,
          generation: parsedGenerationFilter,
          status: statusFilter || undefined,
        },
        signal,
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const profiles = useMemo(
    () => profilesQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [profilesQuery.data],
  );

  const branchNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of branchesQuery.data?.items ?? []) {
      map.set(b.id, b.name);
    }
    return map;
  }, [branchesQuery.data]);

  const allBranches = branchesQuery.data?.items ?? [];

  const proposeCreateMutation = useMutation({
    mutationFn: () =>
      updateRequestsApi.createRequest({
        type: 'ADD_RELATIVE',
        proposed: {
          operation: 'CREATE_PROFILE',
          profile: {
            fullName: fullName.trim(),
            gender,
            ...(branchId ? { branchId } : { branchId: null }),
            ...(generation.trim() ? { generation: Number(generation) } : {}),
            status,
            ...(birthDate ? { birthDate } : {}),
            ...(status === 'DECEASED' && deathDate ? { deathDate, deathCalendar } : {}),
            ...(bio.trim() ? { bio: bio.trim() } : {}),
            ...(portraitMediaId ? { portraitMediaId } : {}),
          },
        },
        reason: proposalReason.trim(),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['profile-update-requests'] });
      toast.show(
        'success',
        'Đã gửi đề nghị thêm hồ sơ thành viên. Cây gia phả sẽ cập nhật sau khi được phê duyệt.',
      );
      setModalMode(null);
    },
    onError: (err: Error) => setFormError(err.message),
  });

  const isBirthDatePrivateOnEdit =
    modalMode === 'edit' && Boolean(editingProfile?.personalFields?.birthDate?.isPrivate);
  const isBioPrivateOnEdit =
    modalMode === 'edit' && Boolean(editingProfile?.personalFields?.bio?.isPrivate);
  const isPortraitPrivateOnEdit =
    modalMode === 'edit' && Boolean(editingProfile?.personalFields?.portraitMediaId?.isPrivate);

  const proposeEditMutation = useMutation({
    mutationFn: () => {
      if (!editingProfile) throw new Error('Thiếu hồ sơ cần đề nghị sửa');
      const proposed: Record<string, unknown> = {
        expectedUpdatedAt: editingProfile.updatedAt,
      };
      const trimmedName = fullName.trim();
      if (trimmedName !== editingProfile.fullName) proposed.fullName = trimmedName;
      if (gender !== editingProfile.gender) proposed.gender = gender;

      const nextBranch = branchId || null;
      if (nextBranch !== (editingProfile.branchId ?? null)) proposed.branchId = nextBranch;

      const nextGen = generation.trim() ? Number(generation) : null;
      if (nextGen !== (editingProfile.generation ?? null)) proposed.generation = nextGen;

      if (!isBirthDatePrivateOnEdit) {
        const prevBirth = formatDateInput(editingProfile.birthDate);
        if (birthDate !== prevBirth) proposed.birthDate = birthDate || null;
      }

      if (editingProfile.status === 'DECEASED') {
        const prevDeath = formatDateInput(editingProfile.deathDate);
        if (deathDate !== prevDeath) proposed.deathDate = deathDate || null;
        if (deathCalendar !== (editingProfile.deathCalendar ?? 'LUNAR')) {
          proposed.deathCalendar = deathCalendar;
        }
      }

      if (!isBioPrivateOnEdit) {
        const nextBio = bio.trim() || null;
        if (nextBio !== (editingProfile.bio ?? null)) proposed.bio = nextBio;
      }

      if (!isPortraitPrivateOnEdit && portraitMediaId !== undefined) {
        proposed.portraitMediaId = portraitMediaId;
      }

      if (Object.keys(proposed).length <= 1) {
        throw new Error('Vui lòng thay đổi ít nhất một thông tin trước khi gửi đề nghị.');
      }

      return updateRequestsApi.createRequest({
        type: 'EDIT_PROFILE',
        subjectId: editingProfile.id,
        proposed,
        reason: proposalReason.trim(),
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['profile-update-requests'] });
      toast.show(
        'success',
        'Đã gửi đề nghị sửa hồ sơ (chờ phê duyệt, dữ liệu trên cây chưa thay đổi).',
      );
      setModalMode(null);
    },
    onError: async (err: Error) => {
      if (err instanceof ApiError && err.status === 409) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['profiles'] }),
          queryClient.invalidateQueries({ queryKey: ['clan', 'stats'] }),
        ]);
        setConflictDetected(true);
        setFormError(
          `Xung đột dữ liệu: ${err.message}. Nhấn "Tải lại phiên bản mới nhất" nếu hồ sơ vừa thay đổi.`,
        );
        return;
      }
      setConflictDetected(false);
      setFormError(err.message);
    },
  });

  const proposeRemoveMutation = useMutation({
    mutationFn: ({ profile, reason }: { profile: MemberProfile; reason: string }) =>
      updateRequestsApi.createRequest({
        type: 'REMOVE_PROFILE',
        subjectId: profile.id,
        proposed: { expectedUpdatedAt: profile.updatedAt },
        reason,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['profile-update-requests'] });
      toast.show(
        'info',
        'Đã gửi đề nghị ẩn hồ sơ sang Khuyết danh. Hồ sơ chỉ thay đổi sau khi được phê duyệt.',
      );
      setRemovingProfile(null);
      setRemoveReason('');
      setRemoveError('');
    },
    onError: (err: Error) => setRemoveError(err.message),
  });

  const proposeDeathMutation = useMutation({
    mutationFn: () => {
      if (!deathProfile) throw new Error('Thiếu hồ sơ cần ghi nhận qua đời');
      return updateRequestsApi.createDeathRecordRequest({
        profileId: deathProfile.id,
        deathDate: deathRecordDate,
        deathCalendar: deathRecordCalendar,
        burialPlace: deathBurialPlace.trim() || null,
        expectedUpdatedAt: deathProfile.updatedAt,
        reason: deathRecordReason.trim(),
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['profile-update-requests'] });
      toast.show(
        'success',
        'Đã gửi đề nghị ghi nhận qua đời. Hồ sơ và tài khoản chưa thay đổi cho đến khi được duyệt.',
      );
      setDeathProfile(null);
      setDeathRecordDate('');
      setDeathBurialPlace('');
      setDeathRecordReason('');
      setDeathRecordError('');
    },
    onError: (err: Error) => setDeathRecordError(err.message),
  });

  function openCreate() {
    modalSessionRef.current += 1;
    setUploadingPortrait(false);
    setFormError('');
    setNameError(undefined);
    setReasonError(undefined);
    setConflictDetected(false);
    setEditingProfile(null);
    setFullName('');
    setGender('MALE');
    setBranchId('');
    setGeneration('');
    setStatus('ALIVE');
    setBirthDate('');
    setDeathDate('');
    setDeathCalendar('LUNAR');
    setBio('');
    setPortraitMediaId(undefined);
    setPortraitPreviewUrl(null);
    setExistingPortraitUrl(null);
    setProposalReason('');
    setModalMode('create');
  }

  useCreateIntent({
    ready: true,
    allowed: true,
    onOpen: openCreate,
  });

  function openEdit(profile: MemberProfile) {
    modalSessionRef.current += 1;
    setUploadingPortrait(false);
    setFormError('');
    setNameError(undefined);
    setReasonError(undefined);
    setConflictDetected(false);
    setEditingProfile(profile);
    setFullName(profile.fullName);
    setGender(profile.gender ?? 'MALE');
    setBranchId(profile.branchId ?? '');
    setGeneration(profile.generation ? String(profile.generation) : '');
    setStatus(profile.status === 'DECEASED' ? 'DECEASED' : 'ALIVE');
    setBirthDate(formatDateInput(profile.birthDate));
    setDeathDate(formatDateInput(profile.deathDate));
    setDeathCalendar(profile.deathCalendar ?? 'LUNAR');
    setBio(profile.bio ?? '');
    setPortraitMediaId(undefined);
    setPortraitPreviewUrl(null);
    setExistingPortraitUrl(null);
    setProposalReason('');
    setModalMode('edit');
  }

  useEffect(() => {
    if (modalMode === null) {
      modalSessionRef.current += 1;
      setUploadingPortrait(false);
    }
  }, [modalMode]);

  useEffect(() => {
    if (modalMode !== 'edit' || !editingProfile?.portraitMediaId) {
      setExistingPortraitUrl(null);
      return;
    }
    let cancelled = false;
    void mediaApi
      .getDownloadUrl(editingProfile.portraitMediaId, 'thumb')
      .then((res) => {
        if (!cancelled) setExistingPortraitUrl(res.url);
      })
      .catch(() => {
        if (!cancelled) setExistingPortraitUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [modalMode, editingProfile?.portraitMediaId]);

  async function onSelectPortraitFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError('');
    const err = validateImageFile(file);
    if (err) {
      setFormError(err);
      return;
    }
    const sessionId = modalSessionRef.current;
    setUploadingPortrait(true);
    try {
      const uploaded = await mediaApi.uploadImage(file, 'PORTRAIT');
      if (modalSessionRef.current !== sessionId) return;
      setPortraitMediaId(uploaded.id);
      setPortraitPreviewUrl(uploaded.thumbnailUrl ?? uploaded.url);
    } catch (uploadErr) {
      if (modalSessionRef.current !== sessionId) return;
      setFormError(
        uploadErr instanceof Error && uploadErr.message
          ? uploadErr.message
          : 'Không thể tải ảnh chân dung. Vui lòng thử lại.',
      );
    } finally {
      if (modalSessionRef.current === sessionId) {
        setUploadingPortrait(false);
      }
    }
  }

  function openDeathModal(profile: MemberProfile) {
    setDeathProfile(profile);
    setDeathRecordDate('');
    setDeathRecordCalendar('LUNAR');
    setDeathBurialPlace('');
    setDeathRecordReason('');
    setDeathRecordError('');
  }

  function openRemoveModal(profile: MemberProfile) {
    setRemovingProfile(profile);
    setRemoveReason('');
    setRemoveError('');
  }

  async function reloadLatestProfile() {
    if (!editingProfile) return;
    setReloadingLatest(true);
    try {
      const fresh = await genealogyApi.getProfile(editingProfile.id);
      if (fresh.status === 'REMOVED') {
        setModalMode(null);
        toast.show('info', 'Hồ sơ này đã được ẩn thông tin trước đó.');
        return;
      }
      openEdit(fresh);
      toast.show('info', 'Đã tải lại phiên bản hồ sơ mới nhất.');
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setReloadingLatest(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError('');
    setConflictDetected(false);
    const trimmedName = fullName.trim();
    if (!trimmedName) {
      setNameError('Vui lòng nhập họ tên thành viên.');
      fullNameRef.current?.focus();
      return;
    }
    if (trimmedName.length > 120) {
      setNameError('Họ và tên không được vượt quá 120 ký tự.');
      fullNameRef.current?.focus();
      return;
    }
    setNameError(undefined);

    if (!proposalReason.trim()) {
      setReasonError('Vui lòng nhập lý do hoặc minh chứng cho đề nghị cập nhật.');
      proposalReasonRef.current?.focus();
      return;
    }
    setReasonError(undefined);

    if (generation.trim()) {
      const genNum = Number(generation);
      if (!Number.isInteger(genNum) || genNum < 1 || genNum > 50) {
        setFormError('Đời / thế hệ phải là số nguyên từ 1 đến 50.');
        return;
      }
    }
    if (bio.trim().length > 1000) {
      setFormError('Tiểu sử ngắn không được vượt quá 1000 ký tự.');
      return;
    }
    if (status === 'DECEASED' && birthDate && deathDate && deathDate < birthDate) {
      setFormError('Ngày mất không được nhỏ hơn ngày sinh.');
      return;
    }
    if (modalMode === 'create') {
      proposeCreateMutation.mutate();
    } else if (modalMode === 'edit') {
      proposeEditMutation.mutate();
    }
  }

  function handleSubmitDeath(e: FormEvent) {
    e.preventDefault();
    setDeathRecordError('');
    if (!deathRecordDate) {
      setDeathRecordError('Vui lòng chọn ngày mất.');
      deathDateRef.current?.focus();
      return;
    }
    if (!deathRecordReason.trim()) {
      setDeathRecordError('Vui lòng nhập lý do / căn cứ xác nhận qua đời.');
      deathReasonRef.current?.focus();
      return;
    }
    proposeDeathMutation.mutate();
  }

  function handleSubmitRemove(e: FormEvent) {
    e.preventDefault();
    setRemoveError('');
    if (!removingProfile) return;
    if (!removeReason.trim()) {
      setRemoveError('Vui lòng nhập lý do đề nghị ẩn hồ sơ.');
      removeReasonRef.current?.focus();
      return;
    }
    proposeRemoveMutation.mutate({
      profile: removingProfile,
      reason: removeReason.trim(),
    });
  }

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1 className="page-title">Hồ sơ Thành viên</h1>
          <p className="page-subtitle">
            Mọi đề nghị thêm, sửa, ghi nhận qua đời hoặc ẩn hồ sơ đều đi qua quy trình phê duyệt —
            cây gia phả không thay đổi khi đang chờ duyệt.
          </p>
        </div>

        <div className="row-wrap">
          <Link to="/update-requests" className="ui-btn ui-btn--secondary ui-btn--md">
            <FileEdit size={16} aria-hidden="true" />
            Danh sách đề nghị
          </Link>
          <Button onClick={openCreate}>+ Đề nghị thêm hồ sơ</Button>
        </div>
      </div>

      {profilesQuery.isError && (
        <div
          role="alert"
          className="alert alert-error row-wrap"
          style={{ justifyContent: 'space-between' }}
        >
          <span>Không tải được danh sách hồ sơ: {(profilesQuery.error as Error).message}</span>
          <Button size="sm" variant="secondary" onClick={() => void profilesQuery.refetch()}>
            Thử lại
          </Button>
        </div>
      )}

      <section className="card filter-bar">
        <FormField label="Tìm theo họ tên" htmlFor="profile-search-filter">
          <Input
            id="profile-search-filter"
            placeholder="Nhập họ tên…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </FormField>

        <FormField label="Lọc theo chi" htmlFor="profile-branch-filter">
          <select
            id="profile-branch-filter"
            className="select-input"
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
          >
            <option value="">Tất cả các chi</option>
            {allBranches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </FormField>

        <FormField
          label="Lọc theo đời"
          htmlFor="profile-generation-filter"
          errorId="profile-generation-filter-error"
          error={generationFilterError}
        >
          <Input
            id="profile-generation-filter"
            type="number"
            min={1}
            max={50}
            placeholder="Tất cả đời"
            value={generationFilter}
            hasError={Boolean(generationFilterError)}
            aria-invalid={Boolean(generationFilterError)}
            aria-describedby={generationFilterError ? 'profile-generation-filter-error' : undefined}
            onChange={(e) => setGenerationFilter(e.target.value)}
          />
        </FormField>

        <FormField label="Trạng thái" htmlFor="profile-status-filter">
          <select
            id="profile-status-filter"
            className="select-input"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as MemberStatus | '')}
          >
            <option value="">Tất cả trạng thái</option>
            <option value="ALIVE">Còn sống</option>
            <option value="DECEASED">Đã mất</option>
            <option value="REMOVED">Khuyết danh (đã ẩn thông tin)</option>
          </select>
        </FormField>
      </section>

      <div className="card">
        <Table
          isLoading={profilesQuery.isLoading}
          data={profiles}
          rowKey={(p) => p.id}
          emptyText="Không tìm thấy hồ sơ phù hợp."
          columns={[
            {
              key: 'fullName',
              header: 'Họ và tên',
              render: (p) => (
                <div>
                  <button
                    type="button"
                    className="link-btn"
                    style={{ fontWeight: 700, textAlign: 'left' }}
                    onClick={() => openFocusDrawer(p.id)}
                  >
                    {p.status === 'REMOVED' ? 'Khuyết danh' : p.fullName}
                  </button>
                  {p.bio && p.status !== 'REMOVED' && <div className="tree-node-meta">{p.bio}</div>}
                  <div className="tree-node-meta" style={{ marginTop: 2 }}>
                    <button
                      type="button"
                      className="tx-history-link"
                      aria-label={`Sao chép mã hồ sơ ${p.status === 'REMOVED' ? 'Khuyết danh' : p.fullName}`}
                      title={`Mã hồ sơ: ${p.id}`}
                      onClick={() => void copyProfileId(p.id)}
                    >
                      <Copy size={12} aria-hidden="true" /> <span>Sao chép mã hồ sơ</span>
                    </button>
                  </div>
                </div>
              ),
            },
            {
              key: 'gender',
              header: 'Giới tính',
              render: (p) => genderLabel(p.gender),
            },
            {
              key: 'generation',
              header: 'Đời',
              render: (p) => (p.generation ? `Đời ${p.generation}` : '—'),
            },
            {
              key: 'branch',
              header: 'Chi phái',
              render: (p) =>
                p.branchId ? (branchNameById.get(p.branchId) ?? 'Chi') : 'Toàn họ / Tổ tiên',
            },
            {
              key: 'status',
              header: 'Trạng thái',
              render: (p) => {
                if (p.status === 'ALIVE') {
                  return <span className="badge badge-success">Còn sống</span>;
                }
                if (p.status === 'DECEASED') {
                  return (
                    <span className="badge badge-accent">
                      Đã mất{p.deathCalendar === 'LUNAR' ? ' (Âm lịch)' : ''}
                    </span>
                  );
                }
                return <span className="badge badge-muted">Khuyết danh</span>;
              },
            },
            {
              key: 'actions',
              header: 'Đề nghị cập nhật',
              render: (p) => {
                if (p.status === 'REMOVED') return <span className="tree-node-meta">—</span>;
                const canProposeRemove = !(clanHead && p.id === user?.profileId);
                return (
                  <div className="row-wrap" style={{ gap: 6 }}>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Đề nghị sửa hồ sơ ${p.fullName}`}
                      onClick={() => openEdit(p)}
                    >
                      Đề nghị sửa
                    </Button>
                    {p.status === 'ALIVE' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        aria-label={`Ghi nhận qua đời ${p.fullName}`}
                        onClick={() => openDeathModal(p)}
                      >
                        <Flower2 size={14} aria-hidden="true" />
                        Ghi nhận qua đời
                      </Button>
                    )}
                    {canProposeRemove && (
                      <Button
                        size="sm"
                        variant="danger"
                        aria-label={`Đề nghị ẩn hồ sơ ${p.fullName}`}
                        onClick={() => openRemoveModal(p)}
                      >
                        Đề nghị ẩn
                      </Button>
                    )}
                  </div>
                );
              },
            },
          ]}
        />
        {profilesQuery.hasNextPage && (
          <div
            className="row-wrap"
            style={{ justifyContent: 'space-between', marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border)' }}
          >
            <span className="page-subtitle" style={{ margin: 0 }}>
              Đang hiển thị {profiles.length} hồ sơ. Vẫn còn hồ sơ khác chưa tải.
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              isLoading={profilesQuery.isFetchingNextPage}
              onClick={() => void profilesQuery.fetchNextPage()}
            >
              Tải thêm hồ sơ
            </Button>
          </div>
        )}
      </div>

      {/* Modal 1: Đề nghị thêm / sửa hồ sơ qua luồng duyệt */}
      <Modal
        isOpen={modalMode !== null}
        onClose={() => setModalMode(null)}
        title={
          modalMode === 'create'
            ? 'Đề nghị thêm hồ sơ thành viên'
            : 'Đề nghị chỉnh sửa hồ sơ thành viên'
        }
        footer={
          <div className="form-actions">
            <Button variant="secondary" onClick={() => setModalMode(null)}>
              Hủy
            </Button>
            <Button
              type="submit"
              form="profile-proposal-form"
              disabled={uploadingPortrait}
              isLoading={proposeCreateMutation.isPending || proposeEditMutation.isPending}
            >
              Gửi đề nghị duyệt
            </Button>
          </div>
        }
      >
        <form id="profile-proposal-form" onSubmit={handleSubmit} noValidate className="stack-sm">
          <div className="alert alert-info">
            Thay đổi sẽ ở trạng thái <strong>Chờ duyệt</strong>. Dữ liệu trên cây gia phả không thay
            đổi cho đến khi Trưởng chi / Trưởng họ phê duyệt.
          </div>

          <FormField
            label="Họ và tên"
            htmlFor="profile-full-name"
            errorId="profile-full-name-error"
            required
            error={nameError}
          >
            <Input
              ref={fullNameRef}
              id="profile-full-name"
              maxLength={120}
              value={fullName}
              hasError={Boolean(nameError)}
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? 'profile-full-name-error' : undefined}
              onChange={(e) => {
                setFullName(e.target.value);
                if (nameError) setNameError(undefined);
              }}
            />
          </FormField>

          <div className="grid-2">
            <FormField label="Giới tính" htmlFor="profile-gender">
              <select
                id="profile-gender"
                className="select-input"
                value={gender}
                onChange={(e) => setGender(e.target.value as Gender)}
              >
                <option value="MALE">Nam</option>
                <option value="FEMALE">Nữ</option>
                <option value="OTHER">Khác</option>
              </select>
            </FormField>

            <FormField
              label="Đời / Thế hệ"
              htmlFor="profile-generation"
              hint="Để trống nếu muốn tự suy khi nối quan hệ"
            >
              <Input
                id="profile-generation"
                type="number"
                min={1}
                max={50}
                value={generation}
                onChange={(e) => setGeneration(e.target.value)}
              />
            </FormField>
          </div>

          <div className="grid-2">
            <FormField label="Thuộc chi" htmlFor="profile-branch">
              <select
                id="profile-branch"
                className="select-input"
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
              >
                <option value="">— Chưa gán chi / Toàn họ —</option>
                {allBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </FormField>

            {modalMode === 'create' ? (
              <FormField label="Tình trạng" htmlFor="profile-status">
                <select
                  id="profile-status"
                  className="select-input"
                  value={status}
                  onChange={(e) => {
                    const next = e.target.value as 'ALIVE' | 'DECEASED';
                    setStatus(next);
                    if (next === 'ALIVE') setDeathDate('');
                  }}
                >
                  <option value="ALIVE">Còn sống</option>
                  <option value="DECEASED">Đã mất</option>
                </select>
              </FormField>
            ) : (
              <FormField
                label="Ngày sinh"
                htmlFor="profile-birth-date"
                hint={
                  isBirthDatePrivateOnEdit
                    ? 'Đang ẩn theo cài đặt riêng tư của thành viên — giữ nguyên khi gửi đề nghị'
                    : undefined
                }
              >
                <Input
                  id="profile-birth-date"
                  type="date"
                  value={birthDate}
                  disabled={isBirthDatePrivateOnEdit}
                  onChange={(e) => setBirthDate(e.target.value)}
                />
              </FormField>
            )}
          </div>

          {modalMode === 'create' && (
            <div className="grid-2">
              <FormField label="Ngày sinh" htmlFor="profile-birth-date">
                <Input
                  id="profile-birth-date"
                  type="date"
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                />
              </FormField>

              {status === 'DECEASED' && (
                <FormField label="Ngày mất" htmlFor="profile-death-date">
                  <Input
                    id="profile-death-date"
                    type="date"
                    max={todayVnDate}
                    value={deathDate}
                    onChange={(e) => setDeathDate(e.target.value)}
                  />
                </FormField>
              )}
            </div>
          )}

          {modalMode === 'edit' && editingProfile?.status === 'DECEASED' && (
            <div className="grid-2">
              <FormField label="Ngày mất" htmlFor="profile-death-date">
                <Input
                  id="profile-death-date"
                  type="date"
                  max={todayVnDate}
                  value={deathDate}
                  onChange={(e) => setDeathDate(e.target.value)}
                />
              </FormField>
              <FormField label="Loại lịch ngày giỗ" htmlFor="profile-death-calendar">
                <select
                  id="profile-death-calendar"
                  className="select-input"
                  value={deathCalendar}
                  onChange={(e) => setDeathCalendar(e.target.value as CalendarType)}
                >
                  <option value="LUNAR">Âm lịch</option>
                  <option value="SOLAR">Dương lịch</option>
                </select>
              </FormField>
            </div>
          )}

          {modalMode === 'create' && status === 'DECEASED' && (
            <FormField label="Loại lịch ngày giỗ" htmlFor="profile-death-calendar">
              <select
                id="profile-death-calendar"
                className="select-input"
                value={deathCalendar}
                onChange={(e) => setDeathCalendar(e.target.value as CalendarType)}
              >
                <option value="LUNAR">Âm lịch</option>
                <option value="SOLAR">Dương lịch</option>
              </select>
            </FormField>
          )}

          <FormField
            label="Tiểu sử ngắn"
            htmlFor="profile-bio"
            hint={
              isBioPrivateOnEdit
                ? 'Đang ẩn theo cài đặt riêng tư của thành viên — giữ nguyên khi gửi đề nghị'
                : undefined
            }
          >
            <textarea
              id="profile-bio"
              className="textarea-input"
              maxLength={1000}
              disabled={isBioPrivateOnEdit}
              placeholder={
                isBioPrivateOnEdit
                  ? 'Đã ẩn theo cài đặt riêng tư của thành viên'
                  : 'Ghi chú ngắn về vai vế, quê quán...'
              }
              value={bio}
              onChange={(e) => setBio(e.target.value)}
            />
          </FormField>

          <FormField
            label="Ảnh chân dung trên cây gia phả (tùy chọn)"
            hint={
              isPortraitPrivateOnEdit
                ? 'Đang ẩn theo cài đặt riêng tư của thành viên — giữ nguyên khi gửi đề nghị'
                : 'Ảnh chân dung hiển thị trên nút cây gia phả và chi tiết hồ sơ (JPEG, PNG, WebP ≤ 5MB).'
            }
          >
            <div className="avatar-upload-row">
              <Avatar
                src={
                  isPortraitPrivateOnEdit || portraitMediaId === null
                    ? null
                    : (portraitPreviewUrl ?? existingPortraitUrl)
                }
                name={fullName || editingProfile?.fullName || 'Thành viên'}
                size="lg"
              />
              <div className="row-wrap">
                <input
                  ref={portraitInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="visually-hidden"
                  aria-label="Chọn ảnh chân dung hồ sơ"
                  disabled={isPortraitPrivateOnEdit}
                  onChange={(e) => void onSelectPortraitFile(e)}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={isPortraitPrivateOnEdit}
                  isLoading={uploadingPortrait}
                  onClick={() => portraitInputRef.current?.click()}
                >
                  <Upload size={14} aria-hidden="true" />
                  {portraitPreviewUrl || (existingPortraitUrl && portraitMediaId !== null)
                    ? 'Chọn ảnh khác'
                    : 'Tải ảnh chân dung'}
                </Button>
                {!isPortraitPrivateOnEdit &&
                  ((modalMode === 'edit' &&
                    Boolean(editingProfile?.portraitMediaId) &&
                    portraitMediaId !== null) ||
                    (modalMode === 'create' && Boolean(portraitMediaId))) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={uploadingPortrait}
                      onClick={() => {
                        setPortraitMediaId(modalMode === 'edit' ? null : undefined);
                        setPortraitPreviewUrl(null);
                      }}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      {modalMode === 'edit' ? 'Đề nghị gỡ ảnh' : 'Bỏ ảnh đã chọn'}
                    </Button>
                  )}
                {!isPortraitPrivateOnEdit &&
                  modalMode === 'edit' &&
                  portraitMediaId !== undefined && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={uploadingPortrait}
                      onClick={() => {
                        setPortraitMediaId(undefined);
                        setPortraitPreviewUrl(null);
                      }}
                    >
                      {portraitMediaId === null
                        ? 'Hoàn tác gỡ ảnh'
                        : editingProfile?.portraitMediaId
                          ? 'Giữ ảnh hiện tại'
                          : 'Bỏ ảnh đã chọn'}
                    </Button>
                  )}
              </div>
            </div>
          </FormField>

          <FormField
            label="Lý do & minh chứng đề nghị"
            htmlFor="profile-proposal-reason"
            errorId="profile-proposal-reason-error"
            required
            error={reasonError}
            hint="Ví dụ: Đối chiếu theo gia phả giấy hoặc giấy khai sinh"
          >
            <textarea
              ref={proposalReasonRef}
              id="profile-proposal-reason"
              className="textarea-input"
              maxLength={1000}
              placeholder="Nêu rõ lý do và căn cứ đối chiếu..."
              value={proposalReason}
              aria-invalid={Boolean(reasonError)}
              aria-describedby={reasonError ? 'profile-proposal-reason-error' : undefined}
              onChange={(e) => {
                setProposalReason(e.target.value);
                if (reasonError) setReasonError(undefined);
              }}
            />
          </FormField>

          {formError && (
            <div role="alert" className="alert alert-error stack-sm">
              <span>{formError}</span>
              {conflictDetected && (
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    isLoading={reloadingLatest}
                    onClick={() => void reloadLatestProfile()}
                  >
                    Tải lại phiên bản mới nhất
                  </Button>
                </div>
              )}
            </div>
          )}
        </form>
      </Modal>

      {/* Modal 2: Đề nghị ghi nhận qua đời */}
      <Modal
        isOpen={Boolean(deathProfile)}
        onClose={() => setDeathProfile(null)}
        title={`Ghi nhận qua đời: ${deathProfile?.fullName ?? ''}`}
        footer={
          <div className="form-actions">
            <Button variant="secondary" onClick={() => setDeathProfile(null)}>
              Hủy
            </Button>
            <Button
              type="submit"
              form="profile-death-form"
              isLoading={proposeDeathMutation.isPending}
            >
              Gửi đề nghị duyệt
            </Button>
          </div>
        }
      >
        <form id="profile-death-form" onSubmit={handleSubmitDeath} noValidate className="stack-sm">
          <div className="alert alert-info">
            Đề nghị đi qua luồng phê duyệt. Hồ sơ và tài khoản liên kết{' '}
            <strong>chưa thay đổi</strong> cho đến khi được phê duyệt.
          </div>

          <div className="grid-2">
            <FormField label="Ngày mất" htmlFor="profile-mark-death-date" required>
              <Input
                ref={deathDateRef}
                id="profile-mark-death-date"
                type="date"
                max={todayVnDate}
                value={deathRecordDate}
                onChange={(e) => setDeathRecordDate(e.target.value)}
              />
            </FormField>

            <FormField label="Loại lịch" htmlFor="profile-mark-death-calendar">
              <select
                id="profile-mark-death-calendar"
                className="select-input"
                value={deathRecordCalendar}
                onChange={(e) => setDeathRecordCalendar(e.target.value as CalendarType)}
              >
                <option value="LUNAR">Âm lịch</option>
                <option value="SOLAR">Dương lịch</option>
              </select>
            </FormField>
          </div>

          <FormField label="Nơi an táng (tùy chọn)" htmlFor="profile-mark-death-burial">
            <Input
              id="profile-mark-death-burial"
              placeholder="Ví dụ: Nghĩa trang gia tộc..."
              value={deathBurialPlace}
              onChange={(e) => setDeathBurialPlace(e.target.value)}
            />
          </FormField>

          <FormField label="Lý do / căn cứ xác nhận" htmlFor="profile-mark-death-reason" required>
            <textarea
              ref={deathReasonRef}
              id="profile-mark-death-reason"
              className="textarea-input"
              placeholder="Gia đình báo tin buồn và cung cấp căn cứ đối chiếu..."
              value={deathRecordReason}
              onChange={(e) => setDeathRecordReason(e.target.value)}
            />
          </FormField>

          {deathRecordError && (
            <div role="alert" className="alert alert-error">
              {deathRecordError}
            </div>
          )}
        </form>
      </Modal>

      {/* Modal 3: Đề nghị ẩn hồ sơ (REMOVE_PROFILE) */}
      <Modal
        isOpen={Boolean(removingProfile)}
        onClose={() => setRemovingProfile(null)}
        title="Đề nghị ẩn hồ sơ thành viên"
        footer={
          <div className="form-actions">
            <Button variant="secondary" onClick={() => setRemovingProfile(null)}>
              Hủy
            </Button>
            <Button
              type="submit"
              form="profile-remove-form"
              variant="danger"
              isLoading={proposeRemoveMutation.isPending}
            >
              Gửi đề nghị ẩn hồ sơ
            </Button>
          </div>
        }
      >
        <form
          id="profile-remove-form"
          onSubmit={handleSubmitRemove}
          noValidate
          className="stack-sm"
        >
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.94rem' }}>
            Sau khi được phê duyệt, hồ sơ <strong>{removingProfile?.fullName}</strong> sẽ chuyển
            sang <strong>Khuyết danh</strong> nhưng vẫn giữ nguyên liên kết phả hệ trên cây.
          </p>
          <FormField label="Lý do đề nghị ẩn hồ sơ" htmlFor="profile-remove-reason" required>
            <textarea
              ref={removeReasonRef}
              id="profile-remove-reason"
              className="textarea-input"
              placeholder="Nêu rõ lý do cần ẩn thông tin hồ sơ này..."
              value={removeReason}
              onChange={(e) => setRemoveReason(e.target.value)}
            />
          </FormField>
          {removeError && (
            <div role="alert" className="alert alert-error">
              {removeError}
            </div>
          )}
        </form>
      </Modal>

      <ProfileDetailDrawer
        profileId={focusProfileId}
        onClose={closeFocusDrawer}
        onNavigateProfile={openFocusDrawer}
      />
    </div>
  );
}
