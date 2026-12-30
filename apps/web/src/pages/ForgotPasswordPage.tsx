import { Check, CircleAlert } from 'lucide-react';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { OtpCodeInput, PasswordInput } from '../components/auth/AuthFormBits';
import { AuthLayout } from '../components/auth/AuthLayout';
import { Button, FormField, Input } from '../components/ui';
import { ApiError } from '../lib/api';
import { authApi } from '../lib/auth-api';
import { normalizePhone, validateIdentifier, validatePassword } from '../lib/authValidation';
import { useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';

function formatForgotError(err: unknown): string {
  if (err instanceof TypeError || (err instanceof Error && err.message === 'Failed to fetch')) {
    return 'Không thể kết nối đến máy chủ. Vui lòng kiểm tra lại mạng.';
  }
  if (err instanceof ApiError) {
    if (err.status >= 500 && err.status !== 503) return 'Hệ thống đang bận. Vui lòng thử lại sau.';
    return err.message;
  }
  return err instanceof Error && err.message ? err.message : 'Đã có lỗi xảy ra. Vui lòng thử lại.';
}

type VerifyFieldErrors = {
  identifier?: string;
  code?: string;
};

type ResetFieldErrors = {
  newPassword?: string;
  confirmPassword?: string;
};

type RecoveryMethod = 'email' | 'totp';

const METHOD_OPTIONS: Array<{ value: RecoveryMethod; label: string }> = [
  { value: 'email', label: 'Liên kết qua email' },
  { value: 'totp', label: 'Google Authenticator' },
];

function readTokenFromHash(hash: string): string {
  return new URLSearchParams(hash.replace(/^#/, '')).get('token') ?? '';
}

export function ForgotPasswordPage() {
  const t = useT();
  const location = useLocation();
  const navigate = useNavigate();

  // Liên kết trong email có dạng /forgot-password#token=...
  const [linkToken, setLinkToken] = useState(() => readTokenFromHash(location.hash));
  const [step, setStep] = useState<'verify' | 'sent' | 'reset' | 'done'>(
    linkToken ? 'reset' : 'verify',
  );
  const [method, setMethod] = useState<RecoveryMethod>('email');
  const [identifier, setIdentifier] = useState('');
  const [code, setCode] = useState('');
  const [resetToken, setResetToken] = useState(linkToken);
  const [expiresInMinutes, setExpiresInMinutes] = useState(15);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [confirmTouched, setConfirmTouched] = useState(false);

  const [verifyErrors, setVerifyErrors] = useState<VerifyFieldErrors>({});
  const [resetErrors, setResetErrors] = useState<ResetFieldErrors>({});
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Đọc token mới (nếu mở link khi đang ở sẵn trang này) rồi bỏ khỏi thanh địa chỉ và lịch sử
  useEffect(() => {
    if (!location.hash) return;
    const hashToken = readTokenFromHash(location.hash);
    if (hashToken) {
      setLinkToken(hashToken);
      setResetToken(hashToken);
      setStep('reset');
      setError('');
      setResetErrors({});
    }
    navigate(location.pathname, { replace: true });
  }, [location.hash, location.pathname, navigate]);

  const identifierRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const newPwRef = useRef<HTMLInputElement>(null);
  const confirmPwRef = useRef<HTMLInputElement>(null);

  const normalizedIdentifier = identifier.includes('@')
    ? identifier.trim()
    : normalizePhone(identifier);

  async function onRequestEmail(e: FormEvent) {
    e.preventDefault();
    setError('');
    const idErr = validateIdentifier(identifier) ?? undefined;
    if (idErr) {
      setVerifyErrors({ identifier: idErr });
      identifierRef.current?.focus();
      return;
    }

    setVerifyErrors({});
    setSubmitting(true);
    try {
      const res = await authApi.forgotPasswordRequestEmail({ identifier: normalizedIdentifier });
      setSuccessMsg(res.message);
      setStep('sent');
    } catch (err) {
      setError(formatForgotError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function onVerifyTotp(e: FormEvent) {
    e.preventDefault();
    setError('');
    const idErr = validateIdentifier(identifier) ?? undefined;
    const codeErr = !/^[0-9]{6}$/.test(code.trim())
      ? 'Mã xác thực phải gồm đúng 6 chữ số.'
      : undefined;

    if (idErr || codeErr) {
      setVerifyErrors({ identifier: idErr, code: codeErr });
      if (idErr) identifierRef.current?.focus();
      else if (codeErr) codeRef.current?.focus();
      return;
    }

    setVerifyErrors({});
    setSubmitting(true);
    try {
      const res = await authApi.forgotPasswordVerifyTotp({
        identifier: normalizedIdentifier,
        code: code.trim(),
      });
      setResetToken(res.resetToken);
      setExpiresInMinutes(res.expiresInMinutes);
      setCode('');
      setConfirmTouched(false);
      setStep('reset');
    } catch (err) {
      setError(formatForgotError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function onResetPassword(e: FormEvent) {
    e.preventDefault();
    setError('');
    const pwErr = validatePassword(newPassword, 8) ?? undefined;
    const confirmErr = confirmPassword !== newPassword ? 'Hai mật khẩu chưa giống nhau.' : undefined;

    if (pwErr || confirmErr) {
      setResetErrors({ newPassword: pwErr, confirmPassword: confirmErr });
      if (pwErr) newPwRef.current?.focus();
      else if (confirmErr) confirmPwRef.current?.focus();
      return;
    }

    setResetErrors({});
    setSubmitting(true);
    try {
      const res = await authApi.resetPassword({ resetToken, newPassword });
      setResetToken('');
      setNewPassword('');
      setConfirmPassword('');
      setConfirmTouched(false);
      setSuccessMsg(res.message);
      setStep('done');
    } catch (err) {
      setError(formatForgotError(err));
    } finally {
      setSubmitting(false);
    }
  }

  const heroTitle = t('Lấy lại quyền vào nhà');
  const heroText = t('Nhận liên kết qua email hoặc dùng mã Google Authenticator.');

  const level: 3 | 4 | 5 = step === 'verify' ? 3 : step === 'sent' ? 4 : 5;
  const title =
    step === 'verify'
      ? t('Quên mật khẩu')
      : step === 'sent'
        ? t('Kiểm tra email của bạn')
        : step === 'reset'
          ? t('Đặt mật khẩu mới')
          : t('Đã đổi mật khẩu');

  const lead =
    step === 'reset'
      ? linkToken && resetToken === linkToken
        ? t('Liên kết chỉ dùng được một lần. Các thiết bị khác sẽ bị đăng xuất.')
        : t('Hãy đổi trong {minutes} phút. Các thiết bị khác sẽ bị đăng xuất.', {
            minutes: expiresInMinutes,
          })
      : undefined;

  const newPwValid =
    newPassword.trim().length > 0 && newPassword.length >= 8 && newPassword.length <= 128;
  const liveConfirmMismatch =
    confirmTouched && confirmPassword.length > 0 && confirmPassword !== newPassword
      ? 'Hai mật khẩu chưa giống nhau.'
      : undefined;
  const displayedConfirmError = resetErrors.confirmPassword ?? liveConfirmMismatch;

  return (
    <AuthLayout heroTitle={heroTitle} heroText={heroText} level={level} title={title} lead={lead}>
      {step === 'verify' && (
        <form
          onSubmit={method === 'email' ? onRequestEmail : onVerifyTotp}
          noValidate
          className="gx-stack"
        >
          <div className="gx-method-grid" role="radiogroup" aria-label={t('Cách khôi phục')}>
            {METHOD_OPTIONS.map((opt) => {
              const selected = method === opt.value;
              return (
                <label
                  key={opt.value}
                  className={`gx-method-option${selected ? ' is-selected' : ''}`}
                >
                  <input
                    type="radio"
                    name="recovery-method"
                    value={opt.value}
                    checked={selected}
                    onChange={() => {
                      setMethod(opt.value);
                      setError('');
                      setVerifyErrors({});
                    }}
                  />
                  <span>{t(opt.label)}</span>
                </label>
              );
            })}
          </div>

          <FormField
            label={t('Số điện thoại hoặc email')}
            htmlFor="forgot-identifier"
            errorId="forgot-identifier-error"
            required
            error={verifyErrors.identifier ? t(verifyErrors.identifier) : undefined}
          >
            <Input
              ref={identifierRef}
              id="forgot-identifier"
              placeholder={t('Ví dụ: 0901000001')}
              value={identifier}
              hasError={Boolean(verifyErrors.identifier)}
              aria-invalid={Boolean(verifyErrors.identifier)}
              aria-describedby={verifyErrors.identifier ? 'forgot-identifier-error' : undefined}
              onChange={(e) => {
                setIdentifier(e.target.value);
                if (verifyErrors.identifier) {
                  setVerifyErrors((prev) => ({ ...prev, identifier: undefined }));
                }
                if (error) setError('');
              }}
              autoComplete="username"
            />
          </FormField>

          {method === 'totp' && (
            <FormField
              label={t('Mã xác thực 6 chữ số')}
              htmlFor="forgot-totp-code"
              errorId="forgot-totp-code-error"
              required
              error={verifyErrors.code ? t(verifyErrors.code) : undefined}
            >
              <OtpCodeInput
                ref={codeRef}
                id="forgot-totp-code"
                value={code}
                hasError={Boolean(verifyErrors.code)}
                describedBy={verifyErrors.code ? 'forgot-totp-code-error' : undefined}
                disabled={submitting}
                onChange={(val) => {
                  setCode(val);
                  if (verifyErrors.code) {
                    setVerifyErrors((prev) => ({ ...prev, code: undefined }));
                  }
                  if (error) setError('');
                }}
              />
            </FormField>
          )}

          {error && (
            <div role="alert" className="gx-inline-error">
              <CircleAlert size={16} aria-hidden="true" />
              <span>{translateServerMessage(t, error)}</span>
            </div>
          )}

          <Button type="submit" isLoading={submitting} fullWidth size="lg">
            {method === 'email' ? t('Gửi liên kết đặt lại') : t('Tiếp tục')}
          </Button>
        </form>
      )}

      {step === 'sent' && (
        <div className="gx-stack">
          <div role="status" className="alert alert-success">
            {translateServerMessage(t, successMsg)}
          </div>
          <p className="gx-status-note">
            {t(
              'Không thấy email? Xem trong thư rác, hoặc dùng Google Authenticator nếu tài khoản không có email.',
            )}
          </p>
          <Button
            type="button"
            variant="secondary"
            fullWidth
            size="lg"
            onClick={() => setStep('verify')}
          >
            {t('Chọn cách khác')}
          </Button>
        </div>
      )}

      {step === 'reset' && (
        <form onSubmit={onResetPassword} noValidate className="gx-stack">
          <FormField
            label={t('Mật khẩu mới')}
            htmlFor="reset-new-password"
            errorId="reset-new-password-error"
            required
            hint={t('Ít nhất 8 ký tự')}
            success={newPwValid ? t('Đủ 8 ký tự') : undefined}
            error={resetErrors.newPassword ? t(resetErrors.newPassword) : undefined}
          >
            <PasswordInput
              ref={newPwRef}
              id="reset-new-password"
              placeholder={t('Nhập mật khẩu mới')}
              value={newPassword}
              hasError={Boolean(resetErrors.newPassword)}
              aria-invalid={Boolean(resetErrors.newPassword)}
              aria-describedby={resetErrors.newPassword ? 'reset-new-password-error' : undefined}
              onChange={(e) => {
                setNewPassword(e.target.value);
                if (resetErrors.newPassword) {
                  setResetErrors((prev) => ({ ...prev, newPassword: undefined }));
                }
                if (error) setError('');
              }}
              autoComplete="new-password"
            />
          </FormField>

          <FormField
            label={t('Nhập lại mật khẩu mới')}
            htmlFor="reset-confirm-password"
            errorId="reset-confirm-password-error"
            required
            error={displayedConfirmError ? t(displayedConfirmError) : undefined}
          >
            <PasswordInput
              ref={confirmPwRef}
              id="reset-confirm-password"
              placeholder={t('Nhập lại mật khẩu mới')}
              value={confirmPassword}
              hasError={Boolean(displayedConfirmError)}
              aria-invalid={Boolean(displayedConfirmError)}
              aria-describedby={displayedConfirmError ? 'reset-confirm-password-error' : undefined}
              onBlur={() => setConfirmTouched(true)}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                if (resetErrors.confirmPassword) {
                  setResetErrors((prev) => ({ ...prev, confirmPassword: undefined }));
                }
                if (error) setError('');
              }}
              autoComplete="new-password"
            />
          </FormField>

          {error && (
            <div role="alert" className="alert alert-error gx-stack">
              <span>{translateServerMessage(t, error)}</span>
              <div>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setResetToken('');
                    setError('');
                    setNewPassword('');
                    setConfirmPassword('');
                    setConfirmTouched(false);
                    setResetErrors({});
                    setStep('verify');
                  }}
                >
                  {method === 'email' ? t('Nhận liên kết mới') : t('Nhập lại mã xác thực')}
                </Button>
              </div>
            </div>
          )}

          <Button type="submit" isLoading={submitting} fullWidth size="lg">
            {t('Đổi mật khẩu')}
          </Button>
        </form>
      )}

      {step === 'done' && (
        <div role="status" className="gx-success-block">
          <div className="gx-success-icon" aria-hidden="true">
            <Check size={32} strokeWidth={2.5} />
          </div>
          {successMsg && <p className="gx-status-note">{translateServerMessage(t, successMsg)}</p>}
          <Link
            to="/login"
            state={{ identifier: normalizedIdentifier }}
            className="ui-btn ui-btn--primary ui-btn--lg ui-btn--full"
          >
            {t('Đăng nhập')}
          </Link>
        </div>
      )}

      {step !== 'done' && (
        <p className="gx-back-link-wrap">
          <Link to="/login">{t('Quay lại đăng nhập')}</Link>
        </p>
      )}
    </AuthLayout>
  );
}
