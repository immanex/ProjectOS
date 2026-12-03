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
import SettingsPage from "@/pages/settings-page";
import ProjectPage from "@/projects/project-page";
import NotionOAuthCallbackPage from "@/pages/notion-oauth-callback-page";

function ConfigurationNotice() {
  return (
    <main className="grid min-h-svh place-items-center bg-[#080d18] px-5 text-[#e9edf5]">
      <section className="max-w-xl rounded-2xl border border-[#26344a] bg-[#121a29] p-8">
        <p className="text-xs font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">ProjectOS setup</p>
        <h1 className="mt-2 text-2xl font-extrabold text-white">Connect the local Supabase project</h1>
        <p className="mt-3 leading-7 text-[#9aa6bd]">
          Copy <span className="font-mono text-[#d4dcf0]">.env.example</span> to <span className="font-mono text-[#d4dcf0]">.env.local</span>, then set the public Supabase URL and anon key. No server secret belongs in this file.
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
        <Route element={<WorkspaceLayout />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/tasks" element={<MyTasksPage />} />
          <Route path="/assistant" element={<AssistantPage />} />
          <Route path="/integrations" element={<IntegrationsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/projects/:projectId" element={<Navigate to="overview" replace />} />
          <Route path="/projects/:projectId/:tab" element={<ProjectPage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
