import { Suspense, useEffect, useMemo, useRef } from 'react';
import { Outlet, useLocation, useNavigationType } from 'react-router-dom';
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
  const isMessagesPage =
    location.pathname === '/messages' || location.pathname.startsWith('/messages/');
  const isChatThread = location.pathname.startsWith('/messages/');
  const showSideMenu = hasProfile && !isProfilePage && !isMessagesPage;

  return (
    <div
      className={`app-shell${isMessagesPage ? ' is-messages-page' : ''}${isChatThread ? ' is-chat-thread' : ''}`}
    >
      <SkipLink />
      <TopBar nav={nav} />
      <div className="shell-body">
        {showSideMenu && <SideMenu nav={nav} />}
        <main id={MAIN_CONTENT_ID} className="app-main" tabIndex={-1}>
          <RouteErrorBoundary title="Không thể hiển thị trang này">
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
