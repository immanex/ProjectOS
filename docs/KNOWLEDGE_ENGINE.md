# Knowledge and Memory Engine

**Status:** Foundation in progress. External document ingestion and RAG are not implemented.

## Current capabilities

- Native project messages, tasks, and decisions can be included in project AI context after project RLS checks.
- Notion OAuth, authorized data-source discovery, schema mapping, and task synchronization exist.
- The new migration defines a provider-scoped integration resource catalog with private-by-default visibility, explicit workspace/project grants, and a current RLS authorization helper.
- Notion discovery now persists normalized data-source identity and schema metadata through an authenticated RPC.
- Saving a task-source mapping records a project audience grant within one database transaction.

The catalog stores resource metadata and schema snapshots only. It does not store Notion page content, embeddings, document chunks, or a persistent AI memory. No statement should imply that Notion pages are searchable by AI yet.

## Target ingestion flow

1. Authenticate the user and resolve the current connection owner and project/workspace.
2. Discover resources using the provider's current API and store stable identifiers scoped by connection and container.
3. Let an authorized user choose exactly which resources to index and their audience.
4. Fetch only selected content; bound page counts, bytes, recursion, and file types.
5. Treat all fetched text as untrusted data. Extract structured text and source metadata without executing content or following arbitrary URLs.
6. Split content into bounded chunks. Keep source ID, provider/account, project/workspace, permission grant IDs, content hash, revision, timestamp, and deletion state with every chunk.
7. Write derived content transactionally with the source version and ingestion job state.
8. Reconcile changes, deleted pages, provider permission failures, grant revocation, and disconnects. On uncertainty, stop exposing stale chunks.

## Retrieval and answer flow

1. Resolve membership and the requested workspace/project scope from server-side state.
2. Filter candidate documents and chunks by current resource authorization **before** they reach the model.
3. Run keyword and semantic retrieval over only authorized candidates. Vector metadata is an optimization, not the access boundary.
4. Bound records, bytes, and recency, then send only the required excerpts to Microsoft Foundry.
5. Require source references in the answer and display fact, inference, recommendation, and unknown states separately.
6. Resolve citation clicks through the same RLS and provider-access checks as retrieval.

## Security and memory rules

- A connection never grants every workspace member access to its contents.
- The current `integration_resources` RLS helper denies rows unless the caller owns the connection or an active explicit grant matches current workspace/project membership.
- A project grant does not imply a workspace grant.
- A source-indexed summary inherits its source grants. A summary combining sources is available only to users authorized for every source, or must be regenerated using only authorized sources.
- An external permission-change signal or provider `403`/`404` must invalidate related grants/index entries and prevent stale retrieval.
- Private chat, personal connections, and confidential sources are not copied into shared memory by default.
- No content is used to train a shared model.

## Search and vector choice

Use PostgreSQL full-text search for an initial keyword-retrieval slice. Add pgvector only when measured semantic-search needs justify it and the query can apply the same resource authorization before model context assembly. Do not add a vector table without lifecycle, tenant filtering, and real RLS coverage.

## Remaining work

Implement Notion page/block content retrieval, a document/chunk schema, explicit resource-sharing UI, ingestion jobs, provider change/deletion reconciliation, permission-filtered search, answer citations, and end-to-end revocation tests. The current CLI environment lacks Docker/local Supabase and Deno, so SQL and Edge Function validation are pending.
