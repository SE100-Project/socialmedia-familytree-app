import { Pencil, UserRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button, FormField, Input, useToast } from '../ui';
import { authApi, type PersonalGender } from '../../lib/auth-api';
import { getTodayVietnamDateKey } from '../../lib/date';
import { useMe } from '../../lib/me';
import { validateDisplayName } from '../../lib/authValidation';
import { validateBirthDate } from '../../pages/RegisterPage';

const GENDER_OPTIONS: Array<{ value: PersonalGender; label: string }> = [
  { value: 'MALE', label: 'Nam' },
  { value: 'FEMALE', label: 'Nữ' },
  { value: 'OTHER', label: 'Khác' },
];

function formatBirthDate(value?: string | null): string {
  if (!value) return 'Chưa khai';
  return value.slice(0, 10).split('-').reverse().join('/');
}

/**
 * Thông tin cá nhân của TÀI KHOẢN (người dùng tự khai khi đăng ký).
 * Khác với hồ sơ trên cây gia phả: hồ sơ phả hệ chỉ đổi qua đề nghị cập nhật (BR-01).
 */
export function PersonalInfoCard() {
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
      toast.show('success', res.message ?? 'Đã cập nhật thông tin cá nhân');
      setEditing(false);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Không lưu được thông tin.');
    } finally {
      setSaving(false);
    }
  }

  const genderLabel = GENDER_OPTIONS.find((g) => g.value === info?.gender)?.label ?? 'Chưa khai';

  return (
    <section className="card stack-md" aria-labelledby="personal-info-title">
      <div className="section-head">
        <span className="section-head-icon" aria-hidden="true">
          <UserRound size={18} />
        </span>
        <div style={{ flex: 1 }}>
          <h2 id="personal-info-title" className="card-title">
            Thông tin cá nhân
          </h2>
          <p className="section-head-desc">
            Thông tin bạn tự khai cho tài khoản. Người duyệt dùng để đối chiếu khi bạn xin gia
            nhập. Thông tin trên cây gia phả chỉ thay đổi qua đề nghị cập nhật.
          </p>
        </div>
        {!editing && (
          <Button size="sm" variant="secondary" onClick={startEdit}>
            <Pencil size={14} aria-hidden="true" />
            Sửa
          </Button>
        )}
      </div>

      {!editing ? (
        <dl className="detail-grid">
          <div>
            <dt>Họ và tên</dt>
            <dd>{info?.displayName || 'Chưa khai'}</dd>
          </div>
          <div>
            <dt>Giới tính</dt>
            <dd>{genderLabel}</dd>
          </div>
          <div>
            <dt>Ngày sinh</dt>
            <dd>{formatBirthDate(info?.birthDate)}</dd>
          </div>
        </dl>
      ) : (
        <form onSubmit={onSubmit} noValidate className="stack-md">
          <div className="grid-3">
            <FormField
              label="Họ và tên"
              htmlFor="personal-fullname"
              errorId="personal-fullname-error"
              required
              error={errors.fullName}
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
            <fieldset className="ui-fieldset ui-field">
              <legend className="ui-field-label">
                Giới tính <span className="ui-field-required" aria-hidden="true">*</span>
              </legend>
              <div className="segmented" role="radiogroup" aria-label="Giới tính">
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
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
              {errors.gender && (
                <small role="alert" className="ui-field-error">
                  {errors.gender}
                </small>
              )}
            </fieldset>
            <FormField
              label="Ngày sinh"
              htmlFor="personal-birthdate"
              errorId="personal-birthdate-error"
              error={errors.birthDate}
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
            <div role="alert" className="alert alert-error">
              {submitError}
            </div>
          )}

          <div className="form-actions form-actions--plain">
            <Button type="button" variant="secondary" onClick={() => setEditing(false)}>
              Hủy
            </Button>
            <Button type="submit" isLoading={saving}>
              Lưu thông tin
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
