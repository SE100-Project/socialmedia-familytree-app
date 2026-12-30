import {
  ChevronRight,
  Contrast,
  Database,
  Eye,
  HelpCircle,
  LogOut,
  Shield,
} from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  buildNavigation,
  formatProfileSubtitle,
  getUserAvatarText,
  getUserAvatarTone,
  getUserDisplayName,
} from '../components/layout/navigation';
import { Avatar, Spinner } from '../components/ui';
import { useT } from '../lib/i18n';
import { useMe } from '../lib/me';
import { useMyProfile } from '../lib/use-my-profile';

export function MenuPage() {
  const { user, logout, loggingOut } = useMe();
  const { data: myProfile } = useMyProfile();
  const t = useT();

  const nav = useMemo(() => buildNavigation(user), [user]);
  const hasProfile = Boolean(user?.profileId);
  const displayName = getUserDisplayName(user, t, myProfile?.displayName);
  const avatarText = getUserAvatarText(user, myProfile?.displayName);
  const avatarTone = getUserAvatarTone(user);
  const subtitle = formatProfileSubtitle(user, myProfile, t);

  return (
    <div className="menu-page">
      <h1 className="page-title">{t('Thêm')}</h1>

      {hasProfile ? (
        <Link to="/profile" className="card menu-profile-card menu-profile-card--link">
          <Avatar
            src={user?.avatarUrl ?? user?.portraitUrl ?? null}
            fallbackText={avatarText}
            size={48}
            tone={avatarTone}
            decorative
          />
          <span className="menu-profile-copy">
            <span className="menu-profile-name">{displayName}</span>
            <span className="menu-profile-sub">{subtitle}</span>
          </span>
          <ChevronRight size={20} className="menu-row-chevron" aria-hidden="true" />
        </Link>
      ) : (
        <div className="card menu-profile-card">
          <Avatar
            src={user?.avatarUrl ?? user?.portraitUrl ?? null}
            fallbackText={avatarText}
            size={48}
            tone={avatarTone}
            decorative
          />
          <div className="menu-profile-copy">
            <div className="menu-profile-name">{displayName}</div>
            <div className="menu-profile-sub">{subtitle}</div>
          </div>
        </div>
      )}

      {nav.personal.length > 0 && (
        <section className="card menu-section-card">
          <h2 className="menu-card-title">{t('Dòng họ')}</h2>
          <div className="menu-row-list">
            {[...nav.mobileOverflow, ...nav.personal].map((item) => {
              const Icon = item.icon;
              return (
                <Link key={item.to} to={item.to} className="menu-row">
                  <Icon size={22} className="menu-row-icon" aria-hidden="true" />
                  <span className="menu-row-label">{t(item.label)}</span>
                  <ChevronRight size={20} className="menu-row-chevron" aria-hidden="true" />
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {nav.groups.map((group) => (
        <section key={group.title} className="card menu-section-card">
          <h2 className="menu-card-title">{t(group.title)}</h2>
          <div className="menu-row-list">
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <Link key={item.to} to={item.to} className="menu-row">
                  <Icon size={22} className="menu-row-icon" aria-hidden="true" />
                  <span className="menu-row-label">{t(item.label)}</span>
                  <ChevronRight size={20} className="menu-row-chevron" aria-hidden="true" />
                </Link>
              );
            })}
          </div>
        </section>
      ))}

      <section className="card menu-section-card">
        <h2 className="menu-card-title">{t('Tài khoản')}</h2>
        <div className="menu-row-list">
          <Link to="/account" className="menu-row">
            <Shield size={22} className="menu-row-icon" aria-hidden="true" />
            <span className="menu-row-label">{t('Tài khoản và bảo mật')}</span>
            <ChevronRight size={20} className="menu-row-chevron" aria-hidden="true" />
          </Link>

          <Link to="/appearance" className="menu-row">
            <Contrast size={22} className="menu-row-icon" aria-hidden="true" />
            <span className="menu-row-label">{t('Giao diện và ngôn ngữ')}</span>
            <ChevronRight size={20} className="menu-row-chevron" aria-hidden="true" />
          </Link>

          {hasProfile && (
            <Link to="/profile?privacy=1" className="menu-row">
              <Eye size={22} className="menu-row-icon" aria-hidden="true" />
              <span className="menu-row-label">{t('Quyền riêng tư')}</span>
              <ChevronRight size={20} className="menu-row-chevron" aria-hidden="true" />
            </Link>
          )}

          {hasProfile && (
            <Link to="/account#profile-privacy" className="menu-row">
              <Database size={22} className="menu-row-icon" aria-hidden="true" />
              <span className="menu-row-label">{t('Dữ liệu của tôi')}</span>
              <ChevronRight size={20} className="menu-row-chevron" aria-hidden="true" />
            </Link>
          )}

          <Link to="/support" className="menu-row">
            <HelpCircle size={22} className="menu-row-icon" aria-hidden="true" />
            <span className="menu-row-label">{t('Trợ giúp')}</span>
            <ChevronRight size={20} className="menu-row-chevron" aria-hidden="true" />
          </Link>

          <button
            type="button"
            className="menu-row"
            disabled={loggingOut}
            onClick={() => void logout()}
          >
            {loggingOut ? (
              <Spinner size="sm" />
            ) : (
              <LogOut size={22} className="menu-row-icon" aria-hidden="true" />
            )}
            <span className="menu-row-label">{t('Đăng xuất')}</span>
          </button>
        </div>
      </section>
    </div>
  );
}
