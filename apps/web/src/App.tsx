import {
  FolderTree,
  Home,
  Link2,
  LogOut,
  Network,
  Search,
  Shield,
  Trees,
  UserCheck,
  Users,
} from 'lucide-react';
import { FormEvent, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, Route, Routes, useNavigate } from 'react-router-dom';
import { Button, Spinner, ToastProvider } from './components/ui';
import { isMockMode } from './lib/api';
import { formatRoleLabel, getManagedBranchIds, isClanHead, MeProvider, useMe } from './lib/me';
import { BranchesPage } from './pages/genealogy/BranchesPage';
import { FamilyTreePage } from './pages/genealogy/FamilyTreePage';
import { ProfilesPage } from './pages/genealogy/ProfilesPage';
import { RelationshipsPage } from './pages/genealogy/RelationshipsPage';
import { UpdateRequestsPage } from './pages/genealogy/UpdateRequestsPage';
import { HomePage } from './pages/HomePage';
import { AccountSecurityPage } from './pages/AccountSecurityPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { JoinRequestsPage } from './pages/JoinRequestsPage';
import { LoginPage } from './pages/LoginPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { RegisterPage } from './pages/RegisterPage';
import { UiKitPreviewPage } from './pages/UiKitPreviewPage';

const NAV_ITEMS = [
  { to: '/', label: 'Bảng tin', shortLabel: 'Bảng tin', end: true, icon: Home },
  { to: '/tree', label: 'Cây gia phả', shortLabel: 'Cây phả hệ', icon: Network },
  { to: '/profiles', label: 'Hồ sơ', shortLabel: 'Hồ sơ', icon: Users },
  { to: '/branches', label: 'Chi phái', shortLabel: 'Chi phái', icon: FolderTree },
  { to: '/relationships', label: 'Quan hệ', shortLabel: 'Quan hệ', icon: Link2 },
];

function getInitials(text: string | null | undefined): string {
  if (!text) return 'TV';
  const cleaned = text.trim();
  if (!cleaned) return 'TV';
  return cleaned.slice(0, 2).toUpperCase();
}

function AppShell() {
  const { user, logout, loggingOut } = useMe();
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');
  const canReviewJoinRequests = isClanHead(user) || getManagedBranchIds(user).length > 0;
  const userLabel =
    user?.displayName ?? user?.phone ?? user?.email ?? user?.accountCode ?? 'Thành viên';

  function onQuickSearch(e: FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    navigate(q ? `/profiles?q=${encodeURIComponent(q)}` : '/profiles');
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-inner">
          <div className="app-header-left">
            <Link to="/" className="app-brand">
              <span className="app-brand-crest" aria-hidden="true">
                <Trees size={20} strokeWidth={2.2} />
              </span>
              <span>Gia Phả Số</span>
            </Link>

            {user?.profileId && (
              <form className="app-search" onSubmit={onQuickSearch} role="search">
                <Search size={16} className="app-search-icon" aria-hidden="true" />
                <input
                  type="search"
                  className="app-search-input"
                  placeholder="Tìm thành viên..."
                  aria-label="Tìm thành viên trong gia phả"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </form>
            )}
          </div>

          <nav className="app-nav" aria-label="Điều hướng chính">
            {user?.profileId ? (
              NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
                  >
                    <Icon size={17} aria-hidden="true" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })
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
                <UserCheck size={17} aria-hidden="true" />
                <span>Hộp duyệt</span>
              </NavLink>
            )}
          </nav>

          <div className="app-user-bar">
            {isMockMode() && <span className="badge badge-accent">Demo</span>}
            <Link
              to="/account"
              className="app-user-pill"
              title={`${userLabel} · ${formatRoleLabel(user)} · Cài đặt bảo mật`}
            >
              <span className="app-user-avatar" aria-hidden="true">
                {getInitials(user?.accountCode ?? userLabel)}
              </span>
              <span className="app-user-label">{userLabel}</span>
            </Link>
            <Button size="sm" variant="ghost" onClick={() => void logout()} isLoading={loggingOut}>
              <LogOut size={15} aria-hidden="true" />
              <span>Đăng xuất</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="app-main">
        <Outlet />
      </main>

      {user?.profileId && (
        <nav className="app-mobile-nav" aria-label="Điều hướng di động">
          <NavLink
            to="/"
            end
            className={({ isActive }) => `mobile-nav-link${isActive ? ' active' : ''}`}
          >
            <Home size={20} aria-hidden="true" />
            <span>Bảng tin</span>
          </NavLink>
          <NavLink
            to="/tree"
            className={({ isActive }) => `mobile-nav-link${isActive ? ' active' : ''}`}
          >
            <Network size={20} aria-hidden="true" />
            <span>Cây phả hệ</span>
          </NavLink>
          <NavLink
            to="/profiles"
            className={({ isActive }) => `mobile-nav-link${isActive ? ' active' : ''}`}
          >
            <Users size={20} aria-hidden="true" />
            <span>Hồ sơ</span>
          </NavLink>
          {canReviewJoinRequests ? (
            <NavLink
              to="/join-requests"
              className={({ isActive }) => `mobile-nav-link${isActive ? ' active' : ''}`}
            >
              <UserCheck size={20} aria-hidden="true" />
              <span>Hộp duyệt</span>
            </NavLink>
          ) : (
            <NavLink
              to="/branches"
              className={({ isActive }) => `mobile-nav-link${isActive ? ' active' : ''}`}
            >
              <FolderTree size={20} aria-hidden="true" />
              <span>Chi phái</span>
            </NavLink>
          )}
          <NavLink
            to="/account"
            className={({ isActive }) => `mobile-nav-link${isActive ? ' active' : ''}`}
          >
            <Shield size={20} aria-hidden="true" />
            <span>Bảo mật</span>
          </NavLink>
        </nav>
      )}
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
            <Route path="/update-requests" element={<UpdateRequestsPage />} />
            <Route path="/join-requests" element={<JoinRequestsPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </MeProvider>
    </ToastProvider>
  );
}
