import { useState } from 'react';
import { AuthenticatorDialog } from '../components/account/AuthenticatorDialog';
import { ChangePasswordDialog } from '../components/account/ChangePasswordDialog';
import { LoginMethodsCard } from '../components/account/LoginMethodsCard';
import { RoleCard } from '../components/account/RoleCard';
import '../components/account/account.css';
import { AccountAvatarCard } from '../components/auth/AccountAvatarCard';
import { PersonalInfoCard } from '../components/auth/PersonalInfoCard';
import { MyProfilePrivacyCard } from '../components/genealogy/MyProfilePrivacyCard';
import '../components/genealogy/requests/requests.css';
import { useT } from '../lib/i18n';
import { useMe } from '../lib/me';

export function AccountSecurityPage() {
  const t = useT();
  const { user } = useMe();
  const [dialog, setDialog] = useState<'password' | 'authenticator' | null>(null);
  if (!user) return null;

  return (
    <div className="rq-page">
      <header className="rq-page-head">
        <h1 className="rq-title">{t('Tài khoản và bảo mật')}</h1>
      </header>
      <div className="rq-two-col ac-columns">
        <div className="rq-col-main">
          <LoginMethodsCard
            onChangePassword={() => setDialog('password')}
            onSetupAuthenticator={() => setDialog('authenticator')}
          />
          <PersonalInfoCard />
          <MyProfilePrivacyCard />
        </div>
        <div className="rq-col-aside">
          <AccountAvatarCard />
          <RoleCard user={user} />
        </div>
      </div>
      {dialog === 'password' && <ChangePasswordDialog onClose={() => setDialog(null)} />}
      {dialog === 'authenticator' && <AuthenticatorDialog onClose={() => setDialog(null)} />}
    </div>
  );
}
