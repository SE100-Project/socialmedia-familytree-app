import { Lock, UserPlus } from 'lucide-react';
import { FormEvent, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AuthBrandHeader, PasswordInput } from '../components/auth/AuthFormBits';
import { Button, FormField, Input } from '../components/ui';
import { api } from '../lib/api';
import {
  formatAuthError,
  normalizePhone,
  validateEmailOptional,
  validatePassword,
  validatePhone,
} from '../lib/authValidation';

type RegisterFieldErrors = {
  phone?: string;
  email?: string;
  password?: string;
};

export function RegisterPage() {
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<RegisterFieldErrors>({});
  const [error, setError] = useState('');
  const [successInfo, setSuccessInfo] = useState<{
    accountCode: string;
    phone: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const phoneRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSuccessInfo(null);

    const phoneError = validatePhone(phone) ?? undefined;
    const emailError = validateEmailOptional(email) ?? undefined;
    const passwordError = validatePassword(password, 8) ?? undefined;

    if (phoneError || emailError || passwordError) {
      setFieldErrors({
        phone: phoneError,
        email: emailError,
        password: passwordError,
      });
      if (phoneError) phoneRef.current?.focus();
      else if (emailError) emailRef.current?.focus();
      else if (passwordError) passwordRef.current?.focus();
      return;
    }

    setFieldErrors({});
    const normalizedPhone = normalizePhone(phone);
    setSubmitting(true);
    try {
      const res = await api<{ accountCode: string }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          phone: normalizedPhone,
          password,
          ...(email.trim() ? { email: email.trim() } : {}),
        }),
      });
      setSuccessInfo({ accountCode: res.accountCode, phone: normalizedPhone });
      setPassword('');
    } catch (err) {
      setError(formatAuthError(err, 'register'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-wrapper">
      <main className="auth-card">
        <div className="stack-sm">
          <AuthBrandHeader
            title="Đăng ký tài khoản"
            subtitle="Tạo tài khoản để xin gia nhập hoặc khởi tạo dòng họ"
          />
          <div className="auth-privacy-banner">
            <Lock size={16} aria-hidden="true" />
            <span>
              Sau khi đăng ký, bạn sẽ gửi yêu cầu tham gia dòng họ hoặc nhận lời mời từ Trưởng họ /
              Trưởng chi trước khi xem thông tin gia đình.
            </span>
          </div>
        </div>

        <form onSubmit={onSubmit} noValidate className="stack-md">
          <FormField
            label="Số điện thoại"
            htmlFor="register-phone"
            errorId="register-phone-error"
            required
            hint="Định dạng SĐT Việt Nam (ví dụ: 0901234567)"
            error={fieldErrors.phone}
          >
            <Input
              ref={phoneRef}
              id="register-phone"
              type="tel"
              inputMode="tel"
              placeholder="0901234567"
              value={phone}
              hasError={Boolean(fieldErrors.phone)}
              aria-invalid={Boolean(fieldErrors.phone)}
              aria-describedby={fieldErrors.phone ? 'register-phone-error' : undefined}
              onChange={(e) => {
                setPhone(e.target.value);
                if (fieldErrors.phone) {
                  setFieldErrors((prev) => ({ ...prev, phone: undefined }));
                }
              }}
              autoComplete="tel"
            />
          </FormField>

          <FormField
            label="Email"
            htmlFor="register-email"
            errorId="register-email-error"
            hint="Tùy chọn — có thể dùng để đăng nhập"
            error={fieldErrors.email}
          >
            <Input
              ref={emailRef}
              id="register-email"
              type="email"
              placeholder="ban@example.com"
              value={email}
              hasError={Boolean(fieldErrors.email)}
              aria-invalid={Boolean(fieldErrors.email)}
              aria-describedby={fieldErrors.email ? 'register-email-error' : undefined}
              onChange={(e) => {
                setEmail(e.target.value);
                if (fieldErrors.email) {
                  setFieldErrors((prev) => ({ ...prev, email: undefined }));
                }
              }}
              autoComplete="email"
            />
          </FormField>

          <FormField
            label="Mật khẩu"
            htmlFor="register-password"
            errorId="register-password-error"
            required
            hint="Tối thiểu 8 ký tự"
            error={fieldErrors.password}
          >
            <PasswordInput
              ref={passwordRef}
              id="register-password"
              placeholder="Nhập mật khẩu"
              value={password}
              hasError={Boolean(fieldErrors.password)}
              aria-invalid={Boolean(fieldErrors.password)}
              aria-describedby={fieldErrors.password ? 'register-password-error' : undefined}
              onChange={(e) => {
                setPassword(e.target.value);
                if (fieldErrors.password) {
                  setFieldErrors((prev) => ({ ...prev, password: undefined }));
                }
              }}
              autoComplete="new-password"
            />
          </FormField>

          {error && (
            <div role="alert" className="alert alert-error">
              {error}
            </div>
          )}

          {successInfo && (
            <div role="status" className="alert alert-success">
              Đăng ký thành công! Mã tài khoản của bạn là <strong>{successInfo.accountCode}</strong>
              .{' '}
              <Link to="/login" state={{ identifier: successInfo.phone }}>
                Đăng nhập ngay
              </Link>
            </div>
          )}

          <Button type="submit" isLoading={submitting} fullWidth size="lg">
            <UserPlus size={18} aria-hidden="true" />
            Đăng ký
          </Button>
        </form>

        <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
          Đã có tài khoản? <Link to="/login">Quay lại đăng nhập</Link>
        </p>
      </main>
    </div>
  );
}
