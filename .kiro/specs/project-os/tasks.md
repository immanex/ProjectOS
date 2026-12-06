# Implementation Plan: ProjectOS

## Status and working rules

**Legacy MVP status:** The original six-milestone checklist records the native MVP source work. It does not establish that isolated Supabase/RLS tests, Playwright, live AI/Notion, or production deployment were completed.

**Transformation status:** Phase 1 resource permission and provider contracts are now present in local source and a new migration. The migration is not applied or verified against PostgreSQL. See [`docs/IMPLEMENTATION_PROGRESS.md`](../../../docs/IMPLEMENTATION_PROGRESS.md) for current results.

All implementation tasks are marked complete only when the code and their required verification are complete. Work follows the six product milestones in order. Security, real RLS verification, synchronization integrity, and end-to-end coverage are mandatory P0 work, not optional test tasks.

The existing MVP source contains a React + TypeScript + Vite frontend, Supabase migrations with RLS, 13 Edge Functions, authentication, workspace/project workflows, AI assistance, Notion task synchronization, and secure file handling. Source presence does not establish PostgreSQL, provider, browser, or deployment verification. No production database is to be reset or modified without explicit authorization. Public publication and the final license remain gated on explicit founder approval.

## Audit and specification correction

- [x] A.1 Inspect the existing application, Git worktree, Kiro configuration, specs, and available project instructions; preserve pre-existing edits.
- [x] A.2 Audit requirements, design, task dependencies, authorization, integration assumptions, prototype gaps, and deployment readiness.
- [x] A.3 Create docs/ARCHITECTURE_AUDIT.md and apply targeted corrections to requirements.md and design.md.
- [x] A.4 Add the phased transformation roadmap and keep unverified runtime work open.
- [x] A.5 Recheck the audit/spec/plan alignment after implementation begins.

## Milestone 1: Foundation

### 1.1 Repository and application setup
- [x] Initialize Git without deleting or replacing existing files; ensure .kiro remains included and tracked.
- [x] Create the React, TypeScript, and Vite app in this repository, with strict type checking.
- [x] Install and pin compatible versions of Tailwind CSS, shadcn/ui, React Router, TanStack Query, Zustand, React Hook Form, Zod, Supabase JS, Vitest, Playwright, and fast-check; commit the package lockfile.
- [x] Add lint, typecheck, build, unit-test, and local Supabase scripts; create .env.example and a safe .gitignore.
- [x] Preserve the prototype visual system while replacing demo-only data behavior. Do not add a separate Node backend.

### 1.2 Secure database foundation
- [x] Add versioned Supabase migrations for profiles, workspaces, memberships, projects, project memberships, messages, tasks, decisions, and files.
- [x] Enable RLS and define explicit SELECT, INSERT, UPDATE, and DELETE policies as each exposed table is introduced.
- [x] Add safe authorization functions with explicit empty search_path, qualified names, auth.uid() verification, least-privilege grants, and no recursive policy evaluation.
- [x] Add composite constraints for project/workspace identity, source-message/project identity, and mapping/project identity.
- [x] Enforce immutable actor and ownership fields, authorized project participants as assignees, workspace role/owner invariants, and archived-project write restrictions.
- [x] Add transactional project creation and membership operations; private-project access requires explicit membership for every workspace role.
- [x] Add atomic database write-rate limits and audit logging before exposing writes.

### 1.3 Authentication and workspace access
- [x] Implement sign-up, sign-in, email confirmation, sign-out, proactive refresh, and password recovery using Supabase session management.
- [x] Clear authenticated query caches and Zustand state on sign-out, failed refresh, and authorization revocation.
- [x] Implement secure workspace creation/switching and membership lookup.
- [x] Implement invitations bound to normalized email, intended workspace, expiry, and single-use acceptance; support existing and newly registered users.
- [x] Ensure callers cannot assign roles, claim ownership, or create membership through client-supplied workspace IDs.

### 1.4 Foundation verification
- [x] Add isolated Supabase tests using real authenticated JWTs for cross-workspace reads and writes, private projects, owner/admin restrictions, role escalation, identity spoofing, invalid references, assignee checks, archived writes, invitation replay, membership revocation, and atomic rate limits.
- [x] Add local-only seed data and environment setup; distinguish test users and data from production.
- [ ] Run migrations and the isolated RLS suite; typecheck, lint, unit-test, and build results are recorded in docs/IMPLEMENTATION_PROGRESS.md.

## Milestone 2: Core project workspace

### 2.1 Application shell and project navigation
- [x] Rebuild the original ProjectOS dark sidebar, breadcrumb bar, workspace navigation, project list, and responsive layout.
- [x] Implement Overview, My Tasks, Project Assistant, Integrations, and Settings workspace navigation.
- [x] Implement all six project routes: Overview, Chat, Tasks, Files, Decisions, and AI Assistant.
- [x] Add accessible loading, empty, error, and permission-denied states. Do not ship fake statistics or demo data.

### 2.2 Workspaces, dashboard, and projects
- [x] Implement live workspace dashboard statistics and project list.
- [x] Implement project create, edit, archive, restore, and delete with server-side authorization and confirmation for destructive actions.
- [x] Implement workspace-visible and private project access with explicit private membership and no owner/admin bypass.
- [x] Implement project member management with self-add restrictions and immediate cache/subscription cleanup after access changes.
- [x] Verify project list and every project route are filtered by RLS.

### 2.3 Persistent project conversation
- [x] Implement message creation, display, edits/tombstones, chronological rendering, and deduplication.
- [x] Implement private per-project Realtime channels and visible connection failures.
- [x] Implement stable server-assigned per-project sequence cursors, paginated history, and reconnect catch-up over any number of pages.
- [x] Implement reviewed message-to-task conversion with same-project source references and no automatic assignee.
- [x] Test two authorized members, reconnect recovery, duplicates, revoked access, message limits, and failed writes.

### 2.4 Tasks, My Tasks, and decisions
- [x] Implement task create, edit, complete, logical delete, status/priority/deadline, filters, and overdue states.
- [x] Validate assignees as current authorized project participants; keep actor and external fields server-managed.
- [x] Implement My Tasks across authorized projects in the active workspace.
- [x] Implement decision create, display, source references, and authorized delete.
- [x] Test task and decision writes, source-message constraints, private-project role limits, archived restrictions, and realtime refresh.

### 2.5 Core workspace verification
- [x] Complete functional tests for dashboard, project visibility, chat, tasks, decisions, and route/cache behavior.
- [x] Confirm all six project tabs are present and usable; complete secure Files behavior in Milestone 5 before marking the overall workspace complete.
- [x] Run milestone checks and update docs/implementation-progress.md.

## Milestone 3: AI Project Intelligence

### 3.1 Project question answering
- [x] Implement ai-query as a server-side Edge Function with JWT authentication, current project authorization, assistant-disabled checks, shared atomic rate limits, bounded context/input/output, safe errors, and server-only provider credentials.
- [x] Retrieve only authorized records from the selected project and treat all retrieved content and user input as untrusted.
- [x] Implement the AI Assistant UI, response attribution, shortcuts, loading, empty, disabled, rate-limit, and failure states.

### 3.2 Extraction and human approval
- [x] Implement ai-extract using the same authorization, disabled, and rate-limit controls as ai-query.
- [x] Reload submitted message IDs under current project access and reject missing, deleted, or cross-project IDs.
- [x] Validate structured task/decision proposals and source references; leave uncertain dates and assignees blank; resolve only authorized project participants.
- [x] Require explicit review, editing, and approval before calling separately authorized task/decision writes.

### 3.3 AI verification
- [x] Test AI context isolation, user-supplied delimiter content, disabled state, input/output bounds, shared rate limits, forged message IDs, invalid outputs, participant resolution, and approval behavior.
- [ ] Run live AI verification only with authorized credentials; clearly distinguish mock tests from live results.
- [x] Update docs/implementation-progress.md.

## Milestone 4: Connected workspace

### 4.1 Server-side integration foundation
- [x] Add secure integration connection, project mapping, encrypted credential, sync baseline, durable operation/outbox, and OAuth state migrations with RLS and constraints in the same migration.
- [x] Add provider-neutral resource and operation contracts with separate adapter registration.
- [ ] Implement a generic provider execution and synchronization core when a second production adapter is selected.
- [x] Add AES-256-GCM credential encryption with unique nonces, server-managed versioned keys, rotation guidance, and safe disconnection.

### 4.2 Notion OAuth and source mapping
- [x] Implement server-generated OAuth state bound to user, workspace, provider, expiry, and single use; revalidate current authorization before exchanging the code.
- [x] Implement Notion connection and authorized data-source selection.
- [x] Use the official Notion API version documented in design.md; include Notion-Version on each call and use data-source endpoints and pagination.
- [x] Map supported fields by property identity and keep provider credentials and calls out of browser code.

### 4.3 Manual synchronization and safe write-back
- [x] Implement connection-aware, concurrency-safe imports and duplicate prevention.
- [x] Persist local changes and write-back operations durably before external requests.
- [x] Implement remote refresh, independent baseline conflict detection, and explicit user conflict resolution.
- [x] Distinguish network failure, rate limiting, revoked access, missing records, confirmed deletion, and incomplete pagination.
- [x] Never blindly retry an ambiguous Notion page creation; reconcile a supported marker or require user review.
- [x] Implement safe disconnect that preserves local imported tasks.

### 4.4 Integration verification
- [x] Test OAuth state tampering/replay, credential protection, project mapping authorization, concurrent imports, duplicate prevention, pagination, conflicts, missing/deleted distinction, ambiguous create outcomes, disconnect, and write-back updates.
- [ ] Run live Notion verification only with authorized credentials and report exactly what was verified.
- [x] Update docs/implementation-progress.md and document Notion limits.

## Milestone 5: Files and interface finishing

### 5.1 Secure file management
- [x] Implement private project storage with a configurable 10 MB initial limit and an allowlist of PDF, plain text, Markdown, PNG, and JPEG.
- [x] Deny direct browser uploads; validate actual bytes and size server-side and generate paths on the server.
- [x] Implement metadata listing, short-lived signed downloads, authorized deletion, and reliable cleanup for failed uploads, deleted files, and deleted projects.
- [x] Verify file access for workspace-visible and private projects and after membership revocation.

### 5.2 Interface finishing
- [x] Finish Files and Integrations management UI with real server-backed status and no mock behavior.
- [x] Complete responsive layouts, keyboard access, accessible labels, focus states, clear terminology, loading states, empty states, and safe errors.
- [x] Validate cache clearing on sign-out, session failure, workspace switch, and project access revocation.

### 5.3 Files and interface verification
- [x] Test unauthorized uploads/downloads, invalid actual file content, oversize files, path spoofing, cleanup, signed URL expiry, and private-project access.
- [x] Run accessibility and responsive checks; update docs/implementation-progress.md.

## Milestone 6: Verification and deployment

### 6.1 Mandatory security and end-to-end tests
- [ ] Run the complete isolated Supabase RLS matrix for SELECT, INSERT, UPDATE, and DELETE across workspace, project, membership, messaging, task, decision, file, integration, and audit data.
- [ ] Run property-based tests against real invariants, including real database import uniqueness and project/workspace constraints.
- [ ] Run the full end-to-end scenario: Project creation → Team conversation → AI task extraction → human approval → local task creation → Notion write-back → external update → ProjectOS refresh.
- [ ] Clearly label mocks and separately record live AI and Notion checks. Do not infer live results from mocks.

### 6.2 Build, deployment, and handoff
- [x] Run typecheck, lint, Vitest, and production build; record exact results.
- [ ] Run isolated Supabase/RLS tests, Playwright journeys, and secret scanning; record exact results.
- [x] Document reproducible local setup, required environment variables, migrations, local test commands, and Supabase/Vercel deployment steps.
- [ ] Prepare a production deployment behind protected approval; do not reset or modify a production database without explicit authorization.
- [x] Confirm .kiro artifacts are tracked and no ignore rule excludes them.
- [ ] Obtain founder approval before applying the final AGPL-3.0 license or publicly publishing the repository.
- [x] Update docs/implementation-progress.md with completed features, tests, open security issues, deployment blockers, deferred functionality, and required configuration.

## Dependency order

Audit and specification correction → Milestone 1 → Milestone 2 → Milestone 3 → Milestone 4 → Milestone 5 → Milestone 6. Each milestone includes its own verification before the next milestone begins. Tasks within a milestone may proceed only after their listed dependencies are satisfied.

## Transformation roadmap

- [ ] T1. Verify the resource-permission migration and RLS tests against a disposable local ProjectOS Supabase database.
- [ ] T2. Build personal/shared connection, resource discovery, explicit audience, freshness, and revocation UI.
- [ ] T3. Implement selective Notion page/block ingestion with provenance, source revisions, and deletion handling.
- [ ] T4. Implement permission-filtered keyword retrieval and source-grounded answers before considering vector search.
- [ ] T5. Extend Project Intelligence to workspace and cross-application context with fact/inference/recommendation labels.
- [ ] T6. Implement action request, exact-parameter approval, provider adapter execution, idempotency, and uncertain-outcome reconciliation.
- [ ] T7. Update Home, AI Assistant, Knowledge, Integrations, Activity, Team, and Settings flows to match the target model.
- [ ] T8. Run real RLS, Deno, end-to-end, prompt-injection, revocation, provider failure, performance, and recovery checks before production readiness.
