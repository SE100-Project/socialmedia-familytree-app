import { LogOut, Shield, TreePine, Trees, UserPlus } from 'lucide-react';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ReceivedInvitations } from '../components/Invitations';
import { invitationsEnabled } from '../lib/invitations';
import { useNavigate } from 'react-router-dom';
import { Button, FormField, Input, useToast } from '../components/ui';
import { ApiError, isMockMode } from '../lib/api';
import {
  genealogyApi,
  type Gender,
  type JoinRequestKind,
  type JoinRequestRecord,
  type MyJoinRequestItem,
} from '../lib/genealogy-api';
import { useMe } from '../lib/me';

type OnboardingMode = 'join' | 'create';

type StoredJoinState = {
  request: JoinRequestRecord;
  routedToRole: 'CLAN_HEAD' | 'BRANCH_HEAD';
};

type CreateClanErrors = {
  clanName?: string;
  clanCode?: string;
  ancestorName?: string;
  creatorName?: string;
  creatorGeneration?: string;
};

const CLAN_CODE_REGEX = /^[A-Za-z0-9_-]{1,40}$/;
const MAX_DECLARED_RELATION_LENGTH = 200;

function getPendingKey(userId: string) {
  return `onboarding:pendingJoin:${userId}`;
}

function loadStoredJoin(userId: string | undefined): StoredJoinState | null {
  if (!userId) return null;
  try {
    const raw = sessionStorage.getItem(getPendingKey(userId));
    return raw ? (JSON.parse(raw) as StoredJoinState) : null;
  } catch {
    return null;
  }
}

function saveStoredJoin(userId: string | undefined, value: StoredJoinState | null) {
  if (!userId) return;
  try {
    if (value) sessionStorage.setItem(getPendingKey(userId), JSON.stringify(value));
    else sessionStorage.removeItem(getPendingKey(userId));
  } catch {
    /* bỏ qua nếu sessionStorage bị chặn */
  }
}

function formatOnboardingError(err: unknown): string {
  if (err instanceof TypeError || (err instanceof Error && err.message === 'Failed to fetch')) {
    return 'Không thể kết nối đến máy chủ. Vui lòng kiểm tra lại mạng.';
  }
  if (err instanceof ApiError) {
    if (err.status >= 500) return 'Hệ thống đang bận. Vui lòng thử lại sau.';
    return err.message;
  }
  return err instanceof Error && err.message
    ? err.message
    : 'Đã có lỗi xảy ra. Vui lòng thử lại.';
}

export function OnboardingPage() {
  const { user, refreshMe, logout, loggingOut } = useMe();
  const navigate = useNavigate();
  const toast = useToast();

  const [mode, setMode] = useState<OnboardingMode>('join');

  // Join Clan (UC-04) state
  const [joinKind, setJoinKind] = useState<JoinRequestKind>('BY_CLAN_CODE');
  const [referenceCode, setReferenceCode] = useState('');
  const [declaredRelation, setDeclaredRelation] = useState('');
  const [joinRelationError, setJoinRelationError] = useState<string | undefined>();
  const [joinRefError, setJoinRefError] = useState<string | undefined>();
  const [joinError, setJoinError] = useState('');
  const [joinSubmitting, setJoinSubmitting] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [pendingJoin, setPendingJoin] = useState<StoredJoinState | null>(() =>
    loadStoredJoin(user?.id),
  );
  const [latestRejected, setLatestRejected] = useState<MyJoinRequestItem | null>(null);
  const referenceCodeRef = useRef<HTMLInputElement>(null);

  // Create Clan (UC-07) state
  const [clanName, setClanName] = useState('');
  const [clanCode, setClanCode] = useState('');
  const [ancestorName, setAncestorName] = useState('');
  const [ancestorGender, setAncestorGender] = useState<Gender>('MALE');
  const [ancestorStatus, setAncestorStatus] = useState<'DECEASED' | 'ALIVE'>('DECEASED');
  const [creatorName, setCreatorName] = useState(() => user?.displayName ?? '');
  const [creatorGender, setCreatorGender] = useState<Gender>('MALE');
  const [creatorGeneration, setCreatorGeneration] = useState('3');
  const [createErrors, setCreateErrors] = useState<CreateClanErrors>({});
  const [createError, setCreateError] = useState('');
  const [createSubmitting, setCreateSubmitting] = useState(false);

  const clanNameRef = useRef<HTMLInputElement>(null);
  const clanCodeRef = useRef<HTMLInputElement>(null);
  const ancestorNameRef = useRef<HTMLInputElement>(null);
  const creatorNameRef = useRef<HTMLInputElement>(null);
  const creatorGenerationRef = useRef<HTMLInputElement>(null);
  const joinTabRef = useRef<HTMLButtonElement>(null);
  const createTabRef = useRef<HTMLButtonElement>(null);

  function onTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      setMode('create');
      createTabRef.current?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      setMode('join');
      joinTabRef.current?.focus();
    }
  }

  const syncMyJoinRequests = useCallback(
    async (options?: { showFeedback?: boolean }) => {
      if (!user?.id) return;
      try {
        const requests = await genealogyApi.listMyJoinRequests();
        const activePending = requests.find((item) => item.status === 'PENDING');
        if (activePending) {
          const nextStored: StoredJoinState = {
            request: activePending,
            routedToRole: activePending.routing?.routedToRole ?? 'CLAN_HEAD',
          };
          setPendingJoin(nextStored);
          setLatestRejected(null);
          saveStoredJoin(user.id, nextStored);
          if (options?.showFeedback) {
            toast.show('info', 'Yêu cầu gia nhập của bạn hiện vẫn đang chờ duyệt.');
          }
          return;
        }

        setPendingJoin(null);
        saveStoredJoin(user.id, null);

        const latest = requests[0] ?? null;
        if (latest?.status === 'APPROVED') {
          setLatestRejected(null);
          await refreshMe();
          if (options?.showFeedback) {
            toast.show('success', 'Yêu cầu gia nhập của bạn đã được phê duyệt!');
          }
          navigate('/', { replace: true });
          return;
        }

        if (latest?.status === 'REJECTED') {
          setLatestRejected(latest);
          if (options?.showFeedback) {
            toast.show(
              'info',
              latest.decision?.reason
                ? `Yêu cầu đã bị từ chối: ${latest.decision.reason}`
                : 'Yêu cầu gia nhập gần nhất của bạn đã bị từ chối. Bạn có thể gửi lại yêu cầu mới.',
            );
          }
          return;
        }

        setLatestRejected(null);
        if (options?.showFeedback) {
          await refreshMe();
          toast.show('info', 'Đã cập nhật trạng thái yêu cầu mới nhất.');
        }
      } catch (err) {
        if (options?.showFeedback) {
          setJoinError(formatOnboardingError(err));
        }
      }
    },
    [navigate, refreshMe, toast, user?.id],
  );

  useEffect(() => {
    setPendingJoin(loadStoredJoin(user?.id));
    setLatestRejected(null);
    void syncMyJoinRequests();
  }, [syncMyJoinRequests, user?.id]);

  async function onSubmitJoin(e: FormEvent) {
    e.preventDefault();
    setJoinError('');
    const trimmedCode = referenceCode.trim();
    if (!trimmedCode) {
      setJoinRefError(
        joinKind === 'BY_CLAN_CODE'
          ? 'Vui lòng nhập mã gia phả của dòng họ.'
          : 'Vui lòng nhập mã tài khoản người thân.',
      );
      referenceCodeRef.current?.focus();
      return;
    }

    setJoinRefError(undefined);
    const trimmedRelation = declaredRelation.trim();
    if (!trimmedRelation) {
      setJoinRelationError(
        joinKind === 'BY_ACCOUNT_CODE'
          ? 'Vui lòng khai báo mối quan hệ với người thân.'
          : 'Vui lòng khai báo vai vế hoặc vị trí đề nghị trong dòng họ.',
      );
      document.getElementById('join-declared-relation')?.focus();
      return;
    }
    if (trimmedRelation.length > MAX_DECLARED_RELATION_LENGTH) {
      setJoinRelationError(
        `Quan hệ khai báo không vượt quá ${MAX_DECLARED_RELATION_LENGTH} ký tự.`,
      );
      document.getElementById('join-declared-relation')?.focus();
      return;
    }

    setJoinRelationError(undefined);
    setJoinSubmitting(true);
    try {
      const res = await genealogyApi.createJoinRequest({
        kind: joinKind,
        referenceCode: trimmedCode.toUpperCase(),
        declaredRelation: trimmedRelation,
      });
      const stored: StoredJoinState = {
        request: res.data,
        routedToRole: res.routing.routedToRole,
      };
      setPendingJoin(stored);
      setLatestRejected(null);
      saveStoredJoin(user?.id, stored);
      toast.show('success', res.message);
    } catch (err) {
      setJoinError(formatOnboardingError(err));
    } finally {
      setJoinSubmitting(false);
    }
  }

  async function onCancelPending() {
    if (!pendingJoin) return;
    setJoinError('');
    setCancelling(true);
    try {
      const res = await genealogyApi.cancelJoinRequest(pendingJoin.request.id);
      setPendingJoin(null);
      saveStoredJoin(user?.id, null);
      toast.show('info', res.message);
    } catch (err) {
      if (err instanceof ApiError && [400, 404, 409].includes(err.status)) {
        setPendingJoin(null);
        saveStoredJoin(user?.id, null);
        await refreshMe();
        toast.show(
          'info',
          'Yêu cầu này đã được xử lý hoặc không còn ở trạng thái chờ duyệt.',
        );
        return;
      }
      setJoinError(formatOnboardingError(err));
    } finally {
      setCancelling(false);
    }
  }

  async function onCheckApproval() {
    setJoinError('');
    setCheckingStatus(true);
    try {
      await syncMyJoinRequests({ showFeedback: true });
    } finally {
      setCheckingStatus(false);
    }
  }

  async function onInitClan(e: FormEvent) {
    e.preventDefault();
    setCreateError('');

    const nextErrors: CreateClanErrors = {};
    if (!clanName.trim()) nextErrors.clanName = 'Vui lòng nhập tên dòng họ.';
    if (clanCode.trim() && !CLAN_CODE_REGEX.test(clanCode.trim())) {
      nextErrors.clanCode = 'Mã gia phả chỉ gồm chữ, số, "_" hoặc "-" (tối đa 40 ký tự).';
    }
    if (!ancestorName.trim()) nextErrors.ancestorName = 'Vui lòng nhập họ tên cụ tổ.';
    if (!creatorName.trim()) nextErrors.creatorName = 'Vui lòng nhập họ tên của bạn.';

    const genNum = Number(creatorGeneration);
    if (!Number.isInteger(genNum) || genNum < 2 || genNum > 50) {
      nextErrors.creatorGeneration = 'Đời / thế hệ của bạn phải là số nguyên từ 2 đến 50.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setCreateErrors(nextErrors);
      if (nextErrors.clanName) clanNameRef.current?.focus();
      else if (nextErrors.clanCode) clanCodeRef.current?.focus();
      else if (nextErrors.ancestorName) ancestorNameRef.current?.focus();
      else if (nextErrors.creatorName) creatorNameRef.current?.focus();
      else if (nextErrors.creatorGeneration) creatorGenerationRef.current?.focus();
      return;
    }

    setCreateErrors({});
    setCreateSubmitting(true);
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
          generation: genNum,
        },
      });
      saveStoredJoin(user?.id, null);
      toast.show('success', 'Khởi tạo dòng họ thành công! Bạn đã trở thành Trưởng họ.');
      await refreshMe();
      navigate('/', { replace: true });
    } catch (err) {
      setCreateError(formatOnboardingError(err));
    } finally {
      setCreateSubmitting(false);
    }
  }

  return (
    <div className="auth-wrapper">
      <main className="onboarding-card">
        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <div className="auth-brand-header">
            <span className="app-brand-crest" aria-hidden="true">
              <Trees size={20} strokeWidth={2.2} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h1 className="page-title" style={{ fontSize: '1.35rem' }}>
                Chào mừng đến với Gia Phả Số
              </h1>
              <p className="page-subtitle">
                Tài khoản{' '}
                <strong>{user?.displayName ?? user?.phone ?? user?.email ?? user?.id}</strong>
                {user?.accountCode ? ` (${user.accountCode})` : ''} chưa liên kết hồ sơ thành viên.
              </p>
            </div>
          </div>
          <div className="row-wrap">
            <Button variant="ghost" size="sm" onClick={() => navigate('/account')}>
              <Shield size={15} aria-hidden="true" />
              Bảo mật
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void logout()} isLoading={loggingOut}>
              <LogOut size={15} aria-hidden="true" />
              Đăng xuất
            </Button>
          </div>
        </div>

        {invitationsEnabled && user && (
          <ReceivedInvitations
            key={user.id}
            userId={user.id}
            onAccepted={async () => {
              saveStoredJoin(user.id, null);
              setPendingJoin(null);
              await refreshMe();
            }}
          />
        )}

        <div className="onboarding-tabs" role="tablist" aria-label="Lựa chọn bắt đầu">
          <button
            ref={joinTabRef}
            type="button"
            role="tab"
            id="tab-join"
            tabIndex={mode === 'join' ? 0 : -1}
            aria-selected={mode === 'join'}
            aria-controls="panel-join"
            className={`onboarding-tab${mode === 'join' ? ' active' : ''}`}
            onClick={() => setMode('join')}
            onKeyDown={onTabKeyDown}
          >
            <UserPlus size={17} aria-hidden="true" />
            Xin gia nhập dòng họ
          </button>
          <button
            ref={createTabRef}
            type="button"
            role="tab"
            id="tab-create"
            tabIndex={mode === 'create' ? 0 : -1}
            aria-selected={mode === 'create'}
            aria-controls="panel-create"
            className={`onboarding-tab${mode === 'create' ? ' active' : ''}`}
            onClick={() => setMode('create')}
            onKeyDown={onTabKeyDown}
          >
            <TreePine size={17} aria-hidden="true" />
            Khởi tạo dòng họ mới
          </button>
        </div>

        {mode === 'join' ? (
          <section id="panel-join" role="tabpanel" aria-labelledby="tab-join" className="stack-md">
            <div className="alert alert-info">
              Gửi yêu cầu gia nhập bằng <strong>Mã gia phả</strong> hoặc{' '}
              <strong>Mã tài khoản người thân</strong>. Bạn cũng có thể chia sẻ mã tài khoản của
              mình (<strong>{user?.accountCode ?? user?.phone}</strong>) để Trưởng họ / Trưởng chi
              liên kết.
            </div>

            {pendingJoin ? (
              <div className="card stack-md">
                <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                  <h2 className="card-title" style={{ marginBottom: 0 }}>
                    Yêu cầu gia nhập đang chờ duyệt
                  </h2>
                  <span className="badge badge-accent">Chờ duyệt</span>
                </div>
                <div className="stack-sm" style={{ fontSize: '0.92rem' }}>
                  <p>
                    <strong>Hình thức:</strong>{' '}
                    {pendingJoin.request.kind === 'BY_CLAN_CODE'
                      ? 'Theo mã gia phả'
                      : 'Theo mã tài khoản người thân'}
                  </p>
                  <p>
                    <strong>Mã tham chiếu:</strong> <code>{pendingJoin.request.referenceCode}</code>
                  </p>
                  {pendingJoin.request.declaredRelation && (
                    <p>
                      <strong>Quan hệ khai báo:</strong> {pendingJoin.request.declaredRelation}
                    </p>
                  )}
                  <p>
                    <strong>Người xét duyệt:</strong>{' '}
                    {pendingJoin.routedToRole === 'BRANCH_HEAD' ? 'Trưởng chi' : 'Trưởng họ'}
                  </p>
                </div>

                {joinError && (
                  <div role="alert" className="alert alert-error">
                    {joinError}
                  </div>
                )}

                <div className="row-wrap">
                  <Button
                    type="button"
                    variant="secondary"
                    isLoading={checkingStatus}
                    onClick={onCheckApproval}
                  >
                    Kiểm tra trạng thái duyệt
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    isLoading={cancelling}
                    onClick={onCancelPending}
                  >
                    Hủy yêu cầu
                  </Button>
                </div>
              </div>
            ) : (
              <form onSubmit={onSubmitJoin} noValidate className="card stack-md">
                {latestRejected && (
                  <div role="status" className="alert alert-error">
                    <strong>Yêu cầu gia nhập trước đó đã bị từ chối</strong>
                    {latestRejected.decision?.reason ? (
                      <p style={{ margin: '0.25rem 0 0' }}>
                        Lý do: {latestRejected.decision.reason}
                      </p>
                    ) : null}
                    <p style={{ margin: '0.25rem 0 0' }}>
                      Bạn có thể kiểm tra lại thông tin và gửi yêu cầu mới bên dưới.
                    </p>
                  </div>
                )}

                <h2 className="card-title" style={{ marginBottom: 0 }}>
                  Gửi yêu cầu xin gia nhập
                </h2>

                <div className="stack-sm">
                  <span id="join-kind-label" style={{ fontWeight: 600, fontSize: '0.92rem' }}>
                    Hình thức tìm dòng họ
                  </span>
                  <div className="row-wrap" role="group" aria-labelledby="join-kind-label">
                    <button
                      type="button"
                      className="demo-chip"
                      aria-pressed={joinKind === 'BY_CLAN_CODE'}
                      onClick={() => {
                        setJoinKind('BY_CLAN_CODE');
                        setJoinRefError(undefined);
                      }}
                    >
                      Theo mã gia phả
                    </button>
                    <button
                      type="button"
                      className="demo-chip"
                      aria-pressed={joinKind === 'BY_ACCOUNT_CODE'}
                      onClick={() => {
                        setJoinKind('BY_ACCOUNT_CODE');
                        setJoinRefError(undefined);
                      }}
                    >
                      Theo mã tài khoản người thân
                    </button>
                  </div>
                </div>

                <FormField
                  label={
                    joinKind === 'BY_CLAN_CODE' ? 'Mã gia phả' : 'Mã tài khoản người thân'
                  }
                  htmlFor="join-ref-code"
                  errorId="join-ref-code-error"
                  required
                  hint={
                    joinKind === 'BY_CLAN_CODE'
                      ? 'Ví dụ: CLAN-NGUYEN-DG'
                      : 'Ví dụ: ACC00001'
                  }
                  error={joinRefError}
                >
                  <Input
                    ref={referenceCodeRef}
                    id="join-ref-code"
                    placeholder={joinKind === 'BY_CLAN_CODE' ? 'CLAN-NGUYEN-DG' : 'ACC00001'}
                    value={referenceCode}
                    hasError={Boolean(joinRefError)}
                    aria-invalid={Boolean(joinRefError)}
                    aria-describedby={joinRefError ? 'join-ref-code-error' : undefined}
                    onChange={(e) => {
                      setReferenceCode(e.target.value);
                      if (joinRefError) setJoinRefError(undefined);
                    }}
                  />
                </FormField>

                <FormField
                  label={
                    joinKind === 'BY_ACCOUNT_CODE'
                      ? 'Quan hệ với người thân'
                      : 'Vai vế / vị trí đề nghị'
                  }
                  htmlFor="join-declared-relation"
                  required
                  errorId="join-declared-relation-error"
                  error={joinRelationError}
                  hint={`${declaredRelation.length}/${MAX_DECLARED_RELATION_LENGTH} ký tự · Ví dụ: Con trai trưởng chi, Cháu nội, Dâu...`}
                >
                  <Input
                    id="join-declared-relation"
                    maxLength={MAX_DECLARED_RELATION_LENGTH}
                    placeholder="Ví dụ: Con, Cháu, Dâu, Rể..."
                    value={declaredRelation}
                    hasError={Boolean(joinRelationError)}
                    aria-invalid={Boolean(joinRelationError)}
                    aria-describedby={
                      joinRelationError ? 'join-declared-relation-error' : undefined
                    }
                    onChange={(e) => {
                      const nextValue = e.target.value;
                      setDeclaredRelation(nextValue);
                      if (nextValue.trim().length > MAX_DECLARED_RELATION_LENGTH) {
                        setJoinRelationError(
                          `Quan hệ khai báo không vượt quá ${MAX_DECLARED_RELATION_LENGTH} ký tự.`,
                        );
                      } else if (joinRelationError) {
                        setJoinRelationError(undefined);
                      }
                    }}
                  />
                </FormField>

                {isMockMode() && (
                  <div className="alert alert-info">
                    Mã mẫu trong Mock Demo: Mã gia phả <code>CLAN-NGUYEN-DG</code> hoặc mã người
                    thân <code>ACC00001</code>.
                  </div>
                )}

                {joinError && (
                  <div role="alert" className="alert alert-error">
                    {joinError}
                  </div>
                )}

                <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
                  <Button type="submit" isLoading={joinSubmitting} size="lg">
                    Gửi yêu cầu gia nhập
                  </Button>
                </div>
              </form>
            )}
          </section>
        ) : (
          <section
            id="panel-create"
            role="tabpanel"
            aria-labelledby="tab-create"
            className="stack-md"
          >
            <div className="alert alert-info">
              Nếu hệ thống chưa có dòng họ nào, bạn có thể{' '}
              <strong>Khởi tạo dòng họ đầu tiên</strong> ngay bên dưới và trở thành Trưởng họ.
            </div>

            <form onSubmit={onInitClan} noValidate className="stack-md">
              <div className="card stack-md">
                <h2 className="card-title" style={{ marginBottom: 0 }}>
                  1. Thông tin Dòng họ
                </h2>
                <div className="grid-2">
                  <FormField
                    label="Tên dòng họ"
                    htmlFor="init-clan-name"
                    errorId="init-clan-name-error"
                    required
                    error={createErrors.clanName}
                  >
                    <Input
                      ref={clanNameRef}
                      id="init-clan-name"
                      placeholder="Ví dụ: Dòng họ Nguyễn Văn"
                      value={clanName}
                      hasError={Boolean(createErrors.clanName)}
                      aria-invalid={Boolean(createErrors.clanName)}
                      aria-describedby={createErrors.clanName ? 'init-clan-name-error' : undefined}
                      onChange={(e) => {
                        setClanName(e.target.value);
                        if (createErrors.clanName) {
                          setCreateErrors((prev) => ({ ...prev, clanName: undefined }));
                        }
                      }}
                    />
                  </FormField>
                  <FormField
                    label="Mã gia phả"
                    htmlFor="init-clan-code"
                    errorId="init-clan-code-error"
                    hint="Tùy chọn (chữ in hoa, số, dấu gạch ngang)"
                    error={createErrors.clanCode}
                  >
                    <Input
                      ref={clanCodeRef}
                      id="init-clan-code"
                      placeholder="Ví dụ: CLAN-NGUYEN-01"
                      value={clanCode}
                      hasError={Boolean(createErrors.clanCode)}
                      aria-invalid={Boolean(createErrors.clanCode)}
                      aria-describedby={createErrors.clanCode ? 'init-clan-code-error' : undefined}
                      onChange={(e) => {
                        setClanCode(e.target.value);
                        if (createErrors.clanCode) {
                          setCreateErrors((prev) => ({ ...prev, clanCode: undefined }));
                        }
                      }}
                    />
                  </FormField>
                </div>
              </div>

              <div className="grid-2">
                <div className="card stack-sm">
                  <h2 className="card-title">2. Hồ sơ Cụ tổ (Đời 1)</h2>
                  <FormField
                    label="Họ và tên cụ tổ"
                    htmlFor="init-ancestor-name"
                    errorId="init-ancestor-name-error"
                    required
                    error={createErrors.ancestorName}
                  >
                    <Input
                      ref={ancestorNameRef}
                      id="init-ancestor-name"
                      placeholder="Ví dụ: Nguyễn Văn Tổ"
                      value={ancestorName}
                      hasError={Boolean(createErrors.ancestorName)}
                      aria-invalid={Boolean(createErrors.ancestorName)}
                      aria-describedby={
                        createErrors.ancestorName ? 'init-ancestor-name-error' : undefined
                      }
                      onChange={(e) => {
                        setAncestorName(e.target.value);
                        if (createErrors.ancestorName) {
                          setCreateErrors((prev) => ({ ...prev, ancestorName: undefined }));
                        }
                      }}
                    />
                  </FormField>
                  <FormField label="Giới tính" htmlFor="init-ancestor-gender">
                    <select
                      id="init-ancestor-gender"
                      className="select-input"
                      value={ancestorGender}
                      onChange={(e) => setAncestorGender(e.target.value as Gender)}
                    >
                      <option value="MALE">Nam</option>
                      <option value="FEMALE">Nữ</option>
                      <option value="OTHER">Khác</option>
                    </select>
                  </FormField>
                  <FormField label="Tình trạng" htmlFor="init-ancestor-status">
                    <select
                      id="init-ancestor-status"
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
                  <h2 className="card-title">3. Hồ sơ của bạn (Trưởng họ)</h2>
                  <FormField
                    label="Họ và tên của bạn"
                    htmlFor="init-creator-name"
                    errorId="init-creator-name-error"
                    required
                    error={createErrors.creatorName}
                  >
                    <Input
                      ref={creatorNameRef}
                      id="init-creator-name"
                      placeholder="Ví dụ: Nguyễn Minh Quân"
                      value={creatorName}
                      hasError={Boolean(createErrors.creatorName)}
                      aria-invalid={Boolean(createErrors.creatorName)}
                      aria-describedby={
                        createErrors.creatorName ? 'init-creator-name-error' : undefined
                      }
                      onChange={(e) => {
                        setCreatorName(e.target.value);
                        if (createErrors.creatorName) {
                          setCreateErrors((prev) => ({ ...prev, creatorName: undefined }));
                        }
                      }}
                    />
                  </FormField>
                  <FormField label="Giới tính" htmlFor="init-creator-gender">
                    <select
                      id="init-creator-gender"
                      className="select-input"
                      value={creatorGender}
                      onChange={(e) => setCreatorGender(e.target.value as Gender)}
                    >
                      <option value="MALE">Nam</option>
                      <option value="FEMALE">Nữ</option>
                      <option value="OTHER">Khác</option>
                    </select>
                  </FormField>
                  <FormField
                    label="Đời / Thế hệ"
                    htmlFor="init-creator-generation"
                    errorId="init-creator-generation-error"
                    hint="Mặc định đời 2 trở lên"
                    error={createErrors.creatorGeneration}
                  >
                    <Input
                      ref={creatorGenerationRef}
                      id="init-creator-generation"
                      type="number"
                      min={2}
                      max={50}
                      value={creatorGeneration}
                      hasError={Boolean(createErrors.creatorGeneration)}
                      aria-invalid={Boolean(createErrors.creatorGeneration)}
                      aria-describedby={
                        createErrors.creatorGeneration ? 'init-creator-generation-error' : undefined
                      }
                      onChange={(e) => {
                        setCreatorGeneration(e.target.value);
                        if (createErrors.creatorGeneration) {
                          setCreateErrors((prev) => ({ ...prev, creatorGeneration: undefined }));
                        }
                      }}
                    />
                  </FormField>
                </div>
              </div>

              {createError && (
                <div role="alert" className="alert alert-error">
                  {createError}
                </div>
              )}

              <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
                <Button type="submit" isLoading={createSubmitting} size="lg">
                  Khởi tạo dòng họ &amp; trở thành Trưởng họ
                </Button>
              </div>
            </form>
          </section>
        )}
      </main>
    </div>
  );
}
