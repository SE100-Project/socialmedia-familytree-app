import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, Plus, Trash2 } from 'lucide-react';
import { FormEvent, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../../lib/api';
import { getTodayVietnamDateKey } from '../../lib/date';
import {
  genealogyApi,
  type CreatorRelationToAncestor,
  type Gender,
  type IntermediateProfileInput,
} from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { useMe } from '../../lib/me';
import { Button, FormField, Input, Stepper, useToast } from '../ui';
import { isValidPersonName, PERSON_NAME_INVALID_ERROR } from '../../lib/authValidation';
import { TreePreview } from './TreePreview';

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
const MAX_INTERMEDIATES = 20;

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

function formatCreateError(err: unknown): string {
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

export interface CreateClanWizardProps {
  onBackToOptions: () => void;
  onCreated: () => void;
}

export function CreateClanWizard({ onBackToOptions, onCreated }: CreateClanWizardProps) {
  const t = useT();
  const { user, refreshMe } = useMe();
  const navigate = useNavigate();
  const toast = useToast();

  const [step, setStep] = useState<0 | 1 | 2>(0);

  const [clanName, setClanName] = useState('');
  const [clanCode, setClanCode] = useState('');
  const [setupCode, setSetupCode] = useState('');

  const initStatusQuery = useQuery({
    queryKey: ['clan-init-status', user?.id],
    queryFn: genealogyApi.getClanInitStatus,
    enabled: Boolean(user?.id),
    retry: false,
  });
  const requiresSetupCode = initStatusQuery.data?.requiresSetupCode === true;
  const initBlockedReason =
    initStatusQuery.data?.canInitialize === false ? initStatusQuery.data.reason : null;
  const initStatusPending = initStatusQuery.isLoading;
  const initStatusError = initStatusQuery.isError;
  const step0Blocked = initStatusPending || initStatusError || Boolean(initBlockedReason);

  const [ancestorName, setAncestorName] = useState('');
  const [ancestorGender, setAncestorGender] = useState<Gender>('MALE');
  const [ancestorStatus, setAncestorStatus] = useState<'DECEASED' | 'ALIVE'>('DECEASED');

  const [creatorName, setCreatorName] = useState(
    () => user?.personalInfo?.displayName ?? user?.displayName ?? '',
  );
  const [creatorGender, setCreatorGender] = useState<Gender>(
    () => user?.personalInfo?.gender ?? 'MALE',
  );
  const [relationToAncestor, setRelationToAncestor] =
    useState<CreatorRelationToAncestor>('CHILD');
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

  function goToStep(nextStep: 0 | 1 | 2, focusId?: string) {
    setStep(nextStep);
    window.setTimeout(() => {
      if (focusId) {
        document.getElementById(focusId)?.focus();
        return;
      }
      if (nextStep === 0) clanNameRef.current?.focus();
      else if (nextStep === 1) ancestorNameRef.current?.focus();
      else creatorNameRef.current?.focus();
    }, 0);
  }

  function validateStep0(): CreateClanErrors {
    const errors: CreateClanErrors = {};
    if (!clanName.trim()) errors.clanName = 'Vui lòng nhập tên dòng họ.';
    if (clanCode.trim() && !CLAN_CODE_REGEX.test(clanCode.trim())) {
      errors.clanCode = 'Mã gia phả chỉ gồm chữ, số, "_" hoặc "-" (tối đa 40 ký tự).';
    }
    if (requiresSetupCode && !setupCode.trim()) {
      errors.setupCode = 'Vui lòng nhập mã khởi tạo do người quản trị cấp.';
    }
    return errors;
  }

  function validateStep1(): CreateClanErrors {
    const errors: CreateClanErrors = {};
    if (!ancestorName.trim()) {
      errors.ancestorName = 'Vui lòng nhập họ tên cụ tổ.';
    } else if (!isValidPersonName(ancestorName)) {
      errors.ancestorName = PERSON_NAME_INVALID_ERROR;
    }
    return errors;
  }

  function validateStep2(): { errors: CreateClanErrors; optionalGenNum?: number } {
    const errors: CreateClanErrors = {};
    if (!creatorName.trim()) {
      errors.creatorName = 'Vui lòng nhập họ tên của bạn.';
    } else if (!isValidPersonName(creatorName)) {
      errors.creatorName = PERSON_NAME_INVALID_ERROR;
    }

    let optionalGenNum: number | undefined;
    if (relationToAncestor === 'UNKNOWN' && creatorGeneration.trim()) {
      const parsed = Number(creatorGeneration.trim());
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
        errors.creatorGeneration = 'Đời phải là số nguyên từ 1 đến 50.';
      } else {
        optionalGenNum = parsed;
      }
    }

    const intermediateNameErrors: Record<string, string> = {};
    if (relationToAncestor === 'DESCENDANT') {
      if (intermediates.length === 0) {
        errors.intermediates =
          'Vui lòng thêm ít nhất 1 đời trung gian hoặc chọn "Chưa rõ / sẽ nối sau".';
      } else if (intermediates.length > MAX_INTERMEDIATES) {
        errors.intermediates = `Tối đa ${MAX_INTERMEDIATES} đời trung gian khi khởi tạo dòng họ.`;
      } else {
        for (const row of intermediates) {
          const trimmed = row.fullName.trim();
          if (!trimmed) {
            intermediateNameErrors[row.key] = 'Vui lòng nhập họ tên đời trung gian.';
          } else if (trimmed.length > 120) {
            intermediateNameErrors[row.key] = 'Họ tên không vượt quá 120 ký tự.';
          } else if (!isValidPersonName(trimmed)) {
            intermediateNameErrors[row.key] = PERSON_NAME_INVALID_ERROR;
          }
        }
        if (Object.keys(intermediateNameErrors).length > 0) {
          errors.intermediateNames = intermediateNameErrors;
        }
      }
    }

    return { errors, optionalGenNum };
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (step0Blocked) return;
    setCreateError('');

    if (step === 0) {
      const errors = validateStep0();
      if (Object.keys(errors).length > 0) {
        setCreateErrors(errors);
        if (errors.clanName) clanNameRef.current?.focus();
        else if (errors.clanCode) clanCodeRef.current?.focus();
        else if (errors.setupCode) setupCodeRef.current?.focus();
        return;
      }
      setCreateErrors({});
      goToStep(1);
      return;
    }

    if (step === 1) {
      const errors = validateStep1();
      if (Object.keys(errors).length > 0) {
        setCreateErrors(errors);
        ancestorNameRef.current?.focus();
        return;
      }
      setCreateErrors({});
      goToStep(2);
      return;
    }

    // Bước 3: kiểm tra lại toàn bộ các bước trước khi gửi
    const step0Errors = validateStep0();
    const step1Errors = validateStep1();
    const { errors: step2Errors, optionalGenNum } = validateStep2();
    const allErrors: CreateClanErrors = { ...step0Errors, ...step1Errors, ...step2Errors };

    if (Object.keys(allErrors).length > 0) {
      setCreateErrors(allErrors);
      if (step0Errors.clanName) {
        goToStep(0, 'init-clan-name');
      } else if (step0Errors.clanCode) {
        goToStep(0, 'init-clan-code');
      } else if (step0Errors.setupCode) {
        goToStep(0, 'init-setup-code');
      } else if (step1Errors.ancestorName) {
        goToStep(1, 'init-ancestor-name');
      } else if (step2Errors.creatorName) {
        creatorNameRef.current?.focus();
      } else if (step2Errors.creatorGeneration) {
        creatorGenerationRef.current?.focus();
      } else if (step2Errors.intermediateNames) {
        const firstKey = Object.keys(step2Errors.intermediateNames)[0];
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
      onCreated();
      toast.show('success', t('Khởi tạo dòng họ thành công! Bạn đã trở thành Trưởng họ.'));
      await refreshMe();
      navigate('/', { replace: true });
    } catch (err) {
      setCreateError(formatCreateError(err));
    } finally {
      setCreateSubmitting(false);
    }
  }

  const parsedUnknownGen =
    relationToAncestor === 'UNKNOWN' && creatorGeneration.trim()
      ? Number(creatorGeneration.trim())
      : null;
  const previewGeneration =
    relationToAncestor === 'CHILD'
      ? 2
      : relationToAncestor === 'DESCENDANT'
        ? intermediates.length > 0
          ? intermediates.length + 2
          : null
        : parsedUnknownGen != null &&
            Number.isInteger(parsedUnknownGen) &&
            parsedUnknownGen >= 1 &&
            parsedUnknownGen <= 50
          ? parsedUnknownGen
          : null;

  return (
    <>
      <header className="ob-header">
        <h1 className="ob-title">{t('Khởi tạo dòng họ')}</h1>
      </header>

      <Stepper
        steps={[t('Thông tin dòng họ'), t('Cụ tổ, đời 1'), t('Hồ sơ của bạn')]}
        current={step}
        ariaLabel={t('Các bước khởi tạo dòng họ')}
      />

      <div className="ob-wizard-grid">
        <form onSubmit={onSubmit} noValidate className="ob-card">
          {step === 0 && (
            <div className="ob-form-stack">
              <h2 className="ob-card-title">{t('Thông tin dòng họ')}</h2>

              {initBlockedReason && (
                <div role="alert" className="alert alert-warning">
                  {translateServerMessage(t, initBlockedReason)}
                </div>
              )}

              {initStatusError && (
                <div role="alert" className="alert alert-error ob-sync-error">
                  <span>
                    {t('Không thể kiểm tra điều kiện khởi tạo dòng họ. Vui lòng thử lại.')}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void initStatusQuery.refetch()}
                  >
                    {t('Thử lại')}
                  </Button>
                </div>
              )}

              <FormField
                label={t('Tên dòng họ')}
                htmlFor="init-clan-name"
                errorId="init-clan-name-error"
                required
                error={createErrors.clanName ? t(createErrors.clanName) : undefined}
              >
                <Input
                  ref={clanNameRef}
                  id="init-clan-name"
                  placeholder={t('Ví dụ: Dòng họ Nguyễn Văn')}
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
                label={t('Mã gia phả')}
                htmlFor="init-clan-code"
                errorId="init-clan-code-error"
                help={{
                  label: t('Mã gia phả là gì'),
                  text: t(
                    'Người trong họ nhập mã này để xin gia nhập. Bỏ trống thì hệ thống tự tạo.',
                  ),
                }}
                error={createErrors.clanCode ? t(createErrors.clanCode) : undefined}
              >
                <Input
                  ref={clanCodeRef}
                  id="init-clan-code"
                  placeholder="CLAN-NGUYEN-01"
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

              {requiresSetupCode && (
                <FormField
                  label={t('Mã khởi tạo')}
                  htmlFor="init-setup-code"
                  errorId="init-setup-code-error"
                  required
                  hint={t('Do Kỹ thuật viên cấp')}
                  error={createErrors.setupCode ? t(createErrors.setupCode) : undefined}
                >
                  <Input
                    ref={setupCodeRef}
                    id="init-setup-code"
                    autoComplete="off"
                    value={setupCode}
                    hasError={Boolean(createErrors.setupCode)}
                    aria-invalid={Boolean(createErrors.setupCode)}
                    aria-describedby={createErrors.setupCode ? 'init-setup-code-error' : undefined}
                    onChange={(e) => {
                      setSetupCode(e.target.value);
                      if (createErrors.setupCode) {
                        setCreateErrors((prev) => ({ ...prev, setupCode: undefined }));
                      }
                    }}
                  />
                </FormField>
              )}

              <div className="ob-form-actions">
                <Button type="button" variant="secondary" onClick={onBackToOptions}>
                  {t('Quay lại')}
                </Button>
                <Button type="submit" disabled={step0Blocked}>
                  {t('Tiếp tục')}
                </Button>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="ob-form-stack">
              <h2 className="ob-card-title">{t('Cụ tổ xa nhất gia đình biết rõ')}</h2>

              <FormField
                label={t('Họ và tên cụ')}
                htmlFor="init-ancestor-name"
                errorId="init-ancestor-name-error"
                required
                error={createErrors.ancestorName ? t(createErrors.ancestorName) : undefined}
              >
                <Input
                  ref={ancestorNameRef}
                  id="init-ancestor-name"
                  placeholder={t('Ví dụ: Nguyễn Văn Tổ')}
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

              <div className="ob-two-col">
                <FormField label={t('Giới tính')} htmlFor="init-ancestor-gender">
                  <select
                    id="init-ancestor-gender"
                    className="select-input"
                    value={ancestorGender}
                    onChange={(e) => setAncestorGender(e.target.value as Gender)}
                  >
                    <option value="MALE">{t('Nam')}</option>
                    <option value="FEMALE">{t('Nữ')}</option>
                    <option value="OTHER">{t('Khác')}</option>
                  </select>
                </FormField>

                <FormField label={t('Tình trạng')} htmlFor="init-ancestor-status">
                  <select
                    id="init-ancestor-status"
                    className="select-input"
                    value={ancestorStatus}
                    onChange={(e) => setAncestorStatus(e.target.value as 'DECEASED' | 'ALIVE')}
                  >
                    <option value="DECEASED">{t('Đã mất')}</option>
                    <option value="ALIVE">{t('Còn sống')}</option>
                  </select>
                </FormField>
              </div>

              <div className="ob-form-actions">
                <Button type="button" variant="secondary" onClick={() => goToStep(0)}>
                  {t('Quay lại')}
                </Button>
                <Button type="submit">{t('Tiếp tục')}</Button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="ob-form-stack">
              <h2 className="ob-card-title">{t('Hồ sơ của bạn')}</h2>

              <div className="ob-two-col">
                <FormField
                  label={t('Họ và tên')}
                  htmlFor="init-creator-name"
                  errorId="init-creator-name-error"
                  required
                  error={createErrors.creatorName ? t(createErrors.creatorName) : undefined}
                >
                  <Input
                    ref={creatorNameRef}
                    id="init-creator-name"
                    placeholder={t('Ví dụ: Nguyễn Minh Quân')}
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

                <FormField label={t('Giới tính')} htmlFor="init-creator-gender">
                  <select
                    id="init-creator-gender"
                    className="select-input"
                    value={creatorGender}
                    onChange={(e) => setCreatorGender(e.target.value as Gender)}
                  >
                    <option value="MALE">{t('Nam')}</option>
                    <option value="FEMALE">{t('Nữ')}</option>
                    <option value="OTHER">{t('Khác')}</option>
                  </select>
                </FormField>
              </div>

              <FormField label={t('Quan hệ với cụ tổ')} htmlFor="init-creator-relation" required>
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
                  <option value="CHILD">{t('Là con trực tiếp của Cụ Tổ (Đời 2)')}</option>
                  <option value="DESCENDANT">
                    {t('Là hậu duệ nhiều đời (qua các đời trung gian)')}
                  </option>
                  <option value="UNKNOWN">{t('Chưa rõ / sẽ nối lên cây sau')}</option>
                </select>
              </FormField>

              {relationToAncestor === 'CHILD' && (
                <p className="ob-expected-gen" role="status">
                  {t('Đời dự kiến của bạn: Đời {generation}', { generation: 2 })}
                </p>
              )}

              {relationToAncestor === 'DESCENDANT' && (
                <div className="ob-form-stack">
                  <div className="ob-intermediate-head">
                    <span className="ui-field-label">
                      {t('Các đời trung gian (từ con Cụ Tổ xuống cha/mẹ của bạn)')}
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
                      {t('Thêm đời trung gian')}
                    </Button>
                  </div>

                  {createErrors.intermediates && (
                    <div role="alert" className="alert alert-error">
                      {translateServerMessage(t, createErrors.intermediates)}
                    </div>
                  )}

                  {intermediates.map((row, idx) => {
                    const nameErr = createErrors.intermediateNames?.[row.key];
                    const genNumber = idx + 2;
                    return (
                      <div
                        key={row.key}
                        className="ob-intermediate-card"
                        aria-label={t('Đời {generation}', { generation: genNumber })}
                      >
                        <div className="ob-intermediate-head">
                          <strong className="ob-intermediate-title">
                            {t('Đời {generation}', { generation: genNumber })}{' '}
                            {idx === 0
                              ? t('(Con của Cụ Tổ)')
                              : idx === intermediates.length - 1
                                ? t('(Cha/mẹ của bạn)')
                                : ''}
                          </strong>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            aria-label={t('Xóa đời trung gian thứ {index}', { index: idx + 1 })}
                            onClick={() => {
                              setIntermediates((prev) =>
                                prev.filter((item) => item.key !== row.key),
                              );
                            }}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                            {t('Xóa')}
                          </Button>
                        </div>

                        <div className="ob-two-col">
                          <FormField
                            label={t('Họ và tên')}
                            htmlFor={`init-intermediate-name-${row.key}`}
                            errorId={`init-intermediate-name-${row.key}-error`}
                            required
                            error={nameErr ? t(nameErr) : undefined}
                          >
                            <Input
                              id={`init-intermediate-name-${row.key}`}
                              maxLength={120}
                              placeholder={t('Họ tên đời {generation}', {
                                generation: genNumber,
                              })}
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
                            label={t('Ngày sinh (không bắt buộc)')}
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

                        <div className="ob-two-col">
                          <FormField
                            label={t('Giới tính')}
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
                              <option value="MALE">{t('Nam')}</option>
                              <option value="FEMALE">{t('Nữ')}</option>
                              <option value="OTHER">{t('Khác')}</option>
                            </select>
                          </FormField>

                          <FormField
                            label={t('Tình trạng')}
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
                              <option value="DECEASED">{t('Đã mất')}</option>
                              <option value="ALIVE">{t('Còn sống')}</option>
                            </select>
                          </FormField>
                        </div>
                      </div>
                    );
                  })}

                  {intermediates.length > 0 && (
                    <p className="ob-expected-gen" role="status">
                      {t('Đời dự kiến của bạn: Đời {generation}', {
                        generation: intermediates.length + 2,
                      })}
                    </p>
                  )}
                </div>
              )}

              {relationToAncestor === 'UNKNOWN' && (
                <FormField
                  label={t('Đời (không bắt buộc)')}
                  htmlFor="init-creator-generation"
                  errorId="init-creator-generation-error"
                  error={createErrors.creatorGeneration ? t(createErrors.creatorGeneration) : undefined}
                >
                  <Input
                    ref={creatorGenerationRef}
                    id="init-creator-generation"
                    type="number"
                    min={1}
                    max={50}
                    placeholder={t('Bỏ trống nếu chưa rõ')}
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
              )}

              <div className="ob-official-strip">
                <BadgeCheck size={18} aria-hidden="true" />
                <span>{t('Bạn sẽ là Trưởng họ và có quyền quản lý toàn họ.')}</span>
              </div>

              {createError && (
                <div role="alert" className="alert alert-error">
                  {translateServerMessage(t, createError)}
                </div>
              )}

              <div className="ob-form-actions">
                <Button type="button" variant="secondary" onClick={() => goToStep(1)}>
                  {t('Quay lại')}
                </Button>
                <Button type="submit" isLoading={createSubmitting} disabled={step0Blocked}>
                  {t('Khởi tạo dòng họ')}
                </Button>
              </div>
            </div>
          )}
        </form>

        <TreePreview
          step={step}
          ancestorName={ancestorName}
          creatorName={creatorName}
          creatorGeneration={previewGeneration}
        />
      </div>
    </>
  );
}
