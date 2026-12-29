import { Suspense, useEffect, useMemo, useRef } from 'react';
import { Outlet, useLocation, useNavigationType } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import { useMe } from '../../lib/me';
import { Spinner } from '../ui';
import { MobileBar } from './MobileBar';
import { buildNavigation } from './navigation';
import { RouteErrorBoundary } from './RouteErrorBoundary';
import { SideMenu } from './SideMenu';
import { MAIN_CONTENT_ID, SkipLink } from './SkipLink';
import { TopBar } from './TopBar';
import './app-shell.css';

export function AppShell() {
  const { user } = useMe();
  const location = useLocation();
  const navigationType = useNavigationType();
  const navigationTypeRef = useRef(navigationType);
  navigationTypeRef.current = navigationType;
  const prevPathnameRef = useRef(location.pathname);
  const t = useT();

  useEffect(() => {
    if (prevPathnameRef.current === location.pathname) return;
    prevPathnameRef.current = location.pathname;
    if (navigationTypeRef.current !== 'POP' && typeof window !== 'undefined') {
      window.scrollTo(0, 0);
    }
  }, [location.pathname]);

  const nav = useMemo(() => buildNavigation(user), [user]);
  const hasProfile = Boolean(user?.profileId);
  const isProfilePage =
    location.pathname === '/profile' || location.pathname.startsWith('/profile/');
  const showSideMenu = hasProfile && !isProfilePage;

  return (
    <div className="app-shell">
      <SkipLink />
      <TopBar nav={nav} />
      <div className="shell-body">
        {showSideMenu && <SideMenu nav={nav} />}
        <main id={MAIN_CONTENT_ID} className="app-main" tabIndex={-1}>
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
