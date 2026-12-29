import { ChevronDown, CircleAlert } from 'lucide-react';
import { FormEvent, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { PasswordInput } from '../components/auth/AuthFormBits';
import { AuthLayout } from '../components/auth/AuthLayout';
import { GooglePhoneForm } from '../components/auth/GooglePhoneForm';
import { GoogleSignInButton } from '../components/auth/GoogleSignInButton';
import {
  classifyAuthError,
  useGoogleSignIn,
  type AuthErrorState,
} from '../components/auth/use-google-sign-in';
import { Button, FormField, Input } from '../components/ui';
import { api, isMockMode, setToken } from '../lib/api';
import { normalizePhone, validateIdentifier, validatePassword } from '../lib/authValidation';
import { useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';

const DEMO_ACCOUNTS = [
  { phone: '0901000001', role: 'Trưởng họ' },
  { phone: '0901000002', role: 'Trưởng chi' },
  { phone: '0901000003', role: 'Thành viên dòng họ' },
  { phone: '0901000004', role: 'Kỹ thuật viên' },
  { phone: '0901000099', role: 'Tài khoản mới chưa vào dòng họ' },
];

type LoginFieldErrors = {
  identifier?: string;
  password?: string;
};

export function LoginPage() {
  const t = useT();
  const location = useLocation();
  const navigate = useNavigate();
  const initialIdentifier =
    (location.state as { identifier?: string } | null)?.identifier ?? '';

  const [identifier, setIdentifier] = useState(initialIdentifier);
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<LoginFieldErrors>({});
  const [authError, setAuthError] = useState<AuthErrorState>(null);
  const [submitting, setSubmitting] = useState(false);

  const identifierRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const google = useGoogleSignIn({
    onStart: () => setAuthError(null),
  });

  const activeError = google.googleError ?? authError;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setAuthError(null);
    google.clearGoogleError();

    const identifierError = validateIdentifier(identifier) ?? undefined;
    const passwordError = validatePassword(password, 1) ?? undefined;

    if (identifierError || passwordError) {
      setFieldErrors({ identifier: identifierError, password: passwordError });
      if (identifierError) identifierRef.current?.focus();
      else if (passwordError) passwordRef.current?.focus();
      return;
    }

    setFieldErrors({});
    const normalizedIdentifier = identifier.includes('@')
      ? identifier.trim()
      : normalizePhone(identifier);

    setSubmitting(true);
    try {
      const { accessToken } = await api<{ accessToken: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: normalizedIdentifier, password }),
        skipAuthReset: true,
      });
      setToken(accessToken);
      navigate('/', { replace: true });
    } catch (err) {
      setAuthError(classifyAuthError(err, 'login'));
    } finally {
      setSubmitting(false);
    }
  }

  const heroTitle = t('Nhà mình, gần nhau qua từng đời');
  const heroText = t(
    'Chỉ người trong họ được duyệt hoặc được mời mới vào được. Không có gì công khai ra Internet.',
  );

  if (google.pendingGoogle) {
    return (
      <AuthLayout
        heroTitle={heroTitle}
        heroText={heroText}
        level={5}
        title={t('Thêm số điện thoại')}
        lead={t('Mỗi tài khoản cần một số điện thoại để người trong họ nhận ra bạn.')}
      >
        <GooglePhoneForm
          email={google.pendingGoogle.email}
          phone={google.googlePhone}
          phoneError={google.googlePhoneError}
          error={google.googleError}
          submitting={google.googleSubmitting}
          phoneRef={google.googlePhoneRef}
          onPhoneChange={google.onChangeGooglePhone}
          onSubmit={(e) => void google.onSubmitGooglePhone(e)}
          onCancel={google.cancelGooglePhone}
        />
      </AuthLayout>
    );
  }

  const hasCredentialError = activeError?.kind === 'credentials';

  return (
    <AuthLayout heroTitle={heroTitle} heroText={heroText} level={5} title={t('Đăng nhập')}>
      <form onSubmit={onSubmit} noValidate className="gx-stack">
        {activeError?.kind === 'rateLimit' && (
          <div role="alert" className="gx-danger-box">
            <CircleAlert size={22} aria-hidden="true" className="gx-danger-box-icon" />
            <div className="gx-danger-box-copy">
              <p className="gx-danger-box-title">{t('Tạm dừng đăng nhập')}</p>
              <p className="gx-danger-box-text">
                {translateServerMessage(t, activeError.message)}
              </p>
            </div>
          </div>
        )}

        {activeError?.kind === 'locked' && (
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

        <FormField
          label={t('Số điện thoại hoặc email')}
          htmlFor="login-identifier"
          errorId="login-identifier-error"
          error={fieldErrors.identifier ? t(fieldErrors.identifier) : undefined}
        >
          <Input
            ref={identifierRef}
            id="login-identifier"
            placeholder={t('Ví dụ: 0901000001')}
            value={identifier}
            hasError={Boolean(fieldErrors.identifier) || hasCredentialError}
            aria-invalid={Boolean(fieldErrors.identifier) || hasCredentialError}
            aria-describedby={fieldErrors.identifier ? 'login-identifier-error' : undefined}
            onChange={(e) => {
              setIdentifier(e.target.value);
              if (fieldErrors.identifier) {
                setFieldErrors((prev) => ({ ...prev, identifier: undefined }));
              }
              if (authError) setAuthError(null);
              if (google.googleError) google.clearGoogleError();
            }}
            autoComplete="username"
          />
        </FormField>

        <FormField
          label={t('Mật khẩu')}
          htmlFor="login-password"
          errorId="login-password-error"
          error={fieldErrors.password ? t(fieldErrors.password) : undefined}
        >
          <PasswordInput
            ref={passwordRef}
            id="login-password"
            placeholder={t('Nhập mật khẩu')}
            value={password}
            hasError={Boolean(fieldErrors.password) || hasCredentialError}
            aria-invalid={Boolean(fieldErrors.password) || hasCredentialError}
            aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
            onChange={(e) => {
              setPassword(e.target.value);
              if (fieldErrors.password) {
                setFieldErrors((prev) => ({ ...prev, password: undefined }));
              }
              if (authError) setAuthError(null);
              if (google.googleError) google.clearGoogleError();
            }}
            autoComplete="current-password"
          />
        </FormField>

        {(activeError?.kind === 'credentials' || activeError?.kind === 'general') && (
          <div role="alert" className="gx-inline-error">
            <CircleAlert size={16} aria-hidden="true" />
            <span>{translateServerMessage(t, activeError.message)}</span>
          </div>
        )}

        <div className="gx-row-end">
          <Link to="/forgot-password" className="gx-forgot-link">
            {t('Quên mật khẩu?')}
          </Link>
        </div>

        <Button type="submit" isLoading={submitting} fullWidth size="lg">
          {t('Đăng nhập')}
        </Button>

        {activeError?.kind === 'rateLimit' && (
          <Link
            to="/forgot-password"
            className="ui-btn ui-btn--secondary ui-btn--lg ui-btn--full"
          >
            {t('Đặt lại mật khẩu')}
          </Link>
        )}
      </form>

      <GoogleSignInButton
        disabled={submitting || google.googleSubmitting}
        onCredential={(idToken) => void google.submitGoogleLogin(idToken)}
      />

      <p className="gx-switch-line">
        {t('Chưa có tài khoản?')} <Link to="/register">{t('Đăng ký')}</Link>
      </p>

      {isMockMode() && (
        <details className="gx-demo-details">
          <summary className="gx-demo-summary">
            <span>{t('Chọn nhanh tài khoản dùng thử')}</span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className="gx-demo-body">
            <p className="gx-demo-note">
              {t('Mật khẩu dùng thử')}: <code>Dev@123456</code>
            </p>
            {DEMO_ACCOUNTS.map((acc) => {
              const isSelected = normalizePhone(identifier) === acc.phone;
              return (
                <button
                  key={acc.phone}
                  type="button"
                  className="gx-demo-chip"
                  aria-pressed={isSelected}
                  onClick={() => {
                    setIdentifier(acc.phone);
                    setPassword('Dev@123456');
                    setFieldErrors({});
                    setAuthError(null);
                    google.clearGoogleError();
                  }}
                >
                  {t(acc.role)} · {acc.phone}
                </button>
              );
            })}
          </div>
        </details>
      )}
    </AuthLayout>
  );
}
