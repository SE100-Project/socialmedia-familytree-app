import { FormEvent, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, FormField, Input, Modal, Table, useToast } from '../../components/ui';
import { fetchAllBranches, genealogyApi, type BranchView } from '../../lib/genealogy-api';
import { isClanHead, useMe } from '../../lib/me';
import { useCreateIntent } from '../../lib/use-create-intent';

export function BranchesPage() {
  const { user } = useMe();
  const canEdit = isClanHead(user);
  const toast = useToast();
  const queryClient = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState<BranchView | null>(null);
  const [editName, setEditName] = useState('');
  const [editHeadProfileId, setEditHeadProfileId] = useState<string>('');
  const [nameFieldError, setNameFieldError] = useState<string | undefined>();
  const [formError, setFormError] = useState('');

  const createNameRef = useRef<HTMLInputElement>(null);
  const editNameRef = useRef<HTMLInputElement>(null);

  const clanQuery = useQuery({
    queryKey: ['clan'],
    queryFn: () => genealogyApi.getCurrentClan(),
  });

  const branchesQuery = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: () => fetchAllBranches(),
  });

  const profilesQuery = useQuery({
    queryKey: ['profiles', 'all'],
    queryFn: () => genealogyApi.listProfiles({ limit: 100 }),
  });

  const eligibleCandidates = useMemo(() => {
    const items = profilesQuery.data?.items ?? [];
    if (!editing) return [];
    return items.filter(
      (p) =>
        p.status === 'ALIVE' &&
        (p.hasAccount ?? Boolean(p.accountId)) &&
        (p.branchId === null || p.branchId === editing.id),
    );
  }, [profilesQuery.data, editing]);

  const createMutation = useMutation({
    mutationFn: (name: string) => genealogyApi.createBranch(name),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['branches'] }),
        queryClient.invalidateQueries({ queryKey: ['family-tree'] }),
        queryClient.invalidateQueries({ queryKey: ['clan', 'stats'] }),
      ]);
      toast.show('success', 'Đã tạo chi mới thành công.');
      setNewName('');
      setFormError('');
      setCreateOpen(false);
    },
    onError: (err: Error) => setFormError(err.message),
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: { name?: string; branchHeadProfileId?: string | null };
    }) => genealogyApi.updateBranch(id, payload),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['branches'] }),
        queryClient.invalidateQueries({ queryKey: ['profiles'] }),
        queryClient.invalidateQueries({ queryKey: ['family-tree'] }),
        queryClient.invalidateQueries({ queryKey: ['clan', 'stats'] }),
      ]);
      toast.show('success', 'Đã cập nhật thông tin chi.');
      setEditing(null);
      setFormError('');
    },
    onError: (err: Error) => setFormError(err.message),
  });

  function openCreate() {
    setFormError('');
    setNameFieldError(undefined);
    setNewName('');
    setCreateOpen(true);
  }

  useCreateIntent({
    ready: true,
    allowed: canEdit,
    onOpen: openCreate,
  });

  function openEdit(branch: BranchView) {
    setFormError('');
    setNameFieldError(undefined);
    setEditing(branch);
    setEditName(branch.name);
    setEditHeadProfileId(branch.branchHead?.profileId ?? '');
  }

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    setFormError('');
    const trimmed = newName.trim();
    if (!trimmed) {
      setNameFieldError('Vui lòng nhập tên chi.');
      createNameRef.current?.focus();
      return;
    }
    if (trimmed.length > 100) {
      setNameFieldError('Tên chi không được vượt quá 100 ký tự.');
      createNameRef.current?.focus();
      return;
    }
    setNameFieldError(undefined);
    createMutation.mutate(trimmed);
  }

  function handleUpdate(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setFormError('');
    const trimmed = editName.trim();
    if (!trimmed) {
      setNameFieldError('Tên chi không được để trống.');
      editNameRef.current?.focus();
      return;
    }
    if (trimmed.length > 100) {
      setNameFieldError('Tên chi không được vượt quá 100 ký tự.');
      editNameRef.current?.focus();
      return;
    }
    setNameFieldError(undefined);
    updateMutation.mutate({
      id: editing.id,
      payload: {
        name: trimmed,
        branchHeadProfileId: editHeadProfileId ? editHeadProfileId : null,
      },
    });
  }

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1 className="page-title">Quản lý Chi phái</h1>
          <p className="page-subtitle">
            Danh sách các chi trong dòng họ, số lượng thành viên hoạt động và Trưởng chi đương
            nhiệm.
          </p>
        </div>

        {canEdit && <Button onClick={openCreate}>+ Tạo chi mới</Button>}
      </div>

      {clanQuery.data && (
        <div className="card row-wrap" style={{ justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
              Dòng họ hiện tại
            </div>
            <div style={{ fontSize: '1.1rem', fontWeight: 700 }}>{clanQuery.data.name}</div>
          </div>
          <span className="badge badge-brand">Mã gia phả: {clanQuery.data.clanCode}</span>
        </div>
      )}

      {clanQuery.isError && (
        <div
          role="alert"
          className="alert alert-error row-wrap"
          style={{ justifyContent: 'space-between' }}
        >
          <span>Không tải được thông tin dòng họ: {(clanQuery.error as Error).message}</span>
          <Button size="sm" variant="secondary" onClick={() => void clanQuery.refetch()}>
            Thử lại
          </Button>
        </div>
      )}

      {branchesQuery.isError && (
        <div
          role="alert"
          className="alert alert-error row-wrap"
          style={{ justifyContent: 'space-between' }}
        >
          <span>Không tải được danh sách chi: {(branchesQuery.error as Error).message}</span>
          <Button size="sm" variant="secondary" onClick={() => void branchesQuery.refetch()}>
            Thử lại
          </Button>
        </div>
      )}

      {!canEdit && (
        <div className="alert alert-info">
          Bạn đang xem ở chế độ chỉ đọc. Chỉ <strong>Trưởng họ</strong> mới được tạo chi, đổi tên
          hoặc chỉ định Trưởng chi.
        </div>
      )}

      <div className="card">
        <Table
          isLoading={branchesQuery.isLoading}
          data={branchesQuery.data ?? []}
          rowKey={(b) => b.id}
          emptyText="Chưa có chi nào trong dòng họ."
          columns={[
            {
              key: 'name',
              header: 'Tên chi',
              render: (b) => <strong>{b.name}</strong>,
            },
            {
              key: 'head',
              header: 'Trưởng chi đương nhiệm',
              render: (b) =>
                b.branchHead ? (
                  <span className="badge badge-info">
                    {b.branchHead.fullName ?? b.branchHead.accountId}
                  </span>
                ) : (
                  <span className="badge badge-muted">Chưa chỉ định</span>
                ),
            },
            {
              key: 'memberCount',
              header: 'Thành viên hoạt động',
              render: (b) => <span>{b.memberCount} hồ sơ</span>,
            },
            ...(canEdit
              ? [
                  {
                    key: 'actions',
                    header: 'Thao tác',
                    render: (b: BranchView) => (
                      <Button size="sm" variant="ghost" onClick={() => openEdit(b)}>
                        Sửa / Bổ nhiệm
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </div>

      <Modal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Tạo chi phái mới"
        footer={
          <div className="form-actions">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" form="create-branch-form" isLoading={createMutation.isPending}>
              Tạo chi
            </Button>
          </div>
        }
      >
        <form id="create-branch-form" onSubmit={handleCreate} noValidate className="stack-md">
          <FormField
            label="Tên chi"
            htmlFor="create-branch-name"
            errorId="create-branch-name-error"
            required
            hint="Tên chi không được trùng trong cùng dòng họ"
            error={nameFieldError}
          >
            <Input
              ref={createNameRef}
              id="create-branch-name"
              placeholder="Ví dụ: Chi Ba"
              maxLength={100}
              value={newName}
              hasError={Boolean(nameFieldError)}
              aria-invalid={Boolean(nameFieldError)}
              aria-describedby={nameFieldError ? 'create-branch-name-error' : undefined}
              onChange={(e) => {
                setNewName(e.target.value);
                if (nameFieldError) setNameFieldError(undefined);
              }}
            />
          </FormField>
          {formError && (
            <div role="alert" className="alert alert-error">
              {formError}
            </div>
          )}
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={`Cập nhật ${editing?.name ?? 'chi'}`}
        footer={
          <div className="form-actions">
            <Button variant="secondary" onClick={() => setEditing(null)}>
              Hủy
            </Button>
            <Button type="submit" form="edit-branch-form" isLoading={updateMutation.isPending}>
              Lưu thay đổi
            </Button>
          </div>
        }
      >
        <form id="edit-branch-form" onSubmit={handleUpdate} noValidate className="stack-md">
          <FormField
            label="Tên chi"
            htmlFor="edit-branch-name"
            errorId="edit-branch-name-error"
            required
            error={nameFieldError}
          >
            <Input
              ref={editNameRef}
              id="edit-branch-name"
              maxLength={100}
              value={editName}
              hasError={Boolean(nameFieldError)}
              aria-invalid={Boolean(nameFieldError)}
              aria-describedby={nameFieldError ? 'edit-branch-name-error' : undefined}
              onChange={(e) => {
                setEditName(e.target.value);
                if (nameFieldError) setNameFieldError(undefined);
              }}
            />
          </FormField>

          <FormField
            label="Trưởng chi"
            htmlFor="edit-branch-head"
            hint="Chỉ chọn thành viên còn sống đã có tài khoản thuộc chi này hoặc chưa thuộc chi nào."
          >
            <select
              id="edit-branch-head"
              className="select-input"
              disabled={profilesQuery.isLoading}
              value={editHeadProfileId}
              onChange={(e) => setEditHeadProfileId(e.target.value)}
            >
              <option value="">
                {profilesQuery.isLoading
                  ? 'Đang tải danh sách thành viên...'
                  : '— Để trống (chưa có Trưởng chi) —'}
              </option>
              {eligibleCandidates.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.fullName} (Đời {p.generation ?? '?'})
                </option>
              ))}
            </select>
          </FormField>

          {formError && (
            <div role="alert" className="alert alert-error">
              {formError}
            </div>
          )}
        </form>
      </Modal>
    </div>
  );
}
