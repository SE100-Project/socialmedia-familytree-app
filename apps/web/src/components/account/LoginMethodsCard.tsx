import {
  Check,
  Copy,
  IdCard,
  KeyRound,
  Mail,
  Phone,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import { useMe } from '../../lib/me';
import { Button, useToast } from '../ui';

function MethodRow({
  icon: Icon,
  name,
  value,
  children,
}: {
  icon: LucideIcon;
  name: string;
  value: string;
  children?: ReactNode;
}) {
  return (
    <li className="ac-method">
      <span className="ac-method-icon" aria-hidden="true">
        <Icon size={20} />
      </span>
      <span className="ac-method-copy">
        <span className="ac-method-name">{name}</span>
        <span className="ac-method-value">{value}</span>
      </span>
      {children}
    </li>
  );
}

export function LoginMethodsCard({
  onChangePassword,
  onSetupAuthenticator,
}: {
  onChangePassword: () => void;
  onSetupAuthenticator: () => void;
}) {
  const t = useT();
  const { user } = useMe();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const accountCode = user?.accountCode;

  async function copyAccountCode() {
    if (!accountCode) return;
    try {
      await navigator.clipboard.writeText(accountCode);
      setCopied(true);
      toast.show('success', t('Đã sao chép mã tài khoản.'));
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.show('info', t('Mã tài khoản: {code}', { code: accountCode }));
    }
  }

  return (
    <section className="rq-card" aria-labelledby="account-login-title">
      <h2 id="account-login-title" className="rq-card-title">
        {t('Đăng nhập')}
      </h2>
      <ul className="ac-methods">
        <MethodRow icon={Mail} name={t('Email')} value={user?.email || t('Chưa có')} />
        <MethodRow icon={Phone} name={t('Điện thoại')} value={user?.phone || t('Chưa có')} />
        <MethodRow icon={IdCard} name={t('Mã tài khoản')} value={accountCode || t('Chưa có')}>
          {accountCode && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => void copyAccountCode()}
            >
              {copied ? (
                <Check size={16} aria-hidden="true" />
              ) : (
                <Copy size={16} aria-hidden="true" />
              )}
              {copied ? t('Đã chép') : t('Sao chép')}
            </Button>
          )}
        </MethodRow>
        <MethodRow icon={KeyRound} name={t('Mật khẩu')} value="••••••••">
          <Button type="button" size="sm" variant="secondary" onClick={onChangePassword}>
            {t('Đổi mật khẩu')}
          </Button>
        </MethodRow>
        <MethodRow
          icon={ShieldCheck}
          name="Google Authenticator"
          value={t('Dùng để lấy lại mật khẩu khi quên')}
        >
          <Button type="button" size="sm" variant="secondary" onClick={onSetupAuthenticator}>
            {t('Thiết lập')}
          </Button>
        </MethodRow>
      </ul>
    </section>
  );
}
