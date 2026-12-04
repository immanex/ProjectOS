import { useState } from "react";
import { BookOpen, ExternalLink, Search, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getSupabaseClient } from "@/lib/supabase";
import { useWorkspace } from "@/workspaces/workspace-context";

type KnowledgeResult = {
  id: string;
  title: string;
  excerpt: string;
  url: string | null;
  locator: string | null;
  indexedAt: string;
};

export default function KnowledgePage() {
  const { workspaceId, workspace } = useWorkspace();
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");

  const resultsQuery = useQuery({
    queryKey: ["knowledge-search", workspaceId, submittedQuery],
    enabled: Boolean(workspaceId),
    queryFn: async (): Promise<KnowledgeResult[]> => {
      const client = getSupabaseClient();
      if (!submittedQuery) {
        const { data, error } = await client.from("knowledge_documents")
          .select("id, title, canonical_url, indexed_at")
          .eq("workspace_id", workspaceId!)
          .order("indexed_at", { ascending: false })
          .limit(40);
        if (error) throw error;
        return (data ?? []).map((item) => ({
          id: item.id,
          title: item.title,
          excerpt: "Indexed Notion page. Search its content above.",
          url: item.canonical_url,
          locator: null,
          indexedAt: item.indexed_at,
        }));
      }

      const { data: chunks, error: chunkError } = await client.from("knowledge_chunks")
        .select("id, workspace_id, resource_id, document_id, content, created_at")
        .eq("workspace_id", workspaceId!)
        .textSearch("search_vector", submittedQuery, { type: "websearch", config: "english" })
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
          title: reference.title || document.title,
          excerpt: chunk.content,
          url: reference.canonical_url || document.canonical_url,
          locator: reference.locator,
          indexedAt: document.indexed_at,
        }];
      });
    },
  });

  const results = resultsQuery.data ?? [];

  return (
    <div className="mx-auto max-w-5xl">
      <section className="mb-7"><p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">Workspace knowledge</p><h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white">Knowledge</h1><p className="mt-2 text-sm leading-6 text-[#8f9eb8]">Search words in the Notion page content you are authorized to read in {workspace?.name ?? "this workspace"}. For a question with an AI answer and citations, use AI Assistant.</p></section>
      <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
        <form className="flex flex-col gap-2 border-b border-[#27344a] p-5 sm:flex-row" onSubmit={(event) => { event.preventDefault(); setSubmittedQuery(query.trim()); }}><label className="sr-only" htmlFor="knowledge-query">Search indexed page content by keyword</label><input className="min-w-0 flex-1 rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-sm text-[#e6edfc] placeholder:text-[#6f7d94]" id="knowledge-query" maxLength={4000} onChange={(event) => setQuery(event.target.value)} placeholder="Search words from an indexed page" value={query} /><button className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#7868f9] px-4 py-3 text-sm font-bold text-white hover:bg-[#8c7bff]" type="submit"><Search size={15} />Search</button></form>
        <p className="px-5 pt-3 text-xs leading-5 text-[#8190a9]">Keyword search. After a page is re-indexed, this searches its title, readable database fields, and page content. It does not yet find synonyms or related concepts.</p>
        <div className="divide-y divide-[#263246] px-5">
          {resultsQuery.isLoading && <p className="py-6 text-sm text-[#8c9ab2]" role="status">Searching authorized knowledge…</p>}
          {resultsQuery.isError && <p className="py-6 text-sm text-[#ffb9c6]" role="alert">Knowledge search is unavailable. Refresh the page and try again.</p>}
          {!resultsQuery.isLoading && !resultsQuery.isError && results.length === 0 && <div className="py-12 text-center"><BookOpen className="mx-auto text-[#8e80e9]" size={24} /><p className="mt-3 text-sm font-semibold text-white">{submittedQuery ? "No matching pages" : "No indexed pages yet"}</p><p className="mt-1 text-xs text-[#8c9ab2]">Select Notion pages and configure their audience in Integrations.</p></div>}
          {results.map((item) => <article className="py-4" key={item.id}><div className="flex items-start gap-3"><span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-[#183c37] text-[#8bd8c7]"><BookOpen size={15} /></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h2 className="text-sm font-bold text-white">{item.title}</h2>{item.locator && <span className="text-[10px] text-[#9aaac5]">{item.locator}</span>}</div><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[#c5d0e3]">{item.excerpt}</p><div className="mt-3 flex items-center gap-4 text-xs">{item.url && <a className="inline-flex items-center gap-1 font-semibold text-[#b9adff] hover:text-white" href={item.url} rel="noreferrer" target="_blank">Open in Notion <ExternalLink size={12} /></a>}<span className="text-[#71819a]">Indexed {new Date(item.indexedAt).toLocaleDateString()}</span></div></div></div></article>)}
        </div>
      </section>
      <p className="mt-4 flex items-center gap-2 text-xs leading-5 text-[#7989a3]"><Sparkles size={14} className="text-[#a29cff]" />The AI assistant uses the same current access rules when it retrieves these pages.</p>
      <Link className="mt-4 inline-flex items-center gap-2 text-sm font-bold text-[#b9adff] hover:text-white" to="/assistant">Ask the AI Assistant <Sparkles size={15} /></Link>
    </div>
  );
}
