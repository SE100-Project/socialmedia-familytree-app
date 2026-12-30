import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { ApiError } from '../../lib/api';
import { getTodayVietnamDateKey } from '../../lib/date';
import { formatIsoDateVi } from '../../lib/funds-api';
import type { CalendarType } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import {
  SUPPORT_QUERY_KEYS,
  supportApi,
  validateProfileCorrectionForm,
  type CorrectableProfile,
  type ProfileCorrectionFormErrors,
  type ProfileCorrectionFormValues,
  type SupportTicketView,
} from '../../lib/support-api';
import { Button, FormField, HelpTip, Input, useToast } from '../ui';
import './support.css';

const CALENDAR_LABELS: Record<CalendarType, string> = {
  SOLAR: 'Dương lịch',
  LUNAR: 'Âm lịch',
};

const FIELD_IDS = {
  fullName: 'corr-fullname',
  birthDate: 'corr-birth',
  deathDate: 'corr-death',
  deathCalendar: 'corr-calendar',
  note: 'corr-note',
} as const;
type Field = keyof typeof FIELD_IDS;
const FIELDS = Object.keys(FIELD_IDS) as Field[];

const dateKey = (value: string | null) => value?.slice(0, 10) ?? '';

export function ProfileCorrectionForm({
  ticketId,
  profile,
  onSuccess,
  onConflict,
  onCancel,
}: {
  ticketId: string;
  profile: CorrectableProfile;
  onSuccess: (updated: SupportTicketView) => void;
  onConflict: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const queryClient = useQueryClient();
  // Chốt bản lúc mở: so khác và khóa phiên bản đều theo bản này, dù dữ liệu nền có đổi.
  const [original] = useState(profile);
  const [values, setValues] = useState<ProfileCorrectionFormValues>({
    fullName: original.fullName,
    birthDate: dateKey(original.birthDate),
    deathDate: dateKey(original.deathDate),
    deathCalendar: original.deathCalendar ?? '',
    note: '',
  });
  const [errors, setErrors] = useState<ProfileCorrectionFormErrors>({});
  const [failure, setFailure] = useState<{ message: string; stale: boolean } | null>(null);
  const hasNewerVersion = profile.updatedAt !== original.updatedAt;

  const mutation = useMutation({
    mutationFn: (
      changedFields: ReturnType<typeof validateProfileCorrectionForm>['changedFields'],
    ) =>
      supportApi.correctProfile(ticketId, {
        ...changedFields,
        note: values.note.trim(),
        expectedUpdatedAt: original.updatedAt,
      }),
    onSuccess: (updated) => {
      toast.show('success', t('Đã sửa hồ sơ và ghi vào nhật ký.'));
      for (const queryKey of [
        SUPPORT_QUERY_KEYS.all,
        ['family-tree'],
        ['profiles'],
        ['profile-detail'],
        ['clan', 'stats'],
        ['events'],
      ]) {
        void queryClient.invalidateQueries({ queryKey });
      }
      onSuccess(updated);
    },
    onError: (error) =>
      setFailure({
        message:
          error instanceof ApiError
            ? translateServerMessage(t, error.message)
            : t('Chưa sửa được hồ sơ. Thử lại.'),
        stale: error instanceof ApiError && [403, 404, 409].includes(error.status),
      }),
  });

  function update(patch: Partial<ProfileCorrectionFormValues>) {
    setValues((previous) => ({ ...previous, ...patch }));
    setErrors((previous) => {
      const next = { ...previous, general: undefined };
      for (const field of Object.keys(patch) as Field[]) next[field] = undefined;
      return next;
    });
  }

  function checkField(field: Field) {
    const check = validateProfileCorrectionForm(values, original);
    setErrors((previous) => ({ ...previous, [field]: check.errors[field] }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (mutation.isPending) return;
    setFailure(null);
    const check = validateProfileCorrectionForm(values, original);
    setErrors(check.errors);
    if (!check.valid) {
      const first = FIELDS.find((field) => check.errors[field]);
      if (first) document.getElementById(FIELD_IDS[first])?.focus();
      return;
    }
    mutation.mutate(check.changedFields);
  }

  const row = (field: Exclude<Field, 'note'>, label: string, before: string, input: ReactNode) => {
    const saved =
      field === 'fullName'
        ? original.fullName
        : field === 'deathCalendar'
          ? (original.deathCalendar ?? '')
          : dateKey(original[field]);
    const error = errors[field];
    return (
      <tr className={values[field].trim() !== saved ? 'is-changed' : undefined}>
        <th scope="row">
          <label htmlFor={FIELD_IDS[field]}>{label}</label>
        </th>
        <td className="sp-fix-old">{before}</td>
        <td>
          {input}
          {error && (
            <small id={`${FIELD_IDS[field]}-error`} role="alert" className="sp-fix-error">
              {t(error)}
            </small>
          )}
        </td>
      </tr>
    );
  };
  const textInput = (field: 'fullName' | 'birthDate' | 'deathDate') => (
    <Input
      id={FIELD_IDS[field]}
      {...(field === 'fullName'
        ? { maxLength: 120 }
        : { type: 'date', max: getTodayVietnamDateKey() })}
      value={values[field]}
      hasError={Boolean(errors[field])}
      aria-describedby={errors[field] ? `${FIELD_IDS[field]}-error` : undefined}
      onChange={(event) => update({ [field]: event.target.value })}
      onBlur={() => checkField(field)}
    />
  );

  return (
    <form className="rq-card sp-form" noValidate onSubmit={submit}>
      <div className="sp-title-tip">
        <h2 className="rq-card-title">{t('Sửa hồ sơ đã mất')}</h2>
        <HelpTip label={t('Sửa được những gì')}>
          {t('Chỉ sửa được bốn thông tin này. Quan hệ, chi, đời và trạng thái không đổi.')}
        </HelpTip>
      </div>

      {hasNewerVersion && (
        <div role="status" className="rq-banner rq-banner--warning sp-error">
          <span>
            {t('Hồ sơ vừa được cập nhật trong lúc bạn sửa. Tải lại phiếu trước khi lưu.')}
          </span>
          <Button type="button" variant="secondary" size="sm" onClick={onConflict}>
            {t('Tải lại phiếu')}
          </Button>
        </div>
      )}
      {(failure || errors.general) && (
        <div role="alert" className="alert alert-error sp-error">
          <span>{failure?.message ?? t(errors.general!)}</span>
          {failure?.stale && (
            <Button type="button" variant="secondary" size="sm" onClick={onConflict}>
              {t('Tải lại phiếu')}
            </Button>
          )}
        </div>
      )}

      <table className="sp-fix">
        <thead>
          <tr>
            <th scope="col">{t('Thông tin')}</th>
            <th scope="col">{t('Đang lưu')}</th>
            <th scope="col">{t('Sửa thành')}</th>
          </tr>
        </thead>
        <tbody>
          {row('fullName', t('Họ và tên'), original.fullName, textInput('fullName'))}
          {row(
            'birthDate',
            t('Ngày sinh'),
            formatIsoDateVi(original.birthDate),
            textInput('birthDate'),
          )}
          {row(
            'deathDate',
            t('Ngày mất'),
            formatIsoDateVi(original.deathDate),
            textInput('deathDate'),
          )}
          {row(
            'deathCalendar',
            t('Lịch của ngày mất'),
            original.deathCalendar ? t(CALENDAR_LABELS[original.deathCalendar]) : '—',
            <select
              id={FIELD_IDS.deathCalendar}
              className={`select-input${errors.deathCalendar ? ' has-error' : ''}`}
              value={values.deathCalendar}
              aria-invalid={Boolean(errors.deathCalendar) || undefined}
              aria-describedby={
                errors.deathCalendar ? `${FIELD_IDS.deathCalendar}-error` : undefined
              }
              onChange={(event) =>
                update({ deathCalendar: event.target.value as CalendarType | '' })
              }
              onBlur={() => checkField('deathCalendar')}
            >
              <option value="">{t('Chọn loại lịch')}</option>
              <option value="SOLAR">{t('Dương lịch')}</option>
              <option value="LUNAR">{t('Âm lịch')}</option>
            </select>,
          )}
        </tbody>
      </table>

      <FormField
        label={t('Căn cứ chỉnh sửa')}
        htmlFor={FIELD_IDS.note}
        errorId="corr-note-error"
        required
        error={errors.note ? t(errors.note) : undefined}
      >
        <textarea
          id={FIELD_IDS.note}
          className={`textarea-input${errors.note ? ' has-error' : ''}`}
          rows={3}
          maxLength={2000}
          value={values.note}
          aria-invalid={Boolean(errors.note) || undefined}
          aria-describedby={errors.note ? 'corr-note-error' : undefined}
          onChange={(event) => update({ note: event.target.value })}
          onBlur={() => checkField('note')}
        />
      </FormField>

      <div className="sp-actions">
        <div className="sp-actions-main">
          <Button
            type="button"
            variant="secondary"
            disabled={mutation.isPending}
            onClick={onCancel}
          >
            {t('Quay lại')}
          </Button>
          <Button type="submit" isLoading={mutation.isPending}>
            {t('Lưu chỉnh sửa')}
          </Button>
        </div>
      </div>
    </form>
  );
}
