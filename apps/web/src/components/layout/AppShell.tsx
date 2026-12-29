import { Suspense, useMemo } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import { useMe } from '../../lib/me';
import { Spinner } from '../ui';
import { MobileBar } from './MobileBar';
import { buildNavigation } from './navigation';
import { RouteErrorBoundary } from './RouteErrorBoundary';
import { SideMenu } from './SideMenu';
import { TopBar } from './TopBar';
import './app-shell.css';

export function AppShell() {
  const { user } = useMe();
  const location = useLocation();
  const t = useT();

  const nav = useMemo(() => buildNavigation(user), [user]);
  const hasProfile = Boolean(user?.profileId);
  const isProfilePage =
    location.pathname === '/profile' || location.pathname.startsWith('/profile/');
  const showSideMenu = hasProfile && !isProfilePage;

  return (
    <div className="app-shell">
      <TopBar nav={nav} />
      <div className="shell-body">
        {showSideMenu && <SideMenu nav={nav} />}
        <main className="app-main">
          <RouteErrorBoundary title={t('Không thể hiển thị trang này')}>
            <Suspense fallback={<Spinner fullPage />}>
              <Outlet />
            </Suspense>
          </RouteErrorBoundary>
        </main>
      </div>
      <MobileBar nav={nav} />
    </div>
  );
}
