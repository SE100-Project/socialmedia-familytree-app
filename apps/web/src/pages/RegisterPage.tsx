import { Check, CircleAlert, Copy } from 'lucide-react';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { OtpCodeInput, PasswordInput } from '../components/auth/AuthFormBits';
import { AuthLayout } from '../components/auth/AuthLayout';
import { GooglePhoneForm } from '../components/auth/GooglePhoneForm';
import { GoogleSignInButton } from '../components/auth/GoogleSignInButton';
import { useGoogleSignIn } from '../components/auth/use-google-sign-in';
import { Button, FormField, Input } from '../components/ui';
import { useOptionalToast } from '../components/ui/Toast';
import { ApiError, api, setToken } from '../lib/api';
import { authApi, type PersonalGender, type RegisterOtpRequestResponse } from '../lib/auth-api';
import {
  formatAuthError,
  normalizePhone,
  validateDisplayName,
  validateEmailOptional,
  validatePassword,
  validatePhone,
} from '../lib/authValidation';
import { getTodayVietnamDateKey } from '../lib/date';
import { useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';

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

function formatCountdown(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function RegisterPage() {
  const t = useT();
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
  const [confirmTouched, setConfirmTouched] = useState(false);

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
  const genderRef = useRef<HTMLSelectElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const otpRef = useRef<HTMLInputElement>(null);
  const copyTimerRef = useRef<number | null>(null);

  const google = useGoogleSignIn({
    onStart: () => setError(''),
    context: 'register',
  });

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    },
    [],
  );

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
    google.clearGoogleError();
    const errors: RegisterFieldErrors = {
      displayName: validateDisplayName(displayName) ?? undefined,
      gender: gender ? undefined : 'Vui lòng chọn giới tính',
      birthDate: validateBirthDate(birthDate),
    };
    setFieldErrors(errors);
    if (errors.displayName) return nameRef.current?.focus();
    if (errors.birthDate) return birthRef.current?.focus();
    if (errors.gender) return genderRef.current?.focus();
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
          ? 'Hai mật khẩu chưa giống nhau.'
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
      if (
        err instanceof ApiError &&
        err.status === 400 &&
        !email.trim() &&
        /email/i.test(err.message)
      ) {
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
          t('Chào mừng {name}! Mã tài khoản: {code}', {
            name: res.displayName ?? trimmedName,
            code: res.accountCode,
          }),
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
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedCode(false);
      }, 2000);
    } catch {
      /* trình duyệt chặn clipboard */
    }
  }

  const heroTitle = t('Tìm chỗ của bạn trên vòng đời');
  const heroText = t(
    'Tạo tài khoản trước, sau đó nhập mã gia phả hoặc chờ người thân mời vào.',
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

  const stepLabels = [t('Thông tin'), t('Đăng nhập'), t('Xác minh')];
  const stepAriaLabel = t('Các bước đăng ký');

  if (successInfo) {
    return (
      <AuthLayout
        heroTitle={heroTitle}
        heroText={heroText}
        level={5}
        title={t('Đã tạo tài khoản')}
        lead={t('Gửi mã này cho Trưởng chi nếu họ muốn mời bạn trực tiếp.')}
      >
        <div role="status" className="gx-success-block">
          <div className="gx-success-icon" aria-hidden="true">
            <Check size={32} strokeWidth={2.5} />
          </div>

          <div className="gx-code-box">
            <code className="gx-code-value">{successInfo.accountCode}</code>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => void onCopyCode()}
            >
              {copiedCode ? (
                <Check size={15} aria-hidden="true" />
              ) : (
                <Copy size={15} aria-hidden="true" />
              )}
              {copiedCode ? t('Đã sao chép') : t('Sao chép')}
            </Button>
          </div>

          <Link
            to="/login"
            state={{ identifier: successInfo.phone }}
            className="ui-btn ui-btn--primary ui-btn--lg ui-btn--full"
          >
            {t('Đăng nhập')}
          </Link>
        </div>
      </AuthLayout>
    );
  }

  if (otpChallenge) {
    const minutes = Math.max(1, Math.round(otpChallenge.expiresInSeconds / 60));
    const isEmailChannel = otpChallenge.channel === 'EMAIL';

    return (
      <AuthLayout
        heroTitle={heroTitle}
        heroText={heroText}
        level={4}
        title={t('Nhập mã 6 số')}
        lead={t('Mã đã gửi tới {target}, dùng được trong {minutes} phút.', {
          target: otpChallenge.maskedTarget,
          minutes,
        })}
        steps={{ labels: stepLabels, current: 2, ariaLabel: stepAriaLabel }}
      >
        <form onSubmit={onVerifyOtp} noValidate className="gx-stack">
          {otpChallenge.devOtp && (
            <div role="note" className="gx-dev-otp">
              <span>{t('Mã dùng thử')}</span>
              <code className="gx-dev-otp-code">{otpChallenge.devOtp}</code>
            </div>
          )}

          <div className="ui-field">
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
                if (error) setError('');
              }}
            />
            {otpError && (
              <small id="register-otp-code-error" role="alert" className="ui-field-error">
                <CircleAlert size={14} aria-hidden="true" className="ui-field-error-icon" />
                <span>{t(otpError)}</span>
              </small>
            )}
          </div>

          <div className="gx-resend-row">
            <span>{t('Chưa nhận được mã?')}</span>
            {resendSeconds > 0 ? (
              <span className="gx-resend-countdown">
                {t('Gửi lại sau {time}', { time: formatCountdown(resendSeconds) })}
              </span>
            ) : (
              <button
                type="button"
                className="gx-resend-btn"
                disabled={submitting}
                onClick={() => void onResendOtp()}
              >
                {t('Gửi lại mã')}
              </button>
            )}
          </div>

          {error && (
            <div role="alert" className="gx-inline-error">
              <CircleAlert size={16} aria-hidden="true" />
              <span>{translateServerMessage(t, error)}</span>
            </div>
          )}

          <Button type="submit" isLoading={submitting} fullWidth size="lg">
            {t('Xác minh')}
          </Button>

          <div className="gx-text-btn-wrap">
            <button
              type="button"
              className="gx-text-btn"
              disabled={submitting}
              onClick={() => {
                const targetChannel = otpChallenge.channel;
                setOtpChallenge(null);
                setOtpCode('');
                setOtpError(undefined);
                setError('');
                window.setTimeout(() => {
                  if (targetChannel === 'EMAIL') emailRef.current?.focus();
                  else phoneRef.current?.focus();
                }, 0);
              }}
            >
              {isEmailChannel ? t('Đổi email') : t('Đổi số điện thoại')}
            </button>
          </div>
        </form>
      </AuthLayout>
    );
  }

  if (step === 'personal') {
    const gErr = google.googleError;

    return (
      <AuthLayout
        heroTitle={heroTitle}
        heroText={heroText}
        level={2}
        title={t('Thông tin của bạn')}
        steps={{ labels: stepLabels, current: 0, ariaLabel: stepAriaLabel }}
      >
        <form onSubmit={onNext} noValidate className="gx-stack" aria-label={t('Thông tin của bạn')}>
          {gErr?.kind === 'locked' && (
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

          {gErr?.kind === 'rateLimit' && (
            <div role="alert" className="gx-danger-box">
              <CircleAlert size={22} aria-hidden="true" className="gx-danger-box-icon" />
              <div className="gx-danger-box-copy">
                <p className="gx-danger-box-title">{t('Tạm dừng đăng nhập')}</p>
                <p className="gx-danger-box-text">{translateServerMessage(t, gErr.message)}</p>
              </div>
            </div>
          )}

          <FormField
            label={t('Họ và tên')}
            htmlFor="register-display-name"
            errorId="register-display-name-error"
            required
            error={fieldErrors.displayName ? t(fieldErrors.displayName) : undefined}
          >
            <Input
              ref={nameRef}
              id="register-display-name"
              placeholder={t('Ví dụ: Nguyễn Thảo Vy')}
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

          <div className="gx-two-col">
            <FormField
              label={t('Ngày sinh (không bắt buộc)')}
              htmlFor="register-birthdate"
              errorId="register-birthdate-error"
              error={fieldErrors.birthDate ? t(fieldErrors.birthDate) : undefined}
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

            <FormField
              label={t('Giới tính')}
              htmlFor="register-gender"
              errorId="register-gender-error"
              required
              error={fieldErrors.gender ? t(fieldErrors.gender) : undefined}
            >
              <select
                ref={genderRef}
                id="register-gender"
                className={`select-input${fieldErrors.gender ? ' has-error' : ''}`}
                value={gender}
                aria-invalid={Boolean(fieldErrors.gender)}
                aria-describedby={fieldErrors.gender ? 'register-gender-error' : undefined}
                onChange={(e) => {
                  setGender(e.target.value as PersonalGender | '');
                  clearFieldError('gender');
                }}
              >
                <option value="">{t('Chọn giới tính')}</option>
                {GENDER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {t(opt.label)}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          {(gErr?.kind === 'general' || gErr?.kind === 'credentials') && (
            <div role="alert" className="gx-inline-error">
              <CircleAlert size={16} aria-hidden="true" />
              <span>{translateServerMessage(t, gErr.message)}</span>
            </div>
          )}

          <Button type="submit" fullWidth size="lg">
            {t('Tiếp tục')}
          </Button>
        </form>

        <GoogleSignInButton
          disabled={submitting || google.googleSubmitting}
          onCredential={(idToken) => void google.submitGoogleLogin(idToken)}
        />

        <p className="gx-switch-line">
          {t('Đã có tài khoản?')} <Link to="/login">{t('Đăng nhập')}</Link>
        </p>
      </AuthLayout>
    );
  }

  const passwordValid = password.trim().length > 0 && password.length >= 8 && password.length <= 128;
  const liveConfirmMismatch =
    confirmTouched && confirmPassword.length > 0 && confirmPassword !== password
      ? 'Hai mật khẩu chưa giống nhau.'
      : undefined;
  const displayedConfirmError = fieldErrors.confirmPassword ?? liveConfirmMismatch;

  return (
    <AuthLayout
      heroTitle={heroTitle}
      heroText={heroText}
      level={3}
      title={t('Thông tin đăng nhập')}
      steps={{ labels: stepLabels, current: 1, ariaLabel: stepAriaLabel }}
    >
      <form onSubmit={onSubmit} noValidate className="gx-stack" aria-label={t('Thông tin đăng nhập')}>
        <FormField
          label={t('Số điện thoại')}
          htmlFor="register-phone"
          errorId="register-phone-error"
          required
          error={fieldErrors.phone ? translateServerMessage(t, fieldErrors.phone) : undefined}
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
              if (error) setError('');
            }}
            autoComplete="tel"
          />
        </FormField>

        <FormField
          label={emailRequired ? t('Email') : t('Email (không bắt buộc)')}
          htmlFor="register-email"
          errorId="register-email-error"
          required={emailRequired}
          help={{
            label: t('Email dùng để làm gì'),
            text: t(
              'Nhận mã xác minh, lấy lại mật khẩu và được nhắc ngày giỗ trước 7 ngày và 1 ngày.',
            ),
          }}
          error={fieldErrors.email ? translateServerMessage(t, fieldErrors.email) : undefined}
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
              if (error) setError('');
            }}
            autoComplete="email"
          />
        </FormField>

        <FormField
          label={t('Mật khẩu')}
          htmlFor="register-password"
          errorId="register-password-error"
          required
          hint={t('Ít nhất 8 ký tự')}
          success={passwordValid ? t('Đủ 8 ký tự') : undefined}
          error={fieldErrors.password ? t(fieldErrors.password) : undefined}
        >
          <PasswordInput
            ref={passwordRef}
            id="register-password"
            placeholder={t('Nhập mật khẩu')}
            value={password}
            hasError={Boolean(fieldErrors.password)}
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={fieldErrors.password ? 'register-password-error' : undefined}
            onChange={(e) => {
              setPassword(e.target.value);
              clearFieldError('password');
              if (error) setError('');
            }}
            autoComplete="new-password"
          />
        </FormField>

        <FormField
          label={t('Nhập lại mật khẩu')}
          htmlFor="register-confirm"
          errorId="register-confirm-error"
          required
          error={displayedConfirmError ? t(displayedConfirmError) : undefined}
        >
          <PasswordInput
            ref={confirmRef}
            id="register-confirm"
            placeholder={t('Nhập lại mật khẩu')}
            value={confirmPassword}
            hasError={Boolean(displayedConfirmError)}
            aria-invalid={Boolean(displayedConfirmError)}
            aria-describedby={displayedConfirmError ? 'register-confirm-error' : undefined}
            onBlur={() => setConfirmTouched(true)}
            onChange={(e) => {
              setConfirmPassword(e.target.value);
              clearFieldError('confirmPassword');
              if (error) setError('');
            }}
            autoComplete="new-password"
          />
        </FormField>

        {error && (
          <div role="alert" className="gx-inline-error">
            <CircleAlert size={16} aria-hidden="true" />
            <span>{translateServerMessage(t, error)}</span>
          </div>
        )}

        <div className="gx-actions-row">
          <Button
            type="button"
            variant="secondary"
            size="lg"
            onClick={() => setStep('personal')}
          >
            {t('Quay lại')}
          </Button>
          <Button type="submit" isLoading={submitting} size="lg" className="gx-actions-grow">
            {t('Gửi mã xác minh')}
          </Button>
        </div>
      </form>

      <p className="gx-switch-line">
        {t('Đã có tài khoản?')} <Link to="/login">{t('Đăng nhập')}</Link>
      </p>
    </AuthLayout>
  );
}
