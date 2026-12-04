import { useState, type FormEvent } from "react";
import {
  Activity,
  BookOpen,
  ChevronDown,
  LayoutDashboard,
  Menu,
  Plug,
  Settings,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/auth/auth-context";
import { getSupabaseClient } from "@/lib/supabase";
import { useAppStore } from "@/state/app-store";
import { ProjectDialog } from "@/projects/project-dialog";
import { WorkspaceScope, type ProjectSummary, type Workspace } from "@/workspaces/workspace-context";

function navClass(isActive: boolean) {
  return `flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-semibold transition ${
    isActive ? "bg-[#202942] text-white" : "text-[#9aa6bd] hover:bg-[#172137] hover:text-white"
  }`;
}

function WorkspaceSetup({ userId }: { userId: string }) {
  const [name, setName] = useState("");
  const [errorText, setErrorText] = useState("");
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  const setActiveWorkspaceId = useAppStore((state) => state.setActiveWorkspaceId);

  async function createWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 100) {
      setErrorText("Enter a workspace name between 1 and 100 characters.");
      return;
    }
    setBusy(true);
    setErrorText("");
    try {
      const { data, error } = await getSupabaseClient().rpc("create_workspace", { p_name: trimmed });
      if (error) throw error;
      if (typeof data !== "string") throw new Error("WORKSPACE_CREATE_FAILED");
      setActiveWorkspaceId(data);
      setName("");
      await queryClient.invalidateQueries({ queryKey: ["workspaces", userId] });
    } catch {
      setErrorText("We couldn't create the workspace. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-svh place-items-center bg-[#080d18] px-5 text-[#e9edf5]">
      <section className="w-full max-w-lg rounded-2xl border border-[#26344a] bg-[#121a29] p-7 shadow-2xl sm:p-9">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-[#8270ff] text-lg font-extrabold text-white">P</span>
          <p className="text-xl font-extrabold tracking-tight text-white">ProjectOS</p>
        </div>
        <p className="mt-7 text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">Workspace setup</p>
        <h1 className="mt-2 text-2xl font-extrabold text-white">Create your first workspace</h1>
        <p className="mt-3 text-sm leading-6 text-[#8f9eb8]">A workspace keeps your projects and team access together.</p>
        <form className="mt-6" onSubmit={createWorkspace}>
          <label className="block text-sm font-semibold text-[#b7c5d8]">
            Workspace name
            <input autoFocus className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc]" maxLength={100} onChange={(event) => setName(event.target.value)} value={name} />
          </label>
          {errorText && <p className="mt-3 text-sm text-[#ffb9c6]" role="alert">{errorText}</p>}
          <button className="mt-4 rounded-lg border border-[#8e7dff] bg-[#7868f9] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60" disabled={busy} type="submit">
            {busy ? "Creating…" : "Create workspace"}
          </button>
        </form>
      </section>
    </main>
  );
}

export default function WorkspaceLayout() {
  const { user, signOut } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const activeWorkspaceId = useAppStore((state) => state.activeWorkspaceId);
  const setActiveWorkspaceId = useAppStore((state) => state.setActiveWorkspaceId);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [projectDialogOpen, setProjectDialogOpen] = useState(false);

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
        .select("id, workspace_id, name, description, color, status, visibility")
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

  function switchWorkspace(id: string) {
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== "workspaces" });
    setActiveWorkspaceId(id);
  }

  if (workspacesQuery.isLoading) {
    return <main className="grid min-h-svh place-items-center bg-[#080d18] text-[#aab5ca]"><p role="status">Loading your workspace…</p></main>;
  }
  if (workspacesQuery.isError) {
    return (
      <main className="grid min-h-svh place-items-center bg-[#080d18] px-5 text-[#e9edf5]">
        <section className="max-w-lg rounded-xl border border-[#743749] bg-[#3d1f2c] p-5" role="alert">
          <p>We couldn't load your workspaces.</p>
          <button className="mt-3 font-bold underline" onClick={() => void workspacesQuery.refetch()} type="button">Try again</button>
        </section>
      </main>
    );
  }
  if (workspaces.length === 0 && user) return <WorkspaceSetup userId={user.id} />;

  const canManageProjects = roleQuery.data === "owner" || roleQuery.data === "admin";
  const activeProjects = (projectsQuery.data ?? []).filter((project) => project.status === "active");
  const currentTitle = (() => {
    if (location.pathname === "/") return "Home";
    if (location.pathname === "/tasks") return "My Tasks";
    if (location.pathname === "/assistant") return "AI Assistant";
    if (location.pathname === "/knowledge") return "Knowledge";
    if (location.pathname === "/integrations") return "Integrations";
    if (location.pathname === "/activity") return "Activity";
    if (location.pathname === "/team") return "Team";
    if (location.pathname === "/settings") return "Settings";
    const project = (projectsQuery.data ?? []).find((item) => location.pathname.includes(item.id));
    return project?.name ?? "Project";
  })();

  const scopeValue = {
    workspaces,
    workspace,
    workspaceId,
    projects: projectsQuery.data ?? [],
    role: roleQuery.data ?? null,
    loading: projectsQuery.isLoading || roleQuery.isLoading,
    openProjectDialog: () => setProjectDialogOpen(true),
  };

  return (
    <WorkspaceScope.Provider value={scopeValue}>
      <div className="min-h-svh bg-[#080d18] text-[#e9edf5] lg:grid lg:grid-cols-[252px_minmax(0,1fr)]">
        <aside className="border-b border-[#243044] bg-[#0e1421] lg:flex lg:min-h-svh lg:flex-col lg:border-b-0 lg:border-r lg:px-3 lg:py-5">
          <div className="flex items-center justify-between px-4 py-3 lg:px-2 lg:pb-6">
            <Link className="flex items-center gap-2.5 text-lg font-extrabold tracking-tight text-white" to="/">
              <span className="grid size-8 place-items-center rounded-[10px] bg-[#8270ff] text-base text-white shadow-[0_0_25px_#7061f94a]">P</span>
              ProjectOS
            </Link>
            <button aria-expanded={mobileOpen} aria-label={mobileOpen ? "Close navigation" : "Open navigation"} className="rounded-lg p-2 text-[#9aa6bd] hover:bg-[#202942] lg:hidden" onClick={() => setMobileOpen((open) => !open)} type="button">
              {mobileOpen ? <X size={19} /> : <Menu size={19} />}
            </button>
          </div>

          <div className={`${mobileOpen ? "block" : "hidden"} px-3 pb-4 lg:block lg:px-0 lg:pb-0`}>
            <label className="block px-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#7e8aa4]">
              Workspace
              <span className="relative mt-2 block">
                <select aria-label="Switch workspace" className="w-full appearance-none rounded-lg border border-[#2d3a52] bg-[#121a29] px-3 py-2.5 pr-8 text-sm font-semibold normal-case tracking-normal text-[#dbe3f5] disabled:cursor-not-allowed disabled:opacity-70" disabled={workspaces.length < 2} onChange={(event) => switchWorkspace(event.target.value)} value={workspaceId ?? ""}>
                  {workspaces.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-3 text-[#8d9bb4]" size={15} />
              </span>
            </label>

            <p className="mb-2 mt-5 px-3 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#7e8aa4]">ProjectOS</p>
            <nav aria-label="Workspace navigation" className="space-y-1">
              <NavLink className={({ isActive }) => navClass(isActive)} end onClick={() => setMobileOpen(false)} to="/"><LayoutDashboard size={17} /> Home</NavLink>
              <NavLink className={({ isActive }) => navClass(isActive)} onClick={() => setMobileOpen(false)} to="/assistant"><Sparkles size={17} /> AI Assistant</NavLink>
            </nav>

            <div className="mb-2 mt-7 flex items-center justify-between px-3">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#7e8aa4]">Projects</p>
              {canManageProjects && (
                <button aria-label="Create project" className="rounded-md p-1 text-[#a6b0c6] hover:bg-[#202942] hover:text-white" onClick={() => setProjectDialogOpen(true)} type="button">+</button>
              )}
            </div>
            <nav aria-label="Projects" className="max-h-[34vh] space-y-1 overflow-y-auto">
              {projectsQuery.isLoading && <p className="px-3 py-2 text-xs text-[#7887a0]" role="status">Loading projects…</p>}
              {projectsQuery.isError && <p className="px-3 py-2 text-xs text-[#ffb9c6]" role="alert">Projects couldn't load.</p>}
              {!projectsQuery.isLoading && activeProjects.length === 0 && <p className="px-3 py-2 text-xs leading-5 text-[#7887a0]">No active projects yet.</p>}
              {activeProjects.map((project) => (
                <Link
                  className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-[#aab5ca] transition hover:bg-[#202942] hover:text-white ${location.pathname.includes(project.id) ? "bg-[#242a42] text-white" : ""}`}
                  key={project.id}
                  onClick={() => setMobileOpen(false)}
                  to={`/projects/${project.id}/overview`}
                >
                  <span className="size-2 shrink-0 rounded-[3px]" style={{ backgroundColor: project.color ?? "#8270ff" }} />
                  <span className="min-w-0 flex-1 truncate">{project.name}</span>
                  {project.visibility === "private" && <span aria-label="Private project" className="text-[10px] text-[#9c8dff]">Private</span>}
                </Link>
              ))}
            </nav>
            <nav aria-label="Knowledge and workspace" className="mt-5 space-y-1 border-t border-[#263043] pt-4">
              <NavLink className={({ isActive }) => navClass(isActive)} onClick={() => setMobileOpen(false)} to="/knowledge"><BookOpen size={17} /> Knowledge</NavLink>
              <NavLink className={({ isActive }) => navClass(isActive)} onClick={() => setMobileOpen(false)} to="/integrations"><Plug size={17} /> Integrations</NavLink>
              <NavLink className={({ isActive }) => navClass(isActive)} onClick={() => setMobileOpen(false)} to="/activity"><Activity size={17} /> Activity</NavLink>
              <NavLink className={({ isActive }) => navClass(isActive)} onClick={() => setMobileOpen(false)} to="/team"><Users size={17} /> Team</NavLink>
              <NavLink className={({ isActive }) => navClass(isActive)} onClick={() => setMobileOpen(false)} to="/settings"><Settings size={17} /> Settings</NavLink>
            </nav>
            <div className="mt-5 flex items-center justify-between border-t border-[#263043] px-3 pt-4 lg:hidden">
              <span className="max-w-[70%] truncate text-xs text-[#9aa6bd]">{user?.email}</span>
              <button className="rounded-lg px-2 py-1.5 text-xs font-semibold text-[#9aa6bd] hover:bg-[#202942] hover:text-white" onClick={() => void signOut()} type="button">Sign out</button>
            </div>
          </div>

          <div className="mt-3 hidden border-t border-[#263043] px-2 pt-4 lg:mt-auto lg:block">
            <div className="flex items-center gap-2.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#3f4784] text-xs font-extrabold text-white">{(user?.email?.[0] ?? "U").toUpperCase()}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-[#dbe3f5]">{user?.email}</p>
                <p className="mt-0.5 text-[10px] capitalize text-[#8290a8]">{roleQuery.data ?? "Workspace member"}</p>
              </div>
              <button className="rounded-lg px-2 py-1.5 text-xs font-semibold text-[#9aa6bd] hover:bg-[#202942] hover:text-white" onClick={() => void signOut()} type="button">Sign out</button>
            </div>
          </div>
        </aside>

        <div className="flex min-h-svh min-w-0 flex-col">
          <header className="flex min-h-[68px] items-center justify-between gap-4 border-b border-[#253044] bg-[#0c1220] px-5 sm:px-8">
            <p className="truncate text-sm text-[#7e8aa1]">{workspace?.name} <span className="px-2 text-[#44516a]">/</span><strong className="font-semibold text-[#f4f6ff]">{currentTitle}</strong></p>
            <div className="flex shrink-0 items-center gap-2">
              {roleQuery.data && <span className="hidden rounded-full border border-[#303d58] bg-[#19243a] px-2.5 py-1.5 text-[10px] font-semibold capitalize text-[#c3d4ff] sm:inline-flex">{roleQuery.data}</span>}
            </div>
          </header>
          <main className="w-full flex-1 px-4 py-6 sm:px-7 sm:py-8 xl:px-9">
            <Outlet />
          </main>
        </div>
      </div>

      {projectDialogOpen && workspaceId && (
        <ProjectDialog
          onClose={() => setProjectDialogOpen(false)}
          onCreated={(projectId) => {
            setProjectDialogOpen(false);
            void queryClient.invalidateQueries({ queryKey: ["projects", workspaceId] });
            navigate(`/projects/${projectId}/overview`);
          }}
          workspaceId={workspaceId}
        />
      )}
    </WorkspaceScope.Provider>
  );
}
