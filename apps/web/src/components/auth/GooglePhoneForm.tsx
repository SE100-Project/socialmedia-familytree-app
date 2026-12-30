import { CircleAlert } from 'lucide-react';
import type { FormEvent, RefObject } from 'react';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { Avatar, Button, FormField, Input } from '../ui';
import type { AuthErrorState } from './use-google-sign-in';

export interface GooglePhoneFormProps {
  email: string | null;
  phone: string;
  phoneError?: string;
  error: AuthErrorState;
  submitting: boolean;
  phoneRef: RefObject<HTMLInputElement | null>;
  onPhoneChange: (value: string) => void;
  onSubmit: (e: FormEvent) => void;
  onCancel: () => void;
}

export function GooglePhoneForm({
  email,
  phone,
  phoneError,
  error,
  submitting,
  phoneRef,
  onPhoneChange,
  onSubmit,
  onCancel,
}: GooglePhoneFormProps) {
  const t = useT();

  return (
    <form onSubmit={onSubmit} noValidate className="gx-stack">
      {email && (
        <div className="gx-google-account">
          <Avatar name={email} size="md" tone="hoe" decorative />
          <div className="gx-google-account-copy">
            <span className="gx-google-account-label">{t('Email đã xác minh')}</span>
            <span className="gx-google-account-email">{email}</span>
          </div>
        </div>
      )}

      {error?.kind === 'locked' && (
        <div role="alert" className="gx-danger-box">
          <CircleAlert size={22} aria-hidden="true" className="gx-danger-box-icon" />
          <div className="gx-danger-box-copy">
            <p className="gx-danger-box-title">{t('Tài khoản đang bị khóa')}</p>
            <p className="gx-danger-box-text">
              {t('Nếu đây là nhầm lẫn, hãy báo Trưởng chi hoặc Kỹ thuật viên.')}
            </p>
          </div>
        </div>
      )}

      {error?.kind === 'rateLimit' && (
        <div role="alert" className="gx-danger-box">
          <CircleAlert size={22} aria-hidden="true" className="gx-danger-box-icon" />
          <div className="gx-danger-box-copy">
            <p className="gx-danger-box-title">{t('Tạm dừng đăng nhập')}</p>
            <p className="gx-danger-box-text">{translateServerMessage(t, error.message)}</p>
          </div>
        </div>
      )}

      <FormField
        label={t('Số điện thoại')}
        htmlFor="google-register-phone"
        errorId="google-register-phone-error"
        error={phoneError ? t(phoneError) : undefined}
      >
        <Input
          ref={phoneRef}
          id="google-register-phone"
          type="tel"
          inputMode="tel"
          placeholder={t('Ví dụ: 0901234567')}
          value={phone}
          hasError={Boolean(phoneError)}
          aria-invalid={Boolean(phoneError)}
          aria-describedby={phoneError ? 'google-register-phone-error' : undefined}
          onChange={(e) => onPhoneChange(e.target.value)}
          autoComplete="tel"
        />
      </FormField>

      {(error?.kind === 'general' || error?.kind === 'credentials') && (
        <div role="alert" className="gx-inline-error">
          <CircleAlert size={16} aria-hidden="true" />
          <span>{translateServerMessage(t, error.message)}</span>
        </div>
      )}

      <Button type="submit" isLoading={submitting} fullWidth size="lg">
        {t('Hoàn tất')}
      </Button>

      <div className="gx-text-btn-wrap">
        <button type="button" className="gx-text-btn" disabled={submitting} onClick={onCancel}>
          {t('Dùng tài khoản Google khác')}
        </button>
      </div>
    </form>
  );
}
