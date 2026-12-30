import { Copy, TriangleAlert } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../lib/api';
import { authApi, type TotpSetupResponse } from '../../lib/auth-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { OtpCodeInput, PasswordInput } from '../auth/AuthFormBits';
import { Button, Dialog, FormField, Stepper, useToast } from '../ui';
import { formatSecurityError } from './format-security-error';

type Step = 'confirm' | 'scan' | 'code';
const STEPS: readonly Step[] = ['confirm', 'scan', 'code'];
const FORM_ID = 'totp-form';

/**
 * Khóa, mã QR và mật khẩu chỉ nằm trong bộ nhớ của hộp thoại này; đóng hộp thoại là mất.
 */
export function AuthenticatorDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const passwordRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const scanRef = useRef<HTMLDivElement>(null);
  const cancelCloseRef = useRef<HTMLButtonElement>(null);
  const [step, setStep] = useState<Step>('confirm');
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<TotpSetupResponse | null>(null);
  const [showSecret, setShowSecret] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [askingClose, setAskingClose] = useState(false);

  useEffect(() => {
    if (askingClose) return;
    if (step === 'code') codeRef.current?.focus();
    else if (step === 'scan') scanRef.current?.focus();
  }, [step, askingClose]);

  function requestClose() {
    if (busy) return;
    // Khóa cũ đã ngừng dùng từ lúc tạo khóa mới, nên bỏ dở giữa chừng phải hỏi lại.
    if (setup && !askingClose) setAskingClose(true);
    else if (askingClose) setAskingClose(false);
    else onClose();
  }

  function goTo(next: Step) {
    setError('');
    setStep(next);
  }

  function onFailure(err: unknown) {
    const message = formatSecurityError(t, err);
    if (err instanceof ApiError && err.status === 401) {
      toast.show('error', message);
      onClose();
      return;
    }
    setError(message);
    (step === 'confirm' ? passwordRef : codeRef).current?.focus();
  }

  async function createKey() {
    if (!password) {
      setError(t('Vui lòng nhập mật khẩu hiện tại.'));
      passwordRef.current?.focus();
      return;
    }
    setError('');
    setBusy(true);
    try {
      setSetup(await authApi.setupTotp({ currentPassword: password }));
      setPassword('');
      setStep('scan');
    } catch (err) {
      onFailure(err);
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode() {
    if (!/^[0-9]{6}$/.test(code)) {
      setError(t('Mã xác thực phải gồm đúng 6 chữ số.'));
      codeRef.current?.focus();
      return;
    }
    setError('');
    setBusy(true);
    try {
      const result = await authApi.verifyTotpSetup(code);
      toast.show('success', translateServerMessage(t, result.message));
      onClose();
    } catch (err) {
      onFailure(err);
      setBusy(false);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (step === 'confirm') void createKey();
    else if (step === 'scan') goTo('code');
    else void verifyCode();
  }

  async function copySecret() {
    if (!setup || !showSecret) return;
    try {
      await navigator.clipboard.writeText(setup.secret);
      toast.show('success', t('Đã sao chép khóa thiết lập.'));
    } catch {
      toast.show('error', t('Hãy chọn khóa và sao chép thủ công.'));
    }
  }

  if (askingClose) {
    return (
      <Dialog
        isOpen
        onClose={requestClose}
        title={t('Khóa mới chưa được xác nhận')}
        mobile="card"
        initialFocusRef={cancelCloseRef}
        footer={
          <>
            <button
              ref={cancelCloseRef}
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--md"
              onClick={() => setAskingClose(false)}
            >
              {t('Quay lại')}
            </button>
            <Button type="button" variant="danger" onClick={onClose}>
              {t('Đóng')}
            </Button>
          </>
        }
      >
        <p className="ac-text">
          {t(
            'Khóa cũ đã ngừng dùng. Đóng bây giờ thì bạn chưa lấy lại mật khẩu bằng ứng dụng được.',
          )}
        </p>
      </Dialog>
    );
  }

  return (
    <Dialog
      isOpen
      onClose={requestClose}
      title={t('Thiết lập Google Authenticator')}
      size="lg"
      initialFocusRef={passwordRef}
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={step === 'code' ? () => goTo('scan') : requestClose}
          >
            {step === 'code' ? t('Quay lại') : t('Hủy')}
          </Button>
          <Button type="submit" form={FORM_ID} isLoading={busy}>
            {step === 'confirm'
              ? t('Tạo khóa mới')
              : step === 'scan'
                ? t('Tiếp tục')
                : t('Xác nhận mã')}
          </Button>
        </>
      }
    >
      <form id={FORM_ID} className="ac-form" onSubmit={onSubmit} noValidate>
        <Stepper
          ariaLabel={t('Các bước thiết lập')}
          steps={[t('Xác nhận'), t('Quét mã'), t('Nhập mã')]}
          current={STEPS.indexOf(step)}
        />
        {step === 'confirm' && (
          <>
            <p className="ac-warning">
              <TriangleAlert size={20} aria-hidden="true" />
              <span>{t('Tạo khóa mới thì khóa cũ ngừng dùng ngay.')}</span>
            </p>
            <FormField
              label={t('Mật khẩu hiện tại')}
              htmlFor="sec-totp-password"
              errorId="sec-totp-password-error"
              required
              error={error || undefined}
            >
              <PasswordInput
                ref={passwordRef}
                id="sec-totp-password"
                value={password}
                hasError={Boolean(error)}
                aria-invalid={Boolean(error) || undefined}
                aria-describedby={error ? 'sec-totp-password-error' : undefined}
                autoComplete="current-password"
                onChange={(event) => {
                  setPassword(event.target.value);
                  setError('');
                }}
              />
            </FormField>
          </>
        )}
        {step === 'scan' && setup && (
          <div ref={scanRef} tabIndex={-1} className="ac-scan">
            <div className="ac-qr">
              <QRCodeSVG
                value={setup.uri}
                size={200}
                marginSize={2}
                level="M"
                title={t('Mã QR thiết lập Google Authenticator')}
              />
            </div>
            <div className="ac-scan-copy">
              <p className="ac-text">
                {t('Mở Google Authenticator, nhấn dấu cộng rồi quét mã này.')}
              </p>
              <p className="ac-text ac-text--sub">{t('Không quét được? Nhập khóa này')}</p>
              <code className={`ac-secret${showSecret ? ' is-shown' : ''}`}>
                {showSecret ? setup.secret : '••••••••••••••••'}
              </code>
              <div className="ac-secret-actions">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setShowSecret((shown) => !shown)}
                >
                  {showSecret ? t('Ẩn khóa') : t('Hiện khóa')}
                </Button>
                {showSecret && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => void copySecret()}
                  >
                    <Copy size={16} aria-hidden="true" />
                    {t('Sao chép')}
                  </Button>
                )}
              </div>
              <p className="ac-text ac-text--sub">
                {t('Đừng đưa mã QR hoặc khóa này cho người khác.')}
              </p>
            </div>
          </div>
        )}
        {step === 'code' && (
          <FormField
            label={t('Mã 6 số từ ứng dụng')}
            htmlFor="sec-totp-code"
            errorId="sec-totp-code-error"
            required
            error={error || undefined}
          >
            <OtpCodeInput
              ref={codeRef}
              id="sec-totp-code"
              value={code}
              hasError={Boolean(error)}
              describedBy={error ? 'sec-totp-code-error' : undefined}
              onChange={(value) => {
                setCode(value);
                setError('');
              }}
            />
          </FormField>
        )}
      </form>
    </Dialog>
  );
}
