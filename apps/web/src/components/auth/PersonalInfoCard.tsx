import { Pencil } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { authApi, type PersonalGender } from '../../lib/auth-api';
import { getTodayVietnamDateKey } from '../../lib/date';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { useMe } from '../../lib/me';
import { validateDisplayName } from '../../lib/authValidation';
import { validateBirthDate } from '../../pages/RegisterPage';
import { Button, FormField, HelpTip, Input, useToast } from '../ui';

const GENDER_OPTIONS: Array<{ value: PersonalGender; label: string }> = [
  { value: 'MALE', label: 'Nam' },
  { value: 'FEMALE', label: 'Nữ' },
  { value: 'OTHER', label: 'Khác' },
];

function formatBirthDate(value?: string | null): string {
  if (!value) return '';
  return value.slice(0, 10).split('-').reverse().join('/');
}

/**
 * Thông tin cá nhân của TÀI KHOẢN (người dùng tự khai khi đăng ký).
 * Khác với hồ sơ trên cây gia phả: hồ sơ phả hệ chỉ đổi qua đề nghị cập nhật (BR-01).
 */
export function PersonalInfoCard() {
  const t = useT();
  const { user, refreshMe } = useMe();
  const info = user?.personalInfo ?? null;
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [fullName, setFullName] = useState('');
  const [gender, setGender] = useState<PersonalGender | ''>('');
  const [birthDate, setBirthDate] = useState('');
  const [errors, setErrors] = useState<{ fullName?: string; gender?: string; birthDate?: string }>(
    {},
  );
  const [submitError, setSubmitError] = useState('');
  const [saving, setSaving] = useState(false);

  function startEdit() {
    setFullName(info?.displayName ?? '');
    setGender(info?.gender ?? '');
    setBirthDate(info?.birthDate ? info.birthDate.slice(0, 10) : '');
    setErrors({});
    setSubmitError('');
    setEditing(true);
    window.setTimeout(() => document.getElementById('personal-fullname')?.focus(), 0);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const next = {
      fullName: validateDisplayName(fullName) ?? undefined,
      gender: gender ? undefined : 'Vui lòng chọn giới tính',
      birthDate: validateBirthDate(birthDate),
    };
    setErrors(next);
    if (next.fullName) return document.getElementById('personal-fullname')?.focus();
    if (next.gender) return document.getElementById('personal-gender-MALE')?.focus();
    if (next.birthDate) return document.getElementById('personal-birthdate')?.focus();

    setSaving(true);
    setSubmitError('');
    try {
      const res = await authApi.updatePersonalInfo({
        displayName: fullName.trim().replace(/\s+/g, ' '),
        gender: gender as PersonalGender,
        ...(birthDate ? { birthDate } : {}),
      });
      await refreshMe();
      toast.show(
        'success',
        translateServerMessage(t, res.message ?? 'Đã cập nhật thông tin cá nhân'),
      );
      setEditing(false);
    } catch (err) {
      setSubmitError(
        translateServerMessage(
          t,
          err instanceof Error && err.message ? err.message : 'Không lưu được thông tin.',
        ),
      );
    } finally {
      setSaving(false);
    }
  }

  const genderLabel = GENDER_OPTIONS.find((g) => g.value === info?.gender)?.label;
  const rows = [
    { label: 'Họ và tên', value: info?.displayName },
    { label: 'Giới tính', value: genderLabel && t(genderLabel) },
    { label: 'Ngày sinh', value: formatBirthDate(info?.birthDate) },
  ];

  return (
    <section className="rq-card" aria-labelledby="personal-info-title">
      <div className="ac-card-head">
        <div className="ac-title-row">
          <h2 id="personal-info-title" className="rq-card-title">
            {t('Thông tin cá nhân')}
          </h2>
          <HelpTip label={t('Về thông tin cá nhân')}>
            {t('Người duyệt dùng thông tin này để đối chiếu khi bạn xin gia nhập.')}
          </HelpTip>
        </div>
        {!editing && (
          <Button size="sm" variant="secondary" onClick={startEdit}>
            <Pencil size={16} aria-hidden="true" />
            {t('Sửa')}
          </Button>
        )}
      </div>

      {!editing ? (
        <dl className="ac-facts">
          {rows.map((row) => (
            <div key={row.label}>
              <dt>{t(row.label)}</dt>
              <dd>{row.value || t('Chưa có')}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <form onSubmit={onSubmit} noValidate className="ac-form">
          <div className="ac-fields">
            <div className="is-wide">
              <FormField
                label={t('Họ và tên')}
                htmlFor="personal-fullname"
                errorId="personal-fullname-error"
                required
                error={errors.fullName && t(errors.fullName)}
              >
                <Input
                  id="personal-fullname"
                  maxLength={120}
                  autoComplete="name"
                  value={fullName}
                  hasError={Boolean(errors.fullName)}
                  aria-invalid={Boolean(errors.fullName)}
                  aria-describedby={errors.fullName ? 'personal-fullname-error' : undefined}
                  onChange={(e) => {
                    setFullName(e.target.value);
                    if (errors.fullName) setErrors((p) => ({ ...p, fullName: undefined }));
                  }}
                />
              </FormField>
            </div>
            <fieldset
              className="ui-fieldset ui-field"
              aria-describedby={errors.gender ? 'personal-gender-error' : undefined}
            >
              <legend className="ui-field-label">
                {t('Giới tính')}
                <span className="ui-field-required" aria-hidden="true">
                  {' '}
                  *
                </span>
              </legend>
              <div className="segmented">
                {GENDER_OPTIONS.map((opt) => (
                  <label key={opt.value} className="segmented-option">
                    <input
                      type="radio"
                      id={`personal-gender-${opt.value}`}
                      name="personal-gender"
                      value={opt.value}
                      checked={gender === opt.value}
                      onChange={() => {
                        setGender(opt.value);
                        if (errors.gender) setErrors((p) => ({ ...p, gender: undefined }));
                      }}
                    />
                    <span>{t(opt.label)}</span>
                  </label>
                ))}
              </div>
              {errors.gender && (
                <small id="personal-gender-error" role="alert" className="ui-field-error">
                  {t(errors.gender)}
                </small>
              )}
            </fieldset>
            <FormField
              label={t('Ngày sinh')}
              htmlFor="personal-birthdate"
              errorId="personal-birthdate-error"
              error={errors.birthDate && t(errors.birthDate)}
            >
              <Input
                id="personal-birthdate"
                type="date"
                min="1900-01-01"
                max={getTodayVietnamDateKey()}
                value={birthDate}
                hasError={Boolean(errors.birthDate)}
                aria-invalid={Boolean(errors.birthDate)}
                aria-describedby={errors.birthDate ? 'personal-birthdate-error' : undefined}
                onChange={(e) => {
                  setBirthDate(e.target.value);
                  if (errors.birthDate) setErrors((p) => ({ ...p, birthDate: undefined }));
                }}
              />
            </FormField>
          </div>

          {submitError && (
            <p role="alert" className="alert alert-error">
              {submitError}
            </p>
          )}

          <div className="ac-form-end">
            <Button type="button" variant="secondary" onClick={() => setEditing(false)}>
              {t('Hủy')}
            </Button>
            <Button type="submit" isLoading={saving}>
              {t('Lưu')}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
