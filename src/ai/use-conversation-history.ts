import { useQuery } from "@tanstack/react-query";
import { getSupabaseClient } from "@/lib/supabase";

export type ConversationSummary = { id: string; title: string; lastAskedAt: string };
type Turn = { conversation_id: string; question: string; created_at: string };

/** Questions can run to pages. A name only needs the start. */
const shorten = (question: string) => {
  const line = question.replace(/\s+/gu, " ").trim();
  return line.length > 140 ? `${line.slice(0, 139).trimEnd()}…` : line;
};

/** Names each conversation after its first question and dates it by its last. Ones with nothing readable are left out. */
export function summarizeConversations(turns: Turn[]): ConversationSummary[] {
  const conversations = new Map<string, ConversationSummary>();
  for (const turn of [...turns].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const known = conversations.get(turn.conversation_id);
    if (known) known.lastAskedAt = turn.created_at;
    else conversations.set(turn.conversation_id, { id: turn.conversation_id, title: shorten(turn.question), lastAskedAt: turn.created_at });
  }
  return [...conversations.values()].sort((a, b) => b.lastAskedAt.localeCompare(a.lastAskedAt));
}

export const conversationHistoryKey = (workspaceId: string | null, projectId: string | null) => ["assistant-conversations", workspaceId, projectId] as const;

/** Your own past conversations, either across the workspace or within one project. */
export function useConversationHistory(workspaceId: string | null, projectId: string | null) {
  return useQuery({
    queryKey: conversationHistoryKey(workspaceId, projectId),
    enabled: Boolean(workspaceId),
    queryFn: async () => {
      const client = getSupabaseClient();
      let query = client.from("assistant_conversations").select("id").eq("workspace_id", workspaceId!).order("created_at", { ascending: false }).limit(40);
      query = projectId ? query.eq("project_id", projectId) : query.is("project_id", null);
      const { data: conversations, error } = await query;
      if (error) throw error;
      if (!conversations?.length) return [];
      const turns = await client.from("assistant_turns").select("conversation_id, question, created_at")
        .in("conversation_id", conversations.map((conversation) => conversation.id))
        .order("created_at", { ascending: true }).limit(1_000);
      if (turns.error) throw turns.error;
      return summarizeConversations((turns.data ?? []) as Turn[]);
    },
  });
}
