import { FormEvent, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthBrandHeader, PasswordInput } from '../components/auth/AuthFormBits';
import { Button, FormField, Input } from '../components/ui';
import { api, isMockMode, setToken } from '../lib/api';
import {
  formatAuthError,
  normalizePhone,
  validateIdentifier,
  validatePassword,
} from '../lib/authValidation';

const DEMO_ACCOUNTS = [
  { phone: '0901000001', label: 'Trưởng họ · 0901000001' },
  { phone: '0901000002', label: 'Trưởng Chi Trưởng · 0901000002' },
  { phone: '0901000003', label: 'Thành viên · 0901000003' },
  { phone: '0901000099', label: 'Tài khoản mới (Onboarding) · 0901000099' },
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
  const identifierRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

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
      });
      setToken(accessToken);
      navigate('/', { replace: true });
    } catch (err) {
      setError(formatAuthError(err, 'login'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-wrapper">
      <main className="auth-card">
        <div className="stack-sm">
          <AuthBrandHeader
            title="Gia Phả Dòng Họ"
            subtitle="Cổng kết nối và quản trị gia phả nội bộ"
          />
          {isMockMode() && (
            <div className="alert alert-info">
              Đang chạy chế độ <strong>Mock Demo</strong> (không cần PostgreSQL). Mật khẩu mẫu:{' '}
              <code>Dev@123456</code>.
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
            Đăng nhập
          </Button>
          <div style={{ textAlign: 'right', fontSize: '0.88rem' }}>
            <Link to="/forgot-password">Quên mật khẩu?</Link>
          </div>
        </form>

        {isMockMode() && (
          <div className="stack-sm">
            <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
              Điền nhanh tài khoản mẫu:
            </span>
            <div className="stack-sm">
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
          </div>
        )}

        <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
          Chưa có tài khoản? <Link to="/register">Đăng ký thành viên mới</Link>
        </p>
      </main>
    </div>
  );
}
