import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Hourglass,
  KeyRound,
  Mail,
  Plus,
  RefreshCw,
  Send,
  Shield,
  Trash2,
  TreePine,
  UserPlus,
  Users,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ReceivedInvitations } from '../components/Invitations';
import { useQuery } from '@tanstack/react-query';
import { Button, FormField, Input, Modal, StatusBadge, useToast } from '../components/ui';
import { ApiError, isMockMode } from '../lib/api';
import { getTodayVietnamDateKey } from '../lib/date';
import {
  genealogyApi,
  JOIN_RELATION_LABELS,
  type CreatorRelationToAncestor,
  type Gender,
  type IntermediateProfileInput,
  type JoinRelationKind,
  type JoinRequestKind,
  type JoinRequestRecord,
  type MyJoinRequestItem,
} from '../lib/genealogy-api';
import { invitations, invitationsEnabled } from '../lib/invitations';
import { useMe } from '../lib/me';

type OnboardingMode = 'join' | 'create';

type StoredJoinState = {
  request: JoinRequestRecord;
  routedToRole: 'CLAN_HEAD' | 'BRANCH_HEAD';
};

type IntermediateRow = {
  key: string;
  fullName: string;
  gender: Gender;
  status: 'ALIVE' | 'DECEASED';
  birthDate: string;
};

type CreateClanErrors = {
  clanName?: string;
  clanCode?: string;
  setupCode?: string;
  ancestorName?: string;
  creatorName?: string;
  creatorGeneration?: string;
  intermediates?: string;
  intermediateNames?: Record<string, string>;
};

const CLAN_CODE_REGEX = /^[A-Za-z0-9_-]{1,40}$/;
const MAX_DECLARED_RELATION_LENGTH = 200;
const MAX_RELATIVE_NAME_LENGTH = 120;
const MAX_INTERMEDIATES = 20;

const JOIN_RELATION_OPTIONS: Array<{ value: JoinRelationKind; label: string }> = [
  { value: 'CHILD_OF', label: JOIN_RELATION_LABELS.CHILD_OF },
  { value: 'PARENT_OF', label: JOIN_RELATION_LABELS.PARENT_OF },
  { value: 'SPOUSE_OF', label: JOIN_RELATION_LABELS.SPOUSE_OF },
  { value: 'OTHER', label: JOIN_RELATION_LABELS.OTHER },
];

let intermediateKeyCounter = 1;
function createIntermediateRow(): IntermediateRow {
  intermediateKeyCounter += 1;
  return {
    key: `mid-${intermediateKeyCounter}`,
    fullName: '',
    gender: 'MALE',
    status: 'DECEASED',
    birthDate: '',
  };
}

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
    /* bỏ qua nếu bộ nhớ phiên bị chặn */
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

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function OnboardingPage() {
  const { user, refreshMe } = useMe();
  const navigate = useNavigate();
  const toast = useToast();

  const [mode, setMode] = useState<OnboardingMode>('join');
  const [showFormDespiteInvites, setShowFormDespiteInvites] = useState(false);

  // Dùng chung cache với <ReceivedInvitations> để biết có lời mời đang chờ hay không.
  const invitesQuery = useQuery({
    queryKey: ['invitations', user?.id],
    queryFn: invitations.received,
    select: (res) => (res?.items ?? []).filter((i) => i.status === 'PENDING'),
    enabled: invitationsEnabled && Boolean(user?.id),
    retry: false,
    gcTime: 0,
  });
  const [copiedCode, setCopiedCode] = useState(false);

  // Trạng thái xin gia nhập dòng họ
  const [joinKind, setJoinKind] = useState<JoinRequestKind>('BY_CLAN_CODE');
  const [referenceCode, setReferenceCode] = useState('');
  const [relationKind, setRelationKind] = useState<JoinRelationKind>('CHILD_OF');
  const [relativeName, setRelativeName] = useState('');
  const [declaredRelation, setDeclaredRelation] = useState('');
  const [joinRelativeNameError, setJoinRelativeNameError] = useState<string | undefined>();
  const [joinRelationError, setJoinRelationError] = useState<string | undefined>();
  const [joinRefError, setJoinRefError] = useState<string | undefined>();
  const [joinError, setJoinError] = useState('');
  const [joinSubmitting, setJoinSubmitting] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [pendingJoin, setPendingJoin] = useState<StoredJoinState | null>(() =>
    loadStoredJoin(user?.id),
  );
  const [latestRejected, setLatestRejected] = useState<MyJoinRequestItem | null>(null);
  const [requestHistory, setRequestHistory] = useState<MyJoinRequestItem[]>([]);
  const referenceCodeRef = useRef<HTMLInputElement>(null);

  // Trạng thái khởi tạo dòng họ mới
  const [clanName, setClanName] = useState('');
  const [clanCode, setClanCode] = useState('');
  const [setupCode, setSetupCode] = useState('');
  const initStatusQuery = useQuery({
    queryKey: ['clan-init-status', user?.id],
    queryFn: genealogyApi.getClanInitStatus,
    enabled: mode === 'create' && Boolean(user?.id),
    retry: false,
  });
  const requiresSetupCode = initStatusQuery.data?.requiresSetupCode === true;
  const initBlockedReason =
    initStatusQuery.data?.canInitialize === false ? initStatusQuery.data.reason : null;
  const initStatusPending = initStatusQuery.isLoading;
  const initStatusError = initStatusQuery.isError;
  const [ancestorName, setAncestorName] = useState('');
  const [ancestorGender, setAncestorGender] = useState<Gender>('MALE');
  const [ancestorStatus, setAncestorStatus] = useState<'DECEASED' | 'ALIVE'>('DECEASED');
  const [creatorName, setCreatorName] = useState(
    () => user?.personalInfo?.displayName ?? user?.displayName ?? '',
  );
  const [creatorGender, setCreatorGender] = useState<Gender>(
    () => user?.personalInfo?.gender ?? 'MALE',
  );
  const [relationToAncestor, setRelationToAncestor] = useState<CreatorRelationToAncestor>('CHILD');
  const [intermediates, setIntermediates] = useState<IntermediateRow[]>([]);
  const [creatorGeneration, setCreatorGeneration] = useState('');
  const [createErrors, setCreateErrors] = useState<CreateClanErrors>({});
  const [createError, setCreateError] = useState('');
  const [createSubmitting, setCreateSubmitting] = useState(false);

  const clanNameRef = useRef<HTMLInputElement>(null);
  const clanCodeRef = useRef<HTMLInputElement>(null);
  const setupCodeRef = useRef<HTMLInputElement>(null);
  const ancestorNameRef = useRef<HTMLInputElement>(null);
  const creatorNameRef = useRef<HTMLInputElement>(null);
  const creatorGenerationRef = useRef<HTMLInputElement>(null);
  async function onCopyAccountCode() {
    const codeToCopy = user?.accountCode ?? user?.phone ?? '';
    if (!codeToCopy) return;
    try {
      await navigator.clipboard.writeText(codeToCopy);
      setCopiedCode(true);
      toast.show('success', 'Đã sao chép mã tài khoản để chia sẻ với người thân.');
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      toast.show('info', `Mã tài khoản của bạn: ${codeToCopy}`);
    }
  }

  const prefilledRejectedIdRef = useRef<string | null>(null);
  const syncMyJoinRequests = useCallback(
    async (options?: { showFeedback?: boolean }) => {
      if (!user?.id) return;
      try {
        const requests = await genealogyApi.listMyJoinRequests();
        const safeList = Array.isArray(requests) ? requests : [];
        setRequestHistory(safeList);

        const activePending = safeList.find((item) => item.status === 'PENDING');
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

        const latest = safeList[0] ?? null;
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
          // Điền sẵn thông tin yêu cầu cũ để người dùng sửa và gửi lại
          // (chỉ một lần cho mỗi yêu cầu, để lần đồng bộ sau không ghi đè nội dung đang sửa)
          if (prefilledRejectedIdRef.current !== latest.id) {
            prefilledRejectedIdRef.current = latest.id;
            setJoinKind(latest.kind);
            setReferenceCode((prev) => prev || latest.referenceCode);
            setRelationKind(latest.relationKind ?? 'OTHER');
            setRelativeName((prev) => prev || (latest.relativeName ?? ''));
            setDeclaredRelation((prev) => prev || (latest.declaredRelation ?? ''));
          }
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
    const isStructured = relationKind !== 'OTHER';
    const trimmedRelativeName = relativeName.trim();
    const trimmedRelation = declaredRelation.trim();

    if (isStructured) {
      setJoinRelationError(undefined);
      if (joinKind === 'BY_CLAN_CODE') {
        if (!trimmedRelativeName) {
          setJoinRelativeNameError('Vui lòng nhập tên người thân.');
          document.getElementById('join-relative-name')?.focus();
          return;
        }
        if (trimmedRelativeName.length > MAX_RELATIVE_NAME_LENGTH) {
          setJoinRelativeNameError(
            `Tên người thân không vượt quá ${MAX_RELATIVE_NAME_LENGTH} ký tự.`,
          );
          document.getElementById('join-relative-name')?.focus();
          return;
        }
      }
      setJoinRelativeNameError(undefined);
    } else {
      setJoinRelativeNameError(undefined);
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
    }

    setJoinSubmitting(true);
    try {
      const payload = isStructured
        ? {
            kind: joinKind,
            referenceCode: trimmedCode.toUpperCase(),
            relationKind,
            ...(joinKind === 'BY_CLAN_CODE' ? { relativeName: trimmedRelativeName } : {}),
          }
        : {
            kind: joinKind,
            referenceCode: trimmedCode.toUpperCase(),
            relationKind: 'OTHER' as const,
            declaredRelation: trimmedRelation,
          };
      const res = await genealogyApi.createJoinRequest(payload);
      const stored: StoredJoinState = {
        request: res.data,
        routedToRole: res.routing.routedToRole,
      };
      setPendingJoin(stored);
      setLatestRejected(null);
      saveStoredJoin(user?.id, stored);
      setReferenceCode('');
      setRelativeName('');
      setDeclaredRelation('');
      toast.show('success', res.message);
      void syncMyJoinRequests();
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
      void syncMyJoinRequests();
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
    if (initStatusPending || initStatusError || Boolean(initBlockedReason)) return;
    setCreateError('');

    const nextErrors: CreateClanErrors = {};
    if (!clanName.trim()) nextErrors.clanName = 'Vui lòng nhập tên dòng họ.';
    if (clanCode.trim() && !CLAN_CODE_REGEX.test(clanCode.trim())) {
      nextErrors.clanCode = 'Mã gia phả chỉ gồm chữ, số, "_" hoặc "-" (tối đa 40 ký tự).';
    }
    if (requiresSetupCode && !setupCode.trim()) {
      nextErrors.setupCode = 'Vui lòng nhập mã khởi tạo do người quản trị cấp.';
    }
    if (!ancestorName.trim()) nextErrors.ancestorName = 'Vui lòng nhập họ tên cụ tổ.';
    if (!creatorName.trim()) nextErrors.creatorName = 'Vui lòng nhập họ tên của bạn.';

    let optionalGenNum: number | undefined;
    if (relationToAncestor === 'UNKNOWN' && creatorGeneration.trim()) {
      const parsed = Number(creatorGeneration.trim());
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
        nextErrors.creatorGeneration = 'Đời / thế hệ phải là số nguyên từ 1 đến 50.';
      } else {
        optionalGenNum = parsed;
      }
    }

    const intermediateNameErrors: Record<string, string> = {};
    if (relationToAncestor === 'DESCENDANT') {
      if (intermediates.length === 0) {
        nextErrors.intermediates =
          'Vui lòng thêm ít nhất 1 đời trung gian hoặc chọn "Chưa rõ / sẽ nối sau".';
      } else if (intermediates.length > MAX_INTERMEDIATES) {
        nextErrors.intermediates = `Tối đa ${MAX_INTERMEDIATES} đời trung gian khi khởi tạo dòng họ.`;
      } else {
        for (const row of intermediates) {
          const trimmed = row.fullName.trim();
          if (!trimmed) {
            intermediateNameErrors[row.key] = 'Vui lòng nhập họ tên đời trung gian.';
          } else if (trimmed.length > 120) {
            intermediateNameErrors[row.key] = 'Họ tên không vượt quá 120 ký tự.';
          }
        }
        if (Object.keys(intermediateNameErrors).length > 0) {
          nextErrors.intermediateNames = intermediateNameErrors;
        }
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setCreateErrors(nextErrors);
      if (nextErrors.clanName) clanNameRef.current?.focus();
      else if (nextErrors.clanCode) clanCodeRef.current?.focus();
      else if (nextErrors.setupCode) setupCodeRef.current?.focus();
      else if (nextErrors.ancestorName) ancestorNameRef.current?.focus();
      else if (nextErrors.creatorName) creatorNameRef.current?.focus();
      else if (nextErrors.creatorGeneration) creatorGenerationRef.current?.focus();
      else if (nextErrors.intermediateNames) {
        const firstKey = Object.keys(nextErrors.intermediateNames)[0];
        document.getElementById(`init-intermediate-name-${firstKey}`)?.focus();
      }
      return;
    }

    const preparedIntermediates: IntermediateProfileInput[] | undefined =
      relationToAncestor === 'DESCENDANT'
        ? intermediates.map((row) => ({
            fullName: row.fullName.trim(),
            gender: row.gender,
            status: row.status,
            ...(row.birthDate ? { birthDate: row.birthDate } : {}),
          }))
        : undefined;

    setCreateErrors({});
    setCreateSubmitting(true);
    try {
      await genealogyApi.createClan({
        name: clanName.trim(),
        ...(clanCode.trim() ? { clanCode: clanCode.trim().toUpperCase() } : {}),
        ...(requiresSetupCode ? { setupCode: setupCode.trim() } : {}),
        ancestor: {
          fullName: ancestorName.trim(),
          gender: ancestorGender,
          status: ancestorStatus,
        },
        creator: {
          fullName: creatorName.trim(),
          gender: creatorGender,
          relationToAncestor,
          ...(relationToAncestor === 'UNKNOWN' && optionalGenNum !== undefined
            ? { generation: optionalGenNum }
            : {}),
          ...(preparedIntermediates ? { intermediates: preparedIntermediates } : {}),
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

  const displayAccountCode = user?.accountCode ?? user?.phone ?? '—';
  const pendingInvites = invitesQuery.data ?? [];
  const hasInvites = pendingInvites.length > 0;
  const view: 'pending' | 'invite' | 'join' | 'create' = pendingJoin
    ? 'pending'
    : hasInvites && !showFormDespiteInvites
      ? 'invite'
      : mode;
  const personal = user?.personalInfo ?? null;
  const myName = personal?.displayName ?? user?.displayName ?? null;
  const personalMissing = !myName;
  const genderLabel =
    personal?.gender === 'MALE'
      ? 'Nam'
      : personal?.gender === 'FEMALE'
        ? 'Nữ'
        : personal?.gender
          ? 'Khác'
          : null;

  const stepLabel =
    view === 'pending'
      ? '2. Chờ Trưởng họ / Trưởng chi duyệt'
      : view === 'invite'
        ? '2. Xác nhận lời mời'
        : view === 'create'
          ? '2. Khởi tạo dòng họ'
          : '2. Gửi yêu cầu gia nhập';

  return (
    <div className="stack-lg onboarding-page">
      <section className="hero-banner hero-banner--member">
        <div className="hero-banner-content">
          <div className="hero-eyebrow">
            <Users size={15} aria-hidden="true" />
            <span>Bước hoàn tất để vào không gian gia đình</span>
          </div>
          <h1 className="hero-title">Chào mừng bạn đến với Gia Phả Số</h1>
          <p className="hero-subtitle">
            {myName ? (
              <>
                Xin chào <strong>{myName}</strong>.{' '}
              </>
            ) : null}
            Để xem cây gia phả và bảng tin, bạn cần được liên kết với một hồ sơ trong dòng họ.
          </p>

          <ol className="onboarding-stepper" aria-label="Các bước tham gia">
            <li className="onboarding-step is-done">
              <CheckCircle2 size={15} aria-hidden="true" />
              <span>1. Tạo tài khoản</span>
            </li>
            <li className="onboarding-step is-current">
              <Clock size={15} aria-hidden="true" />
              <span>{stepLabel}</span>
            </li>
            <li className="onboarding-step">
              <span>3. Vào cây gia phả &amp; bảng tin</span>
            </li>
          </ol>
        </div>

        <div className="hero-code-card">
          <span className="hero-code-label">Mã tài khoản của bạn</span>
          <strong className="hero-code-value">{displayAccountCode}</strong>
          <p className="hero-code-hint">
            Gửi mã này cho Trưởng họ hoặc Trưởng chi nếu bạn muốn được mời thẳng vào hồ sơ của mình.
          </p>
          <Button size="sm" variant="secondary" fullWidth onClick={() => void onCopyAccountCode()}>
            {copiedCode ? (
              <>
                <Check size={15} aria-hidden="true" />
                Đã sao chép mã
              </>
            ) : (
              <>
                <Copy size={15} aria-hidden="true" />
                Sao chép mã tài khoản
              </>
            )}
          </Button>
        </div>
      </section>

      <div className="workspace-grid">
        <div className="stack-md" style={{ minWidth: 0 }}>
          {/* ---------- Trạng thái: đang chờ duyệt ---------- */}
          {view === 'pending' && pendingJoin && (
            <section className="card stack-md" aria-labelledby="pending-title">
              <div className="section-head">
                <span className="section-head-icon section-head-icon--accent" aria-hidden="true">
                  <Hourglass size={18} />
                </span>
                <div style={{ flex: 1 }}>
                  <h2 id="pending-title" className="card-title">
                    Yêu cầu gia nhập đang chờ duyệt
                  </h2>
                  <p className="section-head-desc">
                    Người đại diện dòng họ sẽ đối chiếu thông tin và liên kết bạn vào đúng vị trí
                    trên cây gia phả. Bạn không cần gửi thêm yêu cầu.
                  </p>
                </div>
                <StatusBadge status="PENDING" />
              </div>

              <dl className="detail-grid">
                <div>
                  <dt>Cách gửi</dt>
                  <dd>
                    {pendingJoin.request.kind === 'BY_CLAN_CODE'
                      ? 'Theo mã gia phả'
                      : 'Theo mã tài khoản người thân'}
                  </dd>
                </div>
                <div>
                  <dt>Mã tham chiếu</dt>
                  <dd>
                    <code>{pendingJoin.request.referenceCode}</code>
                  </dd>
                </div>
                {pendingJoin.request.declaredRelation && (
                  <div>
                    <dt>Quan hệ khai báo</dt>
                    <dd>{pendingJoin.request.declaredRelation}</dd>
                  </div>
                )}
                <div>
                  <dt>Người xét duyệt</dt>
                  <dd>
                    <strong>
                      {pendingJoin.routedToRole === 'BRANCH_HEAD' ? 'Trưởng chi' : 'Trưởng họ'}
                    </strong>
                  </dd>
                </div>
                <div>
                  <dt>Gửi lúc</dt>
                  <dd>{formatDateTime(pendingJoin.request.createdAt)}</dd>
                </div>
              </dl>

              {joinError && (
                <div role="alert" className="alert alert-error">
                  {joinError}
                </div>
              )}

              <div className="form-actions">
                <Button
                  type="button"
                  variant="ghost"
                  isLoading={cancelling}
                  onClick={() => setConfirmCancelOpen(true)}
                >
                  Hủy yêu cầu
                </Button>
                <Modal
                  isOpen={confirmCancelOpen}
                  onClose={() => {
                    if (!cancelling) setConfirmCancelOpen(false);
                  }}
                  title="Hủy yêu cầu gia nhập?"
                  footer={
                    <div className="row-wrap">
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={cancelling}
                        onClick={() => setConfirmCancelOpen(false)}
                      >
                        Giữ lại
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        isLoading={cancelling}
                        onClick={async () => {
                          await onCancelPending();
                          setConfirmCancelOpen(false);
                        }}
                      >
                        Xác nhận hủy
                      </Button>
                    </div>
                  }
                >
                  <p>Hủy yêu cầu gia nhập này? Bạn có thể gửi lại yêu cầu mới sau.</p>
                </Modal>
                <Button type="button" isLoading={checkingStatus} onClick={onCheckApproval}>
                  <RefreshCw size={15} aria-hidden="true" />
                  Kiểm tra trạng thái duyệt
                </Button>
              </div>
            </section>
          )}

          {/* ---------- Có lời mời: ưu tiên hiển thị trên cùng ---------- */}
          {invitationsEnabled && user && hasInvites && view !== 'pending' && (
            <ReceivedInvitations
              key={user.id}
              userId={user.id}
              onAccepted={async () => {
                saveStoredJoin(user.id, null);
                setPendingJoin(null);
                await refreshMe();
                navigate('/', { replace: true });
              }}
            />
          )}
          {view === 'invite' && (
            <div className="or-divider">
              <span>Không đúng hồ sơ của bạn?</span>
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setShowFormDespiteInvites(true);
                  setMode('join');
                }}
              >
                Tự gửi yêu cầu gia nhập
              </button>
            </div>
          )}

          {/* ---------- Gửi yêu cầu gia nhập ---------- */}
          {view === 'join' && (
            <form
              onSubmit={onSubmitJoin}
              noValidate
              className="card stack-md"
              aria-labelledby="join-title"
            >
              {latestRejected && (
                <div role="status" className="alert alert-error">
                  <strong>Yêu cầu gia nhập trước đó đã bị từ chối</strong>
                  {latestRejected.decision?.reason ? (
                    <p className="alert-line">Lý do: {latestRejected.decision.reason}</p>
                  ) : null}
                  <p className="alert-line">
                    Thông tin cũ đã được điền sẵn bên dưới — hãy chỉnh lại cho đúng rồi gửi lại.
                  </p>
                </div>
              )}

              <div className="section-head">
                <span className="section-head-icon" aria-hidden="true">
                  <UserPlus size={18} />
                </span>
                <div>
                  <h2 id="join-title" className="card-title">
                    Gửi yêu cầu gia nhập dòng họ
                  </h2>
                  <p className="section-head-desc">
                    Yêu cầu sẽ được chuyển tới Trưởng chi (hoặc Trưởng họ nếu chi chưa có Trưởng
                    chi) để xác minh.
                  </p>
                </div>
              </div>

              <fieldset className="ui-fieldset">
                <legend className="ui-field-label">Bạn tìm dòng họ bằng cách nào?</legend>
                <div className="choice-card-grid">
                  <button
                    type="button"
                    className="choice-card"
                    aria-pressed={joinKind === 'BY_CLAN_CODE'}
                    onClick={() => {
                      setJoinKind('BY_CLAN_CODE');
                      setJoinRefError(undefined);
                    }}
                  >
                    <strong>Mã gia phả</strong>
                    <span>Mã chung của dòng họ do Trưởng họ cung cấp</span>
                  </button>
                  <button
                    type="button"
                    className="choice-card"
                    aria-pressed={joinKind === 'BY_ACCOUNT_CODE'}
                    onClick={() => {
                      setJoinKind('BY_ACCOUNT_CODE');
                      setJoinRefError(undefined);
                    }}
                  >
                    <strong>Mã tài khoản người thân</strong>
                    <span>Mã của cha, mẹ, anh chị… đã ở trong dòng họ</span>
                  </button>
                </div>
              </fieldset>

              <div className="grid-2">
                <FormField
                  label={joinKind === 'BY_CLAN_CODE' ? 'Mã gia phả' : 'Mã tài khoản người thân'}
                  htmlFor="join-ref-code"
                  errorId="join-ref-code-error"
                  required
                  hint={joinKind === 'BY_CLAN_CODE' ? 'Ví dụ: CLAN-NGUYEN-DG' : 'Ví dụ: ACC00001'}
                  error={joinRefError}
                >
                  <Input
                    ref={referenceCodeRef}
                    id="join-ref-code"
                    placeholder={joinKind === 'BY_CLAN_CODE' ? 'CLAN-NGUYEN-DG' : 'ACC00001'}
                    value={referenceCode}
                    autoComplete="off"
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
                  label="Quan hệ với người thân"
                  htmlFor="join-relation-kind"
                  required
                  hint={
                    relationKind !== 'OTHER' && joinKind === 'BY_ACCOUNT_CODE'
                      ? 'Hệ thống sẽ tự đối chiếu người thân theo mã tài khoản bạn nhập.'
                      : undefined
                  }
                >
                  <select
                    id="join-relation-kind"
                    className="select-input"
                    value={relationKind}
                    onChange={(e) => {
                      setRelationKind(e.target.value as JoinRelationKind);
                      setJoinRelativeNameError(undefined);
                      setJoinRelationError(undefined);
                    }}
                  >
                    {JOIN_RELATION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </FormField>
              </div>

              {relationKind !== 'OTHER' && joinKind === 'BY_CLAN_CODE' && (
                <FormField
                  label="Tên người thân trong dòng họ"
                  htmlFor="join-relative-name"
                  errorId="join-relative-name-error"
                  required
                  error={joinRelativeNameError}
                  hint={`${relativeName.length}/${MAX_RELATIVE_NAME_LENGTH} ký tự · Ví dụ: Nguyễn Văn An`}
                >
                  <Input
                    id="join-relative-name"
                    maxLength={MAX_RELATIVE_NAME_LENGTH}
                    placeholder="Nhập họ tên người thân để người duyệt nối cây"
                    value={relativeName}
                    hasError={Boolean(joinRelativeNameError)}
                    aria-invalid={Boolean(joinRelativeNameError)}
                    aria-describedby={
                      joinRelativeNameError ? 'join-relative-name-error' : undefined
                    }
                    onChange={(e) => {
                      const nextValue = e.target.value;
                      setRelativeName(nextValue);
                      if (nextValue.trim().length > MAX_RELATIVE_NAME_LENGTH) {
                        setJoinRelativeNameError(
                          `Tên người thân không vượt quá ${MAX_RELATIVE_NAME_LENGTH} ký tự.`,
                        );
                      } else if (joinRelativeNameError) {
                        setJoinRelativeNameError(undefined);
                      }
                    }}
                  />
                </FormField>
              )}

              {relationKind === 'OTHER' && (
                <FormField
                  label={
                    joinKind === 'BY_ACCOUNT_CODE'
                      ? 'Bạn là gì của người thân này?'
                      : 'Vai vế / vị trí của bạn trong họ'
                  }
                  htmlFor="join-declared-relation"
                  required
                  errorId="join-declared-relation-error"
                  error={joinRelationError}
                  hint={`${declaredRelation.length}/${MAX_DECLARED_RELATION_LENGTH} ký tự · Ví dụ: Cháu nội ông Bình, Chi Trưởng`}
                >
                  <Input
                    id="join-declared-relation"
                    maxLength={MAX_DECLARED_RELATION_LENGTH}
                    placeholder="Ví dụ: Cháu nội, Cháu ngoại, Con nuôi..."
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
              )}

              <div className="applicant-summary" aria-label="Thông tin cá nhân gửi kèm">
                <div className="applicant-summary-head">
                  <span>Thông tin của bạn gửi kèm để người duyệt đối chiếu</span>
                  <Link to="/account">Sửa</Link>
                </div>
                {personalMissing ? (
                  <p className="applicant-summary-warn">
                    Bạn chưa khai họ tên. Hãy bổ sung ở trang{' '}
                    <Link to="/account">Tài khoản &amp; Bảo mật</Link> để người duyệt nhận ra bạn.
                  </p>
                ) : (
                  <p className="applicant-summary-body">
                    <strong>{myName}</strong>
                    {genderLabel ? ` · ${genderLabel}` : ''}
                    {personal?.birthDate
                      ? ` · Sinh ${personal.birthDate.slice(0, 10).split('-').reverse().join('/')}`
                      : ''}
                    {user?.phone ? ` · ${user.phone}` : ''}
                  </p>
                )}
              </div>

              {isMockMode() && (
                <div className="alert alert-info">
                  Mã gợi ý trải nghiệm: Mã gia phả <code>CLAN-NGUYEN-DG</code> hoặc mã tài khoản
                  người thân <code>ACC00001</code>.
                </div>
              )}

              {joinError && (
                <div role="alert" className="alert alert-error">
                  {joinError}
                </div>
              )}

              <div className="form-actions">
                <Button type="submit" isLoading={joinSubmitting}>
                  <Send size={16} aria-hidden="true" />
                  Gửi yêu cầu gia nhập
                </Button>
              </div>
            </form>
          )}

          {/* ---------- Khởi tạo dòng họ mới (lựa chọn phụ) ---------- */}
          {view === 'create' && (
            <section className="stack-md" aria-labelledby="create-title">
              <div className="card">
                <div className="section-head">
                  <span className="section-head-icon" aria-hidden="true">
                    <TreePine size={18} />
                  </span>
                  <div style={{ flex: 1 }}>
                    <h2 id="create-title" className="card-title">
                      Khởi tạo dòng họ mới
                    </h2>
                    <p className="section-head-desc">
                      Chỉ dành cho người lập gia phả lần đầu. Bạn sẽ trở thành Trưởng họ và mời các
                      thành viên khác vào sau.
                    </p>
                  </div>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setMode('join')}>
                    <ArrowLeft size={15} aria-hidden="true" />
                    Quay lại
                  </Button>
                </div>
              </div>

              {initBlockedReason && (
                <div role="alert" className="alert alert-warning">
                  {initBlockedReason}
                </div>
              )}

              {initStatusError && (
                <div role="alert" className="alert alert-error row-wrap">
                  <span>Không thể kiểm tra điều kiện khởi tạo dòng họ. Vui lòng thử lại.</span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void initStatusQuery.refetch()}
                  >
                    Thử lại
                  </Button>
                </div>
              )}

              <form onSubmit={onInitClan} noValidate className="stack-md">
                <div className="card stack-md">
                  <h3 className="subsection-title">1. Thông tin dòng họ</h3>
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
                        aria-describedby={
                          createErrors.clanName ? 'init-clan-name-error' : undefined
                        }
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
                      hint="Tùy chọn — chữ in hoa, số và dấu gạch ngang"
                      error={createErrors.clanCode}
                    >
                      <Input
                        ref={clanCodeRef}
                        id="init-clan-code"
                        placeholder="Ví dụ: CLAN-NGUYEN-01"
                        value={clanCode}
                        hasError={Boolean(createErrors.clanCode)}
                        aria-invalid={Boolean(createErrors.clanCode)}
                        aria-describedby={
                          createErrors.clanCode ? 'init-clan-code-error' : undefined
                        }
                        onChange={(e) => {
                          setClanCode(e.target.value);
                          if (createErrors.clanCode) {
                            setCreateErrors((prev) => ({ ...prev, clanCode: undefined }));
                          }
                        }}
                      />
                    </FormField>
                    {requiresSetupCode && (
                      <FormField
                        label="Mã khởi tạo"
                        htmlFor="init-setup-code"
                        errorId="init-setup-code-error"
                        required
                        hint="Do người quản trị máy chủ cấp cho người lập gia phả"
                        error={createErrors.setupCode}
                      >
                        <Input
                          ref={setupCodeRef}
                          id="init-setup-code"
                          autoComplete="off"
                          value={setupCode}
                          hasError={Boolean(createErrors.setupCode)}
                          aria-invalid={Boolean(createErrors.setupCode)}
                          aria-describedby={
                            createErrors.setupCode ? 'init-setup-code-error' : undefined
                          }
                          onChange={(e) => {
                            setSetupCode(e.target.value);
                            if (createErrors.setupCode) {
                              setCreateErrors((prev) => ({ ...prev, setupCode: undefined }));
                            }
                          }}
                        />
                      </FormField>
                    )}
                  </div>
                </div>

                <div className="card stack-md">
                  <h3 className="subsection-title">2. Cụ tổ (Đời 1)</h3>
                  <div className="grid-3">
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
                        onChange={(e) =>
                          setAncestorStatus(e.target.value as 'DECEASED' | 'ALIVE')
                        }
                      >
                        <option value="DECEASED">Đã mất</option>
                        <option value="ALIVE">Còn sống</option>
                      </select>
                    </FormField>
                  </div>
                </div>

                <div className="card stack-md">
                  <h3 className="subsection-title">3. Hồ sơ của bạn (Trưởng họ)</h3>
                  <div className="grid-2">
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
                  </div>

                  <FormField
                    label="Quan hệ của bạn với Cụ Tổ"
                    htmlFor="init-creator-relation"
                    required
                  >
                    <select
                      id="init-creator-relation"
                      className="select-input"
                      value={relationToAncestor}
                      onChange={(e) => {
                        const nextRel = e.target.value as CreatorRelationToAncestor;
                        setRelationToAncestor(nextRel);
                        setCreateErrors((prev) => ({
                          ...prev,
                          creatorGeneration: undefined,
                          intermediates: undefined,
                          intermediateNames: undefined,
                        }));
                        if (nextRel === 'DESCENDANT' && intermediates.length === 0) {
                          setIntermediates([createIntermediateRow()]);
                        }
                      }}
                    >
                      <option value="CHILD">Là con trực tiếp của Cụ Tổ (Đời 2)</option>
                      <option value="DESCENDANT">Là hậu duệ nhiều đời (qua các đời trung gian)</option>
                      <option value="UNKNOWN">Chưa rõ / sẽ nối lên cây sau</option>
                    </select>
                  </FormField>

                  {relationToAncestor === 'CHILD' && (
                    <p className="muted-text" role="status">
                      Hệ thống sẽ nối thẳng Cụ Tổ → bạn. Đời dự kiến của bạn: <strong>Đời 2</strong>.
                    </p>
                  )}

                  {relationToAncestor === 'DESCENDANT' && (
                    <div className="stack-sm">
                      <div className="subsection-head">
                        <span className="ui-field-label">
                          Các đời trung gian (từ con Cụ Tổ xuống cha/mẹ của bạn)
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={intermediates.length >= MAX_INTERMEDIATES}
                          onClick={() => {
                            setIntermediates((prev) => [...prev, createIntermediateRow()]);
                            setCreateErrors((prev) => ({ ...prev, intermediates: undefined }));
                          }}
                        >
                          <Plus size={14} aria-hidden="true" />
                          Thêm đời trung gian
                        </Button>
                      </div>

                      {createErrors.intermediates && (
                        <div role="alert" className="alert alert-error">
                          {createErrors.intermediates}
                        </div>
                      )}

                      {intermediates.map((row, idx) => {
                        const nameErr = createErrors.intermediateNames?.[row.key];
                        const genNumber = idx + 2;
                        return (
                          <div key={row.key} className="card stack-sm" aria-label={`Đời ${genNumber}`}>
                            <div className="subsection-head">
                              <strong>
                                Đời {genNumber}{' '}
                                {idx === 0
                                  ? '(Con của Cụ Tổ)'
                                  : idx === intermediates.length - 1
                                    ? '(Cha/mẹ của bạn)'
                                    : ''}
                              </strong>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                aria-label={`Xóa đời trung gian thứ ${idx + 1}`}
                                onClick={() => {
                                  setIntermediates((prev) =>
                                    prev.filter((item) => item.key !== row.key),
                                  );
                                }}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                                Xóa
                              </Button>
                            </div>
                            <div className="grid-2">
                              <FormField
                                label="Họ và tên"
                                htmlFor={`init-intermediate-name-${row.key}`}
                                errorId={`init-intermediate-name-${row.key}-error`}
                                required
                                error={nameErr}
                              >
                                <Input
                                  id={`init-intermediate-name-${row.key}`}
                                  maxLength={120}
                                  placeholder={`Họ tên đời ${genNumber}`}
                                  value={row.fullName}
                                  hasError={Boolean(nameErr)}
                                  aria-invalid={Boolean(nameErr)}
                                  aria-describedby={
                                    nameErr ? `init-intermediate-name-${row.key}-error` : undefined
                                  }
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setIntermediates((prev) =>
                                      prev.map((item) =>
                                        item.key === row.key ? { ...item, fullName: val } : item,
                                      ),
                                    );
                                    if (nameErr) {
                                      setCreateErrors((prev) => {
                                        const nextNames = { ...(prev.intermediateNames ?? {}) };
                                        delete nextNames[row.key];
                                        return { ...prev, intermediateNames: nextNames };
                                      });
                                    }
                                  }}
                                />
                              </FormField>
                              <FormField
                                label="Ngày sinh (tùy chọn)"
                                htmlFor={`init-intermediate-birth-${row.key}`}
                              >
                                <Input
                                  id={`init-intermediate-birth-${row.key}`}
                                  type="date"
                                  value={row.birthDate}
                                  max={getTodayVietnamDateKey()}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setIntermediates((prev) =>
                                      prev.map((item) =>
                                        item.key === row.key ? { ...item, birthDate: val } : item,
                                      ),
                                    );
                                  }}
                                />
                              </FormField>
                            </div>
                            <div className="grid-2">
                              <FormField
                                label="Giới tính"
                                htmlFor={`init-intermediate-gender-${row.key}`}
                              >
                                <select
                                  id={`init-intermediate-gender-${row.key}`}
                                  className="select-input"
                                  value={row.gender}
                                  onChange={(e) => {
                                    const val = e.target.value as Gender;
                                    setIntermediates((prev) =>
                                      prev.map((item) =>
                                        item.key === row.key ? { ...item, gender: val } : item,
                                      ),
                                    );
                                  }}
                                >
                                  <option value="MALE">Nam</option>
                                  <option value="FEMALE">Nữ</option>
                                  <option value="OTHER">Khác</option>
                                </select>
                              </FormField>
                              <FormField
                                label="Tình trạng"
                                htmlFor={`init-intermediate-status-${row.key}`}
                              >
                                <select
                                  id={`init-intermediate-status-${row.key}`}
                                  className="select-input"
                                  value={row.status}
                                  onChange={(e) => {
                                    const val = e.target.value as 'ALIVE' | 'DECEASED';
                                    setIntermediates((prev) =>
                                      prev.map((item) =>
                                        item.key === row.key ? { ...item, status: val } : item,
                                      ),
                                    );
                                  }}
                                >
                                  <option value="DECEASED">Đã mất</option>
                                  <option value="ALIVE">Còn sống</option>
                                </select>
                              </FormField>
                            </div>
                          </div>
                        );
                      })}

                      {intermediates.length > 0 && (
                        <p className="muted-text" role="status">
                          Đời dự kiến của bạn: <strong>Đời {intermediates.length + 2}</strong>.
                        </p>
                      )}
                    </div>
                  )}

                  {relationToAncestor === 'UNKNOWN' && (
                    <FormField
                      label="Đời / Thế hệ (tùy chọn)"
                      htmlFor="init-creator-generation"
                      errorId="init-creator-generation-error"
                      hint="Có thể bỏ trống. Hồ sơ của bạn sẽ nằm trong danh sách chờ xếp vị trí sau khi khởi tạo."
                      error={createErrors.creatorGeneration}
                    >
                      <Input
                        ref={creatorGenerationRef}
                        id="init-creator-generation"
                        type="number"
                        min={1}
                        max={50}
                        placeholder="Bỏ trống nếu chưa rõ"
                        value={creatorGeneration}
                        hasError={Boolean(createErrors.creatorGeneration)}
                        aria-invalid={Boolean(createErrors.creatorGeneration)}
                        aria-describedby={
                          createErrors.creatorGeneration
                            ? 'init-creator-generation-error'
                            : undefined
                        }
                        onChange={(e) => {
                          setCreatorGeneration(e.target.value);
                          if (createErrors.creatorGeneration) {
                            setCreateErrors((prev) => ({ ...prev, creatorGeneration: undefined }));
                          }
                        }}
                      />
                    </FormField>
                  )}
                </div>

                {createError && (
                  <div role="alert" className="alert alert-error">
                    {createError}
                  </div>
                )}

                <div className="form-actions form-actions--plain">
                  <Button type="button" variant="secondary" onClick={() => setMode('join')}>
                    Hủy
                  </Button>
                  <Button
                    type="submit"
                    isLoading={createSubmitting}
                    disabled={Boolean(initBlockedReason) || initStatusPending || initStatusError}
                  >
                    <TreePine size={16} aria-hidden="true" />
                    Khởi tạo dòng họ
                  </Button>
                </div>
              </form>
            </section>
          )}

          {/* Lịch sử yêu cầu (thu gọn) */}
          {requestHistory.length > 0 && view !== 'create' && (
            <details className="card history-card">
              <summary>
                <span className="card-title">Lịch sử yêu cầu gia nhập</span>
                <span className="badge badge-muted">{requestHistory.length}</span>
              </summary>
              <ul className="list-rows">
                {requestHistory.map((req) => (
                  <li key={req.id} className="list-row">
                    <div className="list-row-main">
                      <strong>
                        <code>{req.referenceCode}</code> · {req.declaredRelation || '—'}
                      </strong>
                      <span className="list-row-meta">
                        {formatDateTime(req.createdAt)}
                        {req.decision?.reason ? ` · Phản hồi: ${req.decision.reason}` : ''}
                      </span>
                    </div>
                    <StatusBadge status={req.status} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>

        <aside className="stack-md" aria-label="Lựa chọn khác và hướng dẫn">
          {view === 'join' && (
            <section className="card stack-sm">
              <div className="section-head">
                <span className="section-head-icon" aria-hidden="true">
                  <TreePine size={18} />
                </span>
                <div>
                  <h2 className="card-title">Gia đình bạn chưa có gia phả?</h2>
                  <p className="section-head-desc">
                    Nếu bạn là người đầu tiên lập gia phả cho dòng họ, hãy khởi tạo dòng họ mới.
                  </p>
                </div>
              </div>
              <Button type="button" variant="secondary" fullWidth onClick={() => setMode('create')}>
                Khởi tạo dòng họ mới
                <ArrowRight size={15} aria-hidden="true" />
              </Button>
            </section>
          )}

          <section className="card stack-sm">
            <div className="section-head">
              <span className="section-head-icon" aria-hidden="true">
                <Mail size={18} />
              </span>
              <div>
                <h2 className="card-title">Nhận lời mời trực tiếp</h2>
                <p className="section-head-desc">
                  Gửi mã <code>{displayAccountCode}</code> cho Trưởng họ / Trưởng chi. Khi họ mời,
                  lời mời sẽ hiện ở đầu trang này để bạn xác nhận.
                </p>
              </div>
            </div>
          </section>

          <section className="card stack-sm">
            <div className="section-head">
              <span className="section-head-icon" aria-hidden="true">
                <Shield size={18} />
              </span>
              <div>
                <h2 className="card-title">Bảo vệ tài khoản</h2>
                <p className="section-head-desc">
                  Trong lúc chờ, bạn có thể đổi mật khẩu hoặc bật ứng dụng xác thực để lấy lại tài
                  khoản khi quên mật khẩu.
                </p>
              </div>
            </div>
            <Link to="/account" className="ui-btn ui-btn--secondary ui-btn--sm ui-btn--full">
              <KeyRound size={15} aria-hidden="true" />
              Tài khoản &amp; Bảo mật
            </Link>
          </section>
        </aside>
      </div>
    </div>
  );
}
