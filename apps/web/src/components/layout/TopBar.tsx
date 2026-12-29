import { Search } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import { getDefaultRouteForUser, useMe } from '../../lib/me';
import { NotificationBell } from '../notifications/NotificationBell';
import { AccountMenu } from './AccountMenu';
import { AllMenu } from './AllMenu';
import { BrandMark } from './BrandMark';
import { CreateMenu } from './CreateMenu';
import { isNavItemActive, type Navigation } from './navigation';
import { useInviteCount } from './use-invite-count';

export function TopBar({ nav }: { nav: Navigation }) {
  const { user } = useMe();
  const navigate = useNavigate();
  const location = useLocation();
  const t = useT();
  const inviteCount = useInviteCount();
  const [searchQuery, setSearchQuery] = useState('');

  const hasProfile = Boolean(user?.profileId);
  const brandTarget = user ? getDefaultRouteForUser(user) : '/';

  function onQuickSearch(e: FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    navigate(q ? `/profiles?q=${encodeURIComponent(q)}` : '/profiles');
  }

  return (
    <header className="topbar">
      <div className="topbar-left">
        <Link to={brandTarget} className="topbar-brand" aria-label="Gia Phả Số">
          <BrandMark size={40} tone="on-chrome" className="topbar-brand-mark-desktop" />
          <BrandMark size={32} tone="on-page" className="topbar-brand-mark-mobile" />
          <span className="topbar-brand-title">Gia Phả Số</span>
        </Link>

        {hasProfile && (
          <>
            <form className="topbar-search" onSubmit={onQuickSearch} role="search">
              <Search size={20} className="topbar-search-icon" aria-hidden="true" />
              <input
                type="search"
                className="topbar-search-input"
                placeholder={t('Tìm thành viên')}
                aria-label={t('Tìm thành viên trong gia phả')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </form>

            <Link
              to="/profiles"
              className="topbar-search-btn"
              aria-label={t('Tìm thành viên')}
              title={t('Tìm thành viên')}
            >
              <Search size={22} aria-hidden="true" />
            </Link>
          </>
        )}
      </div>

      <nav className="topbar-nav" aria-label={t('Điều hướng chính')}>
        {nav.tabs.map((item) => {
          const Icon = item.icon;
          const active = isNavItemActive({ ...item, to: item.to.split('?')[0] }, location);
          const label = t(item.label);
          const badgeCount = item.to === '/onboarding/invitations' ? inviteCount : 0;
          const ariaLabel =
            badgeCount > 0 ? t('Lời mời, {count} đang chờ', { count: badgeCount }) : undefined;
          return (
            <Link
              key={item.to}
              to={item.to}
              title={label}
              aria-label={ariaLabel}
              aria-current={active ? 'page' : undefined}
              className={`topbar-tab${active ? ' is-active' : ''}`}
            >
              <span className="nav-icon-wrap" aria-hidden="true">
                <Icon size={24} />
                {badgeCount > 0 && <span className="nav-invite-badge">{badgeCount}</span>}
              </span>
              <span className="topbar-tab-label">{label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="topbar-right">
        {nav.create.length > 0 && (
          <div className="topbar-desktop-only">
            <CreateMenu items={nav.create} />
          </div>
        )}
        {hasProfile && (
          <div className="topbar-desktop-only">
            <AllMenu nav={nav} />
          </div>
        )}
        <NotificationBell />
        <div className="topbar-desktop-only">
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}
