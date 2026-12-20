import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { ProfileDetailDrawer } from '../../components/genealogy/ProfileDetailDrawer';
import { Button, FormField, Input, Modal, Table, useToast } from '../../components/ui';
import { ApiError } from '../../lib/api';
import {
  genealogyApi,
  type CalendarType,
  type Gender,
  type MemberProfile,
  type MemberStatus,
} from '../../lib/genealogy-api';
import { canManageBranch, getManagedBranchIds, isClanHead, useMe } from '../../lib/me';

function formatDateInput(iso: string | null): string {
  if (!iso) return '';
  return iso.slice(0, 10);
}

function genderLabel(gender: Gender): string {
  if (gender === 'MALE') return 'Nam';
  if (gender === 'FEMALE') return 'Nữ';
  return 'Khác';
}

export function ProfilesPage() {
  const { user } = useMe();
  const clanHead = isClanHead(user);
  const managedBranchIds = getManagedBranchIds(user);
  const canCreateAny = clanHead || managedBranchIds.length > 0;
  const toast = useToast();
  const queryClient = useQueryClient();

  const [searchParams, setSearchParams] = useSearchParams();
  const focusProfileId = searchParams.get('focus');

  function closeFocusDrawer() {
    const next = new URLSearchParams(searchParams);
    next.delete('focus');
    setSearchParams(next, { replace: true });
  }

  function openFocusDrawer(id: string) {
    const next = new URLSearchParams(searchParams);
    next.set('focus', id);
    setSearchParams(next, { replace: true });
  }
  const [search, setSearch] = useState(() => searchParams.get('q') ?? '');

  useEffect(() => {
    const q = searchParams.get('q');
    if (q !== null) {
      setSearch(q);
    }
  }, [searchParams]);
  const [branchFilter, setBranchFilter] = useState('');
  const [generationFilter, setGenerationFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<MemberStatus | ''>('');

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
  const [nameError, setNameError] = useState<string | undefined>();
  const [conflictDetected, setConflictDetected] = useState(false);
  const [reloadingLatest, setReloadingLatest] = useState(false);
  const [formError, setFormError] = useState('');
  const [deletingProfile, setDeletingProfile] = useState<MemberProfile | null>(null);
  const fullNameRef = useRef<HTMLInputElement>(null);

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

  const profilesQuery = useQuery({
    queryKey: [
      'profiles',
      { search, branchFilter, generationFilter: parsedGenerationFilter, statusFilter },
    ],
    queryFn: () =>
      genealogyApi.listProfiles({
        limit: 100,
        search: search || undefined,
        branchId: branchFilter || undefined,
        generation: parsedGenerationFilter,
        status: statusFilter || undefined,
      }),
  });

  const branchNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of branchesQuery.data?.items ?? []) {
      map.set(b.id, b.name);
    }
    return map;
  }, [branchesQuery.data]);

  const selectableBranches = useMemo(() => {
    const list = branchesQuery.data?.items ?? [];
    if (clanHead) return list;
    return list.filter((b) => managedBranchIds.includes(b.id));
  }, [branchesQuery.data, clanHead, managedBranchIds]);

  const createMutation = useMutation({
    mutationFn: () =>
      genealogyApi.createProfile({
        fullName: fullName.trim(),
        gender,
        ...(branchId ? { branchId } : {}),
        ...(generation ? { generation: Number(generation) } : {}),
        status,
        ...(birthDate ? { birthDate } : {}),
        ...(status === 'DECEASED' && deathDate ? { deathDate, deathCalendar } : {}),
        ...(bio.trim() ? { bio: bio.trim() } : {}),
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['profiles'] }),
        queryClient.invalidateQueries({ queryKey: ['branches'] }),
      ]);
      toast.show('success', 'Đã tạo hồ sơ thành viên mới.');
      setModalMode(null);
    },
    onError: (err: Error) => setFormError(err.message),
  });

  const isBirthDatePrivateOnEdit =
    modalMode === 'edit' && Boolean(editingProfile?.personalFields?.birthDate?.isPrivate);
  const isBioPrivateOnEdit =
    modalMode === 'edit' && Boolean(editingProfile?.personalFields?.bio?.isPrivate);

  const updateMutation = useMutation({
    mutationFn: () => {
      if (!editingProfile) throw new Error('Thiếu hồ sơ đang sửa');
      return genealogyApi.updateProfile(editingProfile.id, {
        expectedUpdatedAt: editingProfile.updatedAt,
        fullName: fullName.trim(),
        gender,
        branchId: branchId || null,
        generation: generation ? Number(generation) : null,
        status,
        ...(isBirthDatePrivateOnEdit ? {} : { birthDate: birthDate || null }),
        deathDate: status === 'DECEASED' && deathDate ? deathDate : null,
        deathCalendar: status === 'DECEASED' ? deathCalendar : null,
        ...(isBioPrivateOnEdit ? {} : { bio: bio.trim() || null }),
      });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['profiles'] }),
        queryClient.invalidateQueries({ queryKey: ['branches'] }),
      ]);
      toast.show('success', 'Đã cập nhật hồ sơ thành viên.');
      setModalMode(null);
    },
    onError: async (err: Error) => {
      if (err instanceof ApiError && err.status === 409) {
        await queryClient.invalidateQueries({ queryKey: ['profiles'] });
        setConflictDetected(true);
        setFormError(
          'Hồ sơ vừa được người khác cập nhật. Nhấn "Tải lại và bỏ thay đổi chưa lưu" bên dưới để cập nhật dữ liệu mới trước khi lưu.',
        );
        return;
      }
      setConflictDetected(false);
      setFormError(err.message);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (profile: MemberProfile) =>
      genealogyApi.softDeleteProfile(profile.id, profile.updatedAt),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['profiles'] }),
        queryClient.invalidateQueries({ queryKey: ['branches'] }),
      ]);
      toast.show(
        'info',
        'Đã ẩn thông tin hồ sơ sang trạng thái Khuyết danh và giữ nguyên liên kết trên cây.',
      );
      setDeletingProfile(null);
    },
    onError: (err: Error) => toast.show('error', err.message),
  });

  function openCreate() {
    setFormError('');
    setNameError(undefined);
    setConflictDetected(false);
    setEditingProfile(null);
    setFullName('');
    setGender('MALE');
    setBranchId(clanHead ? '' : (managedBranchIds[0] ?? ''));
    setGeneration('');
    setStatus('ALIVE');
    setBirthDate('');
    setDeathDate('');
    setDeathCalendar('LUNAR');
    setBio('');
    setModalMode('create');
  }

  function openEdit(profile: MemberProfile) {
    setFormError('');
    setNameError(undefined);
    setConflictDetected(false);
    setEditingProfile(profile);
    setFullName(profile.fullName);
    setGender(profile.gender);
    setBranchId(profile.branchId ?? '');
    setGeneration(profile.generation ? String(profile.generation) : '');
    setStatus(profile.status === 'DECEASED' ? 'DECEASED' : 'ALIVE');
    setBirthDate(formatDateInput(profile.birthDate));
    setDeathDate(formatDateInput(profile.deathDate));
    setDeathCalendar(profile.deathCalendar ?? 'LUNAR');
    setBio(profile.bio ?? '');
    setModalMode('edit');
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
      createMutation.mutate();
    } else if (modalMode === 'edit') {
      updateMutation.mutate();
    }
  }

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1 className="page-title">Hồ sơ Thành viên</h1>
          <p className="page-subtitle">
            Quản lý thông tin các thành viên trong dòng họ và phạm vi chi được phân công.
          </p>
        </div>

        {canCreateAny && <Button onClick={openCreate}>+ Thêm hồ sơ mới</Button>}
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
        <FormField label="Tìm theo họ tên">
          <Input
            placeholder="Nhập họ tên..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </FormField>

        <FormField label="Lọc theo chi">
          <select
            className="select-input"
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
          >
            <option value="">Tất cả các chi</option>
            {(branchesQuery.data?.items ?? []).map((b) => (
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

        <FormField label="Trạng thái">
          <select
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
          data={profilesQuery.data?.items ?? []}
          rowKey={(p) => p.id}
          emptyText="Không tìm thấy hồ sơ phù hợp."
          columns={[
            {
              key: 'fullName',
              header: 'Họ và tên',
              render: (p) => (
                <div>
                  <strong>{p.status === 'REMOVED' ? 'Khuyết danh' : p.fullName}</strong>
                  {p.status === 'REMOVED' && (
                    <div className="tree-node-meta">(Tên cũ: {p.fullName})</div>
                  )}
                  {p.bio && p.status !== 'REMOVED' && <div className="tree-node-meta">{p.bio}</div>}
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
              header: 'Thao tác',
              render: (p) => {
                const editable = p.status !== 'REMOVED' && canManageBranch(user, p.branchId);
                if (!editable) return <span className="tree-node-meta">—</span>;
                const canSoftDelete = !(clanHead && p.id === user?.profileId);
                return (
                  <div className="row-wrap" style={{ gap: 6 }}>
                    <Button size="sm" variant="ghost" onClick={() => openEdit(p)}>
                      Sửa
                    </Button>
                    {canSoftDelete && (
                      <Button size="sm" variant="danger" onClick={() => setDeletingProfile(p)}>
                        Ẩn hồ sơ
                      </Button>
                    )}
                  </div>
                );
              },
            },
          ]}
        />
      </div>

      <Modal
        isOpen={modalMode !== null}
        onClose={() => setModalMode(null)}
        title={modalMode === 'create' ? 'Thêm hồ sơ thành viên' : 'Chỉnh sửa hồ sơ thành viên'}
        footer={
          <div className="form-actions">
            <Button variant="secondary" onClick={() => setModalMode(null)}>
              Hủy
            </Button>
            <Button
              type="submit"
              form="profile-form"
              isLoading={createMutation.isPending || updateMutation.isPending}
            >
              {modalMode === 'create' ? 'Tạo hồ sơ' : 'Lưu cập nhật'}
            </Button>
          </div>
        }
      >
        <form id="profile-form" onSubmit={handleSubmit} noValidate className="stack-sm">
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
            <FormField label="Giới tính">
              <select
                className="select-input"
                value={gender}
                onChange={(e) => setGender(e.target.value as Gender)}
              >
                <option value="MALE">Nam</option>
                <option value="FEMALE">Nữ</option>
                <option value="OTHER">Khác</option>
              </select>
            </FormField>

            <FormField label="Đời / Thế hệ" hint="Để trống nếu muốn tự suy khi nối quan hệ">
              <Input
                type="number"
                min={1}
                max={50}
                value={generation}
                onChange={(e) => setGeneration(e.target.value)}
              />
            </FormField>
          </div>

          <div className="grid-2">
            <FormField label="Thuộc chi">
              <select
                className="select-input"
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
              >
                {clanHead && <option value="">— Chưa gán chi / Toàn họ —</option>}
                {selectableBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField label="Tình trạng">
              <select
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
          </div>

          <div className="grid-2">
            <FormField
              label="Ngày sinh"
              hint={
                isBirthDatePrivateOnEdit
                  ? 'Đang ẩn theo cài đặt riêng tư (Chỉ tôi) của thành viên — giữ nguyên khi lưu'
                  : undefined
              }
            >
              <Input
                type="date"
                value={birthDate}
                disabled={isBirthDatePrivateOnEdit}
                onChange={(e) => setBirthDate(e.target.value)}
              />
            </FormField>

            {status === 'DECEASED' && (
              <FormField label="Ngày mất">
                <Input
                  type="date"
                  value={deathDate}
                  onChange={(e) => setDeathDate(e.target.value)}
                />
              </FormField>
            )}
          </div>

          {status === 'DECEASED' && (
            <FormField label="Loại lịch ngày giỗ">
              <select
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
            hint={
              isBioPrivateOnEdit
                ? 'Đang ẩn theo cài đặt riêng tư (Chỉ tôi) của thành viên — giữ nguyên khi lưu'
                : undefined
            }
          >
            <textarea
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
                    Tải lại và bỏ thay đổi chưa lưu
                  </Button>
                </div>
              )}
            </div>
          )}
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(deletingProfile)}
        onClose={() => setDeletingProfile(null)}
        title="Xác nhận ẩn hồ sơ thành viên"
        footer={
          <div className="form-actions">
            <Button variant="secondary" onClick={() => setDeletingProfile(null)}>
              Hủy
            </Button>
            <Button
              variant="danger"
              isLoading={deleteMutation.isPending}
              onClick={() => deletingProfile && deleteMutation.mutate(deletingProfile)}
            >
              Xác nhận ẩn hồ sơ
            </Button>
          </div>
        }
      >
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.94rem' }}>
          Hồ sơ <strong>{deletingProfile?.fullName}</strong> sẽ chuyển sang trạng thái{' '}
          <strong>Khuyết danh</strong>. Nút và các liên kết phả hệ vẫn được giữ nguyên để không làm
          đứt cây gia phả.
        </p>
      </Modal>

      <ProfileDetailDrawer
        profileId={focusProfileId}
        onClose={closeFocusDrawer}
        onNavigateProfile={openFocusDrawer}
      />
    </div>
  );
}
