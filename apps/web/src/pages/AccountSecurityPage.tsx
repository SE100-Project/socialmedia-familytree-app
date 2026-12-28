import { Check, Copy, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { FormEvent, useRef, useState } from 'react';
import { AccountAvatarCard } from '../components/auth/AccountAvatarCard';
import { PasswordInput } from '../components/auth/AuthFormBits';
import { PersonalInfoCard } from '../components/auth/PersonalInfoCard';
import { MyProfilePrivacyCard } from '../components/genealogy/MyProfilePrivacyCard';
import { Button, FormField, Input, Modal, useToast } from '../components/ui';
import { ApiError, replaceToken } from '../lib/api';
import { QRCodeSVG } from 'qrcode.react';
import { authApi, type TotpSetupResponse } from '../lib/auth-api';
import { validatePassword } from '../lib/authValidation';
import { formatRoleLabel, useMe } from '../lib/me';

function formatSecurityError(err: unknown): string {
  if (err instanceof TypeError || (err instanceof Error && err.message === 'Failed to fetch')) {
    return 'Không thể kết nối đến máy chủ. Vui lòng kiểm tra lại mạng.';
  }
  if (err instanceof ApiError) {
    if (err.status === 401) {
      return err.message || 'Phiên đăng nhập hết hạn hoặc tài khoản đã bị khóa.';
    }
    if (err.status >= 500) return 'Hệ thống đang bận. Vui lòng thử lại sau.';
    return err.message;
  }
  return err instanceof Error && err.message ? err.message : 'Đã có lỗi xảy ra. Vui lòng thử lại.';
}

type PasswordFieldErrors = {
  oldPassword?: string;
  newPassword?: string;
  confirmPassword?: string;
};

export function AccountSecurityPage() {
  const { user } = useMe();
  const toast = useToast();

  // Change password state
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwFieldErrors, setPwFieldErrors] = useState<PasswordFieldErrors>({});
  const [pwError, setPwError] = useState('');
  const [pwSuccess, setPwSuccess] = useState('');
  const [pwSubmitting, setPwSubmitting] = useState(false);

  const oldPwRef = useRef<HTMLInputElement>(null);
  const newPwRef = useRef<HTMLInputElement>(null);
  const confirmPwRef = useRef<HTMLInputElement>(null);

  // TOTP state
  const [totpSetup, setTotpSetup] = useState<TotpSetupResponse | null>(null);
  const [showSecret, setShowSecret] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [totpCodeError, setTotpCodeError] = useState<string | undefined>();
  const [totpError, setTotpError] = useState('');
  const [totpVerifiedMsg, setTotpVerifiedMsg] = useState('');
  const [totpLoading, setTotpLoading] = useState(false);
  const [totpVerifying, setTotpVerifying] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const totpCodeRef = useRef<HTMLInputElement>(null);

  async function copyAccountCode() {
    if (!user?.accountCode) return;
    try {
      await navigator.clipboard.writeText(user.accountCode);
      setCopiedCode(true);
      toast.show('success', 'Đã sao chép mã tài khoản.');
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      toast.show('info', `Mã tài khoản: ${user.accountCode}`);
    }
  }

  async function onChangePassword(e: FormEvent) {
    e.preventDefault();
    setPwError('');
    setPwSuccess('');

    const oldErr = validatePassword(oldPassword, 1) ?? undefined;
    let newErr = validatePassword(newPassword, 8) ?? undefined;
    if (!newErr && newPassword === oldPassword) {
      newErr = 'Mật khẩu mới phải khác mật khẩu hiện tại.';
    }
    const confirmErr = confirmPassword !== newPassword ? 'Xác nhận mật khẩu chưa khớp.' : undefined;

    if (oldErr || newErr || confirmErr) {
      setPwFieldErrors({ oldPassword: oldErr, newPassword: newErr, confirmPassword: confirmErr });
      if (oldErr) oldPwRef.current?.focus();
      else if (newErr) newPwRef.current?.focus();
      else if (confirmErr) confirmPwRef.current?.focus();
      return;
    }

    setPwFieldErrors({});
    setPwSubmitting(true);
    try {
      const res = await authApi.changePassword({ oldPassword, newPassword });
      replaceToken(res.accessToken);
      setPwSuccess(res.message);
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.show('success', res.message);
    } catch (err) {
      const msg = formatSecurityError(err);
      setPwError(msg);
      if (err instanceof ApiError && err.status === 401) {
        toast.show('error', msg);
      }
    } finally {
      setPwSubmitting(false);
    }
  }

  const [confirmSetup, setConfirmSetup] = useState(false);
  const [setupPassword, setSetupPassword] = useState('');
  const [setupPasswordError, setSetupPasswordError] = useState<string | undefined>();
  const setupPasswordRef = useRef<HTMLInputElement>(null);
  function resetConfirmSetup() {
    setConfirmSetup(false);
    setSetupPassword('');
    setSetupPasswordError(undefined);
  }
  function closeConfirmSetup() {
    if (totpLoading) return;
    resetConfirmSetup();
  }
  function clearSetup() {
    setTotpSetup(null);
    setTotpCodeError(undefined);
    setTotpCode('');
    setShowSecret(false);
    setTotpError('');
  }
  async function copyKey() {
    if (!totpSetup || !showSecret) return;
    try {
      await navigator.clipboard.writeText(totpSetup.secret);
      toast.show('success', 'Đã sao chép khóa thiết lập.');
    } catch {
      toast.show('error', 'Hãy chọn khóa và sao chép thủ công.');
    }
  }
  async function onSetupTotp(e: FormEvent) {
    e.preventDefault();
    if (totpLoading) return;
    if (!setupPassword) {
      setSetupPasswordError('Vui lòng nhập mật khẩu hiện tại.');
      setupPasswordRef.current?.focus();
      return;
    }
    setSetupPasswordError(undefined);
    setTotpLoading(true);
    try {
      const res = await authApi.setupTotp({ currentPassword: setupPassword });
      resetConfirmSetup();
      clearSetup();
      setTotpVerifiedMsg('');
      setTotpSetup(res);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        resetConfirmSetup();
        toast.show('error', formatSecurityError(err));
      } else {
        // Giữ hộp thoại để nhập lại; khóa đang dùng (nếu có) vẫn còn hiệu lực
        setSetupPasswordError(formatSecurityError(err));
        setupPasswordRef.current?.focus();
      }
    } finally {
      setTotpLoading(false);
    }
  }

  async function onVerifyTotp(e: FormEvent) {
    e.preventDefault();
    setTotpError('');
    setTotpVerifiedMsg('');
    const trimmed = totpCode.trim();
    if (!/^[0-9]{6}$/.test(trimmed)) {
      setTotpCodeError('Mã xác thực phải gồm đúng 6 chữ số.');
      totpCodeRef.current?.focus();
      return;
    }

    setTotpCodeError(undefined);
    setTotpVerifying(true);
    try {
      const res = await authApi.verifyTotpSetup(trimmed);
      setTotpVerifiedMsg(res.message);
      clearSetup();
      toast.show('success', res.message);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401)
        toast.show('error', formatSecurityError(err));
      else setTotpError(formatSecurityError(err));
    } finally {
      setTotpVerifying(false);
    }
  }

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1 className="page-title">Tài khoản &amp; Bảo mật</h1>
          <p className="page-subtitle">
            Thông tin cá nhân, mật khẩu đăng nhập và ứng dụng xác thực 6 chữ số để chủ động khôi
            phục tài khoản khi quên mật khẩu.
          </p>
        </div>
        <span className="badge badge-brand">{formatRoleLabel(user)}</span>
      </div>

      <section className="grid-stats grid-stats--3" aria-label="Thông tin tổng quan tài khoản">
        <div className="stat-card">
          <span className="stat-label">Mã tài khoản</span>
          <div className="row-wrap" style={{ justifyContent: 'space-between', marginTop: 4 }}>
            <strong style={{ fontSize: '1.15rem', color: 'var(--brand-primary)' }}>
              {user?.accountCode ?? '—'}
            </strong>
            {user?.accountCode && (
              <Button size="sm" variant="ghost" onClick={() => void copyAccountCode()}>
                {copiedCode ? (
                  <>
                    <Check size={14} aria-hidden="true" />
                    Đã chép
                  </>
                ) : (
                  <>
                    <Copy size={14} aria-hidden="true" />
                    Sao chép
                  </>
                )}
              </Button>
            )}
          </div>
          <span className="stat-hint">Dùng để xác nhận danh tính trong dòng họ</span>
        </div>

        <div className="stat-card">
          <span className="stat-label">Thông tin liên hệ</span>
          <strong style={{ fontSize: '1.02rem', marginTop: 4, overflowWrap: 'anywhere' }}>
            {user?.phone ?? user?.email ?? '—'}
          </strong>
          <span className="stat-hint">
            {user?.phone && user?.email ? user.email : 'Dùng để đăng nhập vào hệ thống'}
          </span>
        </div>

        <div className="stat-card">
          <span className="stat-label">Trạng thái tài khoản</span>
          <div style={{ marginTop: 6 }}>
            <span className={user?.status === 'ACTIVE' ? 'badge badge-success' : 'badge'}>
              {user?.status === 'ACTIVE'
                ? 'Đang hoạt động'
                : user?.status === 'LOCKED'
                  ? 'Đã khóa'
                  : 'Chưa rõ trạng thái'}
            </span>
          </div>
          <span className="stat-hint">Vai trò hiện tại: {formatRoleLabel(user)}</span>
        </div>
      </section>

      <AccountAvatarCard />

      <PersonalInfoCard />
      <MyProfilePrivacyCard />

      <Modal
        isOpen={confirmSetup}
        onClose={closeConfirmSetup}
        title="Tạo khóa Google Authenticator?"
        initialFocusRef={setupPasswordRef}
        footer={
          <div className="row-wrap">
            <Button variant="secondary" disabled={totpLoading} onClick={closeConfirmSetup}>
              Hủy
            </Button>
            <Button type="submit" form="totp-setup-form" isLoading={totpLoading}>
              Tạo khóa mới
            </Button>
          </div>
        }
      >
        <form id="totp-setup-form" className="stack-md" onSubmit={onSetupTotp} noValidate>
          <p>
            Khóa cũ sẽ ngừng hoạt động ngay khi tạo khóa mới. Đóng thiết lập sẽ không khôi phục khóa
            cũ. Bạn cần xác nhận mã mới để có thể lấy lại mật khẩu.
          </p>
          <FormField
            label="Mật khẩu hiện tại"
            htmlFor="sec-totp-password"
            errorId="sec-totp-password-error"
            required
            hint="Nhập lại để xác nhận chính bạn đang thiết lập"
            error={setupPasswordError}
          >
            <PasswordInput
              ref={setupPasswordRef}
              id="sec-totp-password"
              value={setupPassword}
              hasError={Boolean(setupPasswordError)}
              aria-invalid={Boolean(setupPasswordError)}
              aria-describedby={setupPasswordError ? 'sec-totp-password-error' : undefined}
              onChange={(e) => {
                setSetupPassword(e.target.value);
                if (setupPasswordError) setSetupPasswordError(undefined);
              }}
              autoComplete="current-password"
            />
          </FormField>
        </form>
      </Modal>
      <div className="grid-2">
        <section className="card stack-md">
          <div className="row-wrap" style={{ gap: 8 }}>
            <KeyRound size={18} color="var(--brand-primary)" aria-hidden="true" />
            <h2 className="card-title" style={{ marginBottom: 0 }}>
              Đổi mật khẩu
            </h2>
          </div>
          <form onSubmit={onChangePassword} noValidate className="stack-sm">
            <FormField
              label="Mật khẩu hiện tại"
              htmlFor="sec-old-password"
              errorId="sec-old-password-error"
              required
              error={pwFieldErrors.oldPassword}
            >
              <PasswordInput
                ref={oldPwRef}
                id="sec-old-password"
                placeholder="Nhập mật khẩu hiện tại"
                value={oldPassword}
                hasError={Boolean(pwFieldErrors.oldPassword)}
                aria-invalid={Boolean(pwFieldErrors.oldPassword)}
                aria-describedby={pwFieldErrors.oldPassword ? 'sec-old-password-error' : undefined}
                onChange={(e) => {
                  setOldPassword(e.target.value);
                  if (pwFieldErrors.oldPassword) {
                    setPwFieldErrors((prev) => ({ ...prev, oldPassword: undefined }));
                  }
                }}
                autoComplete="current-password"
              />
            </FormField>

            <FormField
              label="Mật khẩu mới"
              htmlFor="sec-new-password"
              errorId="sec-new-password-error"
              required
              hint="Tối thiểu 8 ký tự"
              error={pwFieldErrors.newPassword}
            >
              <PasswordInput
                ref={newPwRef}
                id="sec-new-password"
                placeholder="Nhập mật khẩu mới"
                value={newPassword}
                hasError={Boolean(pwFieldErrors.newPassword)}
                aria-invalid={Boolean(pwFieldErrors.newPassword)}
                aria-describedby={pwFieldErrors.newPassword ? 'sec-new-password-error' : undefined}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  if (pwFieldErrors.newPassword) {
                    setPwFieldErrors((prev) => ({ ...prev, newPassword: undefined }));
                  }
                }}
                autoComplete="new-password"
              />
            </FormField>

            <FormField
              label="Xác nhận mật khẩu mới"
              htmlFor="sec-confirm-password"
              errorId="sec-confirm-password-error"
              required
              error={pwFieldErrors.confirmPassword}
            >
              <PasswordInput
                ref={confirmPwRef}
                id="sec-confirm-password"
                placeholder="Nhập lại mật khẩu mới"
                value={confirmPassword}
                hasError={Boolean(pwFieldErrors.confirmPassword)}
                aria-invalid={Boolean(pwFieldErrors.confirmPassword)}
                aria-describedby={
                  pwFieldErrors.confirmPassword ? 'sec-confirm-password-error' : undefined
                }
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (pwFieldErrors.confirmPassword) {
                    setPwFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
                  }
                }}
                autoComplete="new-password"
              />
            </FormField>

            {pwError && (
              <div role="alert" className="alert alert-error">
                {pwError}
              </div>
            )}
            {pwSuccess && (
              <div role="status" className="alert alert-success">
                {pwSuccess}
              </div>
            )}

            <div className="form-actions">
              <Button type="submit" isLoading={pwSubmitting}>
                Cập nhật mật khẩu
              </Button>
            </div>
          </form>
        </section>

        <section className="card stack-md">
          <div className="row-wrap" style={{ gap: 8 }}>
            <ShieldCheck size={18} color="var(--brand-primary)" aria-hidden="true" />
            <h2 className="card-title" style={{ marginBottom: 0 }}>
              Khôi phục mật khẩu bằng Google Authenticator
            </h2>
          </div>
          <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
            Dùng ứng dụng Google Authenticator để lấy lại mật khẩu khi quên mà không cần chờ quản
            trị viên.
          </p>

          {totpVerifiedMsg && (
            <div role="status" className="alert alert-success">
              {totpVerifiedMsg}
            </div>
          )}

          {totpSetup ? (
            <form onSubmit={onVerifyTotp} noValidate className="stack-sm">
              <div className="alert alert-info stack-sm">
                <span>Khóa cũ (nếu có) đã bị vô hiệu hóa. Hãy xác nhận mã trước khi đóng.</span>
                <strong>Không chia sẻ mã QR hoặc khóa thiết lập với người khác.</strong>
                <details>
                  <summary style={{ cursor: 'pointer' }}>Hiện hoặc ẩn mã QR</summary>
                  <p>Mở Google Authenticator trên điện thoại, nhấn dấu + rồi chọn Quét mã QR.</p>
                  <QRCodeSVG
                    value={totpSetup.uri}
                    size={240}
                    marginSize={4}
                    level="M"
                    title="Mã QR thiết lập Google Authenticator"
                    style={{
                      display: 'block',
                      maxWidth: '100%',
                      height: 'auto',
                      margin: '12px auto',
                    }}
                  />
                </details>
                <span>
                  Nếu chỉ dùng một điện thoại, chọn “Hiện khóa”. Trong Google Authenticator, nhấn
                  dấu +, chọn nhập khóa thiết lập và chọn loại khóa dựa trên thời gian.
                </span>
                <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                  <span>
                    <strong>Khóa thiết lập:</strong>{' '}
                    <code
                      style={{ overflowWrap: 'anywhere', userSelect: showSecret ? 'all' : 'none' }}
                    >
                      {showSecret ? totpSetup.secret : '••••••••••••••••'}
                    </code>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setShowSecret((prev) => !prev)}
                  >
                    {showSecret ? 'Ẩn khóa' : 'Hiện khóa'}
                  </Button>
                  {showSecret && (
                    <Button type="button" size="sm" variant="secondary" onClick={copyKey}>
                      Sao chép khóa
                    </Button>
                  )}
                </div>
                <span>Nhập mã 6 chữ số từ ứng dụng để hoàn tất.</span>
              </div>

              <FormField
                label="Mã xác thực 6 chữ số"
                htmlFor="sec-totp-code"
                errorId="sec-totp-code-error"
                required
                error={totpCodeError}
              >
                <Input
                  ref={totpCodeRef}
                  id="sec-totp-code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="Nhập 6 chữ số từ ứng dụng"
                  value={totpCode}
                  hasError={Boolean(totpCodeError)}
                  aria-invalid={Boolean(totpCodeError)}
                  aria-describedby={totpCodeError ? 'sec-totp-code-error' : undefined}
                  onChange={(e) => {
                    setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                    if (totpCodeError) setTotpCodeError(undefined);
                  }}
                />
              </FormField>

              {totpError && (
                <div role="alert" className="alert alert-error">
                  {totpError}
                </div>
              )}

              <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={totpVerifying}
                  onClick={clearSetup}
                >
                  Đóng thiết lập
                </Button>
                <Button type="submit" isLoading={totpVerifying}>
                  Xác nhận kích hoạt
                </Button>
              </div>
            </form>
          ) : (
            <div className="stack-md">
              <div className="security-guide-box">
                <div className="row-wrap" style={{ gap: 8 }}>
                  <Lock size={15} color="var(--brand-primary)" aria-hidden="true" />
                  <strong>Lợi ích khi bật xác thực bảo mật</strong>
                </div>
                <p>
                  Chỉ cần ứng dụng Google Authenticator trên điện thoại, bạn có thể tự đặt lại mật
                  khẩu bất cứ lúc nào mà không cần chờ hỗ trợ thủ công.
                </p>
              </div>
              {totpError && (
                <div role="alert" className="alert alert-error">
                  {totpError}
                </div>
              )}
              <div>
                <Button type="button" isLoading={totpLoading} onClick={() => setConfirmSetup(true)}>
                  Thiết lập ứng dụng xác thực
                </Button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
