import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Lock,
  LogIn,
  ShieldCheck,
  Trees,
  UserPlus,
} from 'lucide-react';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AuthBrandHeader, OtpCodeInput, PasswordInput } from '../components/auth/AuthFormBits';
import { Button, FormField, Input } from '../components/ui';
import { useOptionalToast } from '../components/ui/Toast';
import { ApiError, api, setToken } from '../lib/api';
import { authApi, type PersonalGender, type RegisterOtpRequestResponse } from '../lib/auth-api';
import { getTodayVietnamDateKey } from '../lib/date';
import {
  formatAuthError,
  normalizePhone,
  validateDisplayName,
  validateEmailOptional,
  validatePassword,
  validatePhone,
} from '../lib/authValidation';

type Step = 'personal' | 'login';

type RegisterFieldErrors = {
  displayName?: string;
  gender?: string;
  birthDate?: string;
  phone?: string;
  email?: string;
  password?: string;
  confirmPassword?: string;
};

const GENDER_OPTIONS: Array<{ value: PersonalGender; label: string }> = [
  { value: 'MALE', label: 'Nam' },
  { value: 'FEMALE', label: 'Nữ' },
  { value: 'OTHER', label: 'Khác' },
];

export function validateBirthDate(value: string): string | undefined {
  if (!value) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'Ngày sinh không hợp lệ';
  if (value > getTodayVietnamDateKey()) return 'Ngày sinh không được ở tương lai';
  if (Number(value.slice(0, 4)) < 1900) return 'Năm sinh phải từ 1900 trở về sau';
  return undefined;
}

export function RegisterPage() {
  const toast = useOptionalToast();
  const [step, setStep] = useState<Step>('personal');

  const [displayName, setDisplayName] = useState('');
  const [gender, setGender] = useState<PersonalGender | ''>('');
  const [birthDate, setBirthDate] = useState('');

  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [emailRequired, setEmailRequired] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [fieldErrors, setFieldErrors] = useState<RegisterFieldErrors>({});
  const [error, setError] = useState('');
  const [otpChallenge, setOtpChallenge] = useState<RegisterOtpRequestResponse | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpError, setOtpError] = useState<string | undefined>();
  const [resendSeconds, setResendSeconds] = useState(0);
  const [successInfo, setSuccessInfo] = useState<{
    accountCode: string;
    displayName: string;
    phone: string;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const nameRef = useRef<HTMLInputElement>(null);
  const birthRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const otpRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setTimeout(() => setResendSeconds((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resendSeconds]);

  function clearFieldError(field: keyof RegisterFieldErrors) {
    if (fieldErrors[field]) setFieldErrors((prev) => ({ ...prev, [field]: undefined }));
  }

  function onNext(e: FormEvent) {
    e.preventDefault();
    const errors: RegisterFieldErrors = {
      displayName: validateDisplayName(displayName) ?? undefined,
      gender: gender ? undefined : 'Vui lòng chọn giới tính',
      birthDate: validateBirthDate(birthDate),
    };
    setFieldErrors(errors);
    if (errors.displayName) return nameRef.current?.focus();
    if (errors.gender) return document.getElementById('register-gender-MALE')?.focus();
    if (errors.birthDate) return birthRef.current?.focus();
    setStep('login');
    window.setTimeout(() => phoneRef.current?.focus(), 0);
  }

  async function requestOtpChallenge() {
    const normalizedPhone = normalizePhone(phone);
    const trimmedName = displayName.trim().replace(/\s+/g, ' ');
    const res = await authApi.requestRegisterOtp({
      displayName: trimmedName,
      gender: gender as PersonalGender,
      ...(birthDate ? { birthDate } : {}),
      phone: normalizedPhone,
      password,
      ...(email.trim() ? { email: email.trim() } : {}),
    });
    setOtpChallenge(res);
    setOtpCode('');
    setOtpError(undefined);
    setResendSeconds(res.resendAfterSeconds);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');

    const errors: RegisterFieldErrors = {
      phone: validatePhone(phone) ?? undefined,
      email:
        emailRequired && !email.trim()
          ? 'Vui lòng nhập email để nhận mã xác minh.'
          : (validateEmailOptional(email) ?? undefined),
      password: validatePassword(password, 8) ?? undefined,
      confirmPassword: !confirmPassword
        ? 'Vui lòng nhập lại mật khẩu để xác nhận.'
        : confirmPassword !== password
          ? 'Xác nhận mật khẩu chưa khớp.'
          : undefined,
    };
    setFieldErrors(errors);
    if (errors.phone) return phoneRef.current?.focus();
    if (errors.email) return emailRef.current?.focus();
    if (errors.password) return passwordRef.current?.focus();
    if (errors.confirmPassword) return confirmRef.current?.focus();

    setSubmitting(true);
    try {
      await requestOtpChallenge();
    } catch (err) {
      if (err instanceof ApiError && err.status === 400 && !email.trim() && /email/i.test(err.message)) {
        setEmailRequired(true);
        setFieldErrors((prev) => ({ ...prev, email: err.message }));
        window.setTimeout(() => emailRef.current?.focus(), 0);
      } else {
        setError(formatAuthError(err, 'register'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function onVerifyOtp(e: FormEvent) {
    e.preventDefault();
    if (!otpChallenge) return;
    setError('');
    const trimmedCode = otpCode.trim();
    if (!/^[0-9]{6}$/.test(trimmedCode)) {
      setOtpError('Mã xác minh phải gồm đúng 6 chữ số.');
      otpRef.current?.focus();
      return;
    }

    setOtpError(undefined);
    setSubmitting(true);
    try {
      const normalizedPhone = normalizePhone(phone);
      const trimmedName = displayName.trim().replace(/\s+/g, ' ');
      const res = await authApi.verifyRegisterOtp({
        challengeToken: otpChallenge.challengeToken,
        code: trimmedCode,
      });
      setOtpChallenge(null);
      setOtpCode('');

      // Đăng nhập luôn để chuyển thẳng sang bước tham gia dòng họ.
      try {
        const { accessToken } = await api<{ accessToken: string }>('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ identifier: normalizedPhone, password }),
        });
        toast?.show(
          'success',
          `Chào mừng ${res.displayName ?? trimmedName}! Mã tài khoản: ${res.accountCode}`,
        );
        setPassword('');
        setConfirmPassword('');
        setToken(accessToken);
        return;
      } catch {
        setSuccessInfo({
          accountCode: res.accountCode,
          displayName: res.displayName ?? trimmedName,
          phone: res.phone || normalizedPhone,
        });
        setPassword('');
        setConfirmPassword('');
      }
    } catch (err) {
      setError(formatAuthError(err, 'register'));
    } finally {
      setSubmitting(false);
    }
  }

  async function onResendOtp() {
    if (resendSeconds > 0 || submitting) return;
    setError('');
    setSubmitting(true);
    try {
      await requestOtpChallenge();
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
              Đây là không gian riêng của gia tộc. Sau khi đăng ký, bạn cần được Trưởng họ / Trưởng
              chi duyệt hoặc mời thì mới xem được thông tin gia đình.
            </span>
          </div>
        </div>

        <ol className="form-stepper" aria-label="Các bước đăng ký">
          <li className={`form-step ${!otpChallenge && step === 'personal' ? 'is-current' : 'is-done'}`}>
            <span className="form-step-index">1</span>
            <span>Thông tin của bạn</span>
          </li>
          <li
            className={`form-step ${
              otpChallenge || successInfo ? 'is-done' : step === 'login' ? 'is-current' : ''
            }`}
          >
            <span className="form-step-index">2</span>
            <span>Thông tin đăng nhập</span>
          </li>
          <li
            className={`form-step ${
              successInfo ? 'is-done' : otpChallenge ? 'is-current' : ''
            }`}
          >
            <span className="form-step-index">3</span>
            <span>Xác minh OTP</span>
          </li>
        </ol>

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
            <div className="register-code-card">
              <span>Mã tài khoản (gửi cho Trưởng họ / Trưởng chi nếu cần mời trực tiếp)</span>
              <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                <code>{successInfo.accountCode}</code>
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
        ) : otpChallenge ? (
          <form onSubmit={onVerifyOtp} noValidate className="stack-md">
            <div className="alert alert-info stack-sm">
              <div className="row-wrap" style={{ gap: 8 }}>
                <ShieldCheck size={18} aria-hidden="true" />
                <strong>Xác minh {otpChallenge.channel === 'EMAIL' ? 'Email' : 'Số điện thoại'}</strong>
              </div>
              <p style={{ margin: 0 }}>
                Hệ thống đã gửi mã xác minh 6 chữ số tới{' '}
                <strong>{otpChallenge.maskedTarget}</strong>. Mã có hiệu lực trong 5 phút.
              </p>
            </div>

            {otpChallenge.devOtp && (
              <div
                role="note"
                className="card row-wrap"
                style={{
                  background: 'var(--brand-primary-soft)',
                  borderColor: 'var(--brand-primary)',
                  padding: '10px 14px',
                  justifyContent: 'space-between',
                }}
              >
                <span style={{ fontSize: '0.86rem', color: 'var(--text-primary)' }}>
                  Mã dùng thử (môi trường demo):
                </span>
                <code style={{ fontSize: '1.05rem', fontWeight: 800, color: 'var(--brand-primary)' }}>
                  {otpChallenge.devOtp}
                </code>
              </div>
            )}

            <FormField
              label="Mã xác minh 6 số"
              htmlFor="register-otp-code"
              errorId="register-otp-code-error"
              required
              error={otpError}
            >
              <OtpCodeInput
                ref={otpRef}
                id="register-otp-code"
                value={otpCode}
                hasError={Boolean(otpError)}
                describedBy={otpError ? 'register-otp-code-error' : undefined}
                disabled={submitting}
                onChange={(val) => {
                  setOtpCode(val);
                  if (otpError) setOtpError(undefined);
                }}
              />
            </FormField>

            {error && (
              <div role="alert" className="alert alert-error">
                {error}
              </div>
            )}

            <Button type="submit" isLoading={submitting} fullWidth size="lg">
              <CheckCircle2 size={18} aria-hidden="true" />
              Xác nhận &amp; Tạo tài khoản
            </Button>

            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={submitting}
                onClick={() => {
                  setOtpChallenge(null);
                  setOtpCode('');
                  setOtpError(undefined);
                  setError('');
                }}
              >
                <ArrowLeft size={15} aria-hidden="true" />
                Sửa thông tin
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={resendSeconds > 0 || submitting}
                onClick={() => void onResendOtp()}
              >
                {resendSeconds > 0 ? `Gửi lại sau ${resendSeconds}s` : 'Gửi lại mã'}
              </Button>
            </div>
          </form>
        ) : step === 'personal' ? (
          <form onSubmit={onNext} noValidate className="stack-md" aria-label="Thông tin của bạn">
            <p className="muted-text">
              Thông tin này giúp người duyệt nhận ra bạn và điền sẵn hồ sơ khi bạn được thêm vào
              cây gia phả.
            </p>
            <FormField
              label="Họ và tên"
              htmlFor="register-display-name"
              errorId="register-display-name-error"
              required
              hint="Giúp Trưởng họ / Trưởng chi nhận diện bạn khi duyệt gia nhập"
              error={fieldErrors.displayName}
            >
              <Input
                ref={nameRef}
                id="register-display-name"
                placeholder="Ví dụ: Nguyễn Thảo Vy"
                value={displayName}
                maxLength={120}
                autoComplete="name"
                hasError={Boolean(fieldErrors.displayName)}
                aria-invalid={Boolean(fieldErrors.displayName)}
                aria-describedby={
                  fieldErrors.displayName ? 'register-display-name-error' : undefined
                }
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  clearFieldError('displayName');
                }}
              />
            </FormField>

            <fieldset className="ui-fieldset" aria-describedby={fieldErrors.gender ? 'register-gender-error' : undefined}>
              <legend className="ui-field-label">
                Giới tính <span className="ui-field-required" aria-hidden="true">*</span>
              </legend>
              <div className="segmented" role="radiogroup" aria-label="Giới tính">
                {GENDER_OPTIONS.map((opt) => (
                  <label key={opt.value} className="segmented-option">
                    <input
                      type="radio"
                      id={`register-gender-${opt.value}`}
                      name="register-gender"
                      value={opt.value}
                      checked={gender === opt.value}
                      onChange={() => {
                        setGender(opt.value);
                        clearFieldError('gender');
                      }}
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
              {fieldErrors.gender && (
                <small id="register-gender-error" role="alert" className="ui-field-error">
                  {fieldErrors.gender}
                </small>
              )}
            </fieldset>

            <FormField
              label="Ngày sinh"
              htmlFor="register-birthdate"
              errorId="register-birthdate-error"
              hint="Tùy chọn"
              error={fieldErrors.birthDate}
            >
              <Input
                ref={birthRef}
                id="register-birthdate"
                type="date"
                max={getTodayVietnamDateKey()}
                min="1900-01-01"
                value={birthDate}
                hasError={Boolean(fieldErrors.birthDate)}
                aria-invalid={Boolean(fieldErrors.birthDate)}
                aria-describedby={fieldErrors.birthDate ? 'register-birthdate-error' : undefined}
                onChange={(e) => {
                  setBirthDate(e.target.value);
                  clearFieldError('birthDate');
                }}
              />
            </FormField>

            <Button type="submit" fullWidth size="lg">
              Tiếp tục
              <ArrowRight size={18} aria-hidden="true" />
            </Button>
          </form>
        ) : (
          <form onSubmit={onSubmit} noValidate className="stack-md" aria-label="Thông tin đăng nhập">
            <div className="register-summary">
              <div>
                <strong>{displayName.trim()}</strong>
                <span>
                  {GENDER_OPTIONS.find((g) => g.value === gender)?.label}
                  {birthDate ? ` · Sinh ${birthDate.split('-').reverse().join('/')}` : ''}
                </span>
              </div>
              <button type="button" className="link-btn" onClick={() => setStep('personal')}>
                Sửa
              </button>
            </div>

            <FormField
              label="Số điện thoại"
              htmlFor="register-phone"
              errorId="register-phone-error"
              required
              hint="Dùng để đăng nhập, ví dụ 0901234567"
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
                  clearFieldError('phone');
                }}
                autoComplete="tel"
              />
            </FormField>

            <FormField
              label="Email"
              htmlFor="register-email"
              errorId="register-email-error"
              required={emailRequired}
              hint="Dùng để nhận mã xác minh đăng ký, khôi phục mật khẩu và có thể dùng để đăng nhập"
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
                  clearFieldError('email');
                }}
                autoComplete="email"
              />
            </FormField>

            <div className="grid-2">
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
                    clearFieldError('password');
                  }}
                  autoComplete="new-password"
                />
              </FormField>
              <FormField
                label="Nhập lại mật khẩu"
                htmlFor="register-confirm"
                errorId="register-confirm-error"
                required
                error={fieldErrors.confirmPassword}
              >
                <PasswordInput
                  ref={confirmRef}
                  id="register-confirm"
                  placeholder="Nhập lại mật khẩu"
                  value={confirmPassword}
                  hasError={Boolean(fieldErrors.confirmPassword)}
                  aria-invalid={Boolean(fieldErrors.confirmPassword)}
                  aria-describedby={
                    fieldErrors.confirmPassword ? 'register-confirm-error' : undefined
                  }
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    clearFieldError('confirmPassword');
                  }}
                  autoComplete="new-password"
                />
              </FormField>
            </div>

            {error && (
              <div role="alert" className="alert alert-error">
                {error}
              </div>
            )}

            <div className="register-actions">
              <Button type="button" variant="secondary" size="lg" onClick={() => setStep('personal')}>
                <ArrowLeft size={18} aria-hidden="true" />
                Quay lại
              </Button>
              <Button type="submit" isLoading={submitting} size="lg">
                <UserPlus size={18} aria-hidden="true" />
                Tiếp tục xác minh
              </Button>
            </div>
          </form>
        )}

        <p className="muted-text" style={{ textAlign: 'center' }}>
          Đã có tài khoản? <Link to="/login">Quay lại đăng nhập</Link>
        </p>
      </main>
    </div>
  );
}
