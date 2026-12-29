import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Crown,
  Info,
  RefreshCw,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { ProfilePicker } from '../components/genealogy/ProfilePicker';
import { Button, FormField, Input, Modal, useToast } from '../components/ui';
import { ApiError } from '../lib/api';
import { getTodayVietnamDateKey } from '../lib/date';
import { genealogyApi, type CalendarType } from '../lib/genealogy-api';
import { isPureTechSupport, useMe } from '../lib/me';
import {
  SUCCESSION_QUERY_KEYS,
  successionApi,
  validateTransferClanHeadForm,
  type TransferClanHeadFormErrors,
  type TransferClanHeadResult,
} from '../lib/succession-api';

const PROFILE_STATUS_LABELS: Record<string, { label: string; badgeClass: string }> = {
  ALIVE: { label: 'Còn sống', badgeClass: 'badge-success' },
  DECEASED: { label: 'Đã mất', badgeClass: 'badge-muted' },
  REMOVED: { label: 'Khuyết danh', badgeClass: 'badge-accent' },
};

function focusFirst(ids: Array<string | false | undefined | null>) {
  const firstId = ids.find((id): id is string => Boolean(id));
  if (!firstId) return;
  window.setTimeout(() => document.getElementById(firstId)?.focus(), 0);
}

export function SuccessionPage() {
  const { user, refreshMe } = useMe();
  const queryClient = useQueryClient();
  const toast = useToast();

  const pureTech = isPureTechSupport(user);

  const techClanIds = useMemo(
    () =>
      Array.from(
        new Set(
          (user?.roles ?? [])
            .filter((r) => r.type === 'TECH_SUPPORT' && Boolean(r.clanId))
            .map((r) => r.clanId),
        ),
      ),
    [user],
  );

  const [selectedClanIdState, setSelectedClanIdState] = useState('');
  const [clanNameById, setClanNameById] = useState<Record<string, string>>({});
  const selectedClanId =
    selectedClanIdState && techClanIds.includes(selectedClanIdState)
      ? selectedClanIdState
      : (techClanIds[0] ?? '');

  const [successorProfileId, setSuccessorProfileId] = useState('');
  const [manualUuidMode, setManualUuidMode] = useState(false);
  const [agreedBranchIds, setAgreedBranchIds] = useState<string[]>([]);
  const [evidenceNote, setEvidenceNote] = useState('');
  const [deathDate, setDeathDate] = useState('');
  const [deathCalendar, setDeathCalendar] = useState<CalendarType | ''>('');
  const [burialPlace, setBurialPlace] = useState('');
  const [confirmIncumbentDeceased, setConfirmIncumbentDeceased] = useState(false);
  const [errors, setErrors] = useState<TransferClanHeadFormErrors>({});
  const [submitError, setSubmitError] = useState('');
  const [isConflict, setIsConflict] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [lastResult, setLastResult] = useState<TransferClanHeadResult | null>(null);

  const contextQuery = useQuery({
    queryKey: SUCCESSION_QUERY_KEYS.context(selectedClanId),
    enabled: Boolean(selectedClanId),
    queryFn: () => successionApi.getContext(selectedClanId),
  });

  const canUseProfilePicker = Boolean(
    !pureTech && user?.clanId && selectedClanId && user.clanId === selectedClanId && !manualUuidMode,
  );

  // KTV thuần tuyệt đối KHÔNG gọi GET /profiles (backend trả 403)
  const profilesQuery = useQuery({
    queryKey: ['profiles', 'succession-picker', selectedClanId],
    enabled: canUseProfilePicker,
    queryFn: () => genealogyApi.listAllProfiles({ status: 'ALIVE' }),
    staleTime: 60_000,
  });

  const branchesQuery = useQuery({
    queryKey: ['branches', 'succession-picker', selectedClanId],
    enabled: canUseProfilePicker,
    queryFn: () => genealogyApi.listBranches(100),
    staleTime: 60_000,
  });

  const aliveProfiles = useMemo(
    () => (profilesQuery.data ?? []).filter((p) => p.status === 'ALIVE'),
    [profilesQuery.data],
  );
  const branchNameById = useMemo(
    () => new Map((branchesQuery.data?.items ?? []).map((b) => [b.id, b.name])),
    [branchesQuery.data],
  );

  const context = contextQuery.data;
  useEffect(() => {
    if (!context?.clanId || !context.clanName) return;
    setClanNameById((prev) =>
      prev[context.clanId] === context.clanName
        ? prev
        : { ...prev, [context.clanId]: context.clanName },
    );
  }, [context?.clanId, context?.clanName]);
  const prevHead = context?.previousClanHead ?? null;
  const isFallback = Boolean(context?.requiresFallback);
  const isIncumbentAlive = Boolean(
    prevHead && prevHead.roleValidTo === null && prevHead.status === 'ALIVE',
  );
  const needDeathRecord = Boolean(
    isFallback && prevHead?.status === 'ALIVE' && (!isIncumbentAlive || confirmIncumbentDeceased),
  );
  const incumbentBlocksSubmit = Boolean(isFallback && isIncumbentAlive && !confirmIncumbentDeceased);

  useEffect(() => {
    if (!canUseProfilePicker || !profilesQuery.isSuccess) return;
    const trimmed = successorProfileId.trim();
    if (!trimmed) return;
    const found = aliveProfiles.some((p) => p.id === trimmed && p.id !== prevHead?.profileId);
    if (!found) {
      setSuccessorProfileId('');
    }
  }, [canUseProfilePicker, profilesQuery.isSuccess, aliveProfiles, prevHead?.profileId, successorProfileId]);

  const blockedReason = useMemo(() => {
    if (!context) return null;
    if (!prevHead) {
      return 'Dòng họ chưa có Trưởng họ tiền nhiệm để thực hiện chuyển giao quyền.';
    }
    if (!prevHead.profileId) {
      return 'Không tìm thấy hồ sơ liên kết với Trưởng họ tiền nhiệm; không thể xác minh tình trạng qua đời.';
    }
    if (!isFallback && prevHead.status !== 'DECEASED' && prevHead.status !== 'REMOVED') {
      if (isIncumbentAlive) {
        return 'Trưởng họ đương nhiệm vẫn đang tại vị và còn sống; hiện chưa cần thực hiện kế nhiệm.';
      }
      return 'Trưởng họ tiền nhiệm chưa được ghi nhận qua đời. Vui lòng hoàn tất ghi nhận qua đời trước khi chuyển quyền Trưởng họ.';
    }
    return null;
  }, [context, prevHead, isFallback, isIncumbentAlive]);

  const uniqueBranchHeads = useMemo(() => {
    const seen = new Set<string>();
    const list: NonNullable<typeof context>['activeBranchHeads'] = [];
    for (const bh of context?.activeBranchHeads ?? []) {
      if (seen.has(bh.branchId)) continue;
      seen.add(bh.branchId);
      list.push(bh);
    }
    return list;
  }, [context]);

  const activeBranchIdSet = useMemo(
    () => new Set(uniqueBranchHeads.map((bh) => bh.branchId)),
    [uniqueBranchHeads],
  );
  const filteredAgreedBranchIds = useMemo(
    () => Array.from(new Set(agreedBranchIds)).filter((id) => activeBranchIdSet.has(id)),
    [agreedBranchIds, activeBranchIdSet],
  );

  const transferMutation = useMutation({
    mutationFn: async () => {
      if (!context) throw new Error('NO_CONTEXT');
      const payload = isFallback
        ? {
            successorProfileId: successorProfileId.trim(),
            fallbackNoBranchHeads: true,
            evidenceNote: evidenceNote.trim(),
            ...(needDeathRecord
              ? {
                  deathDate: deathDate.trim(),
                  deathCalendar: deathCalendar as CalendarType,
                  ...(burialPlace.trim() ? { burialPlace: burialPlace.trim() } : {}),
                }
              : {}),
          }
        : {
            successorProfileId: successorProfileId.trim(),
            agreedBranchIds: filteredAgreedBranchIds,
            ...(evidenceNote.trim() ? { evidenceNote: evidenceNote.trim() } : {}),
          };
      return successionApi.transferClanHead(selectedClanId, payload);
    },
    onSuccess: (result) => {
      setConfirmOpen(false);
      setLastResult(result);
      setSuccessorProfileId('');
      setAgreedBranchIds([]);
      setEvidenceNote('');
      setDeathDate('');
      setDeathCalendar('');
      setBurialPlace('');
      setConfirmIncumbentDeceased(false);
      setErrors({});
      setSubmitError('');
      setIsConflict(false);
      toast.show('success', 'Đã hoàn tất chuyển giao quyền Trưởng họ.');
      void queryClient.invalidateQueries({ queryKey: SUCCESSION_QUERY_KEYS.all });
      void queryClient.invalidateQueries({ queryKey: ['family-tree'] });
      void queryClient.invalidateQueries({ queryKey: ['profiles'] });
      void queryClient.invalidateQueries({ queryKey: ['profile-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['clan', 'stats'] });
      void refreshMe();
    },
    onError: (err) => {
      setConfirmOpen(false);
      if (err instanceof ApiError) {
        setSubmitError(err.message);
        setIsConflict(err.status === 409 || err.status === 400);
      } else {
        setSubmitError('Không thể thực hiện chuyển giao quyền Trưởng họ. Vui lòng thử lại.');
      }
    },
  });

  function toggleBranchAgreement(branchId: string) {
    setAgreedBranchIds((prev) =>
      prev.includes(branchId) ? prev.filter((id) => id !== branchId) : [...prev, branchId],
    );
    if (errors.agreedBranchIds) {
      setErrors((prev) => ({ ...prev, agreedBranchIds: undefined }));
    }
  }

  function handleBlur(field: keyof TransferClanHeadFormErrors) {
    if (!context) return;
    const check = validateTransferClanHeadForm(
      {
        successorProfileId,
        agreedBranchIds: filteredAgreedBranchIds,
        evidenceNote,
        deathDate,
        deathCalendar,
        burialPlace,
      },
      context,
      { actorProfileId: user?.profileId ?? null },
    );
    setErrors((prev) => ({ ...prev, [field]: check.errors[field] }));
  }

  function handleOpenConfirm(event: FormEvent) {
    event.preventDefault();
    if (!context || blockedReason || incumbentBlocksSubmit) return;
    setErrors({});
    setSubmitError('');
    setIsConflict(false);
    const check = validateTransferClanHeadForm(
      {
        successorProfileId,
        agreedBranchIds: filteredAgreedBranchIds,
        evidenceNote,
        deathDate,
        deathCalendar,
        burialPlace,
      },
      context,
      { actorProfileId: user?.profileId ?? null },
    );
    if (!check.valid) {
      setErrors(check.errors);
      focusFirst([
        check.errors.successorProfileId && 'successor-profile',
        check.errors.deathDate && 'succ-death-date',
        check.errors.deathCalendar && 'succ-death-calendar',
        check.errors.burialPlace && 'succ-burial-place',
        check.errors.evidenceNote && 'succ-evidence',
      ]);
      return;
    }
    setConfirmOpen(true);
  }

  function handleReloadContext() {
    setSubmitError('');
    setIsConflict(false);
    setAgreedBranchIds([]);
    setConfirmIncumbentDeceased(false);
    void contextQuery.refetch();
  }

  if (techClanIds.length === 0) {
    return (
      <div className="page-container stack-md">
        <div className="page-header">
          <h1 className="page-title">Kế nhiệm Trưởng họ</h1>
        </div>
        <div className="alert alert-error" role="alert">
          Chỉ Kỹ thuật viên được phân công cho dòng họ mới có quyền truy cập chức năng này.
        </div>
      </div>
    );
  }

  const agreedCount = filteredAgreedBranchIds.length;
  const consensusMet = Boolean(context && agreedCount >= context.requiredAgreements);
  const todayKey = getTodayVietnamDateKey();
  const prevStatusMeta = prevHead?.status ? PROFILE_STATUS_LABELS[prevHead.status] : null;

  return (
    <div className="page-container funds-page stack-md">
      <div className="page-header funds-page-header">
        <div>
          <h1 className="page-title">Kế nhiệm Trưởng họ</h1>
          <p className="page-subtitle">
            Thực hiện chuyển giao vai trò Trưởng họ dựa trên đồng thuận Trưởng chi hoặc biên bản
            họp họ khi không còn Trưởng chi đương nhiệm.
          </p>
        </div>
        <div className="funds-page-toolbar">
          <Button
            variant="secondary"
            size="sm"
            isLoading={contextQuery.isFetching}
            onClick={handleReloadContext}
          >
            <RefreshCw size={15} aria-hidden="true" />
            <span>Tải lại bối cảnh</span>
          </Button>
        </div>
      </div>

      {techClanIds.length > 1 && (
        <div className="card funds-filter-bar">
          <label className="funds-filter-field">
            <span>Dòng họ phụ trách</span>
            <select
              className="ui-input"
              value={selectedClanId}
              onChange={(e) => {
                setSelectedClanIdState(e.target.value);
                setSuccessorProfileId('');
                setAgreedBranchIds([]);
                setEvidenceNote('');
                setDeathDate('');
                setDeathCalendar('');
                setBurialPlace('');
                setConfirmIncumbentDeceased(false);
                setErrors({});
                setSubmitError('');
                setIsConflict(false);
                setConfirmOpen(false);
                setLastResult(null);
              }}
            >
              {techClanIds.map((id) => (
                <option key={id} value={id}>
                  {clanNameById[id] ??
                    (context?.clanId === id
                      ? context.clanName
                      : id.length > 12
                        ? `Dòng họ (${id.slice(0, 8)}…)`
                        : id)}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {lastResult && (
        <div className="card succession-result-card" role="status">
          <div className="fund-card-badges">
            <span className="badge badge-success">
              <CheckCircle2 size={13} aria-hidden="true" />
              <span>Chuyển giao thành công</span>
            </span>
            <span className="badge badge-muted">
              {lastResult.mode === 'BRANCH_HEAD_CONSENSUS'
                ? 'Theo đồng thuận Trưởng chi'
                : 'Nhánh ngoại lệ (biên bản họp họ)'}
            </span>
          </div>
          <p className="tx-detail-desc">
            Đã bổ nhiệm vai trò Trưởng họ mới cho mã hồ sơ{' '}
            <span className="tx-code">{lastResult.newClanHeadProfileId}</span> và gửi thông báo tới{' '}
            <strong>{lastResult.notifiedCount}</strong> tài khoản liên quan.
          </p>
          {lastResult.oldClanHeadMarkedDeceased && (
            <p className="muted-text">
              Đã ghi nhận tình trạng qua đời cho Trưởng họ tiền nhiệm trong cùng giao dịch.
            </p>
          )}
          {lastResult.closedSuccessorBranchHeadRoleIds.length > 0 && (
            <p className="muted-text">
              Đã tự động đóng {lastResult.closedSuccessorBranchHeadRoleIds.length} vai trò Trưởng
              chi trước đó của người kế nhiệm.
            </p>
          )}
        </div>
      )}

      {contextQuery.isLoading ? (
        <div
          className="card fund-skeleton-card"
          aria-busy="true"
          aria-label="Đang tải bối cảnh kế nhiệm"
        >
          <span className="fund-skeleton-bar fund-skeleton-bar--short" aria-hidden="true" />
          <span className="fund-skeleton-bar fund-skeleton-bar--title" aria-hidden="true" />
          <span className="fund-skeleton-bar fund-skeleton-bar--long" aria-hidden="true" />
        </div>
      ) : !context ? (
        <div className="card funds-state-box">
          <p className="funds-state-title">Không thể tải bối cảnh kế nhiệm</p>
          <p className="muted-text">
            {contextQuery.error instanceof Error
              ? contextQuery.error.message
              : 'Vui lòng thử lại.'}
          </p>
          <Button type="button" variant="secondary" size="sm" onClick={handleReloadContext}>
            Thử lại
          </Button>
        </div>
      ) : (
        <>
          {contextQuery.isError && (
            <div className="funds-warning-box" role="status">
              <span>
                Không thể làm mới bối cảnh kế nhiệm lúc này. Dữ liệu đang hiển thị là bản đã tải
                trước đó.
              </span>
              <div className="funds-error-actions">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void contextQuery.refetch()}
                >
                  Thử lại
                </Button>
              </div>
            </div>
          )}
          <section
            className="card stack-sm"
            aria-label={
              isIncumbentAlive
                ? 'Thông tin Trưởng họ đương nhiệm'
                : 'Thông tin Trưởng họ tiền nhiệm'
            }
          >
            <div className="contrib-card-top">
              <div>
                <div className="fund-card-badges">
                  <span className="badge badge-brand">
                    <Crown size={12} aria-hidden="true" />
                    <span>{context.clanName}</span>
                  </span>
                  {prevStatusMeta && (
                    <span className={`badge ${prevStatusMeta.badgeClass}`}>
                      {prevStatusMeta.label}
                    </span>
                  )}
                </div>
                <h2 className="contrib-card-title">
                  {isIncumbentAlive ? 'Trưởng họ đương nhiệm' : 'Trưởng họ tiền nhiệm'}:{' '}
                  {prevHead?.fullName ?? 'Chưa có thông tin'}
                </h2>
                <p className="contrib-card-meta">
                  {prevHead?.profileId ? (
                    <>
                      Mã hồ sơ: <span className="tx-code">{prevHead.profileId}</span>
                    </>
                  ) : (
                    'Chưa có hồ sơ thành viên liên kết'
                  )}
                </p>
              </div>
              <div className="succession-stat-pill">
                <Users size={15} aria-hidden="true" />
                <span>
                  {context.activeBranchHeadCount} Trưởng chi đương nhiệm
                </span>
              </div>
            </div>
          </section>

          {blockedReason && (
            <div className="funds-warning-box" role="alert">
              <ShieldAlert size={18} aria-hidden="true" />
              <span>{blockedReason}</span>
            </div>
          )}

          {!blockedReason && prevHead?.status === 'REMOVED' && (
            <div className="funds-warning-box" role="note">
              <AlertTriangle size={18} aria-hidden="true" />
              <span>
                Hồ sơ Trưởng họ tiền nhiệm đang ở trạng thái Khuyết danh. Hệ thống sẽ xác minh
                ngày mất đã ghi nhận khi bạn xác nhận chuyển quyền.
              </span>
            </div>
          )}

          {submitError && (
            <div className="alert alert-error" role="alert">
              <span>{submitError}</span>
              {isConflict && (
                <div className="funds-error-actions">
                  <Button variant="secondary" size="sm" onClick={handleReloadContext}>
                    Tải lại bối cảnh
                  </Button>
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleOpenConfirm} noValidate className="card stack-md">
            <div className="funds-notice-banner" role="note">
              <Info size={16} aria-hidden="true" className="funds-notice-icon" />
              <span>
                Thao tác chuyển quyền không chỉnh sửa quan hệ huyết thống hay thế hệ trên cây gia
                phả. Toàn bộ thay đổi được ghi nhật ký hệ thống và gửi thông báo tới các bên liên
                quan.
              </span>
            </div>

            {errors.general && (
              <div className="alert alert-error" role="alert">
                {errors.general}
              </div>
            )}

            <div className="stack-sm">
              {canUseProfilePicker ? (
                <ProfilePicker
                  id="successor-profile"
                  label="Người kế nhiệm"
                  required
                  profiles={aliveProfiles}
                  branchNameById={branchNameById}
                  value={successorProfileId}
                  excludeId={prevHead?.profileId ?? undefined}
                  error={errors.successorProfileId}
                  hint={
                    profilesQuery.isError
                      ? 'Không tải được danh sách hồ sơ. Bạn có thể chuyển sang nhập mã hồ sơ.'
                      : 'Người kế nhiệm phải còn sống và có tài khoản đang hoạt động trong dòng họ.'
                  }
                  onChange={(val) => {
                    setSuccessorProfileId(val);
                    if (errors.successorProfileId) {
                      setErrors((prev) => ({ ...prev, successorProfileId: undefined }));
                    }
                  }}
                />
              ) : (
                <FormField
                  label="Mã hồ sơ người kế nhiệm"
                  htmlFor="successor-profile"
                  errorId="successor-profile-error"
                  required
                  error={errors.successorProfileId}
                  hint="Tài khoản Kỹ thuật viên lấy mã hồ sơ từ phiếu hỗ trợ hoặc biên bản họp họ. Người kế nhiệm phải còn sống và có tài khoản đang hoạt động."
                >
                  <Input
                    id="successor-profile"
                    value={successorProfileId}
                    hasError={Boolean(errors.successorProfileId)}
                    aria-describedby={
                      errors.successorProfileId ? 'successor-profile-error' : undefined
                    }
                    placeholder="VD: 550e8400-e29b-41d4-a716-446655440000"
                    onChange={(e) => {
                      setSuccessorProfileId(e.target.value);
                      if (errors.successorProfileId) {
                        setErrors((prev) => ({ ...prev, successorProfileId: undefined }));
                      }
                    }}
                    onBlur={() => handleBlur('successorProfileId')}
                  />
                </FormField>
              )}

              {!pureTech && user?.clanId === selectedClanId && (
                <button
                  type="button"
                  className="tx-history-link"
                  style={{ alignSelf: 'flex-start' }}
                  onClick={() => {
                    setManualUuidMode((prev) => {
                      const next = !prev;
                      if (!next && profilesQuery.isSuccess) {
                        const trimmed = successorProfileId.trim();
                        if (
                          trimmed &&
                          !aliveProfiles.some(
                            (p) => p.id === trimmed && p.id !== prevHead?.profileId,
                          )
                        ) {
                          setSuccessorProfileId('');
                        }
                      }
                      return next;
                    });
                  }}
                >
                  {manualUuidMode ? 'Chọn từ danh sách hồ sơ' : 'Nhập mã hồ sơ thủ công'}
                </button>
              )}
            </div>

            {isFallback ? (
              <div className="stack-md">
                <div className="funds-warning-box" role="note">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <span>
                    <strong>Chế độ ngoại lệ:</strong> Dòng họ hiện không còn Trưởng chi đương nhiệm
                    hợp lệ để lấy đồng thuận. Bắt buộc ghi rõ căn cứ biên bản họp họ.
                  </span>
                </div>

                {isIncumbentAlive && (
                  <div className="stack-sm">
                    <div className="funds-notice-banner" role="note">
                      <Info size={16} aria-hidden="true" className="funds-notice-icon" />
                      <span>
                        Trưởng họ đương nhiệm hiện vẫn còn sống, chưa cần kế nhiệm. Chỉ bật tùy
                        chọn bên dưới nếu Trưởng họ thực tế đã qua đời nhưng chưa được ghi nhận.
                      </span>
                    </div>
                    <label
                      className={`funds-checkbox-row${confirmIncumbentDeceased ? ' is-selected' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={confirmIncumbentDeceased}
                        onChange={(e) => {
                          setConfirmIncumbentDeceased(e.target.checked);
                          if (!e.target.checked) {
                            setDeathDate('');
                            setDeathCalendar('');
                            setBurialPlace('');
                            setErrors((prev) => ({
                              ...prev,
                              deathDate: undefined,
                              deathCalendar: undefined,
                              burialPlace: undefined,
                            }));
                          }
                        }}
                      />
                      <span>
                        Xác nhận Trưởng họ đương nhiệm thực tế đã qua đời (chưa cập nhật trên hệ
                        thống)
                      </span>
                    </label>
                  </div>
                )}

                {needDeathRecord && (
                  <div className="stack-sm succession-death-box">
                    <h3 className="funds-subsection-title">
                      {isIncumbentAlive
                        ? 'Ghi nhận qua đời Trưởng họ đương nhiệm'
                        : 'Ghi nhận qua đời Trưởng họ tiền nhiệm'}
                    </h3>
                    <p className="muted-text">
                      Do hồ sơ Trưởng họ đang ở trạng thái Còn sống, hệ thống sẽ ghi nhận qua đời
                      và khóa tài khoản trong cùng giao dịch chuyển quyền.
                    </p>
                    <div className="funds-form-row">
                      <FormField
                        label="Ngày mất"
                        htmlFor="succ-death-date"
                        errorId="succ-death-date-error"
                        required
                        error={errors.deathDate}
                      >
                        <Input
                          id="succ-death-date"
                          type="date"
                          max={todayKey}
                          value={deathDate}
                          hasError={Boolean(errors.deathDate)}
                          onChange={(e) => {
                            setDeathDate(e.target.value);
                            if (errors.deathDate) {
                              setErrors((prev) => ({ ...prev, deathDate: undefined }));
                            }
                          }}
                          onBlur={() => handleBlur('deathDate')}
                        />
                      </FormField>

                      <FormField
                        label="Loại lịch ngày mất"
                        htmlFor="succ-death-calendar"
                        errorId="succ-death-calendar-error"
                        required
                        error={errors.deathCalendar}
                      >
                        <select
                          id="succ-death-calendar"
                          className={`ui-input${errors.deathCalendar ? ' has-error' : ''}`}
                          value={deathCalendar}
                          onChange={(e) => {
                            setDeathCalendar(e.target.value as CalendarType | '');
                            if (errors.deathCalendar) {
                              setErrors((prev) => ({ ...prev, deathCalendar: undefined }));
                            }
                          }}
                          onBlur={() => handleBlur('deathCalendar')}
                        >
                          <option value="">Chọn loại lịch</option>
                          <option value="SOLAR">Dương lịch</option>
                          <option value="LUNAR">Âm lịch</option>
                        </select>
                      </FormField>
                    </div>

                    <FormField
                      label="Nơi an táng (tùy chọn)"
                      htmlFor="succ-burial-place"
                      errorId="succ-burial-place-error"
                      error={errors.burialPlace}
                    >
                      <Input
                        id="succ-burial-place"
                        maxLength={200}
                        value={burialPlace}
                        hasError={Boolean(errors.burialPlace)}
                        placeholder="VD: Nghĩa trang gia tộc"
                        onChange={(e) => {
                          setBurialPlace(e.target.value);
                          if (errors.burialPlace) {
                            setErrors((prev) => ({ ...prev, burialPlace: undefined }));
                          }
                        }}
                        onBlur={() => handleBlur('burialPlace')}
                      />
                    </FormField>
                  </div>
                )}
              </div>
            ) : (
              <div className="stack-sm">
                <div className="contrib-toolbar">
                  <h3 className="funds-subsection-title">Đồng thuận của các Trưởng chi</h3>
                  <span
                    className={`badge ${consensusMet ? 'badge-success' : 'badge-accent'}`}
                    role="status"
                    aria-live="polite"
                    aria-atomic="true"
                  >
                    Đã chọn {agreedCount}/{context.activeBranchHeadCount} (cần tối thiểu{' '}
                    {context.requiredAgreements})
                  </span>
                </div>
                <div
                  className="succession-progress-track"
                  role="progressbar"
                  aria-valuenow={Math.min(agreedCount, context.requiredAgreements)}
                  aria-valuemin={0}
                  aria-valuemax={context.requiredAgreements}
                  aria-label="Tiến độ đồng thuận Trưởng chi"
                >
                  <div
                    className={`succession-progress-fill${consensusMet ? ' is-met' : ''}`}
                    style={{
                      width: `${
                        context.requiredAgreements > 0
                          ? Math.min(100, Math.round((agreedCount / context.requiredAgreements) * 100))
                          : 0
                      }%`,
                    }}
                  />
                </div>
                <div className="succession-branch-list" role="group" aria-label="Danh sách chi đồng ý">
                  {uniqueBranchHeads.map((bh) => {
                    const checked = agreedBranchIds.includes(bh.branchId);
                    return (
                      <label
                        key={bh.branchId}
                        className={`funds-checkbox-row${checked ? ' is-selected' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleBranchAgreement(bh.branchId)}
                        />
                        <span>
                          <strong>{bh.branchName}</strong>
                        </span>
                      </label>
                    );
                  })}
                </div>
                {errors.agreedBranchIds && (
                  <p className="ui-field-error" role="alert">
                    {errors.agreedBranchIds}
                  </p>
                )}
              </div>
            )}

            <FormField
              label={isFallback ? 'Căn cứ biên bản họp họ' : 'Căn cứ / ghi chú (tùy chọn)'}
              htmlFor="succ-evidence"
              errorId="succ-evidence-error"
              required={isFallback}
              error={errors.evidenceNote}
            >
              <textarea
                id="succ-evidence"
                className={`ui-input${errors.evidenceNote ? ' has-error' : ''}`}
                rows={3}
                maxLength={1000}
                value={evidenceNote}
                aria-invalid={Boolean(errors.evidenceNote)}
                aria-describedby={errors.evidenceNote ? 'succ-evidence-error' : undefined}
                placeholder="VD: Biên bản họp gia tộc ngày 20/12/2026, số BB-05..."
                onChange={(e) => {
                  setEvidenceNote(e.target.value);
                  if (errors.evidenceNote) {
                    setErrors((prev) => ({ ...prev, evidenceNote: undefined }));
                  }
                }}
                onBlur={() => handleBlur('evidenceNote')}
              />
              <span className="funds-char-count" aria-hidden="true">
                {evidenceNote.length}/1000
              </span>
            </FormField>

            <div className="funds-modal-footer">
              <Button
                variant="primary"
                type="submit"
                disabled={
                  Boolean(blockedReason) || incumbentBlocksSubmit || (!isFallback && !consensusMet)
                }
              >
                <Crown size={15} aria-hidden="true" />
                <span>Tiếp tục xác nhận chuyển quyền</span>
              </Button>
            </div>
          </form>
        </>
      )}

      <Modal
        isOpen={confirmOpen}
        onClose={() => !transferMutation.isPending && setConfirmOpen(false)}
        title="Xác nhận chuyển giao quyền Trưởng họ"
        footer={
          <div className="funds-modal-footer">
            <Button
              variant="secondary"
              disabled={transferMutation.isPending}
              onClick={() => setConfirmOpen(false)}
            >
              Hủy
            </Button>
            <Button
              variant="danger"
              isLoading={transferMutation.isPending}
              onClick={() => transferMutation.mutate()}
            >
              Xác nhận chuyển quyền
            </Button>
          </div>
        }
      >
        <div className="stack-md">
          <div className="funds-warning-box" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>
              Thao tác này thay đổi vai trò Trưởng họ ngay lập tức và không thể tự hoàn tác. Vui
              lòng kiểm tra kỹ toàn bộ thông tin trước khi xác nhận.
            </span>
          </div>
          <dl className="tx-detail-meta">
            <div>
              <dt>Dòng họ</dt>
              <dd>{context?.clanName}</dd>
            </div>
            <div>
              <dt>{isIncumbentAlive ? 'Trưởng họ đương nhiệm' : 'Trưởng họ tiền nhiệm'}</dt>
              <dd>{prevHead?.fullName ?? '—'}</dd>
            </div>
            <div>
              <dt>Mã hồ sơ người kế nhiệm</dt>
              <dd className="tx-code">{successorProfileId.trim()}</dd>
            </div>
            <div>
              <dt>Hình thức</dt>
              <dd>
                {isFallback
                  ? 'Ngoại lệ (không còn Trưởng chi đương nhiệm)'
                  : `Đồng thuận ${agreedCount}/${context?.activeBranchHeadCount} Trưởng chi`}
              </dd>
            </div>
            {needDeathRecord && (
              <div>
                <dt>Ghi nhận qua đời Trưởng họ cũ</dt>
                <dd>
                  {deathDate} ({deathCalendar === 'LUNAR' ? 'Âm lịch' : 'Dương lịch'})
                </dd>
              </div>
            )}
          </dl>
          {evidenceNote.trim() && (
            <div className="funds-readonly-note">
              <strong>Căn cứ:</strong> {evidenceNote.trim()}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
