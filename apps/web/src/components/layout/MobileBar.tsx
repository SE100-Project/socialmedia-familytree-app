import { Menu } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import { isNavItemActive, type Navigation } from './navigation';
import { useInviteCount } from './use-invite-count';

export function MobileBar({ nav }: { nav: Navigation }) {
  const location = useLocation();
  const t = useT();
  const inviteCount = useInviteCount();

  const moreActive = location.pathname === '/menu' || location.pathname === '/appearance';

  return (
    <nav className="mobile-bar" aria-label={t('Điều hướng di động')}>
      {nav.mobile.map((item) => {
        const Icon = item.icon;
        const active = isNavItemActive({ ...item, to: item.to.split('?')[0] }, location);
        const fullLabel = t(item.label);
        const displayLabel = item.shortLabel ? t(item.shortLabel) : fullLabel;
        const badgeCount = item.to === '/onboarding/invitations' ? inviteCount : 0;
        const ariaLabel =
          badgeCount > 0
            ? t('Lời mời, {count} đang chờ', { count: badgeCount })
            : item.shortLabel
              ? fullLabel
              : undefined;
        return (
          <Link
            key={item.to}
            to={item.to}
            aria-label={ariaLabel}
            aria-current={active ? 'page' : undefined}
            className={`mobile-bar-item${active ? ' is-active' : ''}`}
          >
            <span className="mobile-bar-pill" aria-hidden="true">
              <Icon size={22} />
              {badgeCount > 0 && <span className="nav-invite-badge">{badgeCount}</span>}
            </span>
            <span className="mobile-bar-label">{displayLabel}</span>
          </Link>
        );
      })}

      <Link
        to="/menu"
        aria-current={moreActive ? 'page' : undefined}
        className={`mobile-bar-item${moreActive ? ' is-active' : ''}`}
      >
        <span className="mobile-bar-pill" aria-hidden="true">
          <Menu size={22} />
        </span>
        <span className="mobile-bar-label">{t('Thêm')}</span>
      </Link>
    </nav>
  );
}
