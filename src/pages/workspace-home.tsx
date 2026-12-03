import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/auth/auth-context";
import { getSupabaseClient } from "@/lib/supabase";
import { useAppStore } from "@/state/app-store";

type Workspace = {
  id: string;
  name: string;
  description: string | null;
  owner_id: string;
};

export default function WorkspaceHome() {
  const { user, signOut } = useAuth();
  const queryClient = useQueryClient();
  const activeWorkspaceId = useAppStore((state) => state.activeWorkspaceId);
  const setActiveWorkspaceId = useAppStore((state) => state.setActiveWorkspaceId);
  const [workspaceName, setWorkspaceName] = useState("");
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  const workspacesQuery = useQuery({
    queryKey: ["workspaces", user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("workspaces")
        .select("id, name, description, owner_id")
        .order("created_at", { ascending: true });
      if (error) throw error;
      return data as Workspace[];
    },
  });

  async function createWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    const name = workspaceName.trim();
    if (!name || name.length > 100) {
      setFormError("Enter a workspace name between 1 and 100 characters.");
      return;
    }
    setSaving(true);
    try {
      const { data, error } = await getSupabaseClient().rpc("create_workspace", { p_name: name });
      if (error) throw error;
      setWorkspaceName("");
      setActiveWorkspaceId(data as string);
      await queryClient.invalidateQueries({ queryKey: ["workspaces", user?.id] });
    } catch {
      setFormError("We couldn't create the workspace. Try again.");
    } finally {
      setSaving(false);
    }
  }

  function switchWorkspace(workspaceId: string) {
    queryClient.removeQueries({
      predicate: (query) => query.queryKey[0] !== "workspaces",
    });
    setActiveWorkspaceId(workspaceId);
  }

  const workspaces = workspacesQuery.data ?? [];
  const currentWorkspace = workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? workspaces[0];

  return (
    <main className="min-h-svh bg-[#080d18] px-5 py-8 text-[#e9edf5] sm:px-9">
      <div className="mx-auto max-w-5xl">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#253044] pb-5">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-[#8270ff] text-lg font-extrabold text-white">P</span>
            <div>
              <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-[#a29cff]">ProjectOS</p>
              <p className="text-sm text-[#9aa6bd]">Workspace</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="max-w-48 truncate text-sm text-[#aab5ca]">{user?.email}</span>
            <button className="rounded-lg border border-[#34435d] bg-[#172137] px-3 py-2 text-sm font-semibold text-[#cbd5ed] hover:bg-[#27354d]" onClick={() => void signOut()} type="button">Sign out</button>
          </div>
        </header>

        <section className="mt-10">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">Your workspace</p>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white">
            {currentWorkspace?.name ?? "Set up your workspace"}
          </h1>
          <p className="mt-3 max-w-2xl leading-7 text-[#8f9eb8]">
            Your account is connected. Project lists and collaboration features will appear here as the workspace is configured.
          </p>
        </section>

        {workspaces.length > 1 && (
          <label className="mt-8 block max-w-sm text-sm font-semibold text-[#b7c5d8]">
            Switch workspace
            <select className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc]" onChange={(event) => switchWorkspace(event.target.value)} value={currentWorkspace?.id}>
              {workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
            </select>
          </label>
        )}

        {workspacesQuery.isLoading && <p className="mt-8 text-sm text-[#9aa6bd]" role="status">Loading your workspaces…</p>}
        {workspacesQuery.isError && (
          <div className="mt-8 rounded-xl border border-[#743749] bg-[#3d1f2c] p-4 text-sm text-[#ffd0d8]" role="alert">
            We couldn't load your workspaces. Refresh to try again.
            <button className="ml-3 font-bold underline" onClick={() => void workspacesQuery.refetch()} type="button">Retry</button>
          </div>
        )}

        {!workspacesQuery.isLoading && !workspacesQuery.isError && workspaces.length === 0 && (
          <form className="mt-8 max-w-md rounded-xl border border-[#26344a] bg-[#121a29] p-5" onSubmit={createWorkspace}>
            <label className="block text-sm font-semibold text-[#b7c5d8]">
              Workspace name
              <input className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc]" maxLength={100} onChange={(event) => setWorkspaceName(event.target.value)} required value={workspaceName} />
            </label>
            {formError && <p className="mt-3 text-sm text-[#ffb9c6]" role="alert">{formError}</p>}
            <button className="mt-4 rounded-lg bg-[#7868f9] px-4 py-2.5 font-bold text-white disabled:opacity-60" disabled={saving} type="submit">{saving ? "Creating…" : "Create workspace"}</button>
          </form>
        )}

        {currentWorkspace && (
          <div className="mt-8 rounded-xl border border-[#26344a] bg-[#121a29] p-5">
            <p className="text-sm font-semibold text-white">Workspace access</p>
            <p className="mt-2 text-sm text-[#8f9eb8]">This workspace is loaded from the authorized Supabase session.</p>
          </div>
        )}
      </div>
    </main>
  );
}
