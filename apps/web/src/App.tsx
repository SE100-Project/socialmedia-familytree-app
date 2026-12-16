import {
  Activity,
  ChevronDown,
  ClipboardList,
  Copy,
  FileEdit,
  FolderTree,
  Home,
  Link2,
  LogOut,
  Network,
  Search,
  Shield,
  Trees,
  UserCheck,
  UserPlus,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, Route, Routes, useNavigate } from 'react-router-dom';
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  Spinner,
  ToastProvider,
} from './components/ui';
import { useOptionalToast } from './components/ui/Toast';
import { getInitials } from './lib/text';
import { isMockMode } from './lib/api';
import { genealogyApi } from './lib/genealogy-api';
import {
  canViewAuditLogs,
  formatRoleLabel,
  getManagedBranchIds,
  isClanHead,
  isPureTechSupport,
  isTechSupport,
  MeProvider,
  useMe,
  type Me,
} from './lib/me';
import { AccountSecurityPage } from './pages/AccountSecurityPage';
import { AuditLogsPage } from './pages/AuditLogsPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { BranchesPage } from './pages/genealogy/BranchesPage';
import { FamilyTreePage } from './pages/genealogy/FamilyTreePage';
import { ProfilesPage } from './pages/genealogy/ProfilesPage';
import { RelationshipsPage } from './pages/genealogy/RelationshipsPage';
import { UpdateRequestsPage } from './pages/genealogy/UpdateRequestsPage';
import { HomePage } from './pages/HomePage';
import { JoinRequestsPage } from './pages/JoinRequestsPage';
import { LoginPage } from './pages/LoginPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { RegisterPage } from './pages/RegisterPage';
import { TechDashboardPage } from './pages/TechDashboardPage';
import { UiKitPreviewPage } from './pages/UiKitPreviewPage';

type NavItem = { to: string; label: string; icon: LucideIcon; end?: boolean };

const MEMBER_NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Bảng tin', end: true, icon: Home },
  { to: '/tree', label: 'Cây gia phả', icon: Network },
  { to: '/profiles', label: 'Thành viên', icon: Users },
  { to: '/update-requests', label: 'Đề nghị', icon: FileEdit },
];

const REVIEW_NAV_ITEM: NavItem = { to: '/join-requests', label: 'Duyệt', icon: UserCheck };

const TECH_NAV_ITEMS: NavItem[] = [
  { to: '/tech', label: 'Tổng quan', end: true, icon: Activity },
  { to: '/audit-logs', label: 'Nhật ký hệ thống', icon: ClipboardList },
];

const ONBOARDING_NAV_ITEMS: NavItem[] = [
  { to: '/onboarding', label: 'Tham gia dòng họ', end: true, icon: UserPlus },
];

function getDefaultRouteForUser(user: Me): string {
  if (user.profileId) return '/';
  if (isTechSupport(user)) return '/tech';
  return '/onboarding';
}

function AccountMenuContent({
  user,
  displayName,
  avatarText,
  hasProfile,
  canReview,
  showAudit,
  pureTech,
  loggingOut,
  onLogout,
}: {
  user: Me | null;
  displayName: string;
  avatarText: string;
  hasProfile: boolean;
  canReview: boolean;
  showAudit: boolean;
  pureTech: boolean;
  loggingOut: boolean;
  onLogout: () => void;
}) {
  const toast = useOptionalToast();

  async function copyAccountCode() {
    if (!user?.accountCode) return;
    try {
      await navigator.clipboard.writeText(user.accountCode);
      toast?.show('success', 'Đã sao chép mã tài khoản');
    } catch {
      toast?.show('error', 'Không sao chép được, vui lòng chép thủ công');
    }
  }

  const showManage = hasProfile || (showAudit && !pureTech);

  return (
    <>
      <div className="account-menu-head">
        <span className="app-user-avatar" aria-hidden="true">
          {avatarText}
        </span>
        <div style={{ minWidth: 0 }}>
          <div className="account-menu-name">{displayName}</div>
          <div className="account-menu-meta">
            <span>{formatRoleLabel(user)}</span>
            {isMockMode() && <span className="badge badge-accent">Trải nghiệm</span>}
          </div>
          {user?.accountCode && (
            <span className="account-menu-code">
              Mã TK: {user.accountCode}
              <button
                type="button"
                className="icon-btn icon-btn--sm"
                aria-label="Sao chép mã tài khoản"
                title="Sao chép mã tài khoản"
                onClick={() => void copyAccountCode()}
              >
                <Copy size={13} aria-hidden="true" />
              </button>
            </span>
          )}
        </div>
      </div>
      <DropdownMenuSeparator />
      {hasProfile && user?.profileId && (
        <DropdownMenuItem
          to={`/profiles?focus=${encodeURIComponent(user.profileId)}`}
          icon={<UserRound size={16} />}
        >
          Hồ sơ của tôi
        </DropdownMenuItem>
      )}
      {showManage && (
        <>
          <DropdownMenuLabel>Quản lý dòng họ</DropdownMenuLabel>
          {hasProfile && (
            <>
              <DropdownMenuItem to="/branches" icon={<FolderTree size={16} />}>
                Chi phái
              </DropdownMenuItem>
              <DropdownMenuItem to="/relationships" icon={<Link2 size={16} />}>
                Quan hệ phả hệ
              </DropdownMenuItem>
            </>
          )}
          {canReview && (
            <DropdownMenuItem to="/join-requests" icon={<UserCheck size={16} />}>
              Quản lý gia nhập
            </DropdownMenuItem>
          )}
          {showAudit && (
            <DropdownMenuItem to="/audit-logs" icon={<ClipboardList size={16} />}>
              Nhật ký hệ thống
            </DropdownMenuItem>
          )}
        </>
      )}
      <DropdownMenuSeparator />
      <DropdownMenuItem to="/account" icon={<Shield size={16} />}>
        Tài khoản &amp; Bảo mật
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        tone="danger"
        icon={loggingOut ? <Spinner size="sm" /> : <LogOut size={16} />}
        disabled={loggingOut}
        onSelect={onLogout}
      >
        Đăng xuất
      </DropdownMenuItem>
    </>
  );
}

function AppShell() {
  const { user, logout, loggingOut } = useMe();
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');

  const pureTech = isPureTechSupport(user);
  const hasProfile = Boolean(user?.profileId);
  const canReviewJoinRequests = isClanHead(user) || getManagedBranchIds(user).length > 0;
  const showAuditLink = canViewAuditLogs(user);

  const [profileFullName, setProfileFullName] = useState<string | null>(null);

  useEffect(() => {
    const profileId = user?.profileId;
    // Ưu tiên họ tên người dùng tự khai trên tài khoản; chỉ tra hồ sơ khi tài khoản chưa có tên.
    if (!profileId || user?.fullName) {
      setProfileFullName(null);
      return;
    }
    let cancelled = false;
    void genealogyApi
      .getProfile(profileId)
      .then((profile) => {
        if (!cancelled && profile?.fullName) setProfileFullName(profile.fullName);
      })
      .catch(() => {
        /* giữ nhãn dự phòng nếu không tải được tên hồ sơ */
      });
    return () => {
      cancelled = true;
    };
  }, [user?.profileId, user?.fullName]);

  const knownName = user?.fullName?.trim() || profileFullName;
  const userDisplayName = knownName
    ? knownName
    : pureTech
      ? 'Kỹ thuật viên'
      : (user?.phone ?? user?.email ?? user?.accountCode ?? 'Thành viên');
  const userAvatarText = knownName
    ? getInitials(knownName)
    : pureTech
      ? 'KT'
      : getInitials(user?.email ?? user?.phone, 'TV');
  const brandTarget = user ? getDefaultRouteForUser(user) : '/';

  const navItems: NavItem[] = hasProfile
    ? [...MEMBER_NAV_ITEMS, ...(canReviewJoinRequests ? [REVIEW_NAV_ITEM] : [])]
    : pureTech
      ? TECH_NAV_ITEMS
      : ONBOARDING_NAV_ITEMS;

  // Thanh điều hướng di động: tối đa 4 mục + "Thêm"
  const mobileItems: NavItem[] = hasProfile
    ? [
        MEMBER_NAV_ITEMS[0],
        MEMBER_NAV_ITEMS[1],
        MEMBER_NAV_ITEMS[2],
        canReviewJoinRequests ? REVIEW_NAV_ITEM : MEMBER_NAV_ITEMS[3],
      ]
    : navItems;

  function onQuickSearch(e: FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    navigate(q ? `/profiles?q=${encodeURIComponent(q)}` : '/profiles');
  }

  const menuContent = (
    <AccountMenuContent
      user={user}
      displayName={userDisplayName}
      avatarText={userAvatarText}
      hasProfile={hasProfile}
      canReview={canReviewJoinRequests}
      showAudit={showAuditLink}
      pureTech={pureTech}
      loggingOut={loggingOut}
      onLogout={() => void logout()}
    />
  );

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-inner">
          <div className="app-header-left">
            <Link to={brandTarget} className="app-brand">
              <span className="app-brand-crest" aria-hidden="true">
                <Trees size={20} strokeWidth={2.2} />
              </span>
              <span>Gia Phả Số</span>
              {pureTech && <span className="app-brand-tag">Vận hành</span>}
            </Link>

            {hasProfile && (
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
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  title={item.label}
                  aria-label={item.label}
                  className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
                >
                  <Icon size={18} aria-hidden="true" />
                  <span className="nav-link-label">{item.label}</span>
                </NavLink>
              );
            })}
          </nav>

          <div className="app-header-right">
            {hasProfile && (
              <Link
                to="/profiles"
                className="app-icon-btn app-search-icon-btn"
                aria-label="Tìm thành viên"
                title="Tìm thành viên"
              >
                <Search size={18} aria-hidden="true" />
              </Link>
            )}
            <DropdownMenu
              label="Tài khoản"
              align="end"
              trigger={(props) => (
                <button
                  type="button"
                  {...props}
                  className="app-account-trigger"
                  title={`${userDisplayName} · ${formatRoleLabel(user)}`}
                >
                  <span className="app-user-avatar" aria-hidden="true">
                    {userAvatarText}
                  </span>
                  <span className="app-account-trigger-name app-user-label">
                    {userDisplayName}
                  </span>
                  <ChevronDown size={16} aria-hidden="true" className="app-account-trigger-chevron" />
                  <span className="visually-hidden">Mở menu tài khoản</span>
                </button>
              )}
            >
              {menuContent}
            </DropdownMenu>
          </div>
        </div>
      </header>

      <main className="app-main">
        <Outlet />
      </main>

      <nav className="app-mobile-nav" aria-label="Điều hướng di động">
        {mobileItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `mobile-nav-link${isActive ? ' active' : ''}`}
            >
              <Icon size={20} aria-hidden="true" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
        <NavLink
          to="/account"
          className={({ isActive }) => `mobile-nav-link${isActive ? ' active' : ''}`}
        >
          <Shield size={20} aria-hidden="true" />
          <span>Tài khoản</span>
        </NavLink>
      </nav>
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
  if (!user.profileId) return <Navigate to={getDefaultRouteForUser(user)} replace />;
  return <AppShell />;
}

function OnboardingGuard() {
  const { user, loading } = useMe();
  if (loading) return <Spinner fullPage />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.profileId || isTechSupport(user)) {
    return <Navigate to={getDefaultRouteForUser(user)} replace />;
  }
  return <AppShell />;
}

function TechGuard() {
  const { user, loading } = useMe();
  if (loading) return <Spinner fullPage />;
  if (!user) return <Navigate to="/login" replace />;
  if (!isTechSupport(user)) return <Navigate to={getDefaultRouteForUser(user)} replace />;
  return <AppShell />;
}

function AuditGuard() {
  const { user, loading } = useMe();
  if (loading) return <Spinner fullPage />;
  if (!user) return <Navigate to="/login" replace />;
  if (!canViewAuditLogs(user)) return <Navigate to={getDefaultRouteForUser(user)} replace />;
  return <AppShell />;
}

function GuestGuard({ children }: { children: React.ReactElement }) {
  const { user, loading } = useMe();
  if (loading) return <Spinner fullPage />;
  if (user) {
    return <Navigate to={getDefaultRouteForUser(user)} replace />;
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
          <Route element={<OnboardingGuard />}>
            <Route path="/onboarding" element={<OnboardingPage />} />
          </Route>
          <Route element={<TechGuard />}>
            <Route path="/tech" element={<TechDashboardPage />} />
          </Route>
          <Route element={<AuditGuard />}>
            <Route path="/audit-logs" element={<AuditLogsPage />} />
          </Route>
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
