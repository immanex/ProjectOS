# ProjectOS Permission Model

**Updated:** December 4, 2026

## Identity hierarchy

Every request uses server-verified Supabase identity. The server derives workspace membership and role, project visibility and membership, integration connection ownership, resource grants, provider connection state, and operation capability from database state. Client-supplied roles, owners, project membership, and provider identity are not authorization evidence.

### Workspace and project access

- Workspace rows require current membership.
- Workspace roles are `owner`, `admin`, and `member`.
- A workspace role does not automatically grant access to a private project; explicit project membership is required.
- Every project-scoped resource must join back to its project/workspace and obey current project access.
- Removing membership changes subsequent RLS checks.

### Connection and resource access

- New integration connections default to `personal`, with an owner assigned on OAuth creation.
- Existing connections are migrated to `shared` only to preserve their pre-existing workspace-managed behavior; this does not create resource grants.
- Personal connection metadata is visible to its owner. Shared connection metadata is visible to workspace members.
- Credentials remain unavailable through authenticated table reads.
- `integration_resources` are private unless the caller owns the connection or an explicit grant applies on a shared connection. Grant RPCs reject personal connections; their owner can still use a selected resource privately.
- A grant has either a `workspace` audience or one `project` audience. Project access is checked with current project policy.
- The grant records `approved_by`; this is an explicit ProjectOS sharing decision. It is not proof that the provider's per-user ACL was verified.
- Notion task mapping is an explicit selected source/project relationship. For a shared connection, the wrapper records the matching project resource grant transactionally. A personal connection remains owner-only.
- Any connection scope change removes every resource grant. Sharing it again requires fresh resource audience approvals. Resource revoke RPCs also remove or disable access.
- Notion sync, ambiguous-create retry, and conflict resolution require a live grant for the exact mapped project or workspace before provider calls.

### External provider permissions

Notion's current OAuth integration is a server-side connected account, not delegated per-employee OAuth. ProjectOS therefore cannot claim that the connected admin's Notion permissions match every employee's individual Notion permissions. Until external identity/group mapping or a reliable provider ACL check exists, no external content may be ingested broadly. It must be selected and explicitly approved for a specific ProjectOS audience, and provider fetch failures must fail closed.

ProjectOS roles may narrow provider access. They must never broaden the provider's own permission set silently.

## AI retrieval gate

Correct order:

`authenticated request -> current membership/project checks -> explicit resource grants -> permission-filtered retrieval -> bounded authorized context -> AI provider`

Do not retrieve all company content, pass it to the model, and ask the model to hide restricted information. Apply the same checks to titles, snippets, counts, citations, summaries, vector metadata, caches, and reports.

## Revocation

- Workspace/project membership is re-evaluated by RLS on every database request.
- Resource grants are read from current grant rows; revoke deletes a grant, and resource revoke sets the resource unavailable and deletes grants.
- Connection status must be `connected` for resource access.
- Personal connection owner deletion disconnects the orphaned connection, deletes its credentials and grants, and marks mappings disconnected.
- Future knowledge indexing must cascade revocation to chunks, embeddings, summaries, caches, and citations. These stores do not exist yet.
- Provider permission webhooks/reconciliation, OAuth token revocation, and pending-action cancellation still need implementation.

## Sensitive execution

Action authorization must be server-side and resource-scoped. Approval is separate from role checks, bound to exact parameters and destination, expires, and is revalidated immediately before the provider call. The AI model is not an authorization boundary.

## Verification status

The migration includes policies, narrow grants, safe-search-path functions, and a local RLS integration test for private/shared resource reads, project grants, unauthorized grant attempts, revocation, membership revocation, and cross-workspace isolation. It has not been run against PostgreSQL because Docker/local Supabase is unavailable on the current host. See [SECURITY_AUDIT.md](SECURITY_AUDIT.md).
