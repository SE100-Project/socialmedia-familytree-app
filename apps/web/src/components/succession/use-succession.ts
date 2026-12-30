import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { ApiError } from '../../lib/api';
import { genealogyApi, type CalendarType } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { isPureTechSupport, useMe } from '../../lib/me';
import {
  SUCCESSION_QUERY_KEYS,
  successionApi,
  validateTransferClanHeadForm,
  type SuccessionBranchHead,
  type SuccessionContext,
  type TransferClanHeadFormErrors,
  type TransferClanHeadFormValues,
  type TransferClanHeadResult,
} from '../../lib/succession-api';
import { useToast } from '../ui';

const EMPTY: TransferClanHeadFormValues = {
  successorProfileId: '',
  agreedBranchIds: [],
  evidenceNote: '',
  deathDate: '',
  deathCalendar: '',
  burialPlace: '',
};

/** Vì sao chưa chuyển được, không tính các ô người dùng còn phải nhập. */
function findBlocker(context: SuccessionContext): string | null {
  const previous = context.previousClanHead;
  if (!previous) return 'Dòng họ chưa từng có Trưởng họ nên chưa có vai trò để chuyển.';
  if (!previous.profileId) {
    return 'Trưởng họ cũ chưa gắn với hồ sơ nào nên chưa xác minh được đã qua đời hay chưa.';
  }
  if (context.requiresFallback || previous.status === 'DECEASED' || previous.status === 'REMOVED') {
    return null;
  }
  return previous.roleValidTo === null && previous.status === 'ALIVE'
    ? 'Trưởng họ vẫn còn sống và đang giữ vai trò, chưa cần chuyển.'
    : 'Trưởng họ cũ chưa được ghi nhận qua đời. Ghi nhận trước rồi mới chuyển vai trò.';
}

function uniqueByBranch(heads: readonly SuccessionBranchHead[]): SuccessionBranchHead[] {
  return [...new Map(heads.map((head) => [head.branchId, head] as const)).values()];
}

/** Dữ liệu, giá trị đang nhập và điều kiện của việc chuyển vai trò Trưởng họ trong một dòng họ. */
export function useSuccession(clanId: string) {
  const t = useT();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { user, refreshMe } = useMe();

  const [values, setValues] = useState(EMPTY);
  const [manualCode, setManualCode] = useState(false);
  const [confirmDeceased, setConfirmDeceased] = useState(false);
  const [errors, setErrors] = useState<TransferClanHeadFormErrors>({});
  const [failure, setFailure] = useState<{ message: string; stale: boolean } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [result, setResult] = useState<{
    transfer: TransferClanHeadResult;
    newHeadName: string | null;
  } | null>(null);

  const contextQuery = useQuery({
    queryKey: SUCCESSION_QUERY_KEYS.context(clanId),
    enabled: Boolean(clanId),
    queryFn: () => successionApi.getContext(clanId),
  });
  const context = contextQuery.data;

  // Kỹ thuật viên thuần không gọi GET /profiles (máy chủ trả 403) nên phải nhập mã hồ sơ.
  const canPick = !isPureTechSupport(user) && Boolean(clanId) && user?.clanId === clanId;
  const pickFromList = canPick && !manualCode;
  const profilesQuery = useQuery({
    queryKey: ['profiles', 'succession-picker', clanId],
    enabled: pickFromList,
    queryFn: () => genealogyApi.listAllProfiles({ status: 'ALIVE' }),
    staleTime: 60_000,
  });
  const branchesQuery = useQuery({
    queryKey: ['branches', 'succession-picker', clanId],
    enabled: pickFromList,
    queryFn: () => genealogyApi.listBranches(100),
    staleTime: 60_000,
  });
  const aliveProfiles = useMemo(
    () => (profilesQuery.data ?? []).filter((profile) => profile.status === 'ALIVE'),
    [profilesQuery.data],
  );
  const branchNameById = useMemo(
    () => new Map((branchesQuery.data?.items ?? []).map((branch) => [branch.id, branch.name])),
    [branchesQuery.data],
  );

  const previousHead = context?.previousClanHead ?? null;
  const isFallback = Boolean(context?.requiresFallback);
  const incumbentAlive = previousHead?.roleValidTo === null && previousHead.status === 'ALIVE';
  const needsDeathRecord =
    isFallback && previousHead?.status === 'ALIVE' && (!incumbentAlive || confirmDeceased);
  const blocker = context ? findBlocker(context) : null;

  const branchHeads = useMemo(() => uniqueByBranch(context?.activeBranchHeads ?? []), [context]);
  const agreedBranchIds = useMemo(() => {
    const counted = new Set(branchHeads.map((head) => head.branchId));
    return [...new Set(values.agreedBranchIds)].filter((id) => counted.has(id));
  }, [values.agreedBranchIds, branchHeads]);
  const agreed = Boolean(context && agreedBranchIds.length >= context.requiredAgreements);

  const code = values.successorProfileId.trim();
  const successor = aliveProfiles.find((profile) => profile.id === code) ?? null;
  // Mã nhập tay không có trong danh sách thì ô chọn không hiện được; bỏ đi để không gửi nhầm.
  const hiddenCode =
    pickFromList &&
    profilesQuery.isSuccess &&
    code !== '' &&
    (!successor || code === previousHead?.profileId);
  useEffect(() => {
    if (hiddenCode) setValues((previous) => ({ ...previous, successorProfileId: '' }));
  }, [hiddenCode]);

  const check = () =>
    context
      ? validateTransferClanHeadForm({ ...values, agreedBranchIds }, context, {
          actorProfileId: user?.profileId ?? null,
        })
      : null;
  const live = check()?.errors ?? {};

  function update(patch: Partial<TransferClanHeadFormValues>) {
    setValues((previous) => ({ ...previous, ...patch }));
    setErrors((previous) => {
      const next = { ...previous };
      for (const field of Object.keys(patch) as (keyof TransferClanHeadFormValues)[]) {
        delete next[field];
      }
      return next;
    });
  }

  function checkField(field: keyof TransferClanHeadFormErrors) {
    setErrors((previous) => ({ ...previous, [field]: live[field] }));
  }

  function toggleBranch(branchId: string) {
    update({
      agreedBranchIds: values.agreedBranchIds.includes(branchId)
        ? values.agreedBranchIds.filter((id) => id !== branchId)
        : [...values.agreedBranchIds, branchId],
    });
  }

  function toggleConfirmDeceased(checked: boolean) {
    setConfirmDeceased(checked);
    if (!checked) update({ deathDate: '', deathCalendar: '', burialPlace: '' });
  }

  function reload() {
    setFailure(null);
    setValues((previous) => ({ ...previous, agreedBranchIds: [] }));
    setConfirmDeceased(false);
    void contextQuery.refetch();
  }

  const canContinue =
    Boolean(context) &&
    !blocker &&
    !(isFallback && incumbentAlive && !confirmDeceased) &&
    (isFallback || agreed);

  /** Trả về các ô còn sai, theo đúng thứ tự trên trang; rỗng thì mở hộp xác nhận. */
  function requestConfirm(): (keyof TransferClanHeadFormErrors)[] {
    if (!canContinue) return [];
    setFailure(null);
    const checked = check();
    if (!checked) return [];
    setErrors(checked.errors);
    if (checked.valid) {
      setConfirmOpen(true);
      return [];
    }
    return (
      ['successorProfileId', 'deathDate', 'deathCalendar', 'burialPlace', 'evidenceNote'] as const
    ).filter((field) => checked.errors[field]);
  }

  const transfer = useMutation({
    mutationFn: () => {
      const evidenceNote = values.evidenceNote.trim();
      if (!isFallback) {
        return successionApi.transferClanHead(clanId, {
          successorProfileId: code,
          agreedBranchIds,
          ...(evidenceNote ? { evidenceNote } : {}),
        });
      }
      const burialPlace = values.burialPlace.trim();
      return successionApi.transferClanHead(clanId, {
        successorProfileId: code,
        fallbackNoBranchHeads: true,
        evidenceNote,
        ...(needsDeathRecord
          ? {
              deathDate: values.deathDate.trim(),
              deathCalendar: values.deathCalendar as CalendarType,
              ...(burialPlace ? { burialPlace } : {}),
            }
          : {}),
      });
    },
    onSuccess: (transferred) => {
      setConfirmOpen(false);
      setResult({ transfer: transferred, newHeadName: successor?.fullName ?? null });
      setValues(EMPTY);
      setConfirmDeceased(false);
      setErrors({});
      setFailure(null);
      toast.show('success', t('Đã chuyển vai trò Trưởng họ.'));
      for (const queryKey of [
        SUCCESSION_QUERY_KEYS.all,
        ['family-tree'],
        ['profiles'],
        ['profile-detail'],
        ['clan', 'stats'],
      ]) {
        void queryClient.invalidateQueries({ queryKey });
      }
      void refreshMe();
    },
    onError: (error) => {
      setConfirmOpen(false);
      setFailure({
        message:
          error instanceof ApiError
            ? translateServerMessage(t, error.message)
            : t('Chưa chuyển được vai trò. Thử lại.'),
        stale: error instanceof ApiError && (error.status === 409 || error.status === 400),
      });
    },
  });

  return {
    contextQuery,
    context,
    previousHead,
    isFallback,
    incumbentAlive,
    needsDeathRecord,
    blocker,
    values,
    errors,
    live,
    update,
    checkField,
    canPick,
    pickFromList,
    profilesQuery,
    aliveProfiles,
    branchNameById,
    successor,
    toggleManualCode: () => setManualCode((previous) => !previous),
    branchHeads,
    agreedBranchIds,
    agreed,
    toggleBranch,
    confirmDeceased,
    toggleConfirmDeceased,
    canContinue,
    requestConfirm,
    confirmOpen,
    closeConfirm: () => setConfirmOpen(false),
    transfer,
    failure,
    reload,
    result,
  };
}

export type Succession = ReturnType<typeof useSuccession>;
