# Implementation Plan: ProjectOS

## Status and working rules

All implementation tasks below are unchecked until the code and their required verification are complete. Work follows the six product milestones in order. Security, real RLS verification, synchronization integrity, and end-to-end coverage are mandatory P0 work, not optional test tasks.

The repository currently contains specifications and a static prototype only. Milestone 1 initializes the application and Git repository. No production database is to be reset or modified without explicit authorization. No deployment or live integration success is claimed without evidence. Public publication and the final license remain gated on explicit founder approval.

## Audit and specification correction

- [x] A.1 Inspect the complete available workspace, Kiro configuration, specs, and ProjectOS-MVP.html; record that no existing application, Git metadata, AGENTS.md, steering document, or Kiro hook is present.
- [x] A.2 Audit requirements, design, task dependencies, authorization, integration assumptions, prototype gaps, and deployment readiness.
- [x] A.3 Create docs/implementation-audit.md and apply targeted corrections to requirements.md and design.md.
- [x] A.4 Replace the stale optional-test task order with this six-milestone dependency plan.
- [x] A.5 Recheck the audit/spec/plan alignment after implementation begins.

## Milestone 1: Foundation

### 1.1 Repository and application setup
- [ ] Initialize Git without deleting or replacing existing files; ensure .kiro remains included and tracked.
- [ ] Create the React, TypeScript, and Vite app in this repository, with strict type checking.
- [ ] Install and pin compatible versions of Tailwind CSS, shadcn/ui, React Router, TanStack Query, Zustand, React Hook Form, Zod, Supabase JS, Vitest, Playwright, and fast-check; commit the package lockfile.
- [ ] Add lint, typecheck, build, unit-test, and local Supabase scripts; create .env.example and a safe .gitignore.
- [ ] Preserve the prototype visual system while replacing demo-only data behavior. Do not add a separate Node backend.

### 1.2 Secure database foundation
- [ ] Add versioned Supabase migrations for profiles, workspaces, memberships, projects, project memberships, messages, tasks, decisions, and files.
- [ ] Enable RLS and define explicit SELECT, INSERT, UPDATE, and DELETE policies as each exposed table is introduced.
- [ ] Add safe authorization functions with explicit empty search_path, qualified names, auth.uid() verification, least-privilege grants, and no recursive policy evaluation.
- [ ] Add composite constraints for project/workspace identity, source-message/project identity, and mapping/project identity.
- [ ] Enforce immutable actor and ownership fields, authorized project participants as assignees, workspace role/owner invariants, and archived-project write restrictions.
- [ ] Add transactional project creation and membership operations; private-project access requires explicit membership for every workspace role.
- [ ] Add atomic database write-rate limits and audit logging before exposing writes.

### 1.3 Authentication and workspace access
- [ ] Implement sign-up, sign-in, email confirmation, sign-out, proactive refresh, and password recovery using Supabase session management.
- [ ] Clear authenticated query caches and Zustand state on sign-out, failed refresh, and authorization revocation.
- [ ] Implement secure workspace creation/switching and membership lookup.
- [ ] Implement invitations bound to normalized email, intended workspace, expiry, and single-use acceptance; support existing and newly registered users.
- [ ] Ensure callers cannot assign roles, claim ownership, or create membership through client-supplied workspace IDs.

### 1.4 Foundation verification
- [ ] Add isolated Supabase tests using real authenticated JWTs for cross-workspace reads and writes, private projects, owner/admin restrictions, role escalation, identity spoofing, invalid references, assignee checks, archived writes, invitation replay, membership revocation, and atomic rate limits.
- [ ] Add local-only seed data and environment setup; distinguish test users and data from production.
- [ ] Run migrations, RLS tests, typecheck, lint, and build; record results and blockers in docs/implementation-progress.md.

## Milestone 2: Core project workspace

### 2.1 Application shell and project navigation
- [ ] Rebuild the original ProjectOS dark sidebar, breadcrumb bar, workspace navigation, project list, and responsive layout.
- [ ] Implement Overview, My Tasks, Project Assistant, Integrations, and Settings workspace navigation.
- [ ] Implement all six project routes: Overview, Chat, Tasks, Files, Decisions, and AI Assistant.
- [ ] Add accessible loading, empty, error, and permission-denied states. Do not ship fake statistics or demo data.

### 2.2 Workspaces, dashboard, and projects
- [ ] Implement live workspace dashboard statistics and project list.
- [ ] Implement project create, edit, archive, restore, and delete with server-side authorization and confirmation for destructive actions.
- [ ] Implement workspace-visible and private project access with explicit private membership and no owner/admin bypass.
- [ ] Implement project member management with self-add restrictions and immediate cache/subscription cleanup after access changes.
- [ ] Verify project list and every project route are filtered by RLS.

### 2.3 Persistent project conversation
- [ ] Implement message creation, display, edits/tombstones, chronological rendering, and deduplication.
- [ ] Implement private per-project Realtime channels and visible connection failures.
- [ ] Implement stable server-assigned per-project sequence cursors, paginated history, and reconnect catch-up over any number of pages.
- [ ] Implement reviewed message-to-task conversion with same-project source references and no automatic assignee.
- [ ] Test two authorized members, reconnect recovery, duplicates, revoked access, message limits, and failed writes.

### 2.4 Tasks, My Tasks, and decisions
- [ ] Implement task create, edit, complete, logical delete, status/priority/deadline, filters, and overdue states.
- [ ] Validate assignees as current authorized project participants; keep actor and external fields server-managed.
- [ ] Implement My Tasks across authorized projects in the active workspace.
- [ ] Implement decision create, display, source references, and authorized delete.
- [ ] Test task and decision writes, source-message constraints, private-project role limits, archived restrictions, and realtime refresh.

### 2.5 Core workspace verification
- [ ] Complete functional tests for dashboard, project visibility, chat, tasks, decisions, and route/cache behavior.
- [ ] Confirm all six project tabs are present and usable; complete secure Files behavior in Milestone 5 before marking the overall workspace complete.
- [ ] Run milestone checks and update docs/implementation-progress.md.

## Milestone 3: AI Project Intelligence

### 3.1 Project question answering
- [ ] Implement ai-query as a server-side Edge Function with JWT authentication, current project authorization, assistant-disabled checks, shared atomic rate limits, bounded context/input/output, safe errors, and server-only provider credentials.
- [ ] Retrieve only authorized records from the selected project and treat all retrieved content and user input as untrusted.
- [ ] Implement the AI Assistant UI, response attribution, shortcuts, loading, empty, disabled, rate-limit, and failure states.

### 3.2 Extraction and human approval
- [ ] Implement ai-extract using the same authorization, disabled, and rate-limit controls as ai-query.
- [ ] Reload submitted message IDs under current project access and reject missing, deleted, or cross-project IDs.
- [ ] Validate structured task/decision proposals and source references; leave uncertain dates and assignees blank; resolve only authorized project participants.
- [ ] Require explicit review, editing, and approval before calling separately authorized task/decision writes.

### 3.3 AI verification
- [ ] Test AI context isolation, user-supplied delimiter content, disabled state, input/output bounds, shared rate limits, forged message IDs, invalid outputs, participant resolution, and approval behavior.
- [ ] Run live AI verification only with authorized credentials; clearly distinguish mock tests from live results.
- [ ] Update docs/implementation-progress.md.

## Milestone 4: Connected workspace

### 4.1 Server-side integration foundation
- [ ] Add secure integration connection, project mapping, encrypted credential, sync baseline, durable operation/outbox, and OAuth state migrations with RLS and constraints in the same migration.
- [ ] Implement provider-neutral registry, separate adapter registration, and generic synchronization core.
- [ ] Add AES-256-GCM credential encryption with unique nonces, server-managed versioned keys, rotation guidance, and safe disconnection.

### 4.2 Notion OAuth and source mapping
- [ ] Implement server-generated OAuth state bound to user, workspace, provider, expiry, and single use; revalidate current authorization before exchanging the code.
- [ ] Implement Notion connection and authorized data-source selection.
- [ ] Use the official Notion API version documented in design.md; include Notion-Version on each call and use data-source endpoints and pagination.
- [ ] Map supported fields by property identity and keep provider credentials and calls out of browser code.

### 4.3 Manual synchronization and safe write-back
- [ ] Implement connection-aware, concurrency-safe imports and duplicate prevention.
- [ ] Persist local changes and write-back operations durably before external requests.
- [ ] Implement remote refresh, independent baseline conflict detection, and explicit user conflict resolution.
- [ ] Distinguish network failure, rate limiting, revoked access, missing records, confirmed deletion, and incomplete pagination.
- [ ] Never blindly retry an ambiguous Notion page creation; reconcile a supported marker or require user review.
- [ ] Implement safe disconnect that preserves local imported tasks.

### 4.4 Integration verification
- [ ] Test OAuth state tampering/replay, credential protection, project mapping authorization, concurrent imports, duplicate prevention, pagination, conflicts, missing/deleted distinction, ambiguous create outcomes, disconnect, and write-back updates.
- [ ] Run live Notion verification only with authorized credentials and report exactly what was verified.
- [ ] Update docs/implementation-progress.md and document Notion limits.

## Milestone 5: Files and interface finishing

### 5.1 Secure file management
- [ ] Implement private project storage with a configurable 10 MB initial limit and an allowlist of PDF, plain text, Markdown, PNG, and JPEG.
- [ ] Deny direct browser uploads; validate actual bytes and size server-side and generate paths on the server.
- [ ] Implement metadata listing, short-lived signed downloads, authorized deletion, and reliable cleanup for failed uploads, deleted files, and deleted projects.
- [ ] Verify file access for workspace-visible and private projects and after membership revocation.

### 5.2 Interface finishing
- [ ] Finish Files and Integrations management UI with real server-backed status and no mock behavior.
- [ ] Complete responsive layouts, keyboard access, accessible labels, focus states, clear terminology, loading states, empty states, and safe errors.
- [ ] Validate cache clearing on sign-out, session failure, workspace switch, and project access revocation.

### 5.3 Files and interface verification
- [ ] Test unauthorized uploads/downloads, invalid actual file content, oversize files, path spoofing, cleanup, signed URL expiry, and private-project access.
- [ ] Run accessibility and responsive checks; update docs/implementation-progress.md.

## Milestone 6: Verification and deployment

### 6.1 Mandatory security and end-to-end tests
- [ ] Run the complete isolated Supabase RLS matrix for SELECT, INSERT, UPDATE, and DELETE across workspace, project, membership, messaging, task, decision, file, integration, and audit data.
- [ ] Run property-based tests against real invariants, including real database import uniqueness and project/workspace constraints.
- [ ] Run the full end-to-end scenario: Project creation → Team conversation → AI task extraction → human approval → local task creation → Notion write-back → external update → ProjectOS refresh.
- [ ] Clearly label mocks and separately record live AI and Notion checks. Do not infer live results from mocks.

### 6.2 Build, deployment, and handoff
- [ ] Run typecheck, lint, Vitest, isolated Supabase/RLS tests, Playwright, production build, and secret scanning; record exact results.
- [ ] Document reproducible local setup, required environment variables, migrations, local test commands, and Supabase/Vercel deployment steps.
- [ ] Configure production deployment behind protected approval; never reset or modify a production database without explicit authorization.
- [ ] Confirm .kiro artifacts are tracked and no ignore rule excludes them.
- [ ] Obtain founder approval before applying the final AGPL-3.0 license or publicly publishing the repository.
- [ ] Update docs/implementation-progress.md with completed features, tests, open security issues, deployment blockers, deferred functionality, and required configuration.

## Dependency order

Audit and specification correction → Milestone 1 → Milestone 2 → Milestone 3 → Milestone 4 → Milestone 5 → Milestone 6. Each milestone includes its own verification before the next milestone begins. Tasks within a milestone may proceed only after their listed dependencies are satisfied.
