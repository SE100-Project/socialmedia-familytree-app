import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ApiError } from '../../lib/api';
import { genealogyApi } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import {
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_QUERY_KEYS,
  supportApi,
  validateCreateTicketForm,
  type CreateTicketFormErrors,
  type CreateTicketFormValues,
  type SupportTicketCategory,
  type SupportTicketView,
} from '../../lib/support-api';
import { ProfilePicker } from '../genealogy/ProfilePicker';
import { Button, Dialog, FormField, Input, useToast } from '../ui';
import './support.css';

const CATEGORIES = Object.keys(SUPPORT_CATEGORY_LABELS) as SupportTicketCategory[];

const FIELD_IDS: Record<keyof CreateTicketFormErrors, string> = {
  targetProfileId: 'ticket-profile',
  title: 'ticket-title',
  description: 'ticket-description',
  reason: 'ticket-reason',
};
const FIELDS = Object.keys(FIELD_IDS) as (keyof CreateTicketFormErrors)[];

const EMPTY: CreateTicketFormValues = {
  category: 'PROFILE_DATA',
  title: '',
  description: '',
  reason: '',
  targetProfileId: '',
};

interface CreateTicketModalProps {
  isOpen: boolean;
  onClose: () => void;
  hasProfile: boolean;
  onCreated?: (ticket: SupportTicketView) => void;
}

/** Mỗi lần mở là một biểu mẫu trống. */
export function CreateTicketModal({ isOpen, ...props }: CreateTicketModalProps) {
  return isOpen ? <CreateTicketDialog {...props} /> : null;
}

function CreateTicketDialog({
  onClose,
  hasProfile,
  onCreated,
}: Omit<CreateTicketModalProps, 'isOpen'>) {
  const t = useT();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [values, setValues] = useState(EMPTY);
  const [manualCode, setManualCode] = useState(false);
  const [errors, setErrors] = useState<CreateTicketFormErrors>({});
  const [failure, setFailure] = useState('');

  const pickFromList = hasProfile && !manualCode;
  const profilesQuery = useQuery({
    queryKey: ['profiles', 'support-ticket-picker'],
    queryFn: () => genealogyApi.listAllProfiles(),
    enabled: pickFromList,
    staleTime: 60_000,
  });
  const branchesQuery = useQuery({
    queryKey: ['branches', 'support-ticket-picker'],
    queryFn: () => genealogyApi.listBranches(100),
    enabled: pickFromList,
    staleTime: 60_000,
  });
  const profiles = useMemo(() => profilesQuery.data ?? [], [profilesQuery.data]);
  const branchNameById = useMemo(
    () => new Map((branchesQuery.data?.items ?? []).map((branch) => [branch.id, branch.name])),
    [branchesQuery.data],
  );

  // Mã nhập tay không có trong danh sách thì ô chọn không hiện được; bỏ đi để không gửi nhầm.
  const code = values.targetProfileId.trim();
  const hiddenCode =
    pickFromList &&
    profilesQuery.isSuccess &&
    code !== '' &&
    !profiles.some((profile) => profile.id === code);
  useEffect(() => {
    if (hiddenCode) setValues((previous) => ({ ...previous, targetProfileId: '' }));
  }, [hiddenCode]);

  const mutation = useMutation({
    mutationFn: () =>
      supportApi.create({
        category: values.category,
        title: values.title.trim(),
        description: values.description.trim(),
        reason: values.reason.trim(),
        targetProfileId: code || null,
      }),
    onSuccess: (created) => {
      toast.show(
        'success',
        created.status === 'CONFIRMED'
          ? t('Đã gửi phiếu tới Kỹ thuật viên.')
          : t('Đã gửi phiếu. Trưởng chi hoặc Trưởng họ sẽ xác nhận.'),
      );
      void queryClient.invalidateQueries({ queryKey: SUPPORT_QUERY_KEYS.all });
      onCreated?.(created);
      onClose();
    },
    onError: (error) =>
      setFailure(
        error instanceof ApiError
          ? translateServerMessage(t, error.message)
          : t('Chưa gửi được phiếu. Thử lại.'),
      ),
  });

  function update(patch: Partial<CreateTicketFormValues>) {
    setValues((previous) => ({ ...previous, ...patch }));
    setErrors((previous) => {
      const next = { ...previous };
      for (const field of FIELDS) {
        // Đổi loại yêu cầu thì hồ sơ có thể thành không bắt buộc.
        if (field in patch || (field === 'targetProfileId' && patch.category)) delete next[field];
      }
      return next;
    });
  }

  function checkField(field: keyof CreateTicketFormErrors) {
    const { errors: found } = validateCreateTicketForm(values);
    setErrors((previous) => ({ ...previous, [field]: found[field] }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (mutation.isPending) return;
    setFailure('');
    const check = validateCreateTicketForm(values);
    setErrors(check.errors);
    if (!check.valid) {
      const first = FIELDS.find((field) => check.errors[field]);
      if (first) document.getElementById(FIELD_IDS[first])?.focus();
      return;
    }
    mutation.mutate();
  }

  const required = values.category === 'PROFILE_DATA';
  const errorOf = (field: keyof CreateTicketFormErrors) =>
    errors[field] ? t(errors[field]) : undefined;

  const longText = (field: 'description' | 'reason', label: string, rows: number, max: number) => (
    <FormField
      label={label}
      htmlFor={FIELD_IDS[field]}
      errorId={`${FIELD_IDS[field]}-error`}
      required
      error={errorOf(field)}
    >
      <textarea
        id={FIELD_IDS[field]}
        className="textarea-input"
        rows={rows}
        maxLength={max}
        value={values[field]}
        aria-invalid={Boolean(errors[field]) || undefined}
        aria-describedby={errors[field] ? `${FIELD_IDS[field]}-error` : undefined}
        onChange={(event) => update({ [field]: event.target.value })}
        onBlur={() => checkField(field)}
      />
    </FormField>
  );

  return (
    <Dialog
      isOpen
      onClose={() => !mutation.isPending && onClose()}
      title={t('Gửi phiếu hỗ trợ')}
      footer={
        <>
          <Button type="button" variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button type="submit" form="create-support-ticket-form" isLoading={mutation.isPending}>
            {t('Gửi phiếu')}
          </Button>
        </>
      }
    >
      <form id="create-support-ticket-form" className="sp-form" noValidate onSubmit={submit}>
        {failure && (
          <p role="alert" className="alert alert-error sp-error">
            {failure}
          </p>
        )}
        <FormField label={t('Loại yêu cầu')} htmlFor="ticket-category">
          <select
            id="ticket-category"
            className="select-input"
            value={values.category}
            onChange={(event) => update({ category: event.target.value as SupportTicketCategory })}
          >
            {CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {t(SUPPORT_CATEGORY_LABELS[category])}
              </option>
            ))}
          </select>
        </FormField>

        {pickFromList ? (
          <ProfilePicker
            id={FIELD_IDS.targetProfileId}
            label={required ? t('Hồ sơ cần sửa') : t('Hồ sơ liên quan (không bắt buộc)')}
            required={required}
            profiles={profiles}
            branchNameById={branchNameById}
            value={values.targetProfileId}
            error={
              errorOf('targetProfileId') ??
              (profilesQuery.isError
                ? t('Chưa tải được danh sách hồ sơ. Bạn có thể nhập mã hồ sơ.')
                : undefined)
            }
            onChange={(targetProfileId) => update({ targetProfileId })}
          />
        ) : (
          <FormField
            label={required ? t('Mã hồ sơ cần sửa') : t('Mã hồ sơ liên quan (không bắt buộc)')}
            htmlFor={FIELD_IDS.targetProfileId}
            errorId="ticket-profile-error"
            required={required}
            error={errorOf('targetProfileId')}
          >
            <Input
              id={FIELD_IDS.targetProfileId}
              value={values.targetProfileId}
              hasError={Boolean(errors.targetProfileId)}
              aria-describedby={errors.targetProfileId ? 'ticket-profile-error' : undefined}
              onChange={(event) => update({ targetProfileId: event.target.value })}
              onBlur={() => checkField('targetProfileId')}
            />
          </FormField>
        )}
        {hasProfile && (
          <button
            type="button"
            className="sp-manual"
            onClick={() => setManualCode((previous) => !previous)}
          >
            {manualCode ? t('Chọn từ danh sách hồ sơ') : t('Nhập mã hồ sơ')}
          </button>
        )}

        <FormField
          label={t('Tiêu đề')}
          htmlFor={FIELD_IDS.title}
          errorId="ticket-title-error"
          required
          error={errorOf('title')}
        >
          <Input
            id={FIELD_IDS.title}
            maxLength={200}
            value={values.title}
            hasError={Boolean(errors.title)}
            aria-describedby={errors.title ? 'ticket-title-error' : undefined}
            onChange={(event) => update({ title: event.target.value })}
            onBlur={() => checkField('title')}
          />
        </FormField>
        {longText('description', t('Đang sai gì, cần sửa thành gì'), 4, 3000)}
        {longText('reason', t('Vì sao cần Kỹ thuật viên'), 2, 1000)}
      </form>
    </Dialog>
  );
}
