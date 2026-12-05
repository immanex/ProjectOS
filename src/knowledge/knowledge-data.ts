import { useQuery } from "@tanstack/react-query";
import { getSupabaseClient } from "@/lib/supabase";
import { chatAccess, chosenIndexStates, readState, sourceAccess, type Access, type ReadState } from "./knowledge-model";

/* What the Knowledge page reads. The database limits every list to what you're allowed to see. */

export type KnowledgeSource = {
  id: string;
  app: "notion" | "gmail";
  title: string;
  url: string | null;
  state: ReadState;
  /** When ProjectOS last read it. */
  readAt: string | null;
  /** When it was last changed in its app, as of that reading. */
  editedAt: string | null;
  access: Access;
};

export type KnowledgeChat = { id: string; title: string; messages: number; importedAt: string | null; access: Access };

type ResourceRow = { id: string; connection_id: string; resource_kind: string; display_name: string; canonical_url: string | null; index_status: string; last_indexed_at: string | null };
type ConnectionRow = { id: string; connection_scope: string; owner_user_id: string | null };
type GrantRow = { resource_id: string; audience: string; project_id: string | null };
type DocumentRow = { resource_id: string; title: string; canonical_url: string | null; indexed_at: string; source_last_edited_at: string | null };
type ChatRow = { id: string; title: string; audience: string; project_id: string | null; owner_user_id: string; message_count: number; imported_at: string | null };

/**
 * The pages and emails someone chose to make available, and the chats imported, with where each stands and who can
 * find it. Chats that can't be read are left out rather than failing the sources.
 */
export function useKnowledgeLibrary(workspaceId: string | null, userId: string | null, canManageShared: boolean) {
  return useQuery({
    queryKey: ["knowledge-library", workspaceId, userId],
    enabled: Boolean(workspaceId && userId),
    queryFn: async () => {
      const client = getSupabaseClient();
      const [resourcesResult, chatsResult] = await Promise.all([
        client.from("integration_resources")
          .select("id, connection_id, resource_kind, display_name, canonical_url, index_status, last_indexed_at")
          .eq("workspace_id", workspaceId!)
          .eq("status", "available")
          .in("resource_kind", ["notion_page", "gmail_thread"])
          .in("index_status", [...chosenIndexStates])
          .order("updated_at", { ascending: false })
          .limit(200),
        client.from("whatsapp_imports")
          .select("id, title, audience, project_id, owner_user_id, message_count, imported_at")
          .eq("workspace_id", workspaceId!)
          .eq("status", "active")
          .order("imported_at", { ascending: false }),
      ]);
      if (resourcesResult.error) throw resourcesResult.error;
      const resources = resourcesResult.data as ResourceRow[];
      const ids = resources.map((row) => row.id);
      const connectionIds = [...new Set(resources.map((row) => row.connection_id))];
      const [connections, grants, documents] = ids.length === 0 ? [null, null, null] : await Promise.all([
        client.from("integration_connections").select("id, connection_scope, owner_user_id").in("id", connectionIds),
        // Only the people who manage a source can read who it's shared with. For everyone else this comes back empty.
        client.from("integration_resource_grants").select("resource_id, audience, project_id").in("resource_id", ids),
        client.from("knowledge_documents").select("resource_id, title, canonical_url, indexed_at, source_last_edited_at").in("resource_id", ids),
      ]);
      const connectionById = new Map(((connections && !connections.error ? connections.data : []) as ConnectionRow[]).map((row) => [row.id, row]));
      const grantRows = (grants && !grants.error ? grants.data : []) as GrantRow[];
      const documentByResource = new Map(((documents && !documents.error ? documents.data : []) as DocumentRow[]).map((row) => [row.resource_id, row]));

      const sources = resources.map((row): KnowledgeSource => {
        const connection = connectionById.get(row.connection_id);
        const personalToYou = connection?.connection_scope === "personal" && connection.owner_user_id === userId;
        const manages = personalToYou || (connection?.connection_scope === "shared" && canManageShared);
        const document = documentByResource.get(row.id);
        return {
          id: row.id,
          app: row.resource_kind === "gmail_thread" ? "gmail" : "notion",
          title: document?.title ?? row.display_name,
          url: document?.canonical_url ?? row.canonical_url,
          state: readState(row.index_status),
          readAt: row.last_indexed_at ?? document?.indexed_at ?? null,
          editedAt: document?.source_last_edited_at ?? null,
          access: sourceAccess({ manages, personalToYou, grants: grantRows.filter((grant) => grant.resource_id === row.id) }),
        };
      });
      const chats = ((chatsResult.error ? [] : chatsResult.data) as ChatRow[]).map((row): KnowledgeChat => ({
        id: row.id, title: row.title, messages: row.message_count, importedAt: row.imported_at, access: chatAccess(row, userId),
      }));
      return { sources, chats, chatsFailed: Boolean(chatsResult.error) };
    },
  });
}

export type KnowledgeResult = {
  id: string;
  resourceId: string;
  title: string;
  excerpt: string;
  url: string | null;
  locator: string | null;
  indexedAt: string;
};

/** Passages that contain the words searched for, each with the page or email it came from. */
export function useKnowledgeSearch(workspaceId: string | null, query: string) {
  return useQuery({
    queryKey: ["knowledge-search", workspaceId, query],
    enabled: Boolean(workspaceId && query),
    queryFn: async (): Promise<KnowledgeResult[]> => {
      const client = getSupabaseClient();
      const { data: chunks, error: chunkError } = await client.from("knowledge_chunks")
        .select("id, workspace_id, resource_id, document_id, content, created_at")
        .eq("workspace_id", workspaceId!)
        .textSearch("search_vector", query, { type: "websearch", config: "english" })
        .limit(30);
      if (chunkError) throw chunkError;
      if (!chunks?.length) return [];

      const chunkIds = chunks.map((item) => item.id);
      const documentIds = [...new Set(chunks.map((item) => item.document_id))];
      const [documentsResult, referencesResult] = await Promise.all([
        client.from("knowledge_documents").select("id, title, canonical_url, indexed_at").in("id", documentIds),
        client.from("knowledge_source_references").select("chunk_id, title, canonical_url, locator").in("chunk_id", chunkIds),
      ]);
      if (documentsResult.error || referencesResult.error) throw new Error("KNOWLEDGE_CITATIONS_UNAVAILABLE");
      const documents = new Map((documentsResult.data ?? []).map((item) => [item.id, item]));
      const references = new Map((referencesResult.data ?? []).map((item) => [item.chunk_id, item]));
      return chunks.flatMap((chunk) => {
        const document = documents.get(chunk.document_id);
        const reference = references.get(chunk.id);
        if (!document || !reference) return [];
        return [{
          id: chunk.id,
          resourceId: chunk.resource_id,
          title: reference.title || document.title,
          excerpt: chunk.content,
          url: reference.canonical_url || document.canonical_url,
          locator: reference.locator,
          indexedAt: document.indexed_at,
        }];
      });
    },
  });
}
