import { Link, NavLink, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { Button, Spinner, ToastProvider } from './components/ui';
import { isMockMode } from './lib/api';
import { formatRoleLabel, getManagedBranchIds, isClanHead, MeProvider, useMe } from './lib/me';
import { BranchesPage } from './pages/genealogy/BranchesPage';
import { FamilyTreePage } from './pages/genealogy/FamilyTreePage';
import { ProfilesPage } from './pages/genealogy/ProfilesPage';
import { RelationshipsPage } from './pages/genealogy/RelationshipsPage';
import { HomePage } from './pages/HomePage';
import { AccountSecurityPage } from './pages/AccountSecurityPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { JoinRequestsPage } from './pages/JoinRequestsPage';
import { LoginPage } from './pages/LoginPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { RegisterPage } from './pages/RegisterPage';
import { UiKitPreviewPage } from './pages/UiKitPreviewPage';

const NAV_ITEMS = [
  { to: '/', label: 'Tổng quan', end: true },
  { to: '/tree', label: 'Cây gia phả' },
  { to: '/branches', label: 'Chi phái' },
  { to: '/profiles', label: 'Hồ sơ' },
  { to: '/relationships', label: 'Quan hệ & Cây' },
  { to: '/account', label: 'Bảo mật' },
];

function AppShell() {
  const { user, logout, loggingOut } = useMe();
  const canReviewJoinRequests = isClanHead(user) || getManagedBranchIds(user).length > 0;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-inner">
          <Link to="/" className="app-brand">
            <span className="app-brand-crest">GP</span>
            <span>Gia Phả Số</span>
          </Link>

          <nav className="app-nav" aria-label="Điều hướng chính">
            {user?.profileId ? (
              NAV_ITEMS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
                >
                  {item.label}
                </NavLink>
              ))
            ) : (
              <NavLink className="nav-link" to="/onboarding">
                Quay lại
              </NavLink>
            )}
            {user?.profileId && canReviewJoinRequests && (
              <NavLink
                to="/join-requests"
                className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
              >
                Hộp duyệt
              </NavLink>
            )}
          </nav>

          <div className="app-user-bar">
            {isMockMode() && <span className="badge badge-accent">Mock Demo</span>}
            <span className="badge badge-brand">{formatRoleLabel(user)}</span>
            <span style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              {user?.phone ?? user?.email ?? user?.accountCode}
            </span>
            <Button size="sm" variant="ghost" onClick={() => void logout()} isLoading={loggingOut}>
              Đăng xuất
            </Button>
          </div>
        </div>
      </header>

      <main className="app-main">
        <Outlet />
      </main>
    </div>
  );
}

function AuthGuard() {
  const { user, loading } = useMe();
  if (loading) return <Spinner fullPage />;
  if (!user) return <Navigate to="/login" replace />;
  return <AppShell />;
}

function MemberGuard() {
  const { user, loading } = useMe();
  if (loading) return <Spinner fullPage />;
  if (!user) return <Navigate to="/login" replace />;
  if (!user.profileId) return <Navigate to="/onboarding" replace />;
  return <AppShell />;
}

function OnboardingGuard() {
  const { user, loading } = useMe();
  if (loading) return <Spinner fullPage />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.profileId) return <Navigate to="/" replace />;
  return <OnboardingPage />;
}

function GuestGuard({ children }: { children: React.ReactElement }) {
  const { user, loading } = useMe();
  if (loading) return <Spinner fullPage />;
  if (user) {
    return <Navigate to={user.profileId ? '/' : '/onboarding'} replace />;
  }
  return children;
}

export function App() {
  return (
    <ToastProvider>
      <MeProvider>
        <Routes>
          <Route
            path="/login"
            element={
              <GuestGuard>
                <LoginPage />
              </GuestGuard>
            }
          />
          <Route
            path="/register"
            element={
              <GuestGuard>
                <RegisterPage />
              </GuestGuard>
            }
          />
          <Route
            path="/forgot-password"
            element={
              <GuestGuard>
                <ForgotPasswordPage />
              </GuestGuard>
            }
          />
          <Route path="/ui-kit" element={<UiKitPreviewPage />} />
          <Route path="/onboarding" element={<OnboardingGuard />} />
          <Route element={<AuthGuard />}>
            <Route path="/account" element={<AccountSecurityPage />} />
          </Route>
          <Route element={<MemberGuard />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/tree" element={<FamilyTreePage />} />
            <Route path="/branches" element={<BranchesPage />} />
            <Route path="/profiles" element={<ProfilesPage />} />
            <Route path="/relationships" element={<RelationshipsPage />} />
            <Route path="/join-requests" element={<JoinRequestsPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </MeProvider>
    </ToastProvider>
  );
}
