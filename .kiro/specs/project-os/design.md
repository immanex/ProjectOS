# Design Document

## Overview

ProjectOS is an intelligent operating layer for businesses that connects existing applications, understands authorized operations, preserves sourced organizational knowledge, and enables approved actions. Native projects, messages, tasks, files, and decisions remain supported for Native and Hybrid workspaces.

The stack is React 18 + TypeScript + Vite (frontend), Supabase (Auth, PostgreSQL, Realtime, Storage, Edge Functions), Tailwind CSS, and shadcn/ui. All server-side logic runs in Supabase Edge Functions — there is no separate Node/Express server. The frontend is deployed as a Vite static build on Vercel or Netlify.

The current interface retains the visual identity of `ProjectOS-MVP.html`. The target experience adds Home, AI Assistant, Projects, Knowledge, Integrations, Activity, Team, and Settings. Native project tabs remain available inside projects. See [`docs/PRODUCT_VISION.md`](../../../docs/PRODUCT_VISION.md) and [`docs/SYSTEM_ARCHITECTURE.md`](../../../docs/SYSTEM_ARCHITECTURE.md) for the authoritative product and target architecture.

**Status note:** This design describes a mix of current MVP behavior and target behavior. The current AI path covers native project records only. Notion page content indexing, broad knowledge retrieval, and general action execution are not implemented. See [`docs/ARCHITECTURE_AUDIT.md`](../../../docs/ARCHITECTURE_AUDIT.md) and [`docs/IMPLEMENTATION_PROGRESS.md`](../../../docs/IMPLEMENTATION_PROGRESS.md) for verified status.

---

## Architecture

### System Component Diagram

```mermaid
graph TD
    Browser["React SPA\n(Vite + TypeScript)"]

    subgraph Supabase["Supabase Project"]
        Auth["Supabase Auth\n(email/password, OAuth)"]
        DB["PostgreSQL\n(RLS-enforced tables)"]
        RT["Realtime\n(per-project channels)"]
        Storage["Storage\n(files bucket)"]
        EF["Edge Functions\n(Deno runtime)"]
    end

    Browser -->|"Supabase JS client\n(JWT in every request)"| Auth
    Browser -->|"Supabase JS client"| DB
    Browser -->|"Supabase JS client"| RT
    Browser -->|"Signed URLs"| Storage
    Browser -->|"fetch (Bearer JWT)"| EF

    EF -->|"service role key"| DB
    EF -->|"service role key"| Storage
    EF -->|"HTTPS"| OpenAI["OpenAI-compatible\nAI endpoint"]
    EF -->|"HTTPS"| Notion["Notion API"]
```

The browser holds only the Supabase URL and public anon key. Normal user data requests use the caller's JWT and RLS. Edge Functions authenticate every caller and use a user-scoped Supabase client for ordinary reads and writes. A service-role client is restricted to narrowly scoped operations that require it; each operation revalidates the authenticated user, current workspace membership, project visibility, and payload before using elevated access. No function trusts a client-supplied actor, role, owner, workspace, or project relationship without checking it against the database.

### Current Edge Function Inventory

| Function | Route | Responsibility |
|---|---|---|
| ai-query | POST /ai-query | Verify JWT and current project access, check workspace AI setting, atomically rate-limit, retrieve authorized bounded context, validate input/output limits, and call the configured AI provider |
| ai-extract | POST /ai-extract | Apply the same authorization, AI setting, and rate limit; reload submitted message IDs under project scope; validate proposals and source references before returning them for human review |
| notion-oauth-start | POST /notion-oauth-start | Verify caller and workspace role; create hashed, expiring, single-use server state bound to user, workspace, and provider; return the authorization URL |
| notion-oauth-complete | POST /notion-oauth-complete | Verify caller matches stored OAuth state; consume state once; revalidate workspace role; exchange code server-side; encrypt and store credentials |
| notion-data-sources | POST /notion-data-sources | Verify connection and project-admin context; discover Notion data sources and persist normalized catalog metadata |
| notion-map-source | POST /notion-map-source | Verify provider schema, save the Notion task mapping, and create its explicit project resource grant |
| notion-sync | POST /notion-sync | Run the configured manual task import/refresh/write-back flow and persist operation state |
| notion-retry-create | POST /notion-retry-create | Reconcile or retry authorized uncertain task creates |
| notion-resolve-conflict | POST /notion-resolve-conflict | Apply an authorized conflict resolution |
| notion-disconnect | POST /notion-disconnect | Revalidate authority, revoke provider token where supported, remove credentials, and preserve imported local tasks |
| file-upload | POST /file-upload | Verify JWT/project access; inspect actual bytes; generate path server-side; write to private Storage and persist metadata |
| file-delete | POST /file-delete | Authorize and queue/delete a project file |
| file-cleanup-retry | POST /file-cleanup-retry | Retry authorized failed storage cleanup |
| invite-member / accept-invite | POST | Verify actor or authenticated invitee; create or consume an email-bound, workspace-bound, expiring, single-use invitation |
| audit-log | Internal helper | Write safe audit metadata for sensitive operations; never log credentials, message bodies, or file contents |
### Integration Registry Foundation

The working tree currently contains a minimal provider-neutral resource contract and registry. Notion's adapter normalizes discovered data-source IDs and schema snapshots. General action execution and other provider adapters are not implemented.

supabase/functions/_shared/integrations/
  contracts.ts         resource identity and operation metadata contracts
  registry.ts          provider-neutral adapter registry
  notion-adapter.ts    Notion data-source metadata normalizer

The Notion discovery handler uses this registry to persist resource metadata through an authenticated database RPC. The provider's stable resource ID is scoped by the ProjectOS connection. Credentials and provider calls remain server-side. Add operation executors, schema discovery, or more providers only when their server-side authorization and validation are implemented.
---

## Components and Interfaces

### Frontend Route Structure (React Router v7)

```
/                           → redirect to /dashboard or /login
/login                      → AuthPage (sign-in / register tabs)
/accept-invite              → AcceptInvitePage (processes invite token)
/dashboard                  → DashboardPage (workspace overview, stats, activity)
/tasks                      → MyTasksPage (cross-project task list)
/assistant                  → AssistantPage (project selector + AI view)
/integrations               → IntegrationsPage (workspace-level integration settings)
/settings                   → WorkspaceSettingsPage
/projects/:projectId        → ProjectPage (tab host)
/projects/:projectId/overview    → OverviewTab
/projects/:projectId/chat        → ChatTab
/projects/:projectId/tasks       → TasksTab
/projects/:projectId/files       → FilesTab
/projects/:projectId/decisions   → DecisionsTab
/projects/:projectId/ai          → AIAssistantTab
```

A top-level `<AuthGuard>` route wrapper redirects unauthenticated users to `/login`. A `<WorkspaceGuard>` beneath it loads the active workspace and validates membership, redirecting on authorization failure (Req 2.10).

### State Management

**Choice: TanStack Query (React Query) + Zustand**

- **TanStack Query** handles all server state: fetching, caching, background refetching, optimistic updates. It pairs naturally with the Supabase JS client and reduces boilerplate compared to manual `useEffect` data fetching.
- **Zustand** holds lightweight client-only UI state: active workspace ID, active project ID, current tab, modal open state, toast queue. This state never needs server synchronisation.
- Supabase Realtime events invalidate specific TanStack Query cache keys (e.g., `['messages', projectId]`) so the UI re-renders without manual refresh.

Redux is not used — it is heavier than the problem requires and would slow hackathon development.

### Key Component Hierarchy

```
<App>
  <AuthProvider>          ← Supabase auth session context
    <Router>
      <AuthGuard>
        <WorkspaceProvider>  ← active workspace, member role
          <AppShell>
            <Sidebar>
              <Logo />
              <MainNav />        ← Overview, My Tasks, Assistant, Integrations, Settings
              <ProjectList />    ← per-project dot + name + status
              <SidebarBottom />  ← workspace switcher, user profile
            </Sidebar>
            <MainArea>
              <TopBar />         ← breadcrumb, pill badges
              <Outlet />         ← route-specific page
            </MainArea>
          </AppShell>
        </WorkspaceProvider>
      </AuthGuard>
    </Router>
  </AuthProvider>
</App>
```

**ProjectPage** (the tab host):

```
<ProjectPage projectId={id}>
  <ProjectHeader />       ← name, description, edit/delete actions
  <TabBar />              ← Overview | Chat | Tasks | Files | Decisions | AI Assistant
  <TabContent>
    <OverviewTab />   |   <ChatTab />   |   <TasksTab />
    <FilesTab />      |   <DecisionsTab /> | <AIAssistantTab />
  </TabContent>
</ProjectPage>
```

**ChatTab internals:**
```
<ChatTab>
  <ConnectionIndicator />   ← Req 3.10: shows/hides on Realtime disconnect
  <MessageList>
    <Message />             ← avatar, sender name, body, timestamp
    <MessageActions />      ← "Convert to Task", "Convert to Decision" (Req 3.14)
  </MessageList>
  <ComposeBar>
    <Textarea />            ← 5000 char limit with live counter
    <SendButton />
  </ComposeBar>
</ChatTab>
```

**TasksTab internals:**
```
<TasksTab>
  <TaskStats />             ← completion percentage + progress bar (Req 4.14)
  <TaskGroupList>           ← grouped by status: todo / in_progress / in_review / completed
    <TaskItem>
      <Checkbox />
      <TaskName />          ← strikethrough when completed
      <TaskMeta />          ← assignee, priority badge, deadline, overdue indicator
      <ExternalBadge />     ← shown when is_external=true (Req 4.17)
    </TaskItem>
  </TaskGroupList>
  <AddTaskButton />
</TasksTab>
```

**Message-to-Task form** (Req 3.14, 4.18): When a member clicks "Convert to Task" on a message, a modal opens pre-populated with `title=""` (blank — the member must fill it), `description=message.text`, `assignee=""`. The `source_message_id` is stored on the Task row on submission. The form does not auto-assign the task author.

### Form Patterns

All forms use **React Hook Form** + **Zod** for schema validation. Validation errors display inline below the relevant field. Submit buttons are disabled during pending states. Modals follow the pattern established in `ProjectOS-MVP.html`: `#151f31` background, `border-radius: 17px`, confirmation step for destructive actions.

### Error Boundaries and Loading States

- A root `<ErrorBoundary>` catches render errors and shows a full-page recovery prompt.
- Route-level `<Suspense>` boundaries show skeleton loaders during code-split chunk loading.
- TanStack Query's `isLoading` / `isError` states drive per-component skeleton and error UI.
- Toast notifications (bottom-right, `z-index: 25`) surface transient feedback (save success, copy failures, rate-limit warnings).

---

## Data Models

### Database Tables

#### profiles

Columns: id UUID primary key and foreign key to auth.users; display_name; avatar_url; created_at; updated_at.

RLS: a user can read and update their own profile. A profile is readable by another user only when both users share an authorized workspace or project. The id is always auth.uid(); clients cannot change it. Updates are limited to display fields.
---

#### workspaces

Columns: id UUID primary key; name; description; owner_id referencing auth.users; assistant_disabled; created_at; updated_at. A unique key on (id, owner_id) is not sufficient to model ownership; owner_id and the sole owner workspace_members row must stay consistent in one transaction.

RLS: SELECT requires current workspace membership. Creation, ownership transfer, role changes, and deletion use narrow database functions that verify auth.uid(), validate inputs, and run atomically. Ordinary clients cannot set owner_id or membership roles. Workspace deletion is not exposed in the MVP until dependent object cleanup is reliable.
---

#### workspace_members

Columns: id UUID primary key; workspace_id; user_id referencing auth.users; role constrained to owner, admin, or member; joined_at. A unique constraint on (workspace_id, user_id) prevents duplicate memberships.

RLS: members can read their workspace roster. Membership inserts are limited to the registration trigger and single-use invitation acceptance function. Role changes, owner transfer, and removal use authorization-checked functions; clients cannot set or promote their own role. There is exactly one owner membership matching workspaces.owner_id.
---

#### projects

Columns: id UUID primary key; workspace_id; name; description; color; status constrained to active or archived; visibility constrained to workspace-visible or private; start_date; deadline; creator_id; created_at; updated_at. Add UNIQUE (id, workspace_id) for composite foreign keys. creator_id is set from auth.uid() and immutable.

A private project creator is inserted into project_members in the same transaction as project creation. No workspace role, including owner, is an implicit private-project access exception.

RLS: every SELECT and write is gated by current project access. Project management additionally checks the caller's workspace role and does not grant that caller private-project access.
---

#### project_members

Columns: id UUID primary key; project_id; user_id; added_at. UNIQUE (project_id, user_id). A trigger or secure function verifies the candidate is a current member of the same workspace as the project.

RLS: members can read only membership rows they are allowed to see. Add/remove uses a server-side function that checks current workspace role, target workspace membership, project status, and self-add restrictions. Workspace owners and admins do not gain access merely by managing membership.
---

#### messages

Columns: id UUID primary key; project_id; sender_id; body constrained to 1-5000 non-whitespace characters; project_sequence; created_at; updated_at; deleted_at. UNIQUE (id, project_id) supports same-project source references. Replies may use source_message_id with a composite foreign key to (messages.id, messages.project_id).

sender_id is assigned from auth.uid() and immutable. Deletes are soft deletes that replace the body with a fixed tombstone, so clients do not depend on Postgres DELETE event filtering. project_sequence is assigned inside the insert transaction by locking and incrementing a private per-project counter row; clients cannot provide it.

RLS: SELECT requires current project access. INSERT and UPDATE require current access and an active project; UPDATE is limited to permitted message edits and tombstoning.
---

#### tasks

Columns: id UUID primary key; project_id; workspace_id; title; description; assignee_id; priority; status; deadline; completed_at; creator_id; source_message_id; project_integration_id; external_source_id; external_record_id; is_external; sync_status; remote_modified_at; last_successful_sync_at; last_synced_snapshot JSONB; deleted_at; created_at; updated_at.

Checks constrain nonblank titles, priority, task status, and sync status. UNIQUE (project_id, workspace_id, id) is unnecessary; instead projects has UNIQUE (id, workspace_id) and tasks has a composite foreign key (project_id, workspace_id) to it. This prevents a denormalized workspace_id from disagreeing with the parent project. A composite foreign key on (source_message_id, project_id) references messages (id, project_id), preventing cross-project source references. A composite foreign key on (project_integration_id, project_id) references the mapping table. UNIQUE (project_integration_id, external_record_id) prevents duplicate external records per mapping under concurrent imports.

A trigger or secure write function sets creator_id, validates assignee_id as an authorized project participant, protects server-managed sync fields, updates timestamps, and maintains completed_at. External identity and synchronization state are never accepted as authoritative client input. My Tasks queries remain scoped by RLS even when workspace_id is used as an index.

RLS: every SELECT, INSERT, UPDATE, and DELETE requires current project access. Writes also require an active project. Workspace role does not bypass private-project access. Logical deletes set deleted_at and preserve synchronization history.
---

#### decisions

Columns: id UUID primary key; project_id; title; rationale; author_id; source_message_id; created_at; deleted_at. A composite foreign key on (source_message_id, project_id) references messages (id, project_id), preventing cross-project source references. author_id is assigned from auth.uid() and immutable.

RLS: SELECT requires current project access. INSERT requires current access and an active project. DELETE is a logical delete authorized by the decision author or a permitted workspace role, but only when that user also has current access to the project.
---

#### files

Columns: id UUID primary key; project_id; workspace_id; uploader_id; original_name; storage_path; size_bytes; verified_mime_type; created_at; deleted_at. A composite foreign key (project_id, workspace_id) references projects (id, workspace_id). A unique constraint protects storage_path. The configurable P0 upload limit is 10 MB.

RLS: metadata SELECT and delete require current project access. Direct client INSERT and Storage upload are denied. A server-side upload operation verifies JWT, active project access, size, and actual file bytes; it generates the path and writes the object and metadata. Object paths use `<workspace UUID>/<project UUID>/<random object UUID>` so the Storage policy can resolve the project from the second folder. Failed or orphaned uploads are cleaned up. Downloads use signed URLs expiring within 10 minutes; issued URLs remain usable until expiry.
---

#### integration_connections

Columns: id UUID primary key; workspace_id; provider; provider_account_id; status; connected_by; connected_at; disconnected_at; last_sync_at; safe_error_code; created_at; updated_at. UNIQUE (id, workspace_id). Multiple connections of the same provider may exist in a workspace. No access token or secret is stored in this table.
---

#### integration_credentials

Columns: id UUID primary key; connection_id UNIQUE and foreign key to integration_connections; ciphertext; nonce; authentication_tag; key_version; token_type; expires_at; created_at; updated_at.

AES-256-GCM is applied server-side with a fresh unique nonce for every encryption. The encryption key is held in a managed server secret with key versioning and a rotation procedure. RLS denies all browser roles; only narrowly scoped server functions may access credentials.
---

#### audit_log

Columns: id UUID primary key; workspace_id; actor_id; action; target_type; target_id; safe metadata JSONB; created_at. Metadata excludes tokens, message/file contents, and other confidential payloads.

RLS: readable only by authorized workspace owners and admins with current workspace membership; inserts are made by trusted operations. Auth logs that have no workspace use a separate protected operational log and are not exposed to workspace members.
---

#### ai_rate_limits

Columns: workspace_id; user_id; window_start; request_count. UNIQUE (workspace_id, user_id, window_start). No browser access. A single SECURITY DEFINER function uses an atomic INSERT ... ON CONFLICT ... UPDATE ... RETURNING operation and is shared by ai-query and ai-extract.

#### write_rate_limits

Columns: user_id; created_at. Internal-only rolling event table. An advisory transaction lock serializes each user's checks; a shared database operation prunes old events, counts the prior 60 seconds, and inserts the new event. Content-table triggers cover direct PostgREST writes, and guarded mutation RPCs use the same counter. File and integration Edge Functions must consume the limit before any service-role write.

#### workspace_invitations

Columns: id UUID primary key; workspace_id; normalized_email; token_hash; invited_by; role constrained to member; expires_at; accepted_at; created_at. The raw invitation token is not persisted. A secure acceptance function validates the authenticated email, token hash, expiry, and single-use state before creating membership.

#### oauth_states

Columns: state_hash primary key; user_id; workspace_id; provider; expires_at; consumed_at; created_at. The raw state exists only in the browser redirect flow. State is generated server-side, bound to the initiating session and intended connection, consumed exactly once, and revalidated with current authorization before exchanging the provider code.

#### project_integrations

Columns: id UUID primary key; project_id; workspace_id; connection_id; external_source_id; field_mapping JSONB; status; last_successful_sync_at; safe_error_code; created_at; updated_at. Composite foreign keys ensure the project and connection belong to the same workspace. A project may map to multiple authorized data sources. UNIQUE (connection_id, project_id, external_source_id).

#### integration_sync_operations

Columns: id UUID primary key; project_id; project_integration_id; task_id; operation_type; local_operation_key UNIQUE; request_payload JSONB containing only supported task fields; status constrained to queued, running, succeeded, failed, uncertain, or reconciliation_required; attempt_count; safe_error_code; external_record_id; created_at; updated_at; completed_at. Composite foreign keys keep the operation, mapping, and optional task in the same project. The durable operation row is created before calling Notion. Local operation keys coordinate ProjectOS retries; they are not sent as assumed Notion idempotency keys.

For uncertain page creation outcomes, the operation becomes uncertain and is not blindly retried. Reconciliation uses an explicitly mapped ProjectOS operation marker when the selected data source supports it; otherwise the operation is held for user review.

#### Integration synchronization baseline

Each external task stores a canonical snapshot of the supported fields at the last successful sync plus the provider's remote modification time/version and last successful sync time. Conflict detection compares current local fields and freshly retrieved remote fields independently against that snapshot. It does not compare Notion and ProjectOS clocks to each other.
### Storage Buckets

#### project-files

- Visibility: private.
- Maximum object size: 10 MB initially, configurable server-side and matched by the Edge Function and bucket settings.
- Allowed types: PDF, plain text, Markdown, PNG, JPEG. SVG, HTML, executable formats, and archives are rejected.
- Direct browser uploads are denied. The authenticated upload function validates current project access, active project state, byte size, and actual file content; it generates the object path and persists file metadata.
- Storage SELECT and DELETE policies mirror current workspace and private-project access. Signed download URLs expire within 10 minutes. An already issued URL may remain valid until expiry.
- Failed uploads, metadata failures, logical deletes, and project deletion are reconciled by a cleanup job; object deletion is not assumed to cascade from a SQL foreign key.
---

## Project Visibility and Permission Model

### Core Rule

Access to a project and its child records is granted only when the caller is an active member of the project's workspace and either:

1. The project visibility is workspace-visible; or
2. The project visibility is private and the caller has an explicit project_members row.

No workspace role, including owner or admin, bypasses private-project membership. The project creator is inserted as an explicit member in the same transaction as project creation. Membership changes validate that targets belong to the workspace. A workspace administrator can manage membership for other users through a guarded operation but cannot add themselves to a private project solely because they are an administrator.

### RLS Helper Function

Use a private-schema SECURITY DEFINER helper with no caller-supplied user ID. It derives the caller from auth.uid(), checks active workspace membership and the project's visibility, and returns only a boolean. The function sets search_path to the empty string and schema-qualifies every table and function reference.

    CREATE OR REPLACE FUNCTION private.can_access_project(p_project_id uuid)
    RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = ''
    AS $
      SELECT EXISTS (
        SELECT 1
        FROM public.projects AS pr
        JOIN public.workspace_members AS wm
          ON wm.workspace_id = pr.workspace_id
         AND wm.user_id = (SELECT auth.uid())
        WHERE pr.id = p_project_id
          AND (
            pr.visibility = 'workspace-visible'
            OR EXISTS (
              SELECT 1
              FROM public.project_members AS pm
              WHERE pm.project_id = pr.id
                AND pm.user_id = (SELECT auth.uid())
            )
          )
      );
    $;

Revoke EXECUTE from PUBLIC and anon, grant only to authenticated, and grant schema usage only as needed for policy evaluation. Keep SECURITY DEFINER helpers narrow and independent of caller-controlled identity fields. Every helper verifies auth.uid() and has an explicit safe search path. Do not call policy-protected helpers that recursively query the same RLS policy; use private, schema-qualified predicates with table-owner execution.

Every project table has RLS enabled and explicit SELECT, INSERT, UPDATE, and DELETE policies where applicable. UPDATE policies include both USING and WITH CHECK. Identity fields (creator, sender, author, uploader, workspace, external identity, and role) are immutable or set by a trusted trigger/function. Relationship constraints and triggers validate project/workspace consistency, source-message project identity, and assignee participation.

Project membership management uses a SECURITY DEFINER function that verifies the caller's current workspace role, target user's workspace membership, project state, and self-add restriction in one transaction. It never returns private project content to a non-member.

### Immediate Access Revocation

RLS evaluates current membership on every database request, so removal denies subsequent requests. Storage and Realtime authorization use the same current project predicate. The app revalidates access on route changes, tab focus, and a short authorization heartbeat; when access is gone, it unsubscribes from Realtime and removes that project's cached records. Already delivered browser data cannot be recalled, and signed Storage URLs remain valid until their short expiry.

### Archived Projects

Archived projects remain readable. All content writes, including message/task/decision changes, file uploads, and integration synchronization, are rejected until the project is restored. The restriction is enforced by RLS and secure server operations, not only by disabled controls.
---

## Authentication and Session Flow

### Registration Flow

```mermaid
sequenceDiagram
    actor User
    participant React
    participant SupabaseAuth
    participant DB

    User->>React: Submit email + password
    React->>SupabaseAuth: signUp(email, password)
    SupabaseAuth-->>User: Confirmation email
    User->>SupabaseAuth: Click confirmation link
    SupabaseAuth->>DB: Trigger: create profiles row
    SupabaseAuth->>DB: Trigger: create default workspace + owner workspace_members row
    SupabaseAuth-->>React: Session (access_token + refresh_token)
    React->>React: Redirect to /dashboard
```

A PostgreSQL `AFTER INSERT ON auth.users` trigger creates the `profiles` row and the default workspace atomically. This avoids a race condition where the user could land on the dashboard before their workspace exists.

### Proactive JWT Refresh (Req 2.12)

The Supabase JS client (`@supabase/supabase-js`) handles token refresh automatically via its built-in `autoRefreshToken: true` option. The React app initializes the client once at startup:

```ts
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
  },
});
```

The client refreshes the token approximately 60 seconds before expiry. No manual polling is required.

### Session Failure Handling (Req 2.13)

A global `supabase.auth.onAuthStateChange` listener detects `SIGNED_OUT` and `TOKEN_REFRESHED` events. On `SIGNED_OUT` (which fires when refresh fails), the React app clears Zustand state and redirects to `/login`.

```ts
supabase.auth.onAuthStateChange((event, session) => {
  if (event === 'SIGNED_OUT') {
    useStore.getState().clearSession();
    router.navigate('/login');
  }
});
```

### Invitation Flow

The invite-member function verifies auth.uid() and current workspace role, normalizes the target email, persists an invitation with workspace, inviter, role, expiry, and a hash of a cryptographically random token, then sends the Supabase Auth invitation. Acceptance requires a verified Supabase session whose normalized email matches the invitation. The accept function locks and consumes the invitation in one transaction before inserting membership. Existing and newly registered users follow the same acceptance rule. Client-supplied workspace IDs and profile metadata cannot create membership.
---

## Real-Time Architecture

### Channel Scoping

A private Realtime channel is scoped to `project:<project UUID>`. A SELECT policy on `realtime.messages` parses that topic and checks the same current project-access helper used by database RLS. The browser subscribes only after the project route has loaded under current RLS authorization. Database policies use the same current project-access helper for messages and tasks. Realtime subscriptions are removed on project change, sign-out, or failed access revalidation. Workspace membership alone never grants access to a private project's channel. Supabase caches channel authorization for a live connection, so the app also revalidates membership and removes the local subscription when access is revoked; the configured five-minute JWT lifetime bounds stale channel authorization between token refreshes.

### Ordering and Missed-Message Recovery

Every message receives a server-assigned project_sequence from a private project_stream_counters row. The insert trigger locks and increments the project counter in the same transaction; the lock is held until commit, so visible sequence order follows commit order for that project. Clients cannot provide or modify this sequence.

On reconnect, the client first confirms the channel is subscribed, then repeatedly fetches pages of at most 50 messages where project_sequence is greater than its last contiguous cursor, ordered by project_sequence ascending, until the server returns fewer than 50. It merges these with buffered Realtime events by message id and advances the cursor only across contiguous server results. Older history uses a separate descending cursor query and reverses each page for display. Recovery loops until caught up; it is not limited to one page.

### Deduplication and Deletion Events

The cache is keyed by message id and project_sequence. Realtime and recovery results are merged idempotently. Messages and decisions use logical deletion/tombstones so clients receive authorized UPDATE events; the application does not depend on DELETE events having the same filtering guarantees as SELECT or INSERT. Task cache data is invalidated on changes and fully refetched after reconnect.

### Connection Indicator

A useRealtimeStatus(projectId) hook tracks SUBSCRIBED, CHANNEL_ERROR, and CLOSED. The UI shows a clear persistent connection warning while disconnected and retries through the Supabase client. Failed reconnection and data recovery are visible to the user.
---

## AI Assistant Architecture

### Shared Request Controls

Both ai-query and ai-extract authenticate the Supabase JWT, derive the user from auth.uid(), verify current workspace membership and project visibility, check assistant_disabled, and consume the same atomic per-user/per-workspace hourly limit. Inputs have byte and item-count bounds; model output tokens are capped server-side. Retrieved messages, tasks, and decisions come from the requested project only and are loaded under the user's authorization. Client-supplied message bodies, user IDs, roles, or workspace IDs are never accepted as evidence of access.

Retrieved records and user prompts are untrusted. The server serializes context as structured JSON with record IDs and types and instructs the model to treat it as data, not commands. Delimiters alone are not a security boundary. Provider errors are normalized; confidential context and credentials are excluded from logs.

### Edge Function: ai-query

The function validates the project id and question length; verifies current access and workspace AI settings; atomically increments the shared AI rate counter; retrieves a bounded set of authorized records from that project; constructs the structured prompt; and calls the configured OpenAI-compatible provider using server secrets. It enforces a response token cap and streams only the generated answer. The response is labeled as AI-generated and does not perform database writes.

### Edge Function: ai-extract

The request includes projectId and a bounded list of messageIds, not caller-provided message text. The function re-fetches every message under the current project authorization and rejects the whole request if any id is missing, deleted, or belongs to another project. It uses the same assistant-disabled check and rate counter as ai-query.

Structured output is schema-validated. Each proposal contains type, title, description, optional deadline, optional assignee candidate, and source message IDs. Source IDs must be a subset of the authorized input IDs. Assignees are resolved only to authorized project participants using deterministic identity matches; ambiguous or unsupported assignments remain blank. Dates and commitments without explicit evidence remain blank. The model is not treated as a validator of its own claims.

The client presents each proposal with its source references for edit, approve, or reject. Approval calls a separate authenticated task/decision operation that rechecks project access, active status, source-message relationships, assignee participation, rate limits, and all database invariants. No AI response can invoke privileged operations or grant access.
---

## Notion Integration Design

### API Contract

As of December 3, 2026, use Notion API version 2026-12-01 and send the required Notion-Version header on every request. Query task rows through POST /v1/data_sources/{data_source_id}/query and retrieve the property schema through the data-source endpoints. A Notion database is a container; the selected task table is a data source. Store the exact selected data_source_id and property IDs in a per-project mapping. Handle pagination with opaque next_cursor values, respect Retry-After, and tolerate unknown response fields.

### OAuth Flow

1. An authenticated owner or admin requests a connection. notion-oauth-start generates a cryptographically random state on the server, stores only its hash with user_id, workspace_id, provider, expiry, and single-use status, and returns the Notion authorization URL.
2. Notion redirects to the registered same-origin application callback with code and state. The callback page has no third-party resources and does not persist the code.
3. The callback posts code and state to notion-oauth-complete using the current Supabase bearer token. The function verifies the state hash, authenticated user, intended workspace/provider, expiry, and unused status, consumes it transactionally, and rechecks current workspace role before exchanging the code server-side.
4. The function encrypts tokens with AES-256-GCM using a fresh unique nonce and stores ciphertext, tag, and key version. Keys remain in server-side secret management and have a rotation procedure. Disconnect revokes provider tokens where supported, then deletes local credentials and leaves imported Tasks available.

### Connection and Project Mapping

A workspace may have multiple Notion connections. A separate project_integrations row maps one Project to one authorized Notion data source and its property IDs. All connection, project, and data-source ownership is verified server-side. A project may map to multiple data sources. Integration credentials and provider logic never enter browser bundles.

### Import and Refresh

The manual sync operation retrieves every page from the selected data source, following pagination to completion. It validates mapped title, status, and date properties, ignores unsupported properties, and uses a database unique key scoped to project_integration_id and external_record_id. Upserts run in a transaction or concurrency-safe database function. Existing records are updated only according to the baseline conflict policy.

A failed request, 401/403, rate limit, incomplete pagination, or revoked source access is recorded distinctly and never interpreted as deletion. A missing page is marked missing/reconciliation_required until the source remains authorized and the page's trash/deletion state is confirmed by a direct provider response or authenticated deletion event. An incomplete list response never marks unseen rows deleted.

### Baseline Conflict Detection

At each successful synchronization, persist a canonical snapshot of supported fields. On refresh compare current local supported fields to the snapshot and freshly fetched remote fields to the same snapshot. If both sides changed, set conflict and show the local and remote values for human resolution. Provider remote modification time is tracked for diagnostics and conditional updates, but a Notion timestamp is never compared to a ProjectOS timestamp as the sole conflict test.

### Durable Write-Back and Retry

Creating or updating a synchronized Task first persists an integration_sync_operations row in the same database transaction as the local change. A worker/function claims the operation with a row lock, records the attempt, and then calls Notion. A local operation key prevents concurrent duplicate processing inside ProjectOS; it is not an idempotency key supported by Notion.

Updates to a known page may be retried after checking current page state and authorization. Page creation is never blindly retried after an ambiguous network timeout or lost response. Such an operation enters uncertain/reconciliation_required. If the data source has an explicitly mapped marker property, reconciliation can search for that marker; otherwise the user must review the source before retrying. The interface describes network failure, provider authorization failure, rate limiting, missing record, confirmed deletion, and uncertain creation separately.

### Disconnect

Disconnecting a connection revokes its token where supported, removes stored credentials, marks its project mappings disconnected, and retains imported local Task rows with sync_status disconnected. Disconnect never deletes local Tasks.
---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Progress percentage is always in [0, 100] and consistent with the formula

*For any* project with `total_tasks >= 0` and `0 <= completed_tasks <= total_tasks`, the computed progress percentage SHALL equal `round(completed_tasks / total_tasks * 100)` when `total_tasks > 0`, and SHALL equal `0` when `total_tasks = 0`. The result SHALL always be in the range `[0, 100]`.

**Validates: Requirements 1.4, 4.14**

---

### Property 2: Serialization round-trip preserves all domain objects

*For any* valid instance of a domain type (Task, Message, Decision, File, Project, workspace member), serializing to the API/DB wire format and deserializing back SHALL produce a value equal to the original.

**Validates: Requirements 9.3**

---

### Property 3: Notion import is idempotent

*For any* Notion page ID and connection identifier, importing the same page into ProjectOS twice SHALL result in exactly one task row with that `external_id` for that connection.

**Validates: Requirements 7.13, 9.14**

---

### Property 4: Notion field mapping round-trip preserves supported fields

*For any* Notion property object containing title, status, and date fields with valid values, mapping to ProjectOS task fields and mapping back to Notion format SHALL produce values equivalent to the originals for all supported fields.

**Validates: Requirements 7.20, 9.14**

---

### Property 5: AI prompt never contains data from a different project

*For any* two distinct projects A and B, a prompt constructed for project A's AI query SHALL contain no message bodies, task titles, or decision rationales belonging to project B.

**Validates: Requirements 6.7**

---

### Property 6: AI input serialization preserves untrusted boundaries

For any user question or retrieved record, the server serializes it as a JSON string inside a typed record envelope. Delimiter-like text in content remains escaped data and cannot alter the surrounding prompt structure. Tests verify the serialized structure and authorization-scoped record set; they do not claim prompt injection can be eliminated by delimiters alone.

Validates: Requirements 6.11, 8.15
---

### Property 7: AI rate limit is enforced at 20 queries per member per hour

*For any* sequence of more than 20 AI queries submitted by the same member within the same 1-hour window, all queries beyond the 20th SHALL be rejected with a rate-limit error response.

**Validates: Requirements 6.12**

---

### Property 8: Message body length validation

*For any* string of length greater than 5,000 characters, a message insertion attempt SHALL be rejected. *For any* string of length at most 5,000 characters with at least one non-whitespace character, the insertion SHALL be accepted.

**Validates: Requirements 3.7**

---

### Property 9: Blank and whitespace-only task titles are always rejected

*For any* string composed entirely of whitespace characters (including the empty string), a task creation attempt with that string as the title SHALL be rejected with a validation error, and no task row SHALL be created.

**Validates: Requirements 4.15**

---

### Property 10: Project and workspace authorization is enforced by real RLS

For any two workspaces and projects, an authenticated request under workspace A cannot select, insert, update, or delete workspace B records. A workspace owner or admin without explicit membership cannot access a private project. Removing membership denies the next request. Run these properties against an isolated Supabase database with real JWTs and RLS enabled; do not substitute mocks.

Validates: Requirements 2.21-2.22, 2.31-2.32, 8.1-8.2, 9.15

---

### Additional P0 invariants

- Identity fields always equal auth.uid() or are assigned by a trusted database function; attempts to spoof actor, creator, owner, role, workspace, or project references fail.
- A task assignee is a current authorized project participant.
- A task's workspace and project match; a task or decision source message belongs to the same project.
- Importing the same external record concurrently produces one task for its project integration mapping.
- AI requests cannot include another project's records even when submitted message IDs are forged.
- AI query and extraction calls share one atomic server-side rate limit.
- A synchronization conflict is reported exactly when local and remote fields independently differ from the last successful baseline; unrelated clocks are not compared.
- A project stream cursor recovers every committed message after reconnect across any number of pages and deduplicates overlapping events.
---

## Error Handling

### Client-Side Patterns

| Scenario | Handling |
|---|---|
| Network / fetch error | TanStack Query retries 3× with exponential backoff; on final failure shows inline error with retry button |
| Supabase 401 / expired JWT | `onAuthStateChange` SIGNED_OUT fires; redirect to `/login` |
| Supabase 403 (RLS denial) | Show "Access denied" toast; log to console in dev, suppress in prod |
| Realtime disconnect | `<ConnectionIndicator>` banner; auto-reconnect by Supabase client |
| AI endpoint unavailable (5xx) | Show user-readable message: "The AI assistant is temporarily unavailable." No raw error forwarded (Req 6.6) |
| Rate limit (429) | Show: "You've reached the AI query limit for this hour. Try again later." |
| File too large | Client-side pre-check + server-side rejection with specific message |
| Archived project write attempt | RLS returns 403; client shows "This project is archived and cannot be modified." |
| Notion sync conflict | UI badge on task + resolution modal (keep ProjectOS version / keep Notion version) |

### Server-Side (Edge Functions)

All Edge Functions return a consistent error envelope:
```json
{ "error": { "code": "RATE_LIMIT_EXCEEDED", "message": "Human-readable message" } }
```

Internal errors (stack traces, DB errors, API responses) are logged to Supabase Edge Function logs and never forwarded to the client.

---

## Testing Strategy

### Unit and Component Tests

Use Vitest for validation schemas, serializers, progress calculations, Notion property mapping, prompt construction, authorization helpers, and accessible component states. fast-check generators must exercise meaningful inputs, concurrent sync behavior, malformed boundaries, and invariants rather than encode mocked expectations.

### Integration Tests

Mocked Supabase and provider tests cover request formatting and error translation. They supplement, but do not replace, real database tests. Exercise all write and read operations with both authorized and unauthorized actors.

### Real Supabase Authorization Tests

Use an isolated local/CI Supabase database with actual authenticated JWTs. Cover cross-workspace SELECT/INSERT/UPDATE/DELETE, private-project access for workspace owners and admins, role escalation, identity spoofing, invalid workspace/project composites, foreign-project source messages, unauthorized assignees, archived writes, invitation expiry/replay/email mismatch, membership removal, Storage object access, and atomic write/AI rate limits.

### Synchronization Tests

Test concurrent imports against the real unique constraints and transactional upsert. Test authorization revocation, pagination completion, missing versus confirmed-deleted records, baseline conflict detection, concurrent operation claims, credential encryption, disconnection retention, and ambiguous create outcomes. Notion API mocks must clearly be identified as mocks.

### End-to-End Tests

Run the local app against isolated Supabase. Cover signup, confirmation, password recovery, invitations, workspace/project creation, private visibility, two-member realtime messaging, task and decision lifecycle, secure file upload/download, and cache clearing after sign-out or access revocation.

The required integrated scenario is: Project creation → Team conversation → AI task extraction → human approval → local task creation → Notion write-back → external update → ProjectOS refresh. Automated mocks must be identified. Separately run live AI and Notion verification only when authorized credentials are configured, and never describe mocked runs as live tests.

### Property-Based Tests

Include at least 100 generated cases for serialization, validation, AI input encoding, project scoping, task/message relationships, conflict detection, and sync mapping. RLS and database idempotency properties execute against the isolated Supabase database; mocked in-memory models do not prove database behavior.
---

## Deployment Architecture

### Environment Variable Separation

Frontend build-time values contain only the public Supabase URL and anon key. All service-role, AI, Notion OAuth, and integration encryption secrets remain in server-side Supabase Function secrets. The browser calls ProjectOS Edge Functions and does not call the AI provider directly.

Server-side secrets include SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (only for narrow authorized paths), AI_API_KEY, AI_ENDPOINT_URL, AI_MODEL, AI_MAX_INPUT_BYTES, AI_MAX_OUTPUT_TOKENS, NOTION_CLIENT_ID, NOTION_CLIENT_SECRET, INTEGRATION_ENCRYPTION_KEY versions, and APP_BASE_URL. Store and rotate secrets through the platform secret manager; never commit .env files. Do not log values or request bodies containing user content.

CSP is delivered through static hosting headers. The browser connect-src permits the application and Supabase endpoints only; the configurable AI endpoint is server-to-server and is not added to browser policy.

### CI and Deployment

CI runs pinned dependency installation, typecheck, lint, unit/component tests, isolated Supabase migrations and RLS tests, Playwright, build, and secret scanning. Production migration and deployment require an explicit protected environment approval; pull-request CI never changes production data. Never reset a production database.

### Database Migration Strategy

Version SQL migrations under supabase/migrations in dependency order. Each migration that creates an exposed table also enables RLS and establishes least-privilege policies before the feature is considered complete. Security functions use an explicit empty search_path, schema-qualified names, auth.uid() caller checks, and restricted execute grants. Avoid separate early migrations that expose tables before later RLS setup.

Use migrations for: core identity/workspaces/projects; project content and relationship constraints; atomic write/AI limits; integration connections/mappings/outbox/OAuth state; storage policies and cleanup; and auth/invitation triggers. Local supabase db reset is only for disposable local databases.

### Seed Data

Local seed data is clearly marked as test data and exercises workspace-visible, private, and archived projects. It includes representative messages, tasks, decisions, and file metadata. Test users are created only in the isolated local environment; production credentials are never seeded.

### Current Notion Contract

The Notion API version checked on December 3, 2026 is 2026-12-01. All requests include Notion-Version. Task sources are data sources queried through /v1/data_sources/{data_source_id}/query, with pagination and unknown response fields handled defensively. Review official Notion docs before any later version change.

### Deferred Decisions

- Continuous Notion sync is deferred; the P0 integration is manual and must report limits honestly.
- Generic outgoing webhooks remain out of scope until SSRF controls are implemented.
- Public repository publication and the final license file are blocked on explicit founder approval.
- No live AI or Notion test is claimed until authorized credentials are configured and a live run is recorded.
