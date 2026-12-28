import { FileEdit, Link2 } from 'lucide-react';
import { FormEvent, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ProfilePicker } from '../../components/genealogy/ProfilePicker';
import { Button, FormField, Input, Spinner, Table, useToast } from '../../components/ui';
import {
  fetchAllBranches,
  genealogyApi,
  type MemberProfile,
  type RelationType,
} from '../../lib/genealogy-api';
import { updateRequestsApi } from '../../lib/update-requests-api';

export function RelationshipsPage() {
  const toast = useToast();
  const queryClient = useQueryClient();

  const [type, setType] = useState<RelationType>('PARENT_CHILD');
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [formError, setFormError] = useState('');
  const reasonRef = useRef<HTMLInputElement>(null);

  const profilesQuery = useInfiniteQuery({
    queryKey: ['profiles', 'relationships-page'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => genealogyApi.listProfiles({ limit: 100, cursor: pageParam }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const branchesQuery = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: () => fetchAllBranches(),
  });

  const relationshipsQuery = useQuery({
    queryKey: ['relationships'],
    queryFn: () => genealogyApi.listRelationships(),
  });

  const profiles = useMemo(
    () => profilesQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [profilesQuery.data],
  );
  const activeProfiles = useMemo(() => profiles.filter((p) => p.status !== 'REMOVED'), [profiles]);
  const relationships = relationshipsQuery.data ?? [];

  const profileById = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  const branchNameById = useMemo(
    () => new Map((branchesQuery.data ?? []).map((b) => [b.id, b.name])),
    [branchesQuery.data],
  );

  const generations = useMemo(() => {
    const groups = new Map<number, MemberProfile[]>();
    for (const p of profiles) {
      const gen = p.generation ?? 0;
      const list = groups.get(gen) ?? [];
      list.push(p);
      groups.set(gen, list);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => {
      if (a === 0) return 1;
      if (b === 0) return -1;
      return a - b;
    });
  }, [profiles]);

  const relationsByProfile = useMemo(() => {
    const map = new Map<string, { parents: string[]; spouses: string[]; childrenCount: number }>();
    for (const p of profiles) {
      map.set(p.id, { parents: [], spouses: [], childrenCount: 0 });
    }
    for (const r of relationships) {
      if (!r.active) continue;
      const fromEntry = map.get(r.fromId);
      const toEntry = map.get(r.toId);
      const fromName =
        profileById.get(r.fromId)?.status === 'REMOVED'
          ? 'Khuyết danh'
          : (profileById.get(r.fromId)?.fullName ?? '?');
      const toName =
        profileById.get(r.toId)?.status === 'REMOVED'
          ? 'Khuyết danh'
          : (profileById.get(r.toId)?.fullName ?? '?');
      if (r.type === 'PARENT_CHILD') {
        if (toEntry) toEntry.parents.push(fromName);
        if (fromEntry) fromEntry.childrenCount += 1;
      } else {
        if (fromEntry) fromEntry.spouses.push(toName);
        if (toEntry) toEntry.spouses.push(fromName);
      }
    }
    return map;
  }, [profiles, relationships, profileById]);

  const proposeRelationMutation = useMutation({
    mutationFn: () =>
      updateRequestsApi.createRequest({
        type: 'ADD_RELATIVE',
        subjectId: fromId,
        proposed: {
          operation: 'CREATE_RELATIONSHIP',
          relationship: {
            type,
            fromId,
            toId,
            ...(startDate ? { startDate } : {}),
          },
        },
        reason: reason.trim(),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['profile-update-requests'] });
      toast.show(
        'success',
        'Đã gửi đề nghị thêm quan hệ phả hệ. Cây gia phả sẽ cập nhật sau khi được phê duyệt.',
      );
      setFromId('');
      setToId('');
      setStartDate('');
      setReason('');
      setFormError('');
    },
    onError: (err: Error) => setFormError(err.message),
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError('');
    if (!fromId || !toId) {
      setFormError('Vui lòng chọn đầy đủ hai hồ sơ cần liên kết.');
      return;
    }
    if (fromId === toId) {
      setFormError('Không thể tạo quan hệ với chính mình.');
      return;
    }
    if (!reason.trim()) {
      setReasonError('Vui lòng nhập lý do hoặc minh chứng cho đề nghị thêm quan hệ.');
      reasonRef.current?.focus();
      return;
    }
    setReasonError(undefined);
    proposeRelationMutation.mutate();
  }

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1 className="page-title">Quan hệ &amp; Sơ đồ Cây Phả hệ</h1>
          <p className="page-subtitle">
            Gửi đề nghị liên kết cha/mẹ – con hoặc vợ – chồng qua luồng phê duyệt (chặn trùng lặp và
            vòng lặp tổ tiên) và quan sát cấu trúc các đời trong dòng họ.
          </p>
        </div>
        <Link to="/update-requests" className="ui-btn ui-btn--secondary ui-btn--md">
          <FileEdit size={16} aria-hidden="true" />
          Danh sách đề nghị
        </Link>
      </div>

      {(profilesQuery.isError || relationshipsQuery.isError) && (
        <div
          role="alert"
          className="alert alert-error row-wrap"
          style={{ justifyContent: 'space-between' }}
        >
          <span>
            Không tải được dữ liệu phả hệ:{' '}
            {((profilesQuery.error ?? relationshipsQuery.error) as Error)?.message}
          </span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              void profilesQuery.refetch();
              void relationshipsQuery.refetch();
            }}
          >
            Thử lại
          </Button>
        </div>
      )}

      <section className="card stack-md">
        <div className="section-head">
          <span className="section-head-icon" aria-hidden="true">
            <Link2 size={18} />
          </span>
          <div>
            <h2 className="card-title">Đề nghị thêm quan hệ phả hệ mới</h2>
            <p className="section-head-desc">
              Liên kết mới chỉ được áp dụng lên cây gia phả sau khi Trưởng chi / Trưởng họ phê
              duyệt.
            </p>
          </div>
        </div>
        <form onSubmit={handleSubmit} noValidate className="stack-md">
          <div className="grid-2">
            <FormField label="Loại quan hệ" htmlFor="rel-type" required>
              <select
                id="rel-type"
                className="select-input"
                value={type}
                onChange={(e) => setType(e.target.value as RelationType)}
              >
                <option value="PARENT_CHILD">Cha/Mẹ → Con</option>
                <option value="SPOUSE">Vợ ↔ Chồng</option>
              </select>
            </FormField>

            <FormField
              label="Ngày bắt đầu"
              htmlFor="rel-start-date"
              hint="Tùy chọn (ngày cưới...)"
            >
              <Input
                id="rel-start-date"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </FormField>
          </div>

          <div className="grid-2">
            <ProfilePicker
              id="rel-from-id"
              label={type === 'PARENT_CHILD' ? 'Cha / Mẹ' : 'Người thứ nhất'}
              required
              profiles={activeProfiles}
              branchNameById={branchNameById}
              value={fromId}
              excludeId={toId}
              onChange={(val) => {
                setFromId(val);
                if (formError) setFormError('');
              }}
            />

            <ProfilePicker
              id="rel-to-id"
              label={type === 'PARENT_CHILD' ? 'Con' : 'Người thứ hai'}
              required
              profiles={activeProfiles}
              branchNameById={branchNameById}
              value={toId}
              excludeId={fromId}
              onChange={(val) => {
                setToId(val);
                if (formError) setFormError('');
              }}
            />
          </div>

          <FormField
            label="Lý do & minh chứng"
            htmlFor="rel-reason"
            errorId="rel-reason-error"
            required
            error={reasonError}
            hint="Ví dụ: Đối chiếu theo gia phả Chi Trưởng hoặc giấy khai sinh"
          >
            <Input
              ref={reasonRef}
              id="rel-reason"
              placeholder="Nhập lý do đề nghị thêm quan hệ..."
              value={reason}
              hasError={Boolean(reasonError)}
              aria-invalid={Boolean(reasonError)}
              aria-describedby={reasonError ? 'rel-reason-error' : undefined}
              onChange={(e) => {
                setReason(e.target.value);
                if (reasonError) setReasonError(undefined);
                if (formError) setFormError('');
              }}
            />
          </FormField>

          {formError && (
            <div role="alert" className="alert alert-error">
              {formError}
            </div>
          )}

          <div className="form-actions">
            <Button type="submit" isLoading={proposeRelationMutation.isPending}>
              <Link2 size={16} aria-hidden="true" />
              Gửi đề nghị thêm quan hệ
            </Button>
          </div>
        </form>
      </section>

      <section className="card stack-md">
        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <h2 className="card-title" style={{ marginBottom: 0 }}>
            Sơ đồ Phả hệ theo Thế hệ (Xem trước trực quan)
          </h2>
          <div className="row-wrap" style={{ gap: 6 }}>
            <span className="badge badge-success">Còn sống</span>
            <span className="badge badge-accent">Đã mất</span>
            <span className="badge badge-muted">Khuyết danh</span>
          </div>
        </div>

        {profilesQuery.isLoading ? (
          <Spinner fullPage />
        ) : generations.length === 0 ? (
          <p className="page-subtitle">Chưa có hồ sơ nào trên cây.</p>
        ) : (
          <div className="tree-canvas">
            {generations.map(([gen, list]) => (
              <div key={gen} className="tree-generation-row">
                <span className="tree-generation-label">
                  {gen === 0 ? 'Chưa gắn số đời' : `Thế hệ / Đời thứ ${gen}`} · {list.length} thành
                  viên
                </span>
                <div className="tree-nodes-grid">
                  {list.map((p) => {
                    const rel = relationsByProfile.get(p.id);
                    const cls =
                      p.status === 'REMOVED'
                        ? 'tree-node-card removed'
                        : p.status === 'DECEASED'
                          ? 'tree-node-card deceased'
                          : 'tree-node-card';
                    return (
                      <article key={p.id} className={cls}>
                        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                          <span className="tree-node-name">
                            {p.status === 'REMOVED' ? 'Khuyết danh' : p.fullName}
                          </span>
                          <span
                            className={`badge ${
                              p.status === 'ALIVE'
                                ? 'badge-success'
                                : p.status === 'DECEASED'
                                  ? 'badge-accent'
                                  : 'badge-muted'
                            }`}
                          >
                            {p.status === 'ALIVE'
                              ? 'Sống'
                              : p.status === 'DECEASED'
                                ? 'Đã mất'
                                : 'Khuyết danh'}
                          </span>
                        </div>
                        <span className="tree-node-meta">
                          {p.branchId
                            ? (branchNameById.get(p.branchId) ?? 'Chi')
                            : 'Toàn họ / Tổ tiên'}
                        </span>
                        {rel && rel.parents.length > 0 && (
                          <span className="tree-node-meta">Cha/mẹ: {rel.parents.join(', ')}</span>
                        )}
                        {rel && rel.spouses.length > 0 && (
                          <span className="tree-node-meta">Vợ/chồng: {rel.spouses.join(', ')}</span>
                        )}
                        {rel && rel.childrenCount > 0 && (
                          <span className="tree-node-meta">
                            Số con nối trực tiếp: {rel.childrenCount}
                          </span>
                        )}
                      </article>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {profilesQuery.hasNextPage && (
          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <span className="page-subtitle">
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
      </section>

      <section className="card">
        <h2 className="card-title">Danh sách Quan hệ Đang hoạt động ({relationships.length})</h2>
        <Table
          isLoading={relationshipsQuery.isLoading}
          data={relationships}
          rowKey={(r) => r.id}
          emptyText="Chưa có quan hệ phả hệ nào."
          columns={[
            {
              key: 'type',
              header: 'Loại',
              render: (r) => (
                <span
                  className={`badge ${r.type === 'PARENT_CHILD' ? 'badge-brand' : 'badge-info'}`}
                >
                  {r.type === 'PARENT_CHILD' ? 'Cha/Mẹ → Con' : 'Vợ ↔ Chồng'}
                </span>
              ),
            },
            {
              key: 'from',
              header: 'Hồ sơ nguồn',
              render: (r) => {
                const p = profileById.get(r.fromId);
                return p ? (p.status === 'REMOVED' ? 'Khuyết danh' : p.fullName) : r.fromId;
              },
            },
            {
              key: 'to',
              header: 'Hồ sơ đích',
              render: (r) => {
                const p = profileById.get(r.toId);
                return p ? (p.status === 'REMOVED' ? 'Khuyết danh' : p.fullName) : r.toId;
              },
            },
            {
              key: 'startDate',
              header: 'Ngày ghi nhận',
              render: (r) => (r.startDate ? r.startDate.slice(0, 10) : '—'),
            },
          ]}
        />
      </section>
    </div>
  );
}
