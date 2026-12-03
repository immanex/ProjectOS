import { useState } from "react";
import { BookOpenCheck, Link2, Trash2 } from "lucide-react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { getSupabaseClient } from "@/lib/supabase";
import { useProject } from "@/projects/project-context";
import { useWorkspace } from "@/workspaces/workspace-context";

type Decision = {
  id: string;
  project_id: string;
  title: string;
  rationale: string;
  author_id: string;
  source_message_id: string | null;
  created_at: string;
};
type SourceMessage = { id: string; body: string; project_sequence: number };

const decisionSchema = z.object({
  title: z.string().trim().min(1, "Enter a decision title.").max(150, "Use 150 characters or fewer."),
  rationale: z.string().trim().min(1, "Describe what the team decided.").max(10000, "Use 10,000 characters or fewer."),
  sourceMessageId: z.string(),
});
type DecisionFields = z.infer<typeof decisionSchema>;

export default function ProjectDecisionsTab({ currentUserId }: { currentUserId: string }) {
  const project = useProject();
  const { role } = useWorkspace();
  const queryClient = useQueryClient();
  const [requestError, setRequestError] = useState("");
  const canManage = role === "owner" || role === "admin";

  const decisionsQuery = useQuery({
    queryKey: ["project-decisions", project.id],
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("decisions")
        .select("id, project_id, title, rationale, author_id, source_message_id, created_at")
        .eq("project_id", project.id)
        .is("deleted_at", null)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as Decision[];
    },
  });

  const sourceQuery = useQuery({
    queryKey: ["project-message-sources", project.id],
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("messages")
        .select("id, body, project_sequence")
        .eq("project_id", project.id)
        .is("deleted_at", null)
        .order("project_sequence", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data as SourceMessage[];
    },
  });

  const form = useForm<DecisionFields>({
    resolver: zodResolver(decisionSchema),
    defaultValues: { title: "", rationale: "", sourceMessageId: "" },
  });

  async function createDecision(fields: DecisionFields) {
    setRequestError("");
    const { error } = await getSupabaseClient().from("decisions").insert({
      project_id: project.id,
      title: fields.title,
      rationale: fields.rationale,
      source_message_id: fields.sourceMessageId || null,
    });
    if (error) {
      setRequestError("We couldn't save this decision. Check your project access and try again.");
      return;
    }
    form.reset({ title: "", rationale: "", sourceMessageId: "" });
    await Promise.all([
      decisionsQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: ["project-counts", project.id] }),
      queryClient.invalidateQueries({ queryKey: ["project-recent-decisions", project.id] }),
    ]);
  }

  async function deleteDecision(decision: Decision) {
    if (!window.confirm(`Remove “${decision.title}”?`)) return;
    const { data, error } = await getSupabaseClient().from("decisions")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", decision.id)
      .eq("project_id", project.id)
      .select("id")
      .maybeSingle();
    if (error || !data) {
      setRequestError("We couldn't remove that decision. Only its author or an authorized workspace admin can remove it.");
      return;
    }
    await Promise.all([
      decisionsQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: ["project-counts", project.id] }),
      queryClient.invalidateQueries({ queryKey: ["project-recent-decisions", project.id] }),
    ]);
  }

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(300px,1fr)]">
      <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
        <header className="flex items-center justify-between border-b border-[#27344a] px-5 py-4"><div><h2 className="text-sm font-bold text-[#eff4ff]">Recorded decisions</h2><p className="mt-1 text-xs text-[#8190a9]">Choices the team may need to reference later.</p></div><span className="rounded bg-[#202a42] px-2 py-1 text-[10px] text-[#b5c7e5]">{decisionsQuery.data?.length ?? 0}</span></header>
        <div className="p-5">
          {decisionsQuery.isLoading && <p className="py-8 text-center text-sm text-[#8c9ab2]" role="status">Loading decisions…</p>}
          {decisionsQuery.isError && <div className="rounded-lg border border-[#743749] bg-[#3d1f2c] p-4 text-sm text-[#ffd0d8]" role="alert">Decisions couldn't load. <button className="ml-2 font-bold underline" onClick={() => void decisionsQuery.refetch()} type="button">Retry</button></div>}
          {!decisionsQuery.isLoading && !decisionsQuery.isError && decisionsQuery.data?.length === 0 && <div className="py-12 text-center"><BookOpenCheck className="mx-auto text-[#8e80e9]" size={23} /><p className="mt-3 text-sm font-semibold text-white">No decisions recorded</p><p className="mt-1 text-xs text-[#8c9ab2]">Save a team decision so the reason stays close to the project.</p></div>}
          <div className="space-y-3">
            {decisionsQuery.data?.map((decision) => {
              const source = sourceQuery.data?.find((message) => message.id === decision.source_message_id);
              const canDelete = decision.author_id === currentUserId || canManage;
              return (
                <article className="border-l-[3px] border-[#8274f1] rounded-r-lg bg-[#1a253a] p-4" key={decision.id}>
                  <div className="flex items-start justify-between gap-3"><h3 className="text-sm font-bold text-white">{decision.title}</h3>{canDelete && project.status === "active" && <button aria-label={`Remove decision: ${decision.title}`} className="rounded p-1 text-[#8291ab] hover:bg-[#442f46] hover:text-[#ffb3c0]" onClick={() => void deleteDecision(decision)} type="button"><Trash2 size={14} /></button>}</div>
                  <p className="mt-2 whitespace-pre-wrap text-xs leading-6 text-[#b4c1d6]">{decision.rationale}</p>
                  {decision.source_message_id && <p className="mt-3 flex items-start gap-1.5 text-[10px] text-[#a99fff]"><Link2 className="mt-0.5 shrink-0" size={12} />{source ? `Source message: ${source.body.slice(0, 140)}${source.body.length > 140 ? "…" : ""}` : "Source message reference"}</p>}
                  <time className="mt-3 block text-[10px] text-[#74839d]">{new Date(decision.created_at).toLocaleString()}</time>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section className="h-fit rounded-xl border border-[#26344a] bg-[#121a29] p-5">
        <h2 className="text-sm font-bold text-[#eff4ff]">Record a decision</h2>
        <p className="mt-1 text-xs leading-5 text-[#8190a9]">Capture the choice and why the team made it.</p>
        {project.status !== "active" ? <p className="mt-5 rounded-lg border border-[#55516d] bg-[#25243b] p-3 text-xs text-[#c7c1ef]">Archived projects are read-only.</p> : (
          <form className="mt-5 space-y-4" onSubmit={form.handleSubmit(createDecision)}>
            <label className="block text-xs font-semibold text-[#b7c5d8]">Decision title<input className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc]" maxLength={150} placeholder="e.g. Hosting provider" {...form.register("title")} />{form.formState.errors.title && <span className="mt-1 block text-xs text-[#ffb9c6]">{form.formState.errors.title.message}</span>}</label>
            <label className="block text-xs font-semibold text-[#b7c5d8]">What was decided, and why?<textarea className="mt-2 min-h-28 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc]" maxLength={10000} {...form.register("rationale")} />{form.formState.errors.rationale && <span className="mt-1 block text-xs text-[#ffb9c6]">{form.formState.errors.rationale.message}</span>}</label>
            <label className="block text-xs font-semibold text-[#b7c5d8]">Source message <span className="font-normal text-[#7887a0]">(optional)</span><select className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc]" {...form.register("sourceMessageId")}><option value="">No source message</option>{(sourceQuery.data ?? []).map((message) => <option key={message.id} value={message.id}>{message.body.slice(0, 85)}{message.body.length > 85 ? "…" : ""}</option>)}</select>{sourceQuery.isError && <span className="mt-1 block text-xs text-[#ffb9c6]">Messages couldn't load; you can still save without a source.</span>}</label>
            {requestError && <p className="text-xs text-[#ffb9c6]" role="alert">{requestError}</p>}
            <button className="w-full rounded-lg bg-[#7868f9] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#8c7bff] disabled:opacity-50" disabled={form.formState.isSubmitting} type="submit">{form.formState.isSubmitting ? "Saving…" : "Save decision"}</button>
          </form>
        )}
      </section>
    </div>
  );
}
