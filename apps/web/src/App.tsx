import {
  Activity,
  BarChart3,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Contrast,
  Copy,
  Crown,
  Database,
  Eye,
  FileEdit,
  FolderTree,
  HelpCircle,
  Home,
  Languages,
  LifeBuoy,
  Link2,
  LogOut,
  Monitor,
  Moon,
  Network,
  Search,
  Shield,
  Sun,
  Trees,
  Type,
  UserCheck,
  UserCircle,
  UserPlus,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { FormEvent, Suspense, type ReactNode, useEffect, useState } from 'react';
import {
  Link,
  NavLink,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { NotificationBell } from './components/notifications/NotificationBell';
import {
  Avatar,
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  ErrorBoundary,
  Spinner,
  ToastProvider,
} from './components/ui';
import { useOptionalToast } from './components/ui/Toast';
import { getInitials } from './lib/text';
import {
  getThemePreference,
  initTheme,
  setThemePreference,
  subscribeThemeChange,
  type ThemePreference,
} from './lib/theme';
import { lazyRoute, resetFailedLazyRoutes } from './lib/lazy-route';
import { isMockMode } from './lib/api';
import {
  canViewAuditLogs,
  formatRoleLabel,
  getDefaultRouteForUser,
  getManagedBranchIds,
  isClanHead,
  isPureTechSupport,
  isTechSupport,
  MeProvider,
  useMe,
  type Me,
} from './lib/me';
const AccountSecurityPage = lazyRoute(() =>
  import('./pages/AccountSecurityPage').then((m) => ({ default: m.AccountSecurityPage })),
);
const AuditLogsPage = lazyRoute(() =>
  import('./pages/AuditLogsPage').then((m) => ({ default: m.AuditLogsPage })),
);
const ForgotPasswordPage = lazyRoute(() =>
  import('./pages/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })),
);
const BranchesPage = lazyRoute(() =>
  import('./pages/genealogy/BranchesPage').then((m) => ({ default: m.BranchesPage })),
);
const FamilyTreePage = lazyRoute(() =>
  import('./pages/genealogy/FamilyTreePage').then((m) => ({ default: m.FamilyTreePage })),
);
const ProfilesPage = lazyRoute(() =>
  import('./pages/genealogy/ProfilesPage').then((m) => ({ default: m.ProfilesPage })),
);
const RelationshipsPage = lazyRoute(() =>
  import('./pages/genealogy/RelationshipsPage').then((m) => ({ default: m.RelationshipsPage })),
);
const UpdateRequestsPage = lazyRoute(() =>
  import('./pages/genealogy/UpdateRequestsPage').then((m) => ({ default: m.UpdateRequestsPage })),
);
const FundsPage = lazyRoute(() =>
  import('./pages/FundsPage').then((m) => ({ default: m.FundsPage })),
);
const HomePage = lazyRoute(() => import('./pages/HomePage').then((m) => ({ default: m.HomePage })));
const JoinRequestsPage = lazyRoute(() =>
  import('./pages/JoinRequestsPage').then((m) => ({ default: m.JoinRequestsPage })),
);
const LoginPage = lazyRoute(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })));
const NotFoundPage = lazyRoute(() =>
  import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })),
);
const NotificationsPage = lazyRoute(() =>
  import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage })),
);
const OnboardingPage = lazyRoute(() =>
  import('./pages/OnboardingPage').then((m) => ({ default: m.OnboardingPage })),
);
const PrivacyPage = lazyRoute(() =>
  import('./pages/PrivacyPage').then((m) => ({ default: m.PrivacyPage })),
);
const ProfilePage = lazyRoute(() =>
  import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })),
);
const RegisterPage = lazyRoute(() =>
  import('./pages/RegisterPage').then((m) => ({ default: m.RegisterPage })),
);
const ReportsPage = lazyRoute(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const SuccessionPage = lazyRoute(() =>
  import('./pages/SuccessionPage').then((m) => ({ default: m.SuccessionPage })),
);
const SupportTicketsPage = lazyRoute(() =>
  import('./pages/SupportTicketsPage').then((m) => ({ default: m.SupportTicketsPage })),
);
const TechDashboardPage = lazyRoute(() =>
  import('./pages/TechDashboardPage').then((m) => ({ default: m.TechDashboardPage })),
);

// Chỉ tải trang xem trước UI Kit ở môi trường phát triển để không đóng gói `mocks/data.ts` vào bản production.
const UiKitPreviewPage = import.meta.env.DEV
  ? lazyRoute(() => import('./pages/UiKitPreviewPage').then((m) => ({ default: m.UiKitPreviewPage })))
  : null;

type NavItem = { to: string; label: string; shortLabel?: string; icon: LucideIcon; end?: boolean };

const MEMBER_NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Bảng tin', end: true, icon: Home },
  { to: '/tree', label: 'Cây gia phả', shortLabel: 'Cây', icon: Network },
  { to: '/profiles', label: 'Thành viên', icon: Users },
  { to: '/update-requests', label: 'Đề nghị', icon: FileEdit },
];

const REVIEW_NAV_ITEM: NavItem = { to: '/join-requests', label: 'Duyệt', icon: UserCheck };

const TECH_NAV_ITEMS: NavItem[] = [
  { to: '/tech', label: 'Tổng quan', end: true, icon: Activity },
  { to: '/support?scope=technical', label: 'Phiếu hỗ trợ', shortLabel: 'Hỗ trợ', icon: LifeBuoy },
  { to: '/tech/succession', label: 'Kế nhiệm', icon: Crown },
  { to: '/audit-logs', label: 'Nhật ký hệ thống', shortLabel: 'Nhật ký', icon: ClipboardList },
];

const ONBOARDING_NAV_ITEMS: NavItem[] = [
  { to: '/onboarding', label: 'Tham gia dòng họ', shortLabel: 'Tham gia', end: true, icon: UserPlus },
];

function RouteErrorBoundary({ title, children }: { title: string; children: ReactNode }) {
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
  const [themePref, setThemePref] = useState<ThemePreference>(() => getThemePreference());
  const [langPref, setLangPref] = useState<'vi' | 'en'>(() => {
    try {
      return localStorage.getItem('gp_lang_pref') === 'en' ? 'en' : 'vi';
    } catch {
      return 'vi';
    }
  });
  const [fontSizePref, setFontSizePref] = useState<'normal' | 'large'>(() => {
    try {
      return localStorage.getItem('gp_font_size') === 'large' ? 'large' : 'normal';
    } catch {
      return 'normal';
    }
  });

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('font-size-large', fontSizePref === 'large');
    }
    try {
      localStorage.setItem('gp_font_size', fontSizePref);
    } catch {
      // ignore storage errors
    }
  }, [fontSizePref]);

  useEffect(() => {
    return subscribeThemeChange((pref) => setThemePref(pref));
  }, []);

  function onChangeTheme(next: ThemePreference) {
    setThemePref(next);
    setThemePreference(next);
    const label = next === 'light' ? 'Sáng' : next === 'dark' ? 'Tối' : 'Theo máy';
    toast?.show('info', `Đã chọn chế độ giao diện: ${label}`);
  }

  function onChangeLang(next: 'vi' | 'en') {
    setLangPref(next);
    try {
      localStorage.setItem('gp_lang_pref', next);
    } catch {
      // ignore
    }
    toast?.show('info', next === 'vi' ? 'Ngôn ngữ: Tiếng Việt' : 'Language: English');
  }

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
    <div className="c09-menu">
      {/* Thẻ hồ sơ phía trên (C09 Men Lam) */}
      <div className="c09-profile-box">
        <div className="c09-profile-top">
          <Avatar
            src={user?.avatarUrl ?? user?.portraitUrl ?? null}
            fallbackText={avatarText}
            size="md"
            decorative
          />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="c09-name">{displayName}</div>
            <div className="c09-code">
              {user?.accountCode ? `Mã tài khoản ${user.accountCode}` : formatRoleLabel(user)}
              {isMockMode() && (
                <span className="badge badge-accent" style={{ marginLeft: 6 }}>
                  Trải nghiệm
                </span>
              )}
            </div>
          </div>
          {user?.accountCode && (
            <button
              type="button"
              className="c09-copy-btn"
              aria-label="Sao chép mã tài khoản"
              title="Sao chép mã tài khoản"
              onClick={() => void copyAccountCode()}
            >
              <Copy size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        {hasProfile && user?.profileId && (
          <Link to="/profile" className="c09-view-profile-btn">
            <UserCircle size={18} aria-hidden="true" />
            <span>Xem trang cá nhân</span>
          </Link>
        )}
      </div>

      {/* Nhóm tài khoản & quyền riêng tư (C09) */}
      <DropdownMenuItem
        to="/account"
        icon={
          <span className="c09-icon-circle">
            <Shield size={16} />
          </span>
        }
      >
        <span className="c09-item-row">
          <span>Tài khoản &amp; Bảo mật</span>
          <ChevronRight size={15} className="c09-chevron" aria-hidden="true" />
        </span>
      </DropdownMenuItem>

      {hasProfile && (
        <DropdownMenuItem
          to="/profile?privacy=1"
          icon={
            <span className="c09-icon-circle">
              <Eye size={16} />
            </span>
          }
        >
          <span className="c09-item-row">
            <span>Quyền riêng tư</span>
            <ChevronRight size={15} className="c09-chevron" aria-hidden="true" />
          </span>
        </DropdownMenuItem>
      )}

      {hasProfile && (
        <DropdownMenuItem
          to="/account#profile-privacy"
          icon={
            <span className="c09-icon-circle">
              <Database size={16} />
            </span>
          }
        >
          <span className="c09-item-row">
            <span>Dữ liệu của tôi</span>
            <ChevronRight size={15} className="c09-chevron" aria-hidden="true" />
          </span>
        </DropdownMenuItem>
      )}

      {/* Quản lý dòng họ (giữ nguyên quyền theo vai trò) */}
      {showManage && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Quản lý dòng họ</DropdownMenuLabel>
          {hasProfile && (
            <>
              <DropdownMenuItem to="/branches" icon={<FolderTree size={16} />}>
                Chi phái
              </DropdownMenuItem>
              <DropdownMenuItem to="/relationships" icon={<Link2 size={16} />}>
                Quan hệ phả hệ
              </DropdownMenuItem>
              <DropdownMenuItem to="/funds" icon={<Wallet size={16} />}>
                Quỹ dòng họ
              </DropdownMenuItem>
              <DropdownMenuItem to="/support" icon={<LifeBuoy size={16} />}>
                Hỗ trợ kỹ thuật
              </DropdownMenuItem>
            </>
          )}
          {canReview && (
            <>
              <DropdownMenuItem to="/join-requests" icon={<UserCheck size={16} />}>
                Quản lý gia nhập
              </DropdownMenuItem>
              <DropdownMenuItem to="/reports" icon={<BarChart3 size={16} />}>
                Báo cáo
              </DropdownMenuItem>
            </>
          )}
          {isTechSupport(user) && (
            <DropdownMenuItem to="/tech/succession" icon={<Crown size={16} />}>
              Kế nhiệm Trưởng họ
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

      {/* Nhóm tùy chọn hiển thị (C09) */}
      <div className="c09-pref-block">
        <div className="c09-pref-head">
          <span className="c09-icon-circle">
            <Contrast size={16} aria-hidden="true" />
          </span>
          <span className="c09-pref-title">Giao diện</span>
        </div>
        <div className="c09-pref-track c09-pref-track--full" role="radiogroup" aria-label="Giao diện">
          <button
            type="button"
            role="radio"
            aria-checked={themePref === 'light'}
            className={`c09-seg-opt${themePref === 'light' ? ' is-active' : ''}`}
            onClick={() => onChangeTheme('light')}
          >
            <Sun size={14} aria-hidden="true" />
            <span>Sáng</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={themePref === 'dark'}
            className={`c09-seg-opt${themePref === 'dark' ? ' is-active' : ''}`}
            onClick={() => onChangeTheme('dark')}
          >
            <Moon size={14} aria-hidden="true" />
            <span>Tối</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={themePref === 'system'}
            className={`c09-seg-opt${themePref === 'system' ? ' is-active' : ''}`}
            onClick={() => onChangeTheme('system')}
          >
            <Monitor size={14} aria-hidden="true" />
            <span>Theo máy</span>
          </button>
        </div>
      </div>

      <div className="c09-pref-block">
        <div className="c09-pref-head">
          <span className="c09-icon-circle">
            <Languages size={16} aria-hidden="true" />
          </span>
          <span className="c09-pref-title">Ngôn ngữ</span>
        </div>
        <div className="c09-pref-track" role="radiogroup" aria-label="Ngôn ngữ">
          <button
            type="button"
            role="radio"
            aria-checked={langPref === 'vi'}
            className={`c09-seg-opt${langPref === 'vi' ? ' is-active' : ''}`}
            onClick={() => onChangeLang('vi')}
          >
            Tiếng Việt
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={langPref === 'en'}
            className={`c09-seg-opt${langPref === 'en' ? ' is-active' : ''}`}
            onClick={() => onChangeLang('en')}
          >
            English
          </button>
        </div>
      </div>

      <div className="c09-fontsize-row">
        <span className="c09-pref-head" style={{ marginBottom: 0 }}>
          <span className="c09-icon-circle">
            <Type size={16} aria-hidden="true" />
          </span>
          <span className="c09-pref-title">Cỡ chữ</span>
        </span>
        <div className="c09-fontsize-pills" role="radiogroup" aria-label="Cỡ chữ">
          <button
            type="button"
            role="radio"
            aria-checked={fontSizePref === 'normal'}
            className={`c09-size-pill${fontSizePref === 'normal' ? ' is-active' : ''}`}
            onClick={() => setFontSizePref('normal')}
          >
            Vừa
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={fontSizePref === 'large'}
            className={`c09-size-pill${fontSizePref === 'large' ? ' is-active' : ''}`}
            onClick={() => setFontSizePref('large')}
          >
            Lớn
          </button>
        </div>
      </div>

      <DropdownMenuItem
        to="/support"
        icon={
          <span className="c09-icon-circle">
            <HelpCircle size={16} />
          </span>
        }
      >
        <span className="c09-item-row">
          <span>Trợ giúp</span>
          <ChevronRight size={15} className="c09-chevron" aria-hidden="true" />
        </span>
      </DropdownMenuItem>

      <DropdownMenuSeparator />

      <DropdownMenuItem
        tone="danger"
        icon={
          <span className="c09-icon-circle">
            {loggingOut ? <Spinner size="sm" /> : <LogOut size={16} />}
          </span>
        }
        disabled={loggingOut}
        onSelect={onLogout}
      >
        Đăng xuất
      </DropdownMenuItem>
    </div>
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

  // displayName từ /auth/me: ưu tiên họ tên hồ sơ đã liên kết, sau đó là tên tự khai khi đăng ký.
  const knownName = user?.displayName?.trim() || null;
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
            <NotificationBell />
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
                  <Avatar
                    src={user?.avatarUrl ?? user?.portraitUrl ?? null}
                    fallbackText={userAvatarText}
                    size="sm"
                    decorative
                  />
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
        <RouteErrorBoundary title="Không thể hiển thị trang này">
          <Suspense fallback={<Spinner fullPage />}>
            <Outlet />
          </Suspense>
        </RouteErrorBoundary>
      </main>

      <nav className="app-mobile-nav" aria-label="Điều hướng di động">
        {mobileItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              aria-label={item.shortLabel ? item.label : undefined}
              className={({ isActive }) => `mobile-nav-link${isActive ? ' active' : ''}`}
            >
              <Icon size={20} aria-hidden="true" />
              <span>{item.shortLabel ?? item.label}</span>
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

function SupportGuard() {
  const { user, loading } = useMe();
  if (loading) return <Spinner fullPage />;
  if (!user) return <Navigate to="/login" replace />;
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
  useEffect(() => initTheme(), []);

  useEffect(() => {
    try {
      const isLarge = localStorage.getItem('gp_font_size') === 'large';
      document.documentElement.classList.toggle('font-size-large', isLarge);
    } catch {
      // ignore storage errors
    }
  }, []);

  return (
    <ToastProvider>
      <MeProvider>
        <Suspense fallback={<Spinner fullPage />}>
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
          <Route path="/privacy" element={<PrivacyPage />} />
          {import.meta.env.DEV && UiKitPreviewPage && (
            <Route
              path="/ui-kit"
              element={
                <Suspense fallback={<Spinner fullPage />}>
                  <UiKitPreviewPage />
                </Suspense>
              }
            />
          )}
          <Route element={<OnboardingGuard />}>
            <Route path="/onboarding" element={<OnboardingPage />} />
          </Route>
          <Route element={<TechGuard />}>
            <Route path="/tech" element={<TechDashboardPage />} />
            <Route path="/tech/succession" element={<SuccessionPage />} />
          </Route>
          <Route element={<SupportGuard />}>
            <Route path="/support" element={<SupportTicketsPage />} />
          </Route>
          <Route element={<AuditGuard />}>
            <Route path="/audit-logs" element={<AuditLogsPage />} />
          </Route>
          <Route element={<AuthGuard />}>
            <Route path="/account" element={<AccountSecurityPage />} />
            <Route path="/notifications" element={<NotificationsPage />} />
          </Route>
          <Route element={<MemberGuard />}>
            <Route
              path="/"
              element={
                <RouteErrorBoundary title="Không thể hiển thị bảng tin">
                  <HomePage />
                </RouteErrorBoundary>
              }
            />
            <Route
              path="/tree"
              element={
                <RouteErrorBoundary title="Không thể hiển thị cây gia phả">
                  <FamilyTreePage />
                </RouteErrorBoundary>
              }
            />
            <Route path="/branches" element={<BranchesPage />} />
            <Route path="/profiles" element={<ProfilesPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/profile/:profileId" element={<ProfilePage />} />
            <Route path="/relationships" element={<RelationshipsPage />} />
            <Route
              path="/funds"
              element={
                <RouteErrorBoundary title="Không thể hiển thị quỹ dòng họ">
                  <FundsPage />
                </RouteErrorBoundary>
              }
            />
            <Route
              path="/reports"
              element={
                <RouteErrorBoundary title="Không thể hiển thị trang báo cáo">
                  <ReportsPage />
                </RouteErrorBoundary>
              }
            />
            <Route path="/update-requests" element={<UpdateRequestsPage />} />
            <Route path="/join-requests" element={<JoinRequestsPage />} />
          </Route>
          <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </MeProvider>
    </ToastProvider>
  );
}
