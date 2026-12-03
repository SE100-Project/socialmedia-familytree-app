import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Button, FormField, Input, Spinner, Table, useToast } from '../components/ui';
import {
  genealogyApi,
  type Gender,
  type JoinRequestKind,
  type JoinRequestStatus,
} from '../lib/genealogy-api';
import { useMe } from '../lib/me';

type OnboardingView = 'choice' | 'init-clan' | 'join-clan';

function joinStatusLabel(status: JoinRequestStatus): string {
  switch (status) {
    case 'PENDING':
      return 'Chờ duyệt';
    case 'APPROVED':
      return 'Đã duyệt';
    case 'REJECTED':
      return 'Bị từ chối';
    case 'CANCELLED':
      return 'Đã hủy';
    case 'NEED_MORE_INFO':
      return 'Cần bổ sung';
  }
}

export function OnboardingPage() {
  const { user, refreshMe, logout } = useMe();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [view, setView] = useState<OnboardingView>('choice');

  // UI-05: Initialize clan state
  const [clanName, setClanName] = useState('');
  const [clanCode, setClanCode] = useState('');
  const [ancestorName, setAncestorName] = useState('');
  const [ancestorGender, setAncestorGender] = useState<Gender>('MALE');
  const [ancestorStatus, setAncestorStatus] = useState<'DECEASED' | 'ALIVE'>('DECEASED');
  const [creatorName, setCreatorName] = useState('');
  const [creatorGender, setCreatorGender] = useState<Gender>('MALE');
  const [creatorGeneration, setCreatorGeneration] = useState('3');
  const [initError, setInitError] = useState('');
  const [initSubmitting, setInitSubmitting] = useState(false);

  // UI-07: Join request state
  const [joinKind, setJoinKind] = useState<JoinRequestKind>('BY_CLAN_CODE');
  const [referenceCode, setReferenceCode] = useState('');
  const [declaredRelation, setDeclaredRelation] = useState('');
  const [joinError, setJoinError] = useState('');

  // UC-07 Sequence Diagram (Fig. 13 steps 2-8): pre-check whether system is empty before showing init form
  const initStatusQuery = useQuery({
    queryKey: ['clan', 'init-status'],
    queryFn: () => genealogyApi.getClanInitStatus(),
  });

  const joinRequestsQuery = useQuery({
    queryKey: ['join-requests', 'mine'],
    queryFn: () => genealogyApi.listJoinRequests(),
    enabled: view === 'join-clan',
  });

  const createJoinMutation = useMutation({
    mutationFn: () =>
      genealogyApi.createJoinRequest({
        kind: joinKind,
        referenceCode: referenceCode.trim().toUpperCase(),
        ...(declaredRelation.trim() ? { declaredRelation: declaredRelation.trim() } : {}),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['join-requests'] });
      toast.show(
        'success',
        'Đã gửi yêu cầu xin gia nhập. Vui lòng chờ Trưởng chi / Trưởng họ duyệt.',
      );
      setReferenceCode('');
      setDeclaredRelation('');
      setJoinError('');
    },
    onError: (err: Error) => setJoinError(err.message),
  });

  const cancelJoinMutation = useMutation({
    mutationFn: (id: string) => genealogyApi.cancelJoinRequest(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['join-requests'] });
      toast.show('info', 'Đã hủy yêu cầu xin gia nhập.');
    },
    onError: (err: Error) => toast.show('error', err.message),
  });

  async function onInitClan(e: FormEvent) {
    e.preventDefault();
    setInitError('');
    if (!clanName.trim() || !ancestorName.trim() || !creatorName.trim()) {
      setInitError('Vui lòng điền đủ tên dòng họ, họ tên cụ tổ và họ tên của bạn.');
      return;
    }

    setInitSubmitting(true);
    try {
      await genealogyApi.createClan({
        name: clanName.trim(),
        ...(clanCode.trim() ? { clanCode: clanCode.trim().toUpperCase() } : {}),
        ancestor: {
          fullName: ancestorName.trim(),
          gender: ancestorGender,
          status: ancestorStatus,
        },
        creator: {
          fullName: creatorName.trim(),
          gender: creatorGender,
          generation: Number(creatorGeneration) || 2,
        },
      });
      toast.show('success', 'Khởi tạo dòng họ thành công! Bạn đã trở thành Trưởng họ.');
      await refreshMe();
      navigate('/', { replace: true });
    } catch (err) {
      setInitError((err as Error).message);
    } finally {
      setInitSubmitting(false);
    }
  }

  function onSubmitJoin(e: FormEvent) {
    e.preventDefault();
    setJoinError('');
    if (!referenceCode.trim()) {
      setJoinError('Vui lòng nhập mã gia phả hoặc mã tài khoản người thân.');
      return;
    }
    createJoinMutation.mutate();
  }

  const initStatus = initStatusQuery.data;
  const canInitialize = initStatus?.canInitialize ?? false;

  return (
    <div className="auth-wrapper">
      <main className="onboarding-card">
        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <div className="row-wrap">
            <span className="app-brand-crest">GP</span>
            <div>
              <h1 className="page-title" style={{ fontSize: '1.35rem' }}>
                Chào mừng đến với Gia Phả Dòng Họ
              </h1>
              <p className="page-subtitle">
                Tài khoản <strong>{user?.phone ?? user?.email ?? user?.id}</strong>
                {user?.accountCode ? ` (${user.accountCode})` : ''} chưa liên kết hồ sơ thành viên.
              </p>
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={logout}>
            Đăng xuất
          </Button>
        </div>

        {initStatusQuery.isLoading ? (
          <Spinner fullPage />
        ) : view === 'choice' ? (
          <section className="stack-md">
            <div className="alert alert-info">
              Chọn một trong hai bước bên dưới để bắt đầu sử dụng hệ thống gia phả (UI-04).
            </div>

            <div className="grid-2">
              <article className="card stack-sm">
                <span className="badge badge-brand" style={{ width: 'fit-content' }}>
                  UC-07 · UI-05
                </span>
                <h2 className="card-title" style={{ marginBottom: 0 }}>
                  Khởi tạo dòng họ mới
                </h2>
                <p className="page-subtitle">
                  Dành cho Trưởng họ đầu tiên thiết lập tên dòng họ, hồ sơ thủy tổ và hồ sơ cá nhân
                  khi hệ thống còn trống.
                </p>
                {!canInitialize && initStatus?.reason && (
                  <div className="alert alert-error">{initStatus.reason}</div>
                )}
                <div style={{ marginTop: 'auto', paddingTop: 8 }}>
                  <Button
                    disabled={!canInitialize}
                    onClick={() => {
                      setInitError('');
                      setView('init-clan');
                    }}
                    fullWidth
                    style={{ background: '#8f1d2c' }}
                  >
                    Khởi tạo dòng họ mới
                  </Button>
                </div>
              </article>

              <article className="card stack-sm">
                <span className="badge badge-info" style={{ width: 'fit-content' }}>
                  UC-04 · UI-07
                </span>
                <h2 className="card-title" style={{ marginBottom: 0 }}>
                  Xin gia nhập gia phả
                </h2>
                <p className="page-subtitle">
                  Gửi yêu cầu gia nhập dòng họ có sẵn bằng <strong>Mã gia phả</strong> hoặc{' '}
                  <strong>Mã tài khoản người thân</strong> và theo dõi trạng thái duyệt.
                </p>
                <div style={{ marginTop: 'auto', paddingTop: 8 }}>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setJoinError('');
                      setView('join-clan');
                    }}
                    fullWidth
                  >
                    Xin gia nhập gia phả
                  </Button>
                </div>
              </article>
            </div>
          </section>
        ) : view === 'init-clan' ? (
          <form onSubmit={onInitClan} className="stack-md">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <h2 className="card-title" style={{ marginBottom: 0 }}>
                Khởi tạo dòng họ mới (UC-07 · UI-05)
              </h2>
              <Button type="button" variant="ghost" size="sm" onClick={() => setView('choice')}>
                ← Quay lại lựa chọn
              </Button>
            </div>

            <div className="card stack-md">
              <h3 className="card-title">1. Thông tin Dòng họ</h3>
              <div className="grid-2">
                <FormField label="Tên dòng họ" required>
                  <Input
                    placeholder="Ví dụ: Dòng họ Nguyễn Văn"
                    value={clanName}
                    onChange={(e) => setClanName(e.target.value)}
                  />
                </FormField>
                <FormField label="Mã gia phả" hint="Tùy chọn (chữ in hoa, số, dấu gạch ngang)">
                  <Input
                    placeholder="Ví dụ: CLAN-NGUYEN-01"
                    value={clanCode}
                    onChange={(e) => setClanCode(e.target.value)}
                  />
                </FormField>
              </div>
            </div>

            <div className="grid-2">
              <div className="card stack-sm">
                <h3 className="card-title">2. Hồ sơ Cụ tổ (Đời 1)</h3>
                <FormField label="Họ và tên cụ tổ" required>
                  <Input
                    placeholder="Ví dụ: Nguyễn Văn Tổ"
                    value={ancestorName}
                    onChange={(e) => setAncestorName(e.target.value)}
                  />
                </FormField>
                <FormField label="Giới tính">
                  <select
                    className="select-input"
                    value={ancestorGender}
                    onChange={(e) => setAncestorGender(e.target.value as Gender)}
                  >
                    <option value="MALE">Nam</option>
                    <option value="FEMALE">Nữ</option>
                    <option value="OTHER">Khác</option>
                  </select>
                </FormField>
                <FormField label="Tình trạng">
                  <select
                    className="select-input"
                    value={ancestorStatus}
                    onChange={(e) => setAncestorStatus(e.target.value as 'DECEASED' | 'ALIVE')}
                  >
                    <option value="DECEASED">Đã mất</option>
                    <option value="ALIVE">Còn sống</option>
                  </select>
                </FormField>
              </div>

              <div className="card stack-sm">
                <h3 className="card-title">3. Hồ sơ của bạn (Trưởng họ)</h3>
                <FormField label="Họ và tên của bạn" required>
                  <Input
                    placeholder="Ví dụ: Nguyễn Minh Quân"
                    value={creatorName}
                    onChange={(e) => setCreatorName(e.target.value)}
                  />
                </FormField>
                <FormField label="Giới tính">
                  <select
                    className="select-input"
                    value={creatorGender}
                    onChange={(e) => setCreatorGender(e.target.value as Gender)}
                  >
                    <option value="MALE">Nam</option>
                    <option value="FEMALE">Nữ</option>
                    <option value="OTHER">Khác</option>
                  </select>
                </FormField>
                <FormField label="Đời / Thế hệ" hint="Mặc định đời 2 trở lên">
                  <Input
                    type="number"
                    min={1}
                    max={50}
                    value={creatorGeneration}
                    onChange={(e) => setCreatorGeneration(e.target.value)}
                  />
                </FormField>
              </div>
            </div>

            {initError && (
              <div role="alert" className="alert alert-error">
                {initError}
              </div>
            )}

            <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
              <Button type="button" variant="secondary" onClick={() => setView('choice')}>
                Hủy bỏ
              </Button>
              <Button type="submit" isLoading={initSubmitting} style={{ background: '#8f1d2c' }}>
                Khởi tạo dòng họ &amp; trở thành Trưởng họ
              </Button>
            </div>
          </form>
        ) : (
          <section className="stack-md">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <h2 className="card-title" style={{ marginBottom: 0 }}>
                Xin gia nhập gia phả (UC-04 · UI-07)
              </h2>
              <Button type="button" variant="ghost" size="sm" onClick={() => setView('choice')}>
                ← Quay lại lựa chọn
              </Button>
            </div>

            <form onSubmit={onSubmitJoin} className="card stack-md">
              <div className="row-wrap" style={{ gap: 16 }}>
                <label className="row-wrap" style={{ gap: 6, cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="joinKind"
                    checked={joinKind === 'BY_CLAN_CODE'}
                    onChange={() => setJoinKind('BY_CLAN_CODE')}
                  />
                  <span>Theo Mã gia phả</span>
                </label>
                <label className="row-wrap" style={{ gap: 6, cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="joinKind"
                    checked={joinKind === 'BY_ACCOUNT_CODE'}
                    onChange={() => setJoinKind('BY_ACCOUNT_CODE')}
                  />
                  <span>Theo Mã tài khoản người thân</span>
                </label>
              </div>

              <div className="grid-2">
                <FormField
                  label={joinKind === 'BY_CLAN_CODE' ? 'Mã gia phả' : 'Mã tài khoản người thân'}
                  required
                  hint={
                    joinKind === 'BY_CLAN_CODE'
                      ? 'Ví dụ: CLAN-NGUYEN-DG'
                      : 'Ví dụ: ACC00001 (mã tài khoản người thân đã trong họ)'
                  }
                >
                  <Input
                    placeholder={joinKind === 'BY_CLAN_CODE' ? 'CLAN-NGUYEN-DG' : 'ACC00001'}
                    value={referenceCode}
                    onChange={(e) => setReferenceCode(e.target.value)}
                  />
                </FormField>

                <FormField label="Quan hệ / Vai vế đề nghị" hint="Ví dụ: Con, Cháu, Dâu, Rể...">
                  <Input
                    placeholder="Ví dụ: Con trai ông Nguyễn Văn Bình"
                    value={declaredRelation}
                    onChange={(e) => setDeclaredRelation(e.target.value)}
                  />
                </FormField>
              </div>

              {joinError && (
                <div role="alert" className="alert alert-error">
                  {joinError}
                </div>
              )}

              <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
                <Button
                  type="submit"
                  isLoading={createJoinMutation.isPending}
                  style={{ background: '#8f1d2c' }}
                >
                  Gửi yêu cầu gia nhập
                </Button>
              </div>
            </form>

            <div className="card stack-sm">
              <h3 className="card-title" style={{ marginBottom: 0 }}>
                Trạng thái yêu cầu đã gửi
              </h3>
              <Table
                isLoading={joinRequestsQuery.isLoading}
                data={joinRequestsQuery.data ?? []}
                rowKey={(r) => r.id}
                emptyText="Bạn chưa gửi yêu cầu gia nhập nào."
                columns={[
                  {
                    key: 'kind',
                    header: 'Hình thức',
                    render: (r) =>
                      r.kind === 'BY_CLAN_CODE' ? 'Mã gia phả' : 'Mã tài khoản người thân',
                  },
                  {
                    key: 'referenceCode',
                    header: 'Mã tham chiếu',
                    render: (r) => <strong>{r.referenceCode}</strong>,
                  },
                  {
                    key: 'declaredRelation',
                    header: 'Quan hệ khai báo',
                    render: (r) => r.declaredRelation ?? '—',
                  },
                  {
                    key: 'status',
                    header: 'Trạng thái',
                    render: (r) => (
                      <span
                        className={`badge ${
                          r.status === 'PENDING'
                            ? 'badge-accent'
                            : r.status === 'APPROVED'
                              ? 'badge-success'
                              : 'badge-muted'
                        }`}
                      >
                        {joinStatusLabel(r.status)}
                      </span>
                    ),
                  },
                  {
                    key: 'actions',
                    header: 'Thao tác',
                    render: (r) =>
                      r.status === 'PENDING' ? (
                        <Button
                          size="sm"
                          variant="danger"
                          isLoading={cancelJoinMutation.isPending}
                          onClick={() => cancelJoinMutation.mutate(r.id)}
                        >
                          Hủy yêu cầu
                        </Button>
                      ) : (
                        <span className="tree-node-meta">—</span>
                      ),
                  },
                ]}
              />
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
