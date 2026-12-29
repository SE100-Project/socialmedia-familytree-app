import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useInviteCount } from '../components/layout/use-invite-count';
import { CreateClanWizard } from '../components/onboarding/CreateClanWizard';
import { JoinForm } from '../components/onboarding/JoinForm';
import { JoinOptions } from '../components/onboarding/JoinOptions';
import { JoinPending } from '../components/onboarding/JoinPending';
import { JoinRejected } from '../components/onboarding/JoinRejected';
import '../components/onboarding/onboarding.css';
import { Button, Spinner, useToast } from '../components/ui';
import { ApiError } from '../lib/api';
import {
  genealogyApi,
  type JoinRelationKind,
  type JoinRequestKind,
  type JoinRequestRecord,
  type MyJoinRequestItem,
} from '../lib/genealogy-api';
import { useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';
import { useMe } from '../lib/me';

type StoredJoinState = {
  request: JoinRequestRecord;
  routedToRole: 'CLAN_HEAD' | 'BRANCH_HEAD';
};

const MAX_DECLARED_RELATION_LENGTH = 200;
const MAX_RELATIVE_NAME_LENGTH = 120;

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

export function OnboardingPage() {
  const t = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const { user, refreshMe } = useMe();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();

  const pendingInviteCount = useInviteCount();
  const [copiedCode, setCopiedCode] = useState(false);

  // Trạng thái đồng bộ yêu cầu ban đầu
  const [initialSynced, setInitialSynced] = useState(false);
  const [syncError, setSyncError] = useState(false);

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
  const focusRefCodeOnJoinRef = useRef(false);
  const prefilledRejectedIdRef = useRef<string | null>(null);

  async function onCopyAccountCode() {
    const codeToCopy = user?.accountCode ?? user?.phone ?? '';
    if (!codeToCopy) return;
    try {
      await navigator.clipboard.writeText(codeToCopy);
      setCopiedCode(true);
      toast.show('success', t('Đã sao chép mã tài khoản để chia sẻ với người thân.'));
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      toast.show('info', t('Mã tài khoản của bạn: {code}', { code: codeToCopy }));
    }
  }

  const syncMyJoinRequests = useCallback(
    async (options?: { showFeedback?: boolean }) => {
      if (!user?.id) return;
      if (options?.showFeedback) {
        setJoinError('');
      }
      try {
        const requests = await genealogyApi.listMyJoinRequests();
        const safeList = Array.isArray(requests) ? requests : [];
        setRequestHistory(safeList);
        setSyncError(false);
        setJoinError('');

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
            toast.show('info', tRef.current('Yêu cầu gia nhập của bạn hiện vẫn đang chờ duyệt.'));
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
            toast.show('success', tRef.current('Yêu cầu gia nhập của bạn đã được phê duyệt!'));
          }
          navigate('/', { replace: true });
          return;
        }

        if (latest?.status === 'REJECTED') {
          setLatestRejected(latest);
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
                ? tRef.current('Yêu cầu đã bị từ chối: {reason}', {
                    reason: latest.decision.reason,
                  })
                : tRef.current(
                    'Yêu cầu gia nhập gần nhất của bạn đã bị từ chối. Bạn có thể gửi lại yêu cầu mới.',
                  ),
            );
          }
          return;
        }

        setLatestRejected(null);
        if (options?.showFeedback) {
          await refreshMe();
          toast.show('info', tRef.current('Đã cập nhật trạng thái yêu cầu mới nhất.'));
        }
      } catch (err) {
        if (options?.showFeedback) {
          setJoinError(formatOnboardingError(err));
        } else {
          setSyncError(true);
        }
      } finally {
        setInitialSynced(true);
      }
    },
    [navigate, refreshMe, toast, user?.id],
  );

  useEffect(() => {
    setInitialSynced(false);
    setSyncError(false);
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
      toast.show('success', translateServerMessage(t, res.message));
      setSearchParams({}, { replace: true });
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
      toast.show('info', translateServerMessage(t, res.message));
      void syncMyJoinRequests();
    } catch (err) {
      if (err instanceof ApiError && [400, 404, 409].includes(err.status)) {
        setPendingJoin(null);
        saveStoredJoin(user?.id, null);
        await refreshMe();
        toast.show(
          'info',
          t('Yêu cầu này đã được xử lý hoặc không còn ở trạng thái chờ duyệt.'),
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

  const rawView = searchParams.get('view');
  const activeView: 'pending' | 'rejected' | 'join' | 'create' | 'options' = pendingJoin
    ? 'pending'
    : rawView === 'join'
      ? 'join'
      : rawView === 'create'
        ? 'create'
        : rawView === 'options'
          ? 'options'
          : latestRejected
            ? 'rejected'
            : 'options';

  useEffect(() => {
    if (activeView === 'join' && focusRefCodeOnJoinRef.current) {
      focusRefCodeOnJoinRef.current = false;
      window.setTimeout(() => referenceCodeRef.current?.focus(), 0);
    }
  }, [activeView]);

  if (!initialSynced && !pendingJoin) {
    return <Spinner fullPage />;
  }

  const displayAccountCode = user?.accountCode ?? user?.phone ?? '—';
  const personal = user?.personalInfo ?? null;
  const myName = personal?.displayName ?? user?.displayName ?? null;
  const genderLabel =
    personal?.gender === 'MALE'
      ? 'Nam'
      : personal?.gender === 'FEMALE'
        ? 'Nữ'
        : personal?.gender
          ? 'Khác'
          : null;

  return (
    <div className="ob-page">
      {syncError && (
        <div role="alert" className="alert alert-error ob-sync-error">
          <span>{t('Không tải được trạng thái yêu cầu gia nhập.')}</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void syncMyJoinRequests()}
          >
            {t('Thử lại')}
          </Button>
        </div>
      )}

      {activeView === 'pending' && pendingJoin && (
        <JoinPending
          request={pendingJoin.request}
          routedToRole={pendingJoin.routedToRole}
          pendingInviteCount={pendingInviteCount}
          history={requestHistory}
          joinError={joinError}
          checkingStatus={checkingStatus}
          cancelling={cancelling}
          confirmCancelOpen={confirmCancelOpen}
          onCheckApproval={() => void onCheckApproval()}
          onOpenCancelModal={() => setConfirmCancelOpen(true)}
          onCloseCancelModal={() => setConfirmCancelOpen(false)}
          onConfirmCancel={async () => {
            await onCancelPending();
            setConfirmCancelOpen(false);
          }}
        />
      )}

      {activeView === 'rejected' && latestRejected && (
        <JoinRejected
          request={latestRejected}
          history={requestHistory}
          onEditAndResend={() => {
            setJoinKind(latestRejected.kind);
            setReferenceCode(latestRejected.referenceCode);
            setRelationKind(latestRejected.relationKind ?? 'OTHER');
            setRelativeName(latestRejected.relativeName ?? '');
            setDeclaredRelation(latestRejected.declaredRelation ?? '');
            setJoinRefError(undefined);
            setJoinRelativeNameError(undefined);
            setJoinRelationError(undefined);
            setJoinError('');
            setSearchParams({ view: 'join' });
          }}
          onUseAnotherCode={() => {
            setReferenceCode('');
            setJoinRefError(undefined);
            setJoinError('');
            focusRefCodeOnJoinRef.current = true;
            setSearchParams({ view: 'join' });
          }}
          onOtherOptions={() => setSearchParams({ view: 'options' })}
        />
      )}

      {activeView === 'options' && (
        <JoinOptions
          displayName={myName}
          accountCode={displayAccountCode}
          copiedCode={copiedCode}
          pendingInviteCount={pendingInviteCount}
          history={requestHistory}
          onCopyAccountCode={() => void onCopyAccountCode()}
          onSelectJoin={() => setSearchParams({ view: 'join' })}
          onSelectCreate={() => setSearchParams({ view: 'create' })}
        />
      )}

      {activeView === 'join' && (
        <JoinForm
          joinKind={joinKind}
          referenceCode={referenceCode}
          relationKind={relationKind}
          relativeName={relativeName}
          declaredRelation={declaredRelation}
          joinRefError={joinRefError}
          joinRelativeNameError={joinRelativeNameError}
          joinRelationError={joinRelationError}
          joinError={joinError}
          submitting={joinSubmitting}
          applicant={{
            displayName: myName,
            birthDate: personal?.birthDate ?? null,
            genderLabel,
            phone: user?.phone ?? null,
          }}
          referenceCodeRef={referenceCodeRef}
          onChangeJoinKind={(nextKind) => {
            setJoinKind(nextKind);
            setJoinRefError(undefined);
          }}
          onChangeReferenceCode={(val) => {
            setReferenceCode(val);
            if (joinRefError) setJoinRefError(undefined);
          }}
          onChangeRelationKind={(nextRel) => {
            setRelationKind(nextRel);
            setJoinRelativeNameError(undefined);
            setJoinRelationError(undefined);
          }}
          onChangeRelativeName={(nextValue) => {
            setRelativeName(nextValue);
            if (nextValue.trim().length > MAX_RELATIVE_NAME_LENGTH) {
              setJoinRelativeNameError(
                `Tên người thân không vượt quá ${MAX_RELATIVE_NAME_LENGTH} ký tự.`,
              );
            } else if (joinRelativeNameError) {
              setJoinRelativeNameError(undefined);
            }
          }}
          onChangeDeclaredRelation={(nextValue) => {
            setDeclaredRelation(nextValue);
            if (nextValue.trim().length > MAX_DECLARED_RELATION_LENGTH) {
              setJoinRelationError(
                `Quan hệ khai báo không vượt quá ${MAX_DECLARED_RELATION_LENGTH} ký tự.`,
              );
            } else if (joinRelationError) {
              setJoinRelationError(undefined);
            }
          }}
          onBack={() => setSearchParams({})}
          onSubmit={(e) => void onSubmitJoin(e)}
        />
      )}

      {activeView === 'create' && (
        <CreateClanWizard
          onBackToOptions={() => setSearchParams({ view: 'options' })}
          onCreated={() => {
            saveStoredJoin(user?.id, null);
            setPendingJoin(null);
          }}
        />
      )}
    </div>
  );
}
