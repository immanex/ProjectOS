import { Navigate, Route, Routes } from "react-router-dom";
import { AuthGuard } from "@/auth/auth-guard";
import { useAuth } from "@/auth/auth-context";
import AuthPage from "@/pages/auth-page";
import UpdatePasswordPage from "@/pages/update-password-page";
import WorkspaceLayout from "@/layouts/workspace-layout";
import DashboardPage from "@/pages/dashboard-page";
import MyTasksPage from "@/pages/my-tasks-page";
import AssistantPage from "@/pages/assistant-page";
import IntegrationsPage from "@/pages/integrations-page";
import KnowledgePage from "@/pages/knowledge-page";
import ActivityPage from "@/pages/activity-page";
import TeamPage from "@/pages/team-page";
import SettingsPage from "@/pages/settings-page";
import ProjectPage from "@/projects/project-page";
import NotionOAuthCallbackPage from "@/pages/notion-oauth-callback-page";
import GoogleCalendarCallbackPage from "@/pages/google-calendar-callback-page";
import GoogleGmailCallbackPage from "@/pages/google-gmail-callback-page";
import AcceptInvitePage from "@/pages/accept-invite-page";

function ConfigurationNotice() {
  return (
    <main style={{ 
      display: "grid", 
      minHeight: "100vh", 
      placeItems: "center", 
      background: "var(--color-bg)", 
      padding: "0 20px",
      color: "var(--color-text)"
    }}>
      <section style={{
        maxWidth: "600px",
        borderRadius: "var(--radius-modal)",
        border: "1px solid var(--color-border)",
        background: "var(--color-panel)",
        padding: "32px"
      }}>
        <p style={{ 
          fontSize: "11px", 
          fontWeight: 800, 
          textTransform: "uppercase", 
          letterSpacing: "0.18em", 
          color: "var(--color-accent-light)"
        }}>
          ProjectOS setup
        </p>
        <h1 style={{ 
          marginTop: "8px", 
          fontSize: "24px", 
          fontWeight: 800, 
          color: "#fff" 
        }}>
          Connect the local Supabase project
        </h1>
        <p style={{ 
          marginTop: "12px", 
          lineHeight: 1.7, 
          color: "var(--color-text-subtle)" 
        }}>
          Copy <span style={{ fontFamily: "monospace", color: "#d4dcf0" }}>.env.example</span> to{" "}
          <span style={{ fontFamily: "monospace", color: "#d4dcf0" }}>.env.local</span>, then set the 
          public Supabase URL and anon key. No server secret belongs in this file.
        </p>
      </section>
    </main>
  );
}

export default function App() {
  const { configurationMissing } = useAuth();
  if (configurationMissing) return <ConfigurationNotice />;

  return (
    <Routes>
      <Route path="/login" element={<AuthPage />} />
      <Route path="/update-password" element={<UpdatePasswordPage />} />
      <Route element={<AuthGuard />}>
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
          <Route path="/projects/:projectId" element={<Navigate to="overview" replace />} />
          <Route path="/projects/:projectId/:tab" element={<ProjectPage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
