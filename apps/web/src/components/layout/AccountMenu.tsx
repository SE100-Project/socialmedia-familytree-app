import {
  ChevronDown,
  ChevronRight,
  Contrast,
  Copy,
  Database,
  Eye,
  HelpCircle,
  Languages,
  LogOut,
  Shield,
  Type,
  UserCircle,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { isMockMode } from '../../lib/api';
import { useT } from '../../lib/i18n';
import { useMe } from '../../lib/me';
import { useMyProfile } from '../../lib/use-my-profile';
import {
  Avatar,
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
  Spinner,
  useDropdownMenu,
} from '../ui';
import { useOptionalToast } from '../ui/Toast';
import { FontSizeControl, LanguageControl, ThemeControl } from './DisplayControls';
import {
  getRoleTranslationKey,
  getUserAvatarText,
  getUserAvatarTone,
  getUserDisplayName,
} from './navigation';

function AccountMenuBody({ profileDisplayName }: { profileDisplayName?: string | null }) {
  const { user, logout, loggingOut } = useMe();
  const toast = useOptionalToast();
  const menu = useDropdownMenu();
  const t = useT();

  const hasProfile = Boolean(user?.profileId);
  const displayName = getUserDisplayName(user, t, profileDisplayName);
  const avatarText = getUserAvatarText(user, profileDisplayName);
  const avatarTone = getUserAvatarTone(user);
  const roleLabel = t(getRoleTranslationKey(user));

  async function copyAccountCode() {
    if (!user?.accountCode) return;
    try {
      await navigator.clipboard.writeText(user.accountCode);
      toast?.show('success', t('Đã sao chép mã tài khoản'));
    } catch {
      toast?.show('error', t('Không sao chép được, vui lòng chép thủ công'));
    }
  }

  return (
    <div className="acct-menu">
      <div className="acct-menu-card">
        <div className="acct-menu-card-top">
          <Avatar
            src={user?.avatarUrl ?? user?.portraitUrl ?? null}
            fallbackText={avatarText}
            size={48}
            tone={avatarTone}
            decorative
          />
          <div className="acct-menu-card-copy">
            <div className="acct-menu-name">{displayName}</div>
            <div className="acct-menu-sub">
              <span>
                {user?.accountCode
                  ? t('Mã tài khoản {code}', { code: user.accountCode })
                  : roleLabel}
              </span>
              {isMockMode() && <span className="badge badge-accent">{t('Trải nghiệm')}</span>}
            </div>
          </div>
          {user?.accountCode && (
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className="acct-menu-copy-btn"
              aria-label={t('Sao chép mã tài khoản')}
              title={t('Sao chép mã tài khoản')}
              onClick={() => void copyAccountCode()}
            >
              <Copy size={18} aria-hidden="true" />
            </button>
          )}
        </div>

        {hasProfile && user?.profileId && (
          <Link
            to="/profile"
            role="menuitem"
            tabIndex={-1}
            className="acct-menu-profile-btn"
            onClick={() => menu?.close()}
          >
            <UserCircle size={20} aria-hidden="true" />
            <span>{t('Xem trang cá nhân')}</span>
          </Link>
        )}
      </div>

      <DropdownMenuItem
        to="/account"
        icon={<Shield size={20} />}
        trailing={<ChevronRight size={22} className="acct-menu-chevron" aria-hidden="true" />}
      >
        {t('Tài khoản và bảo mật')}
      </DropdownMenuItem>

      {hasProfile && (
        <DropdownMenuItem
          to="/profile?privacy=1"
          icon={<Eye size={20} />}
          trailing={<ChevronRight size={22} className="acct-menu-chevron" aria-hidden="true" />}
        >
          {t('Quyền riêng tư')}
        </DropdownMenuItem>
      )}

      {hasProfile && (
        <DropdownMenuItem
          to="/account#profile-privacy"
          icon={<Database size={20} />}
          trailing={<ChevronRight size={22} className="acct-menu-chevron" aria-hidden="true" />}
        >
          {t('Dữ liệu của tôi')}
        </DropdownMenuItem>
      )}

      <div className="acct-menu-pref">
        <div className="acct-menu-pref-row">
          <span className="acct-menu-icon-circle" aria-hidden="true">
            <Contrast size={20} />
          </span>
          <span className="acct-menu-pref-label">{t('Giao diện')}</span>
        </div>
        <div className="acct-menu-pref-indent">
          <ThemeControl inMenu />
        </div>
      </div>

      <div className="acct-menu-pref">
        <div className="acct-menu-pref-row">
          <span className="acct-menu-icon-circle" aria-hidden="true">
            <Languages size={20} />
          </span>
          <span className="acct-menu-pref-label">{t('Ngôn ngữ')}</span>
        </div>
        <div className="acct-menu-pref-indent">
          <LanguageControl inMenu />
        </div>
      </div>

      <div className="acct-menu-fontsize">
        <div className="acct-menu-pref-row">
          <span className="acct-menu-icon-circle" aria-hidden="true">
            <Type size={20} />
          </span>
          <span className="acct-menu-pref-label">{t('Cỡ chữ')}</span>
        </div>
        <FontSizeControl inMenu />
      </div>

      <DropdownMenuItem
        to="/support"
        icon={<HelpCircle size={20} />}
        trailing={<ChevronRight size={22} className="acct-menu-chevron" aria-hidden="true" />}
      >
        {t('Trợ giúp')}
      </DropdownMenuItem>

      <DropdownMenuSeparator />

      <DropdownMenuItem
        icon={loggingOut ? <Spinner size="sm" /> : <LogOut size={20} />}
        disabled={loggingOut}
        onSelect={() => void logout()}
      >
        {t('Đăng xuất')}
      </DropdownMenuItem>
    </div>
  );
}

export function AccountMenu() {
  const { user } = useMe();
  const { data: myProfile } = useMyProfile();
  const t = useT();

  const displayName = getUserDisplayName(user, t, myProfile?.displayName);
  const avatarText = getUserAvatarText(user, myProfile?.displayName);
  const avatarTone = getUserAvatarTone(user);
  const roleLabel = t(getRoleTranslationKey(user));

  return (
    <DropdownMenu
      label={t('Tài khoản')}
      align="end"
      panelClassName="acct-menu-panel"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          className="topbar-account-btn"
          aria-label={t('Mở menu tài khoản')}
          title={`${displayName} · ${roleLabel}`}
        >
          <Avatar
            src={user?.avatarUrl ?? user?.portraitUrl ?? null}
            fallbackText={avatarText}
            size={36}
            tone={avatarTone}
            decorative
          />
          <ChevronDown size={20} aria-hidden="true" className="topbar-account-chevron" />
        </button>
      )}
    >
      <AccountMenuBody profileDisplayName={myProfile?.displayName} />
    </DropdownMenu>
  );
}
