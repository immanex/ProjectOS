# ProjectOS User Journeys

**Updated:** December 4, 2026

These journeys define the target experience. Status labels describe the repository implementation, not an assumption that the flow has been verified live.

## 1. Connect and retrieve authorized knowledge

1. An administrator connects a provider from Integrations.
2. ProjectOS shows discovered pages, databases, and data sources using provider-scoped identities.
3. The administrator selects resources to index and chooses a workspace or project audience.
4. ProjectOS records the approver, source reference, provider connection, and latest verification state.
5. An authorized member asks a question in workspace or project context.
6. ProjectOS checks current permissions, retrieves only accessible sources, and sends bounded context to the configured AI provider.
7. The answer distinguishes fact from inference and includes source links the member can open.

**Current status:** Notion data source discovery exists. The new resource catalog and RLS grant migration are implemented locally but not applied. Page content retrieval, indexing, search, citations in answers, and the Knowledge UI do not exist yet.

## 2. Keep confidential information private

1. An administrator discovers a general source and an executive-only source.
2. The administrator grants the first source to the workspace and the second to a restricted project or audience.
3. A restricted employee can search and ask questions about only the general source.
4. Queries for executive information return no restricted text, title, count, suggestion, or cached response.
5. External prompt injection cannot alter authorization or invoke an action.
6. Revoking a grant or membership changes the next retrieval decision; caches and derived records are invalidated.

**Current status:** The new database model supports private resources plus explicit workspace/project grants, and includes a real RLS integration test. The test cannot run until isolated local Supabase is available. No external content is indexed, so the end-to-end confidentiality scenario is not yet proven.

## 3. Execute a business action

1. A user asks for a meeting, message, or record update.
2. ProjectOS selects a provider only from the user's currently authorized connections and capabilities.
3. The server resolves the exact destination and validates typed parameters.
4. The user sees the exact operation and approves sensitive changes.
5. ProjectOS rechecks permissions and approval binding, executes with the provider adapter, and verifies the response.
6. The activity record shows a stable external reference and one of the defined execution states.

**Current status:** Natural-language action planning, general tool discovery, approval records, and cross-provider action history are not implemented. Existing Notion task sync is a specific integration workflow with a durable outbox, not a general action engine.

## 4. Revoke access

1. An administrator removes a user, changes a resource audience, disconnects a connection, or revokes a provider grant.
2. ProjectOS checks access against current membership and current grant rows on the next request.
3. The user loses access to source records, indexed content, cached results, derived memory, and actions based on that source.
4. The audit trail records the policy change without storing confidential content.

**Current status:** Native RLS checks current workspace/project membership. The new resource access helper checks current grants on each row read. Provider permission change detection, indexed-content deletion, and cache invalidation for external knowledge remain unimplemented.

## 5. Continue using native ProjectOS

Members continue using authentication, workspaces, projects, team messaging, tasks, files, decisions, and project-level AI. A workspace may use native features, connected systems, or both.

**Current status:** Source implementations exist for these flows. The browser checks pass, but production readiness and hosted behavior are not claimed. The baseline suite includes unit and component coverage; real RLS and live-provider checks remain separate.
