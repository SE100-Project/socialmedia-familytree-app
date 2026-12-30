import { Menu } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import { isNavItemActive, type Navigation } from './navigation';
import { useNavBadge } from './use-nav-badges';

export function MobileBar({ nav }: { nav: Navigation }) {
  const location = useLocation();
  const t = useT();
  const badgeOf = useNavBadge();

  const moreActive = location.pathname === '/menu' || location.pathname === '/appearance';

  return (
    <nav className="mobile-bar" aria-label={t('Điều hướng di động')}>
      {nav.mobile.map((item) => {
        const Icon = item.icon;
        const active = isNavItemActive({ ...item, to: item.to.split('?')[0] }, location);
        const fullLabel = t(item.label);
        const displayLabel = item.shortLabel ? t(item.shortLabel) : fullLabel;
        const badge = badgeOf(item);
        const ariaLabel = badge?.ariaLabel ?? (item.shortLabel ? fullLabel : undefined);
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
              {badge && <span className="nav-invite-badge">{badge.text}</span>}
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
