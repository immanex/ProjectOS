import { Suspense, useEffect, useState } from "react";
import { Menu } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { useAuth } from "@/auth/auth-context";
import { AssistantIcon } from "@/components/brand/assistant-icon";
import { CenteredPage } from "@/components/brand/centered-page";
import { Logo } from "@/components/brand/logo";
import { ErrorBoundary } from "@/components/error-boundary";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { PageLoading, PageSkeleton } from "@/components/ui/states";
import { getSupabaseClient } from "@/lib/supabase";
import { useAppStore } from "@/state/app-store";
import { ProjectDialog } from "@/projects/project-dialog";
import { WorkspaceScope, type ProjectSummary, type Workspace } from "@/workspaces/workspace-context";
import { workspaceNavigation } from "./navigation";
import { Sidebar, type SidebarProps } from "./sidebar";
import { WorkspaceSetup } from "./workspace-setup";

export default function WorkspaceLayout() {
  const { user, signOut } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const activeWorkspaceId = useAppStore((state) => state.activeWorkspaceId);
  const setActiveWorkspaceId = useAppStore((state) => state.setActiveWorkspaceId);
  const [mobileOpen, setMobileOpen] = useState(false);
  // A new key each time it opens, so the form starts empty, while closing still animates.
  const [projectDialog, setProjectDialog] = useState({ open: false, key: 0 });

  const workspacesQuery = useQuery({
    queryKey: ["workspaces", user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("workspaces")
        .select("id, name, description, owner_id, assistant_disabled")
        .order("created_at", { ascending: true });
      if (error) throw error;
      return data as Workspace[];
    },
  });

  const workspaces = workspacesQuery.data ?? [];
  const workspace = workspaces.find((item) => item.id === activeWorkspaceId) ?? workspaces[0] ?? null;
  const workspaceId = workspace?.id ?? null;

  const projectsQuery = useQuery({
    queryKey: ["projects", workspaceId],
    enabled: Boolean(workspaceId),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("projects")
        .select("id, workspace_id, name, description, color, status, visibility, deadline")
        .eq("workspace_id", workspaceId!)
        .order("created_at", { ascending: true })
        .limit(100);
      if (error) throw error;
      return data as ProjectSummary[];
    },
  });

  const roleQuery = useQuery({
    queryKey: ["workspace-role", workspaceId, user?.id],
    enabled: Boolean(workspaceId && user),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("workspace_members")
        .select("role")
        .eq("workspace_id", workspaceId!)
        .eq("user_id", user!.id)
        .maybeSingle();
      if (error) throw error;
      return (data?.role ?? null) as "owner" | "admin" | "member" | null;
    },
  });

  const projectInView = projectsQuery.data?.find((item) => location.pathname.startsWith(`/projects/${item.id}/`));
  const pageTitle = projectInView?.name
    ?? workspaceNavigation.find((item) => item.to === location.pathname)?.label
    ?? { "/projects": "Projects", "/tasks": "My tasks" }[location.pathname];

  useEffect(() => {
    document.title = pageTitle ? `${pageTitle} · ProjectOS` : "ProjectOS";
    return () => { document.title = "ProjectOS"; };
  }, [pageTitle]);

  // Following a link starts the next page at its top. Going back keeps the browser's own position.
  useEffect(() => {
    if (navigationType !== "POP" && window.scrollY > 0) window.scrollTo({ top: 0, behavior: "instant" });
  }, [location.pathname, navigationType]);

  function switchWorkspace(id: string) {
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== "workspaces" });
    setActiveWorkspaceId(id);
  }

  if (workspacesQuery.isLoading) return <PageLoading>Opening ProjectOS</PageLoading>;
  if (workspacesQuery.isError) {
    return (
      <CenteredPage
        actions={<><Button loading={workspacesQuery.isFetching} onClick={() => void workspacesQuery.refetch()}>Try again</Button><Button onClick={() => void signOut()} variant="outline">Sign out</Button></>}
        live="alert"
        title="We couldn't load your workspaces"
      >
        Check your connection, then try again.
      </CenteredPage>
    );
  }
  if (workspaces.length === 0 && user) return <WorkspaceSetup userId={user.id} />;

  const canManageProjects = roleQuery.data === "owner" || roleQuery.data === "admin";
  const scopeValue = {
    workspaces,
    workspace,
    workspaceId,
    projects: projectsQuery.data ?? [],
    role: roleQuery.data ?? null,
    loading: projectsQuery.isLoading || roleQuery.isLoading,
    openProjectDialog: () => setProjectDialog((current) => ({ open: true, key: current.key + 1 })),
  };

  const displayName: unknown = user?.user_metadata?.display_name;
  const sidebar: SidebarProps = {
    workspaces,
    workspace,
    onSwitchWorkspace: switchWorkspace,
    projects: scopeValue.projects.filter((project) => project.status === "active"),
    projectsStatus: projectsQuery.status,
    onRetryProjects: () => void projectsQuery.refetch(),
    onCreateProject: canManageProjects ? scopeValue.openProjectDialog : undefined,
    account: { name: typeof displayName === "string" && displayName.trim() ? displayName.trim() : null, email: user?.email ?? "" },
    onSignOut: () => void signOut(),
  };

  return (
    <WorkspaceScope.Provider value={scopeValue}>
      <a className="fixed top-2 left-2 z-50 -translate-y-20 rounded-lg bg-foreground px-4 py-2.5 text-sm font-semibold text-background focus:translate-y-0" href="#main">Skip to content</a>
      <div className="min-h-svh lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
        <aside aria-label="Sidebar" className="sticky top-0 hidden h-svh flex-col border-r bg-sidebar lg:flex"><Sidebar {...sidebar} /></aside>

        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-background/90 px-2 backdrop-blur-md lg:hidden">
          <div className="flex items-center gap-1">
            <Sheet onOpenChange={setMobileOpen} open={mobileOpen}>
              <SheetTrigger asChild><Button aria-label="Open navigation" className="size-11" size="icon" variant="ghost"><Menu aria-hidden="true" className="size-5" /></Button></SheetTrigger>
              <SheetContent hideTitle title="Navigation"><Sidebar {...sidebar} onNavigate={() => setMobileOpen(false)} /></SheetContent>
            </Sheet>
            <Link aria-label="ProjectOS" className="rounded-md" to="/"><Logo className="text-[1.0625rem]" /></Link>
          </div>
          {location.pathname !== "/assistant" && (
            <Link className={buttonVariants({ variant: "ghost", className: "h-11 text-brand" })} to="/assistant"><AssistantIcon className="h-4.5" />Ask</Link>
          )}
        </header>

        <main className="min-w-0 outline-none" id="main" tabIndex={-1}>
          <ErrorBoundary resetKey={location.pathname} scope="section">
            <Suspense fallback={<PageSkeleton />}><Outlet /></Suspense>
          </ErrorBoundary>
        </main>
      </div>

      {workspaceId && (
        <ProjectDialog
          key={projectDialog.key}
          onCreated={(projectId) => {
            setProjectDialog((current) => ({ ...current, open: false }));
            void queryClient.invalidateQueries({ queryKey: ["projects", workspaceId] });
            navigate(`/projects/${projectId}/overview`);
          }}
          onOpenChange={(open) => setProjectDialog((current) => ({ ...current, open }))}
          open={projectDialog.open}
          workspaceId={workspaceId}
        />
      )}
    </WorkspaceScope.Provider>
  );
}
