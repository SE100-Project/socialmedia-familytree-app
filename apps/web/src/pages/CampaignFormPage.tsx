import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CampaignCard } from '../components/funds/CampaignCard';
import { formatFundError } from '../components/funds/fund-format';
import { MoneyInput, type MoneyInputPreset } from '../components/funds/MoneyInput';
import { Button, Dialog, FormField, Input, useToast } from '../components/ui';
import { ApiError } from '../lib/api';
import { invalidateFundLedger } from '../lib/fund-ledger-api';
import {
  FUND_QUERY_KEYS,
  fundsApi,
  getTodayVietnamDateKey,
  validateCampaignForm,
  type CampaignFormErrors,
  type CampaignFormValues,
  type CampaignStatus,
  type CampaignView,
} from '../lib/funds-api';
import { useLanguage, useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';
import { getManagedBranchIds, isClanHead, useMe } from '../lib/me';
import '../components/funds/funds.css';

const TARGET_AMOUNT_PRESETS: Array<{ labelVi: string; labelEn: string; value: string }> = [
  { labelVi: '5 triệu', labelEn: '5M', value: '5000000' },
  { labelVi: '10 triệu', labelEn: '10M', value: '10000000' },
  { labelVi: '20 triệu', labelEn: '20M', value: '20000000' },
  { labelVi: '50 triệu', labelEn: '50M', value: '50000000' },
];

function focusFirstInvalid(ids: Array<string | false | undefined | null>) {
  const firstId = ids.find((id): id is string => Boolean(id));
  if (!firstId) return;
  window.setTimeout(() => {
    document.getElementById(firstId)?.focus();
  }, 0);
}

function campaignToFormValues(campaign: CampaignView): CampaignFormValues {
  return {
    fundId: campaign.fundId,
    name: campaign.name,
    purpose: campaign.purpose ?? '',
    audience: campaign.audience ?? '',
    targetAmount: campaign.targetAmount != null ? String(campaign.targetAmount) : '',
    startDate: campaign.startDate?.slice(0, 10) ?? '',
    endDate: campaign.endDate?.slice(0, 10) ?? '',
  };
}

function makeCreateDefaults(fundId: string): CampaignFormValues {
  return {
    fundId,
    name: '',
    purpose: '',
    audience: '',
    targetAmount: '',
    startDate: getTodayVietnamDateKey(),
    endDate: '',
  };
}

function formValuesEqual(a: CampaignFormValues, b: CampaignFormValues): boolean {
  return (
    a.fundId === b.fundId &&
    a.name === b.name &&
    a.purpose === b.purpose &&
    a.audience === b.audience &&
    a.targetAmount === b.targetAmount &&
    a.startDate === b.startDate &&
    a.endDate === b.endDate
  );
}

export function CampaignFormPage() {
  const { id: campaignId } = useParams<{ id: string }>();
  const isEdit = Boolean(campaignId);
  const [searchParams] = useSearchParams();
  const initialFundParam = searchParams.get('fundId') ?? '';

  const { user } = useMe();
  const t = useT();
  const language = useLanguage();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const clanHead = isClanHead(user);
  const managedBranchIds = useMemo(() => getManagedBranchIds(user), [user]);
  const isManager = clanHead || managedBranchIds.length > 0;

  const allFundsQuery = useQuery({
    queryKey: FUND_QUERY_KEYS.options(),
    enabled: isManager,
    queryFn: () => fundsApi.listFunds({ limit: 100 }),
    staleTime: 30_000,
  });

  const allFunds = useMemo(() => allFundsQuery.data?.items ?? [], [allFundsQuery.data]);
  const manageableFunds = useMemo(() => allFunds.filter((f) => f.canManage), [allFunds]);

  const campaignQuery = useQuery({
    queryKey: [...FUND_QUERY_KEYS.campaignsRoot(), 'detail', campaignId ?? ''],
    enabled: isManager && isEdit && Boolean(campaignId),
    queryFn: () => fundsApi.getCampaign(campaignId!),
  });

  const editingCampaign = isEdit ? (campaignQuery.data ?? null) : null;

  const [values, setValues] = useState<CampaignFormValues>(() =>
    makeCreateDefaults(initialFundParam),
  );
  const [baseline, setBaseline] = useState<CampaignFormValues>(() =>
    makeCreateDefaults(initialFundParam),
  );
  const [errors, setErrors] = useState<CampaignFormErrors>({});
  const [submitError, setSubmitError] = useState('');
  const [submitConflict, setSubmitConflict] = useState(false);
  const [leaveDialogOpen, setLeaveDialogOpen] = useState(false);
  const [reloadingLatest, setReloadingLatest] = useState(false);

  const hydratedCreateFundRef = useRef(false);
  const hydratedEditKeyRef = useRef<string | null>(null);

  // Điền quỹ mặc định khi tạo mới sau khi tải xong danh sách quỹ quản lý
  useEffect(() => {
    if (isEdit || hydratedCreateFundRef.current || !allFundsQuery.isSuccess) return;
    hydratedCreateFundRef.current = true;
    const chosenFundId =
      initialFundParam && manageableFunds.some((f) => f.id === initialFundParam)
        ? initialFundParam
        : (manageableFunds[0]?.id ?? '');
    setValues((prev) => {
      if (prev.fundId && manageableFunds.some((f) => f.id === prev.fundId)) return prev;
      return { ...prev, fundId: chosenFundId };
    });
    setBaseline((prev) => ({ ...prev, fundId: chosenFundId }));
  }, [isEdit, allFundsQuery.isSuccess, initialFundParam, manageableFunds]);

  // Điền dữ liệu đợt vận động khi sửa
  useEffect(() => {
    if (!isEdit || !editingCampaign) return;
    const key = `${editingCampaign.id}:${editingCampaign.version}`;
    if (hydratedEditKeyRef.current === key) return;
    hydratedEditKeyRef.current = key;
    const next = campaignToFormValues(editingCampaign);
    setValues(next);
    setBaseline(next);
    setErrors({});
    setSubmitError('');
    setSubmitConflict(false);
  }, [isEdit, editingCampaign]);

  const mutation = useMutation({
    mutationFn: async () => {
      const check = validateCampaignForm(values, {
        isEdit,
        originalEndDate: editingCampaign?.endDate ?? null,
      });
      if (!check.valid) {
        setErrors(check.errors);
        focusFirstInvalid([
          !isEdit && Boolean(check.errors.fundId) && 'campaign-fund',
          Boolean(check.errors.name) && 'campaign-name',
          Boolean(check.errors.targetAmount) && 'campaign-target',
          Boolean(check.errors.startDate) && 'campaign-start',
          Boolean(check.errors.endDate) && 'campaign-end',
          Boolean(check.errors.audience) && 'campaign-audience',
          Boolean(check.errors.purpose) && 'campaign-purpose',
        ]);
        throw new Error('VALIDATION_FAILED');
      }

      if (isEdit && editingCampaign) {
        return fundsApi.updateCampaign(editingCampaign.id, {
          name: values.name.trim(),
          purpose: values.purpose.trim() || null,
          audience: values.audience.trim() || null,
          targetAmount: check.parsedTargetAmount,
          startDate: values.startDate.trim(),
          endDate: values.endDate.trim(),
          expectedVersion: editingCampaign.version,
        });
      }

      return fundsApi.createCampaign({
        fundId: values.fundId,
        name: values.name.trim(),
        purpose: values.purpose.trim() || null,
        audience: values.audience.trim() || null,
        targetAmount: check.parsedTargetAmount,
        startDate: values.startDate.trim(),
        endDate: values.endDate.trim(),
      });
    },
    onSuccess: (saved) => {
      toast.show(
        'success',
        isEdit
          ? t('Đã cập nhật đợt vận động "{name}".', { name: saved.name })
          : t('Đã mở đợt vận động "{name}".', { name: saved.name }),
      );
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.options() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.lists() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.summaries() }),
        queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.campaignsRoot() }),
        invalidateFundLedger(queryClient),
      ]);
      navigate(`/funds?tab=campaigns&fundId=${encodeURIComponent(saved.fundId)}`, {
        replace: true,
      });
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'VALIDATION_FAILED') return;
      const isConflict = isEdit && err instanceof ApiError && err.status === 409;
      setSubmitConflict(isConflict);
      setSubmitError(formatFundError(err));
    },
  });

  const targetPresets: MoneyInputPreset[] = useMemo(
    () =>
      TARGET_AMOUNT_PRESETS.map((p) => ({
        label: language === 'en' ? p.labelEn : p.labelVi,
        value: p.value,
      })),
    [language],
  );

  const selectedFund = useMemo(
    () =>
      manageableFunds.find((f) => f.id === values.fundId) ??
      allFunds.find((f) => f.id === values.fundId),
    [manageableFunds, allFunds, values.fundId],
  );

  const todayKey = getTodayVietnamDateKey();
  const previewCampaign: CampaignView = useMemo(() => {
    const parsedTarget = /^\d+$/.test(values.targetAmount.trim())
      ? Number(values.targetAmount.trim())
      : 0;
    const status: CampaignStatus = editingCampaign
      ? editingCampaign.status
      : values.startDate && values.startDate > todayKey
        ? 'UPCOMING'
        : 'OPEN';
    return {
      id: editingCampaign?.id ?? 'preview',
      fundId: values.fundId || editingCampaign?.fundId || '',
      fundName: selectedFund?.name ?? editingCampaign?.fundName ?? '',
      branchId: editingCampaign?.branchId ?? selectedFund?.branchId ?? null,
      name: values.name.trim() || t('Tên đợt vận động'),
      purpose: values.purpose.trim() || null,
      audience: values.audience.trim() || null,
      currency: 'VND',
      targetAmount: parsedTarget > 0 ? parsedTarget : null,
      raisedAmount: editingCampaign?.raisedAmount ?? 0,
      contributionCount: editingCampaign?.contributionCount ?? 0,
      startDate: values.startDate || null,
      endDate: values.endDate || null,
      status,
      closedAt: editingCampaign?.closedAt ?? null,
      version: editingCampaign?.version ?? 1,
      canManage: true,
    };
  }, [values, editingCampaign, selectedFund, todayKey, t]);

  // Kiểm tra quyền và điều hướng sau khi đã gọi đầy đủ các hook
  if (!isManager) {
    return <Navigate to="/funds?tab=campaigns" replace />;
  }

  if (allFundsQuery.isSuccess && manageableFunds.length === 0) {
    return <Navigate to="/funds?tab=campaigns" replace />;
  }

  if (isEdit && campaignQuery.isError) {
    const err = campaignQuery.error;
    if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
      return <Navigate to="/funds?tab=campaigns" replace />;
    }
  }

  if (isEdit && editingCampaign) {
    const canManageFund =
      !allFundsQuery.isSuccess || manageableFunds.some((f) => f.id === editingCampaign.fundId);
    if (!editingCampaign.canManage || editingCampaign.status === 'CLOSED' || !canManageFund) {
      return <Navigate to="/funds?tab=campaigns" replace />;
    }
  }

  const backFundId = editingCampaign?.fundId || initialFundParam;
  const backUrl = backFundId
    ? `/funds?tab=campaigns&fundId=${encodeURIComponent(backFundId)}`
    : '/funds?tab=campaigns';

  const isDirty = !formValuesEqual(values, baseline);

  function handleCancel() {
    if (mutation.isPending) return;
    if (isDirty) {
      setLeaveDialogOpen(true);
    } else {
      navigate(backUrl);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    setSubmitError('');
    setSubmitConflict(false);
    if (!mutation.isPending) mutation.mutate();
  }

  function validateField(field: keyof CampaignFormErrors) {
    const check = validateCampaignForm(values, {
      isEdit,
      originalEndDate: editingCampaign?.endDate ?? null,
    });
    setErrors((prev) => ({ ...prev, [field]: check.errors[field] }));
  }

  async function handleReloadLatest() {
    if (!campaignId || reloadingLatest) return;
    setReloadingLatest(true);
    try {
      const result = await campaignQuery.refetch();
      if (result.data) {
        const next = campaignToFormValues(result.data);
        hydratedEditKeyRef.current = `${result.data.id}:${result.data.version}`;
        setValues(next);
        setBaseline(next);
        setErrors({});
        setSubmitError('');
        setSubmitConflict(false);
      }
    } finally {
      setReloadingLatest(false);
    }
  }

  const loadingEditData = isEdit && campaignQuery.isLoading;
  const loadingFunds = !isEdit && allFundsQuery.isLoading;

  return (
    <div className="page-container">
      <div className="fd-page">
        <header className="fd-page-head">
          <button
            type="button"
            className="fd-back-link"
            onClick={handleCancel}
            disabled={mutation.isPending}
          >
            <ArrowLeft size={18} aria-hidden="true" />
            <span>{t('Đợt vận động')}</span>
          </button>
          <h1 className="fd-title">
            {isEdit ? t('Sửa đợt vận động') : t('Mở đợt vận động')}
          </h1>
        </header>

        {isEdit && campaignQuery.isError ? (
          <section className="fd-card">
            <div className="fd-err-box" role="alert">
              <p className="fd-err-title">{t('Không thể tải thông tin đợt vận động')}</p>
              <p className="fd-err-desc">
                {translateServerMessage(t, formatFundError(campaignQuery.error))}
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void campaignQuery.refetch()}
              >
                <RefreshCw size={15} aria-hidden="true" />
                <span>{t('Thử lại')}</span>
              </Button>
            </div>
          </section>
        ) : loadingEditData || loadingFunds ? (
          <section className="fd-card" aria-busy="true">
            <div className="fd-dlg-form">
              <span className="fd-skel-bar fd-skel-bar--md" aria-hidden="true" />
              <span className="fd-skel-bar fd-skel-bar--hero" aria-hidden="true" />
              <span className="fd-skel-bar fd-skel-bar--md" aria-hidden="true" />
            </div>
          </section>
        ) : (
          <div className="fd-2col">
            <div className="fd-col-main">
              <section className="fd-card">
                <form
                  id="campaign-page-form"
                  onSubmit={handleSubmit}
                  noValidate
                  className="fd-dlg-form"
                >
                  {submitError && (
                    <div className="alert alert-error" role="alert">
                      <span>{translateServerMessage(t, submitError)}</span>
                      {submitConflict && (
                        <div className="fd-dlg-conflict">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            isLoading={reloadingLatest}
                            onClick={() => void handleReloadLatest()}
                          >
                            {t('Tải bản mới nhất')}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}

                  <FormField
                    label={t('Tên đợt')}
                    htmlFor="campaign-name"
                    errorId="campaign-name-error"
                    required
                    error={errors.name ? t(errors.name) : undefined}
                  >
                    <Input
                      id="campaign-name"
                      maxLength={200}
                      value={values.name}
                      hasError={Boolean(errors.name)}
                      aria-describedby={errors.name ? 'campaign-name-error' : undefined}
                      placeholder={t('VD: Vận động khuyến học 2027')}
                      onChange={(e) => {
                        setValues((prev) => ({ ...prev, name: e.target.value }));
                        if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }));
                      }}
                      onBlur={() => validateField('name')}
                    />
                  </FormField>

                  <FormField
                    label={t('Mục tiêu')}
                    htmlFor="campaign-target"
                    errorId="campaign-target-error"
                    required
                    error={errors.targetAmount ? t(errors.targetAmount) : undefined}
                  >
                    <MoneyInput
                      id="campaign-target"
                      value={values.targetAmount}
                      hasError={Boolean(errors.targetAmount)}
                      disabled={mutation.isPending}
                      aria-describedby={errors.targetAmount ? 'campaign-target-error' : undefined}
                      placeholder="50.000.000"
                      presets={targetPresets}
                      presetsLabel={t('Gợi ý nhanh mức tiền mục tiêu')}
                      onChange={(digits) => {
                        setValues((prev) => ({ ...prev, targetAmount: digits }));
                        if (errors.targetAmount) {
                          setErrors((prev) => ({ ...prev, targetAmount: undefined }));
                        }
                      }}
                      onBlur={() => validateField('targetAmount')}
                    />
                  </FormField>

                  <FormField
                    label={t('Dành cho')}
                    htmlFor="campaign-audience"
                    errorId="campaign-audience-error"
                    error={errors.audience ? t(errors.audience) : undefined}
                  >
                    <Input
                      id="campaign-audience"
                      maxLength={300}
                      value={values.audience}
                      hasError={Boolean(errors.audience)}
                      aria-describedby={errors.audience ? 'campaign-audience-error' : undefined}
                      placeholder={t('VD: Con cháu đã đi làm')}
                      onChange={(e) => {
                        setValues((prev) => ({ ...prev, audience: e.target.value }));
                        if (errors.audience) {
                          setErrors((prev) => ({ ...prev, audience: undefined }));
                        }
                      }}
                    />
                  </FormField>

                  <div className="fd-dlg-row">
                    <FormField
                      label={t('Bắt đầu')}
                      htmlFor="campaign-start"
                      errorId="campaign-start-error"
                      required
                      error={errors.startDate ? t(errors.startDate) : undefined}
                    >
                      <Input
                        id="campaign-start"
                        type="date"
                        value={values.startDate}
                        hasError={Boolean(errors.startDate)}
                        aria-describedby={errors.startDate ? 'campaign-start-error' : undefined}
                        onChange={(e) => {
                          setValues((prev) => ({ ...prev, startDate: e.target.value }));
                          if (errors.startDate) {
                            setErrors((prev) => ({ ...prev, startDate: undefined }));
                          }
                        }}
                        onBlur={() => validateField('startDate')}
                      />
                    </FormField>

                    <FormField
                      label={t('Kết thúc')}
                      htmlFor="campaign-end"
                      errorId="campaign-end-error"
                      required
                      error={errors.endDate ? t(errors.endDate) : undefined}
                    >
                      <Input
                        id="campaign-end"
                        type="date"
                        value={values.endDate}
                        hasError={Boolean(errors.endDate)}
                        aria-describedby={errors.endDate ? 'campaign-end-error' : undefined}
                        onChange={(e) => {
                          setValues((prev) => ({ ...prev, endDate: e.target.value }));
                          if (errors.endDate) {
                            setErrors((prev) => ({ ...prev, endDate: undefined }));
                          }
                        }}
                        onBlur={() => validateField('endDate')}
                      />
                    </FormField>
                  </div>

                  <FormField
                    label={t('Tiền vào quỹ')}
                    htmlFor="campaign-fund"
                    errorId="campaign-fund-error"
                    required
                    error={errors.fundId ? t(errors.fundId) : undefined}
                  >
                    <select
                      id="campaign-fund"
                      className={`select-input${errors.fundId ? ' has-error' : ''}`}
                      value={values.fundId}
                      disabled={isEdit || mutation.isPending}
                      aria-invalid={Boolean(errors.fundId)}
                      aria-describedby={errors.fundId ? 'campaign-fund-error' : undefined}
                      onChange={(e) => {
                        setValues((prev) => ({ ...prev, fundId: e.target.value }));
                        if (errors.fundId) setErrors((prev) => ({ ...prev, fundId: undefined }));
                      }}
                    >
                      <option value="">{t('Chọn quỹ')}</option>
                      {manageableFunds.map((fund) => (
                        <option key={fund.id} value={fund.id}>
                          {fund.name} ({fund.code})
                        </option>
                      ))}
                      {isEdit &&
                        editingCampaign &&
                        !manageableFunds.some((f) => f.id === editingCampaign.fundId) && (
                          <option value={editingCampaign.fundId}>
                            {editingCampaign.fundName}
                          </option>
                        )}
                    </select>
                  </FormField>

                  <FormField
                    label={t('Lời kêu gọi')}
                    htmlFor="campaign-purpose"
                    errorId="campaign-purpose-error"
                    error={errors.purpose ? t(errors.purpose) : undefined}
                  >
                    <textarea
                      id="campaign-purpose"
                      className={`ui-input${errors.purpose ? ' has-error' : ''}`}
                      rows={4}
                      maxLength={2000}
                      value={values.purpose}
                      aria-invalid={Boolean(errors.purpose)}
                      aria-describedby={errors.purpose ? 'campaign-purpose-error' : undefined}
                      placeholder={t('Mô tả kế hoạch sử dụng số tiền vận động...')}
                      onChange={(e) => {
                        setValues((prev) => ({ ...prev, purpose: e.target.value }));
                        if (errors.purpose) {
                          setErrors((prev) => ({ ...prev, purpose: undefined }));
                        }
                      }}
                    />
                    <span className="fd-char-count" aria-hidden="true">
                      {values.purpose.length}/2000
                    </span>
                  </FormField>

                  <div className="fd-form-actions">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={mutation.isPending}
                      onClick={handleCancel}
                    >
                      {t('Hủy')}
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      isLoading={mutation.isPending}
                    >
                      {isEdit ? t('Lưu thay đổi') : t('Mở đợt')}
                    </Button>
                  </div>
                </form>
              </section>
            </div>

            <aside className="fd-col-aside" aria-label={t('Mọi người sẽ thấy')}>
              <p className="fd-preview-label">{t('Mọi người sẽ thấy')}</p>
              <CampaignCard campaign={previewCampaign} variant="compact" previewOnly />
            </aside>
          </div>
        )}

        <Dialog
          isOpen={leaveDialogOpen}
          onClose={() => setLeaveDialogOpen(false)}
          title={t('Bỏ những thay đổi chưa lưu?')}
          size="md"
          mobile="card"
          footer={
            <div className="fd-dlg-footer">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setLeaveDialogOpen(false)}
              >
                {t('Ở lại')}
              </Button>
              <Button
                type="button"
                variant="danger"
                onClick={() => {
                  setLeaveDialogOpen(false);
                  navigate(backUrl);
                }}
              >
                {t('Rời trang')}
              </Button>
            </div>
          }
        >
          <p className="fd-tbl-sub">
            {t('Nội dung bạn đã nhập sẽ không được lưu nếu rời khỏi trang này.')}
          </p>
        </Dialog>
      </div>
    </div>
  );
}
