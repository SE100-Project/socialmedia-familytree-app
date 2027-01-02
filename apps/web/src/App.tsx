import { Suspense, useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { CallOverlay } from './components/calling/CallOverlay';
import { AppShell } from './components/layout/AppShell';
import { RouteErrorBoundary } from './components/layout/RouteErrorBoundary';
import { OfflineBanner, Spinner, ToastProvider } from './components/ui';
import { usePageHeading } from './hooks/usePageHeading';
import { initFontSize } from './lib/font-size';
import { initLanguage } from './lib/i18n';
import { lazyRoute } from './lib/lazy-route';
import {
  canViewAuditLogs,
  getDefaultRouteForUser,
  isTechSupport,
  MeProvider,
  useMe,
} from './lib/me';
import { ChatSocketProvider } from './lib/use-chat-socket';
import { CallProvider } from './lib/use-webrtc-call';
import { initTheme } from './lib/theme';

const AccountSecurityPage = lazyRoute(() =>
  import('./pages/AccountSecurityPage').then((m) => ({ default: m.AccountSecurityPage })),
);
const AppearancePage = lazyRoute(() =>
  import('./pages/AppearancePage').then((m) => ({ default: m.AppearancePage })),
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
const NewUpdateRequestPage = lazyRoute(() =>
  import('./pages/genealogy/NewUpdateRequestPage').then((m) => ({
    default: m.NewUpdateRequestPage,
  })),
);
const FundsPage = lazyRoute(() =>
  import('./pages/FundsPage').then((m) => ({ default: m.FundsPage })),
);
const CampaignFormPage = lazyRoute(() =>
  import('./pages/CampaignFormPage').then((m) => ({ default: m.CampaignFormPage })),
);
const CalendarPage = lazyRoute(() =>
  import('./pages/CalendarPage').then((m) => ({ default: m.CalendarPage })),
);
const EventDetailPage = lazyRoute(() =>
  import('./pages/EventDetailPage').then((m) => ({ default: m.EventDetailPage })),
);
const EventFormPage = lazyRoute(() =>
  import('./pages/EventFormPage').then((m) => ({ default: m.EventFormPage })),
);
const HomePage = lazyRoute(() => import('./pages/HomePage').then((m) => ({ default: m.HomePage })));
const InvitationsPage = lazyRoute(() =>
  import('./pages/InvitationsPage').then((m) => ({ default: m.InvitationsPage })),
);
const JoinRequestsPage = lazyRoute(() =>
  import('./pages/JoinRequestsPage').then((m) => ({ default: m.JoinRequestsPage })),
);
const LoginPage = lazyRoute(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })));
const MenuPage = lazyRoute(() => import('./pages/MenuPage').then((m) => ({ default: m.MenuPage })));
const MessagesPage = lazyRoute(() =>
  import('./pages/MessagesPage').then((m) => ({ default: m.MessagesPage })),
);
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
const SavedPostsPage = lazyRoute(() =>
  import('./pages/SavedPostsPage').then((m) => ({ default: m.SavedPostsPage })),
);
const SuccessionPage = lazyRoute(() =>
  import('./pages/SuccessionPage').then((m) => ({ default: m.SuccessionPage })),
);
const SupportTicketsPage = lazyRoute(() =>
  import('./pages/SupportTicketsPage').then((m) => ({ default: m.SupportTicketsPage })),
);
const WorkPage = lazyRoute(() => import('./pages/WorkPage').then((m) => ({ default: m.WorkPage })));
const TechDashboardPage = lazyRoute(() =>
  import('./pages/TechDashboardPage').then((m) => ({ default: m.TechDashboardPage })),
);

// Chỉ tải trang xem trước UI Kit ở môi trường phát triển để không đóng gói `mocks/data.ts` vào bản production.
const UiKitPreviewPage = import.meta.env.DEV
  ? lazyRoute(() => import('./pages/UiKitPreviewPage').then((m) => ({ default: m.UiKitPreviewPage })))
  : null;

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
    initFontSize();
    initLanguage();
  }, []);

  usePageHeading();

  return (
    <ToastProvider>
      <MeProvider>
        <ChatSocketProvider>
        <CallProvider>
        <CallOverlay />
        <OfflineBanner />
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
              <Route path="/onboarding/invitations" element={<InvitationsPage />} />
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
              <Route path="/menu" element={<MenuPage />} />
              <Route path="/appearance" element={<AppearancePage />} />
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
                path="/saved"
                element={
                  <RouteErrorBoundary title="Không thể hiển thị bài đã lưu">
                    <SavedPostsPage />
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
              <Route path="/messages" element={<MessagesPage />} />
              <Route path="/messages/:conversationId" element={<MessagesPage />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/profile/:profileId" element={<ProfilePage />} />
              <Route path="/relationships" element={<RelationshipsPage />} />
              <Route
                path="/calendar"
                element={
                  <RouteErrorBoundary title="Không thể hiển thị lịch họ">
                    <CalendarPage />
                  </RouteErrorBoundary>
                }
              />
              <Route
                path="/calendar/new"
                element={
                  <RouteErrorBoundary title="Không thể hiển thị biểu mẫu sự kiện">
                    <EventFormPage key="new" />
                  </RouteErrorBoundary>
                }
              />
              <Route
                path="/calendar/events/:id"
                element={
                  <RouteErrorBoundary title="Không thể hiển thị sự kiện">
                    <EventDetailPage />
                  </RouteErrorBoundary>
                }
              />
              <Route
                path="/calendar/events/:id/edit"
                element={
                  <RouteErrorBoundary title="Không thể hiển thị biểu mẫu sự kiện">
                    <EventFormPage key="edit" />
                  </RouteErrorBoundary>
                }
              />
              <Route
                path="/funds"
                element={
                  <RouteErrorBoundary title="Không thể hiển thị quỹ dòng họ">
                    <FundsPage />
                  </RouteErrorBoundary>
                }
              />
              <Route
                path="/funds/campaigns/new"
                element={
                  <RouteErrorBoundary title="Không thể hiển thị biểu mẫu đợt vận động">
                    <CampaignFormPage />
                  </RouteErrorBoundary>
                }
              />
              <Route
                path="/funds/campaigns/:id/edit"
                element={
                  <RouteErrorBoundary title="Không thể hiển thị biểu mẫu đợt vận động">
                    <CampaignFormPage />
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
              <Route path="/update-requests/new" element={<NewUpdateRequestPage />} />
              <Route path="/work" element={<WorkPage />} />
              <Route path="/join-requests" element={<JoinRequestsPage />} />
            </Route>
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
        </CallProvider>
        </ChatSocketProvider>
      </MeProvider>
    </ToastProvider>
  );
}
