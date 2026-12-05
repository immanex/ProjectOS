import { useQuery } from "@tanstack/react-query";
import { getSupabaseClient } from "@/lib/supabase";
import { readConnections } from "./apps";

/** Which apps are connected, for showing it at a glance. Managing them happens on the Integrations page. */
export function useAppConnections(workspaceId: string | null) {
  return useQuery({
    queryKey: ["app-connections", workspaceId],
    enabled: Boolean(workspaceId),
    // Connecting and disconnecting happen elsewhere, so always check again when a page shows this.
    staleTime: 0,
    queryFn: async () => {
      const client = getSupabaseClient();
      const [connections, chats] = await Promise.all([
        client.from("integration_connections").select("provider, status").eq("workspace_id", workspaceId!),
        client.from("whatsapp_imports").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId!).eq("status", "active"),
      ]);
      if (connections.error) throw connections.error;
      return readConnections(connections.data ?? [], chats.error ? 0 : chats.count ?? 0);
    },
  });
}
