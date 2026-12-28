import { ChevronDown, Lock, LogIn, Trees } from 'lucide-react';
import { FormEvent, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthBrandHeader, PasswordInput } from '../components/auth/AuthFormBits';
import { GoogleSignInButton } from '../components/auth/GoogleSignInButton';
import { Button, FormField, Input } from '../components/ui';
import { ApiError, api, isMockMode, setToken } from '../lib/api';
import { authApi } from '../lib/auth-api';
import {
  formatAuthError,
  normalizePhone,
  validateIdentifier,
  validatePassword,
  validatePhone,
} from '../lib/authValidation';

const DEMO_ACCOUNTS = [
  { phone: '0901000001', label: 'Trưởng họ · 0901000001' },
  { phone: '0901000002', label: 'Trưởng Chi Trưởng · 0901000002' },
  { phone: '0901000003', label: 'Thành viên · 0901000003' },
  { phone: '0901000004', label: 'Kỹ thuật viên · 0901000004' },
  { phone: '0901000099', label: 'Tài khoản mới chưa vào dòng họ · 0901000099' },
];

type LoginFieldErrors = {
  identifier?: string;
  password?: string;
};

export function LoginPage() {
  const location = useLocation();
  const initialIdentifier =
    (location.state as { identifier?: string } | null)?.identifier ?? '';

  const [identifier, setIdentifier] = useState(initialIdentifier);
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<LoginFieldErrors>({});
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [pendingGoogle, setPendingGoogle] = useState<{
    idToken: string;
    email: string | null;
  } | null>(null);
  const [googlePhone, setGooglePhone] = useState('');
  const [googlePhoneError, setGooglePhoneError] = useState<string | undefined>();
  const identifierRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const googlePhoneRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  async function submitGoogleLogin(idToken: string, phone?: string) {
    setError('');
    setGoogleSubmitting(true);
    try {
      const res = await authApi.googleLogin({ idToken, phone });
      if (res.needPhone) {
        setPendingGoogle({ idToken, email: res.email });
        setGooglePhone('');
        setGooglePhoneError(undefined);
        window.setTimeout(() => googlePhoneRef.current?.focus(), 0);
        return;
      }
      setToken(res.accessToken);
      navigate('/', { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 503
          ? err.message
          : formatAuthError(err, 'login'),
      );
    } finally {
      setGoogleSubmitting(false);
    }
  }

  async function onSubmitGooglePhone(e: FormEvent) {
    e.preventDefault();
    if (!pendingGoogle) return;
    const phoneErr = validatePhone(googlePhone) ?? undefined;
    if (phoneErr) {
      setGooglePhoneError(phoneErr);
      googlePhoneRef.current?.focus();
      return;
    }
    setGooglePhoneError(undefined);
    await submitGoogleLogin(pendingGoogle.idToken, normalizePhone(googlePhone));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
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
      setError(
        err instanceof ApiError && err.status === 503
          ? err.message
          : formatAuthError(err, 'login'),
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-wrapper login-layout">
      <aside className="login-hero" aria-label="Giới thiệu Gia Phả Số">
        <div className="login-hero-brand">
          <span className="app-brand-crest" aria-hidden="true">
            <Trees size={20} strokeWidth={2.2} />
          </span>
          <span>Gia Phả Số</span>
        </div>
        <div className="login-hero-copy">
          <span className="login-hero-eyebrow">Chuyện nhà mình</span>
          <h2>
            Gần nhau hơn
            <br />
            qua từng thế hệ.
          </h2>
          <p>
            Lưu giữ cội nguồn, kết nối con cháu và chia sẻ khoảnh khắc gia đình trong một không gian
            riêng tư, khép kín.
          </p>
        </div>
      </aside>

      <main className="auth-card">
        <div className="stack-sm">
          <AuthBrandHeader
            title="Đăng nhập"
            subtitle="Chào mừng bạn trở lại Gia Phả Số"
          />
          <div className="auth-privacy-banner">
            <Lock size={16} aria-hidden="true" />
            <span>
              <strong>Nền tảng nội bộ gia tộc:</strong> Chỉ thành viên được phê duyệt hoặc liên kết
              lời mời mới có thể truy cập. Không công khai ra Internet.
            </span>
          </div>
          {isMockMode() && (
            <div className="alert alert-info">
              Chế độ <strong>trải nghiệm</strong> · Mật khẩu dùng thử: <code>Dev@123456</code>.
            </div>
          )}
        </div>

        <form onSubmit={onSubmit} noValidate className="stack-md">
          <FormField
            label="Số điện thoại hoặc Email"
            htmlFor="login-identifier"
            errorId="login-identifier-error"
            required
            error={fieldErrors.identifier}
          >
            <Input
              ref={identifierRef}
              id="login-identifier"
              placeholder="Ví dụ: 0901000001"
              value={identifier}
              hasError={Boolean(fieldErrors.identifier)}
              aria-invalid={Boolean(fieldErrors.identifier)}
              aria-describedby={fieldErrors.identifier ? 'login-identifier-error' : undefined}
              onChange={(e) => {
                setIdentifier(e.target.value);
                if (fieldErrors.identifier) {
                  setFieldErrors((prev) => ({ ...prev, identifier: undefined }));
                }
              }}
              autoComplete="username"
            />
          </FormField>

          <FormField
            label="Mật khẩu"
            htmlFor="login-password"
            errorId="login-password-error"
            required
            error={fieldErrors.password}
          >
            <PasswordInput
              ref={passwordRef}
              id="login-password"
              placeholder="Nhập mật khẩu"
              value={password}
              hasError={Boolean(fieldErrors.password)}
              aria-invalid={Boolean(fieldErrors.password)}
              aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
              onChange={(e) => {
                setPassword(e.target.value);
                if (fieldErrors.password) {
                  setFieldErrors((prev) => ({ ...prev, password: undefined }));
                }
              }}
              autoComplete="current-password"
            />
          </FormField>

          {error && (
            <div role="alert" className="alert alert-error">
              {error}
            </div>
          )}

          <Button type="submit" isLoading={submitting} fullWidth size="lg">
            <LogIn size={18} aria-hidden="true" />
            Đăng nhập
          </Button>
          <div style={{ textAlign: 'right', fontSize: '0.88rem' }}>
            <Link to="/forgot-password">Quên mật khẩu?</Link>
          </div>
        </form>

        {pendingGoogle ? (
          <form
            onSubmit={onSubmitGooglePhone}
            noValidate
            className="stack-md"
            style={{
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-sm)',
              padding: 14,
              background: 'var(--bg-subtle)',
            }}
          >
            <div style={{ fontSize: '0.9rem', color: 'var(--text-primary)' }}>
              <strong>Hoàn tất đăng ký với Google</strong>
              {pendingGoogle.email && (
                <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                  Email đã xác minh: {pendingGoogle.email}
                </div>
              )}
            </div>
            <FormField
              label="Số điện thoại Việt Nam"
              htmlFor="google-register-phone"
              errorId="google-register-phone-error"
              required
              error={googlePhoneError}
            >
              <Input
                ref={googlePhoneRef}
                id="google-register-phone"
                placeholder="Ví dụ: 0901234567"
                value={googlePhone}
                hasError={Boolean(googlePhoneError)}
                aria-invalid={Boolean(googlePhoneError)}
                aria-describedby={googlePhoneError ? 'google-register-phone-error' : undefined}
                onChange={(e) => {
                  setGooglePhone(e.target.value);
                  if (googlePhoneError) setGooglePhoneError(undefined);
                }}
                autoComplete="tel"
              />
            </FormField>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Button type="submit" isLoading={googleSubmitting} style={{ flex: 1 }}>
                Hoàn tất đăng nhập
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={googleSubmitting}
                onClick={() => {
                  setPendingGoogle(null);
                  setGooglePhone('');
                  setGooglePhoneError(undefined);
                  setError('');
                }}
              >
                Hủy
              </Button>
            </div>
          </form>
        ) : (
          <GoogleSignInButton
            disabled={submitting || googleSubmitting}
            onCredential={(idToken) => void submitGoogleLogin(idToken)}
          />
        )}

        {isMockMode() && (
          <details className="demo-details">
            <summary>
              <span>Chọn nhanh tài khoản dùng thử</span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className="stack-sm" style={{ marginTop: 10 }}>
              {DEMO_ACCOUNTS.map((acc) => {
                const isSelected = normalizePhone(identifier) === acc.phone;
                return (
                  <button
                    key={acc.phone}
                    type="button"
                    className="demo-chip"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setIdentifier(acc.phone);
                      setPassword('Dev@123456');
                      setFieldErrors({});
                      setError('');
                    }}
                  >
                    {acc.label}
                  </button>
                );
              })}
            </div>
          </details>
        )}

        <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
          Chưa có tài khoản? <Link to="/register">Đăng ký thành viên mới</Link>
        </p>
        <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textAlign: 'center' }}>
          <Link to="/privacy">Chính sách quyền riêng tư</Link>
        </p>
      </main>
    </div>
  );
}
