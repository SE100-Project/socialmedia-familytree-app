import { Link, useLocation } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import { useMe } from '../../lib/me';
import { useMyProfile } from '../../lib/use-my-profile';
import { Avatar } from '../ui';
import {
  formatProfileSubtitle,
  getUserAvatarText,
  getUserAvatarTone,
  getUserDisplayName,
  isNavItemActive,
  type Navigation,
} from './navigation';

export function SideMenu({ nav }: { nav: Navigation }) {
  const { user } = useMe();
  const { data: myProfile } = useMyProfile();
  const location = useLocation();
  const t = useT();

  const displayName = getUserDisplayName(user, t, myProfile?.displayName);
  const avatarText = getUserAvatarText(user, myProfile?.displayName);
  const avatarTone = getUserAvatarTone(user);
  const subtitle = formatProfileSubtitle(user, myProfile, t);

  return (
    <aside className="side-menu">
      <nav className="side-menu-nav" aria-label={t('Menu cá nhân và quản lý')}>
        <Link to="/profile" className="side-menu-profile">
          <Avatar
            src={user?.avatarUrl ?? user?.portraitUrl ?? null}
            fallbackText={avatarText}
            size={36}
            tone={avatarTone}
            decorative
          />
          <span className="side-menu-profile-copy">
            <span className="side-menu-profile-name">{displayName}</span>
            <span className="side-menu-profile-sub">{subtitle}</span>
          </span>
        </Link>

        {nav.personal.map((item) => {
          const Icon = item.icon;
          const active = isNavItemActive(item, location);
          return (
            <Link
              key={item.to}
              to={item.to}
              aria-current={active ? 'page' : undefined}
              className={`side-menu-item${active ? ' is-active' : ''}`}
            >
              <span className="side-menu-item-icon" aria-hidden="true">
                <Icon size={20} />
              </span>
              <span className="side-menu-item-label">{t(item.label)}</span>
            </Link>
          );
        })}

        {nav.groups.map((group) => (
          <div key={group.title} className="side-menu-group">
            <hr className="side-menu-divider" />
            <h2 className="side-menu-group-title">{t(group.title)}</h2>
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = isNavItemActive(item, location);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  className={`side-menu-item${active ? ' is-active' : ''}`}
                >
                  <span className="side-menu-item-icon" aria-hidden="true">
                    <Icon size={20} />
                  </span>
                  <span className="side-menu-item-label">{t(item.label)}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
    </aside>
  );
}
