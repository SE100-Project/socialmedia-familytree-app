import { useRef, useState, type FormEvent } from 'react';
import { ApiError, replaceToken } from '../../lib/api';
import { authApi } from '../../lib/auth-api';
import { validatePassword } from '../../lib/authValidation';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { PasswordInput } from '../auth/AuthFormBits';
import { Button, Dialog, FormField, useToast } from '../ui';
import { formatSecurityError } from './format-security-error';

type Field = 'oldPassword' | 'newPassword' | 'confirmPassword';
type FieldErrors = Partial<Record<Field, string>>;

const FIELD_IDS: Record<Field, string> = {
  oldPassword: 'sec-old-password',
  newPassword: 'sec-new-password',
  confirmPassword: 'sec-confirm-password',
};
const EMPTY: Record<Field, string> = { oldPassword: '', newPassword: '', confirmPassword: '' };

/** Trang chỉ gắn hộp thoại khi mở, nên đóng lại là mật khẩu đã nhập mất khỏi bộ nhớ. */
export function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const firstRef = useRef<HTMLInputElement>(null);
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function validate(): FieldErrors {
    const found: FieldErrors = {};
    const oldError = validatePassword(values.oldPassword, 1);
    const newError = validatePassword(values.newPassword, 8);
    if (oldError) found.oldPassword = oldError;
    if (newError) found.newPassword = newError;
    else if (values.newPassword === values.oldPassword) {
      found.newPassword = 'Mật khẩu mới phải khác mật khẩu hiện tại.';
    }
    if (values.confirmPassword !== values.newPassword) {
      found.confirmPassword = 'Xác nhận mật khẩu chưa khớp.';
    }
    return found;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setFormError('');
    const found = validate();
    setErrors(found);
    const firstInvalid = (Object.keys(FIELD_IDS) as Field[]).find((field) => found[field]);
    if (firstInvalid) {
      document.getElementById(FIELD_IDS[firstInvalid])?.focus();
      return;
    }
    setSubmitting(true);
    try {
      const result = await authApi.changePassword({
        oldPassword: values.oldPassword,
        newPassword: values.newPassword,
      });
      replaceToken(result.accessToken);
      toast.show('success', translateServerMessage(t, result.message));
      onClose();
    } catch (err) {
      const message = formatSecurityError(t, err);
      setFormError(message);
      if (err instanceof ApiError && err.status === 401) toast.show('error', message);
      setSubmitting(false);
    }
  }

  const field = (
    name: Field,
    label: string,
    autoComplete: string,
    extra?: { hint?: string; success?: string },
  ) => {
    const id = FIELD_IDS[name];
    const error = errors[name];
    return (
      <FormField
        label={label}
        htmlFor={id}
        errorId={`${id}-error`}
        required
        error={error && t(error)}
        {...extra}
      >
        <PasswordInput
          ref={name === 'oldPassword' ? firstRef : undefined}
          id={id}
          value={values[name]}
          hasError={Boolean(error)}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          autoComplete={autoComplete}
          onChange={(event) => {
            const { value } = event.target;
            setValues((previous) => ({ ...previous, [name]: value }));
            setErrors((previous) => ({ ...previous, [name]: undefined }));
          }}
        />
      </FormField>
    );
  };

  return (
    <Dialog
      isOpen
      onClose={() => !submitting && onClose()}
      title={t('Đổi mật khẩu')}
      initialFocusRef={firstRef}
      footer={
        <>
          <Button type="button" variant="secondary" disabled={submitting} onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button type="submit" form="change-password-form" isLoading={submitting}>
            {t('Đổi mật khẩu')}
          </Button>
        </>
      }
    >
      <form id="change-password-form" className="ac-form" onSubmit={onSubmit} noValidate>
        {field('oldPassword', t('Mật khẩu hiện tại'), 'current-password')}
        {field('newPassword', t('Mật khẩu mới'), 'new-password', {
          hint: t('Tối thiểu 8 ký tự'),
          success: validatePassword(values.newPassword, 8) ? undefined : t('Đủ dài'),
        })}
        {field('confirmPassword', t('Nhập lại mật khẩu mới'), 'new-password')}
        <p className="ac-text">{t('Các thiết bị khác sẽ bị đăng xuất.')}</p>
        {formError && (
          <p role="alert" className="alert alert-error">
            {formError}
          </p>
        )}
      </form>
    </Dialog>
  );
}
