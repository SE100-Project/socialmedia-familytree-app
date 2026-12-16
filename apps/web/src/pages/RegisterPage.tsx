import { Check, CheckCircle2, Copy, Lock, LogIn, Trees, UserPlus } from 'lucide-react';
import { FormEvent, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AuthBrandHeader, PasswordInput } from '../components/auth/AuthFormBits';
import { Button, FormField, Input } from '../components/ui';
import { api } from '../lib/api';
import {
  formatAuthError,
  normalizePhone,
  validateDisplayName,
  validateEmailOptional,
  validatePassword,
  validatePhone,
} from '../lib/authValidation';

type RegisterFieldErrors = {
  displayName?: string;
  phone?: string;
  email?: string;
  password?: string;
  confirmPassword?: string;
};

export function RegisterPage() {
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<RegisterFieldErrors>({});
  const [error, setError] = useState('');
  const [successInfo, setSuccessInfo] = useState<{
    accountCode: string;
    displayName: string;
    phone: string;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const displayNameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmPasswordRef = useRef<HTMLInputElement>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSuccessInfo(null);

    const displayNameError = validateDisplayName(displayName) ?? undefined;
    const phoneError = validatePhone(phone) ?? undefined;
    const emailError = validateEmailOptional(email) ?? undefined;
    const passwordError = validatePassword(password, 8) ?? undefined;
    const confirmPasswordError = !confirmPassword
      ? 'Vui lòng nhập lại mật khẩu để xác nhận.'
      : confirmPassword !== password
        ? 'Xác nhận mật khẩu chưa khớp.'
        : undefined;

    if (displayNameError || phoneError || emailError || passwordError || confirmPasswordError) {
      setFieldErrors({
        displayName: displayNameError,
        phone: phoneError,
        email: emailError,
        password: passwordError,
        confirmPassword: confirmPasswordError,
      });
      if (displayNameError) displayNameRef.current?.focus();
      else if (phoneError) phoneRef.current?.focus();
      else if (emailError) emailRef.current?.focus();
      else if (passwordError) passwordRef.current?.focus();
      else if (confirmPasswordError) confirmPasswordRef.current?.focus();
      return;
    }

    setFieldErrors({});
    const normalizedPhone = normalizePhone(phone);
    const trimmedName = displayName.trim();
    setSubmitting(true);
    try {
      const res = await api<{ accountCode: string; displayName?: string | null }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          displayName: trimmedName,
          phone: normalizedPhone,
          password,
          ...(email.trim() ? { email: email.trim() } : {}),
        }),
      });
      setSuccessInfo({
        accountCode: res.accountCode,
        displayName: res.displayName ?? trimmedName,
        phone: normalizedPhone,
      });
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(formatAuthError(err, 'register'));
    } finally {
      setSubmitting(false);
    }
  }

  async function onCopyCode() {
    if (!successInfo) return;
    try {
      await navigator.clipboard.writeText(successInfo.accountCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      /* trình duyệt chặn clipboard */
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
          <span className="login-hero-eyebrow">Gia nhập gia tộc</span>
          <h2>
            Kết nối nguồn cội,
            <br />
            gìn giữ gia phong.
          </h2>
          <p>
            Đăng ký tài khoản cá nhân để xin gia nhập dòng họ, nhận lời mời từ Trưởng họ hoặc khởi
            tạo cây gia phả cho gia đình mình.
          </p>
        </div>
      </aside>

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

        {successInfo ? (
          <div role="status" className="stack-md">
            <div className="alert alert-success stack-sm">
              <div className="row-wrap" style={{ gap: 8 }}>
                <CheckCircle2 size={20} aria-hidden="true" />
                <strong>Đăng ký tài khoản thành công!</strong>
              </div>
              <p style={{ margin: 0 }}>
                Xin chào <strong>{successInfo.displayName}</strong>. Tài khoản của bạn đã sẵn sàng
                với số điện thoại <strong>{successInfo.phone}</strong>.
              </p>
            </div>

            <div className="card stack-sm" style={{ background: 'var(--bg-page)', padding: 16 }}>
              <span style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
                Mã tài khoản của bạn (gửi cho Trưởng họ / Trưởng chi nếu cần mời trực tiếp):
              </span>
              <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                <code style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--brand-primary)' }}>
                  {successInfo.accountCode}
                </code>
                <Button type="button" size="sm" variant="secondary" onClick={() => void onCopyCode()}>
                  {copiedCode ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                  {copiedCode ? 'Đã sao chép' : 'Sao chép mã'}
                </Button>
              </div>
            </div>

            <Link
              to="/login"
              state={{ identifier: successInfo.phone }}
              className="ui-btn ui-btn--primary ui-btn--lg ui-btn--full"
            >
              <LogIn size={18} aria-hidden="true" />
              Đăng nhập ngay
            </Link>
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate className="stack-md">
            <FormField
              label="Họ và tên"
              htmlFor="register-display-name"
              errorId="register-display-name-error"
              required
              hint="Giúp Trưởng họ / Trưởng chi nhận diện bạn khi duyệt gia nhập"
              error={fieldErrors.displayName}
            >
              <Input
                ref={displayNameRef}
                id="register-display-name"
                type="text"
                maxLength={120}
                placeholder="Ví dụ: Nguyễn Văn Nam"
                value={displayName}
                hasError={Boolean(fieldErrors.displayName)}
                aria-invalid={Boolean(fieldErrors.displayName)}
                aria-describedby={
                  fieldErrors.displayName ? 'register-display-name-error' : undefined
                }
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  if (fieldErrors.displayName) {
                    setFieldErrors((prev) => ({ ...prev, displayName: undefined }));
                  }
                }}
                autoComplete="name"
              />
            </FormField>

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
                maxLength={254}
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
              hint="Từ 8 đến 128 ký tự (nên kết hợp chữ và số, không chỉ gồm khoảng trắng)"
              error={fieldErrors.password}
            >
              <PasswordInput
                ref={passwordRef}
                id="register-password"
                maxLength={128}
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

            <FormField
              label="Xác nhận mật khẩu"
              htmlFor="register-confirm-password"
              errorId="register-confirm-password-error"
              required
              error={fieldErrors.confirmPassword}
            >
              <PasswordInput
                ref={confirmPasswordRef}
                id="register-confirm-password"
                maxLength={128}
                placeholder="Nhập lại mật khẩu"
                value={confirmPassword}
                hasError={Boolean(fieldErrors.confirmPassword)}
                aria-invalid={Boolean(fieldErrors.confirmPassword)}
                aria-describedby={
                  fieldErrors.confirmPassword ? 'register-confirm-password-error' : undefined
                }
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (fieldErrors.confirmPassword) {
                    setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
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

            <Button type="submit" isLoading={submitting} fullWidth size="lg">
              <UserPlus size={18} aria-hidden="true" />
              Đăng ký
            </Button>
          </form>
        )}

        <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
          Đã có tài khoản? <Link to="/login">Quay lại đăng nhập</Link>
        </p>
      </main>
    </div>
  );
}
