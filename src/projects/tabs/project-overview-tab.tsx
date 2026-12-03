import { useQuery } from "@tanstack/react-query";
import { CalendarDays, CheckSquare, FileText, MessageSquare, Scale } from "lucide-react";
import { Link } from "react-router-dom";
import { getSupabaseClient } from "@/lib/supabase";
import { useProject } from "@/projects/project-context";

type RecentMessage = { id: string; body: string; created_at: string; deleted_at: string | null };
type RecentDecision = { id: string; title: string; rationale: string; created_at: string };

export default function ProjectOverviewTab() {
  const project = useProject();
  const countsQuery = useQuery({
    queryKey: ["project-counts", project.id],
    queryFn: async () => {
      const client = getSupabaseClient();
      const [tasks, messages, decisions, files] = await Promise.all([
        client.from("tasks").select("id", { count: "exact", head: true }).eq("project_id", project.id).is("deleted_at", null),
        client.from("messages").select("id", { count: "exact", head: true }).eq("project_id", project.id).is("deleted_at", null),
        client.from("decisions").select("id", { count: "exact", head: true }).eq("project_id", project.id).is("deleted_at", null),
        client.from("files").select("id", { count: "exact", head: true }).eq("project_id", project.id).is("deleted_at", null),
      ]);
      const error = tasks.error ?? messages.error ?? decisions.error ?? files.error;
      if (error) throw error;
      return { tasks: tasks.count ?? 0, messages: messages.count ?? 0, decisions: decisions.count ?? 0, files: files.count ?? 0 };
    },
  });

  const recentMessagesQuery = useQuery({
    queryKey: ["project-recent-messages", project.id],
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("messages")
        .select("id, body, created_at, deleted_at")
        .eq("project_id", project.id)
        .is("deleted_at", null)
        .order("project_sequence", { ascending: false })
        .limit(3);
      if (error) throw error;
      return data as RecentMessage[];
    },
  });

  const recentDecisionsQuery = useQuery({
    queryKey: ["project-recent-decisions", project.id],
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("decisions")
        .select("id, title, rationale, created_at")
        .eq("project_id", project.id)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(3);
      if (error) throw error;
      return data as RecentDecision[];
    },
  });

  const countCards = [
    { label: "Tasks", icon: CheckSquare, value: countsQuery.data?.tasks },
    { label: "Messages", icon: MessageSquare, value: countsQuery.data?.messages },
    { label: "Decisions", icon: Scale, value: countsQuery.data?.decisions },
    { label: "Files", icon: FileText, value: countsQuery.data?.files },
  ];

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(300px,1fr)]">
      <div className="space-y-5">
        {countsQuery.isError && <p className="rounded-lg border border-[#743749] bg-[#3d1f2c] px-4 py-3 text-sm text-[#ffd0d8]" role="alert">Project totals couldn't load.</p>}
        <section aria-label="Project statistics" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {countCards.map(({ label, icon: Icon, value }) => (
            <article className="rounded-xl border border-[#26354e] bg-[#131c2d] p-4" key={label}>
              <div className="flex items-center justify-between text-xs text-[#8c9bb4]"><span>{label}</span><Icon className="text-[#a69bfd]" size={17} /></div>
              <p className="mt-3 text-2xl font-extrabold text-white">{countsQuery.isLoading ? "…" : countsQuery.isError ? "—" : value}</p>
            </article>
          ))}
        </section>

        <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
          <header className="flex items-center justify-between border-b border-[#27344a] px-5 py-4"><h2 className="text-sm font-bold text-[#eff4ff]">Project details</h2>{project.deadline && <span className="flex items-center gap-1.5 text-xs text-[#9aa6bd]"><CalendarDays size={14} />Due {project.deadline}</span>}</header>
          <div className="grid gap-px bg-[#26344a] sm:grid-cols-2">
            <div className="bg-[#121a29] p-5"><p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#8b99b1]">Visibility</p><p className="mt-2 text-sm font-semibold text-white">{project.visibility === "private" ? "Private project" : "Visible to workspace members"}</p><p className="mt-1 text-xs leading-5 text-[#8392aa]">{project.visibility === "private" ? "Only explicitly added project members can read project records." : "Workspace members can access this project's records."}</p></div>
            <div className="bg-[#121a29] p-5"><p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#8b99b1]">Status</p><p className="mt-2 text-sm font-semibold capitalize text-white">{project.status}</p><p className="mt-1 text-xs leading-5 text-[#8392aa]">{project.status === "archived" ? "Read-only until a workspace administrator restores it." : "Project records can be updated by authorized members."}</p></div>
            {project.start_date && <div className="bg-[#121a29] p-5"><p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#8b99b1]">Start date</p><p className="mt-2 text-sm font-semibold text-white">{project.start_date}</p></div>}
          </div>
        </section>
      </div>

      <div className="space-y-5">
        <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
          <header className="flex items-center justify-between border-b border-[#27344a] px-5 py-4"><h2 className="text-sm font-bold text-[#eff4ff]">Recent messages</h2><Link className="text-xs font-bold text-[#b4aaff] hover:underline" to={`/projects/${project.id}/chat`}>Open chat</Link></header>
          <div className="px-5 py-2">
            {recentMessagesQuery.isLoading && <p className="py-5 text-xs text-[#8c9ab2]" role="status">Loading messages…</p>}
            {recentMessagesQuery.isError && <p className="py-5 text-xs text-[#ffb9c6]" role="alert">Messages couldn't load.</p>}
            {!recentMessagesQuery.isLoading && !recentMessagesQuery.isError && recentMessagesQuery.data?.length === 0 && <p className="py-7 text-center text-xs text-[#8c9ab2]">No messages have been posted.</p>}
            {recentMessagesQuery.data?.map((message) => <div className="border-b border-[#263246] py-3 last:border-b-0" key={message.id}><p className="line-clamp-3 whitespace-pre-wrap text-xs leading-5 text-[#c3cfe1]">{message.body}</p><time className="mt-1.5 block text-[10px] text-[#74839d]">{new Date(message.created_at).toLocaleString()}</time></div>)}
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
          <header className="flex items-center justify-between border-b border-[#27344a] px-5 py-4"><h2 className="text-sm font-bold text-[#eff4ff]">Recent decisions</h2><Link className="text-xs font-bold text-[#b4aaff] hover:underline" to={`/projects/${project.id}/decisions`}>View decisions</Link></header>
          <div className="px-5 py-2">
            {recentDecisionsQuery.isLoading && <p className="py-5 text-xs text-[#8c9ab2]" role="status">Loading decisions…</p>}
            {recentDecisionsQuery.isError && <p className="py-5 text-xs text-[#ffb9c6]" role="alert">Decisions couldn't load.</p>}
            {!recentDecisionsQuery.isLoading && !recentDecisionsQuery.isError && recentDecisionsQuery.data?.length === 0 && <p className="py-7 text-center text-xs text-[#8c9ab2]">No decisions have been recorded.</p>}
            {recentDecisionsQuery.data?.map((decision) => <article className="border-b border-[#263246] py-3 last:border-b-0" key={decision.id}><h3 className="text-xs font-bold text-white">{decision.title}</h3><p className="mt-1 line-clamp-3 text-xs leading-5 text-[#8c9ab2]">{decision.rationale}</p></article>)}
          </div>
        </section>
      </div>
    </div>
  );
}
