import { KeyRound, Mail, ShieldCheck } from 'lucide-react';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthBrandHeader, PasswordInput } from '../components/auth/AuthFormBits';
import { Button, FormField, Input } from '../components/ui';
import { ApiError } from '../lib/api';
import { authApi } from '../lib/auth-api';
import { normalizePhone, validateIdentifier, validatePassword } from '../lib/authValidation';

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
    const confirmErr = confirmPassword !== newPassword ? 'Xác nhận mật khẩu chưa khớp.' : undefined;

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
      setSuccessMsg(res.message);
      setStep('done');
    } catch (err) {
      setError(formatForgotError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-wrapper">
      <main className="auth-card">
        <AuthBrandHeader
          title="Khôi phục mật khẩu"
          subtitle="Nhận liên kết qua email hoặc dùng mã từ ứng dụng xác thực"
        />
        <div className="auth-privacy-banner">
          <ShieldCheck size={16} aria-hidden="true" />
          <span>
            Đặt lại mật khẩu sẽ đăng xuất tài khoản khỏi mọi thiết bị.
          </span>
        </div>

        {step === 'verify' && (
          <form
            onSubmit={method === 'email' ? onRequestEmail : onVerifyTotp}
            noValidate
            className="stack-md"
          >
            <div className="segmented" role="radiogroup" aria-label="Cách khôi phục">
              {METHOD_OPTIONS.map((opt) => (
                <label key={opt.value} className="segmented-option">
                  <input
                    type="radio"
                    name="recovery-method"
                    value={opt.value}
                    checked={method === opt.value}
                    onChange={() => {
                      setMethod(opt.value);
                      setError('');
                      setVerifyErrors({});
                    }}
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>

            <FormField
              label="Số điện thoại hoặc Email"
              htmlFor="forgot-identifier"
              errorId="forgot-identifier-error"
              required
              error={verifyErrors.identifier}
            >
              <Input
                ref={identifierRef}
                id="forgot-identifier"
                placeholder="Ví dụ: 0901000001"
                value={identifier}
                hasError={Boolean(verifyErrors.identifier)}
                aria-invalid={Boolean(verifyErrors.identifier)}
                aria-describedby={verifyErrors.identifier ? 'forgot-identifier-error' : undefined}
                onChange={(e) => {
                  setIdentifier(e.target.value);
                  if (verifyErrors.identifier) {
                    setVerifyErrors((prev) => ({ ...prev, identifier: undefined }));
                  }
                }}
                autoComplete="username"
              />
            </FormField>

            {method === 'totp' && (
              <FormField
                label="Mã xác thực 6 chữ số"
                htmlFor="forgot-totp-code"
                errorId="forgot-totp-code-error"
                required
                error={verifyErrors.code}
              >
                <Input
                  ref={codeRef}
                  id="forgot-totp-code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="123456"
                  value={code}
                  hasError={Boolean(verifyErrors.code)}
                  aria-invalid={Boolean(verifyErrors.code)}
                  aria-describedby={verifyErrors.code ? 'forgot-totp-code-error' : undefined}
                  onChange={(e) => {
                    setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                    if (verifyErrors.code) {
                      setVerifyErrors((prev) => ({ ...prev, code: undefined }));
                    }
                  }}
                />
              </FormField>
            )}

            {error && (
              <div role="alert" className="alert alert-error">
                {error}
              </div>
            )}

            <Button type="submit" isLoading={submitting} fullWidth size="lg">
              {method === 'email' ? (
                <>
                  <Mail size={18} aria-hidden="true" />
                  Gửi liên kết đặt lại
                </>
              ) : (
                'Tiếp tục xác thực'
              )}
            </Button>
          </form>
        )}

        {step === 'sent' && (
          <div className="stack-md">
            <div role="status" className="alert alert-success">
              {successMsg}
            </div>
            <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
              Không thấy email? Hãy kiểm tra thư rác. Tài khoản không khai báo email thì cần dùng
              Google Authenticator.
            </p>
            <Button type="button" variant="secondary" fullWidth onClick={() => setStep('verify')}>
              Thử lại hoặc chọn cách khác
            </Button>
          </div>
        )}

        {step === 'reset' && (
          <form onSubmit={onResetPassword} noValidate className="stack-md">
            <div className="alert alert-info">
              {linkToken && resetToken === linkToken ? (
                'Vui lòng đặt mật khẩu mới. Liên kết chỉ dùng được một lần.'
              ) : (
                <>
                  Xác thực thành công. Vui lòng đặt mật khẩu mới trong vòng{' '}
                  <strong>{expiresInMinutes} phút</strong>.
                </>
              )}
            </div>

            <FormField
              label="Mật khẩu mới"
              htmlFor="reset-new-password"
              errorId="reset-new-password-error"
              required
              hint="Tối thiểu 8 ký tự"
              error={resetErrors.newPassword}
            >
              <PasswordInput
                ref={newPwRef}
                id="reset-new-password"
                placeholder="Nhập mật khẩu mới"
                value={newPassword}
                hasError={Boolean(resetErrors.newPassword)}
                aria-invalid={Boolean(resetErrors.newPassword)}
                aria-describedby={resetErrors.newPassword ? 'reset-new-password-error' : undefined}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  if (resetErrors.newPassword) {
                    setResetErrors((prev) => ({ ...prev, newPassword: undefined }));
                  }
                }}
                autoComplete="new-password"
              />
            </FormField>

            <FormField
              label="Xác nhận mật khẩu mới"
              htmlFor="reset-confirm-password"
              errorId="reset-confirm-password-error"
              required
              error={resetErrors.confirmPassword}
            >
              <PasswordInput
                ref={confirmPwRef}
                id="reset-confirm-password"
                placeholder="Nhập lại mật khẩu mới"
                value={confirmPassword}
                hasError={Boolean(resetErrors.confirmPassword)}
                aria-invalid={Boolean(resetErrors.confirmPassword)}
                aria-describedby={
                  resetErrors.confirmPassword ? 'reset-confirm-password-error' : undefined
                }
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (resetErrors.confirmPassword) {
                    setResetErrors((prev) => ({ ...prev, confirmPassword: undefined }));
                  }
                }}
                autoComplete="new-password"
              />
            </FormField>

            {error && (
              <div role="alert" className="alert alert-error stack-sm">
                <span>{error}</span>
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
                      setResetErrors({});
                      setStep('verify');
                    }}
                  >
                    {method === 'email' ? 'Nhận liên kết mới' : 'Nhập lại mã xác thực'}
                  </Button>
                </div>
              </div>
            )}

            <Button type="submit" isLoading={submitting} fullWidth size="lg">
              <KeyRound size={18} aria-hidden="true" />
              Đặt lại mật khẩu
            </Button>
          </form>
        )}

        {step === 'done' && (
          <div className="stack-md">
            <div role="status" className="alert alert-success">
              {successMsg}
            </div>
            <Link
              to="/login"
              state={{ identifier: normalizedIdentifier }}
              style={{ textAlign: 'center', fontWeight: 600 }}
            >
              Đăng nhập với mật khẩu mới
            </Link>
          </div>
        )}

        {step !== 'done' && (
          <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
            <Link to="/login">Quay lại đăng nhập</Link>
          </p>
        )}
      </main>
    </div>
  );
}
