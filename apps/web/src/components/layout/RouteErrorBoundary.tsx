import { useEffect, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { ErrorBoundary } from '../ui';
import { resetFailedLazyRoutes } from '../../lib/lazy-route';

export function RouteErrorBoundary({ title, children }: { title: string; children: ReactNode }) {
  const location = useLocation();
  useEffect(() => {
    resetFailedLazyRoutes();
  }, [location.pathname]);
  return (
    <ErrorBoundary
      variant="section"
      resetKey={location.pathname}
      onReset={resetFailedLazyRoutes}
      title={title}
    >
      {children}
    </ErrorBoundary>
  );
}
