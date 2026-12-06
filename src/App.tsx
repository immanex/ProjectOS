import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AuthGuard } from "@/auth/auth-guard";
import { useAuth } from "@/auth/auth-context";
import { ConfigurationNotice } from "@/auth/configuration-notice";
import { SignedOutRoute } from "@/auth/signed-out-route";
import { ErrorBoundary } from "@/components/error-boundary";
import { ConfirmHost } from "@/components/ui/confirm-host";
import { PageLoading } from "@/components/ui/states";

// Visitors download the landing page or the sign-in form, not the whole application.
const LandingPage = lazy(() => import("@/marketing/landing-page"));
const PrivacyPage = lazy(() => import("@/marketing/privacy-page"));
const TermsPage = lazy(() => import("@/marketing/terms-page"));
const AuthPage = lazy(() => import("@/pages/auth-page"));
const UpdatePasswordPage = lazy(() => import("@/pages/update-password-page"));
const WorkspaceLayout = lazy(() => import("@/layouts/workspace-layout"));
const DashboardPage = lazy(() => import("@/pages/dashboard-page"));
const MyTasksPage = lazy(() => import("@/pages/my-tasks-page"));
const AssistantPage = lazy(() => import("@/pages/assistant-page"));
const IntegrationsPage = lazy(() => import("@/pages/integrations-page"));
const KnowledgePage = lazy(() => import("@/pages/knowledge-page"));
const ActivityPage = lazy(() => import("@/pages/activity-page"));
const TeamPage = lazy(() => import("@/pages/team-page"));
const SettingsPage = lazy(() => import("@/pages/settings-page"));
const ProjectPage = lazy(() => import("@/projects/project-page"));
const ProjectsPage = lazy(() => import("@/pages/projects-page"));
const NotionOAuthCallbackPage = lazy(() => import("@/pages/notion-oauth-callback-page"));
const GoogleCalendarCallbackPage = lazy(() => import("@/pages/google-calendar-callback-page"));
const GoogleGmailCallbackPage = lazy(() => import("@/pages/google-gmail-callback-page"));
const AcceptInvitePage = lazy(() => import("@/pages/accept-invite-page"));
const DesignSystemPage = import.meta.env.DEV ? lazy(() => import("@/dev/design-system-page")) : null;

export default function App() {
  const { configurationMissing } = useAuth();
  const { pathname } = useLocation();
  if (configurationMissing) return <ConfigurationNotice />;

  return (
    <>
      <ErrorBoundary resetKey={pathname} scope="page">
        <Suspense fallback={<PageLoading>Opening ProjectOS</PageLoading>}>
          <Routes>
            {/* One page for all three, so a typed email survives moving between them. */}
            <Route element={<SignedOutRoute><AuthPage /></SignedOutRoute>}>
              <Route path="/login" element={null} />
              <Route path="/signup" element={null} />
              <Route path="/forgot-password" element={null} />
            </Route>
            <Route path="/update-password" element={<UpdatePasswordPage />} />
            {/* Public, signed in or not: Google's consent screen links to both. */}
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route element={<AuthGuard landing={<LandingPage />} />}>
              <Route path="/integrations/notion/callback" element={<NotionOAuthCallbackPage />} />
              <Route path="/integrations/google-calendar/callback" element={<GoogleCalendarCallbackPage />} />
              <Route path="/integrations/google-gmail/callback" element={<GoogleGmailCallbackPage />} />
              <Route path="/accept-invite" element={<AcceptInvitePage />} />
              <Route element={<WorkspaceLayout />}>
                <Route path="/" element={<DashboardPage />} />
                <Route path="/tasks" element={<MyTasksPage />} />
                <Route path="/assistant" element={<AssistantPage />} />
                <Route path="/knowledge" element={<KnowledgePage />} />
                <Route path="/integrations" element={<IntegrationsPage />} />
                <Route path="/activity" element={<ActivityPage />} />
                <Route path="/team" element={<TeamPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/projects" element={<ProjectsPage />} />
                <Route path="/projects/:projectId" element={<Navigate to="overview" replace />} />
                <Route path="/projects/:projectId/:tab" element={<ProjectPage />} />
              </Route>
            </Route>
            {DesignSystemPage && <Route path="/design" element={<DesignSystemPage />} />}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </ErrorBoundary>
      <ConfirmHost />
    </>
  );
}
