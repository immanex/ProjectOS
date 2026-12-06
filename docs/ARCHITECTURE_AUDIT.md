# ProjectOS Architecture Audit

**Audit date:** December 4, 2026  
**Scope:** Repository source, versioned Supabase migrations, current working tree, app routes, provider and AI flows, tests, and existing product specifications. No hosted database, provider account, or PitchNest project was accessed.

The Git worktree was already modified before this audit. Existing edits are preserved. The baseline was run against that current worktree before this turn's changes; it is not a clean-commit baseline.

## Component audit

| Component | Current implementation | Recommendation | Reason | Migration risk |
|---|---|---|---|---|
| React/Vite frontend | React 18, TypeScript, Vite, React Router, TanStack Query, Zustand; routes for home, tasks, assistant, integrations, settings, and project tabs | Improve | Keep the working client and gradually expose Knowledge, Activity, and governance flows | Low for route additions; moderate for shared navigation and cache invalidation |
| Authentication | Supabase Auth with guarded routes, recovery, refresh, invitations, and session cache cleanup | Retain | Existing user identity is the required authorization root | Medium if identity or invitation schema changes |
| Workspace and project access | Workspace roles plus project visibility/membership enforced with RLS and narrow RPCs | Retain and extend | This is the strongest existing isolation layer; every external resource must compose with it | High if policies are weakened or project membership is bypassed |
| Native project data | Messages, tasks, files, decisions, soft deletion, composite project/workspace constraints | Retain | Supports Native and Hybrid customer models | Medium; imported task and native task semantics must remain distinct |
| AI provider | Edge Functions call a configurable OpenAI-compatible endpoint; the working tree adds a Microsoft Foundry-specific request adapter | Retain | Current Foundry configuration should remain the default until a measured need appears | Low if provider selection stays server-side; high if credentials or full records are sent client-side |
| AI query | `ai-query` checks authenticated project access, workspace AI setting, rate limit, then reads RLS-filtered recent project messages, tasks, and decisions | Improve | Useful project assistant baseline, not a company-wide knowledge engine | High when adding external context unless ACL filtering happens before model input |
| AI extraction | `ai-extract` validates selected messages and produces proposals for human review | Retain and extend | Human approval is a useful action safety pattern | Medium; keep database writes separately authorized |
| AI history | Current route/component state is not a permission-aware persistent memory store | Improve later | Persistent conversation history needs project/workspace ACL and revocation behavior | High if cached or shared across users |
| Knowledge ingestion and search | No Notion page content index, chunk store, embeddings, semantic search, or source-citation retrieval exists | Add after resource ACL | External ingestion before per-resource authorization would create a leakage path | Critical |
| Notion OAuth and credentials | Server-side OAuth state, encrypted token bundle, key-version metadata, refresh path, and service-role credential reads in Edge Functions | Retain and harden | Working OAuth and encryption are reusable | High; token lifetime, owner checks, refresh rotation, and disconnect must remain consistent |
| Notion resource discovery | Current edge endpoint discovers authorized Notion data sources and schemas; current worktree targets the `/v1/data_sources` contract and `2026-12-01` API version | Retain and extend | Good foundation for page/database/resource discovery; task mapping should stay optional | Medium; provider API pagination and schema drift must be checked |
| Notion task synchronization | Project mappings, external task references, baselines, outbox attempts, conflict and uncertain outcomes | Deprioritize as onboarding default; retain compatibility | Useful specialized behavior, but not the cross-app product core | High if tables/data are deleted; preserve imported records and mappings |
| Provider abstraction | This turn adds a typed provider-neutral resource descriptor/registry with a Notion adapter for catalog normalization. It does not yet execute standard actions | Extend | Shared contracts prevent direct dependence on one vendor SDK | Low now; high if model-facing schemas become tied to a vendor |
| Integration ownership and resource ACL | New migration adds connection ownership/scope, default-private resource catalog, explicit workspace/project grants, RLS checks, and revocation RPCs | Improve; apply only through reviewed migration | Prevents a connection from implying workspace access | High until migration is applied and real RLS tests pass |
| Credential protection | Credentials table has no authenticated SELECT; encrypted material is fetched by a narrow Edge Function service client | Retain | Secret custody is server-only in the reviewed code path | Critical if service role or decrypted tokens reach the browser/logs |
| File storage | Private bucket, server-side content checks, generated paths, signed access, and cleanup state | Retain | Existing controlled upload/delete flow fits the product | Medium; storage policies must continue matching project access |
| Audit logging | SQL audit helpers record sensitive events with structured metadata | Extend | Need resource grants, disconnect, action approvals, and execution outcomes | Medium; never add document or token payloads to audit details |
| Tests | Vitest unit/component suite; separate real Supabase RLS integration suite; Playwright e2e source exists | Improve | Mocked tests cannot establish database authorization | High if runtime checks are skipped or claimed from mocks |
| Deployment | Supabase migrations and Edge Functions; Vite static build; local/hosted environment split documented | Retain; keep explicit project targeting | Avoid unintended hosted operations | Critical; deploy only with explicit ProjectOS project ref and owner decision |
| Product specifications | Existing Kiro docs describe the native MVP and Notion synchronization as the primary scope | Update | They need to describe the connected operating layer and the new phases | Low for text; medium if old test/completion claims remain misleading |

## What exists, partially exists, and is missing

**Implemented in source:** authentication, workspace/project RLS foundations, native project workflows, AI query/extraction, Notion OAuth and task sync, secure file operations, and migration-based database evolution.

**Partially implemented:** Microsoft Foundry request abstraction in the pre-existing dirty worktree; provider-neutral resource catalog contracts; personal/shared connection metadata; resource grants and RLS; active legacy Notion mappings backfilled as project grants; new shared-connection mappings grant the exact source while personal connections remain owner-only; Notion sync/retry/conflict handlers check the matching audience grant.

**Missing:** external page-content ingestion, chunked knowledge store, keyword/semantic retrieval, persistent memory with provenance, broad workspace Q&A, source-cited answers to external content, external identity/group mapping, permission-change webhooks/reconciliation, general action planning and execution, approval records bound to exact parameters, and the new Knowledge/Activity/governance UI.

## Verification baseline

Before implementation, the current working tree passed `npm run typecheck`, `npm run test:run` (10 files, 44 tests), and `npm run build`; lint passed. Build emitted the existing main-chunk-size warning. The local machine has no Docker, Deno, or psql executable and no local Supabase API/DB listener on ports 54321/54322. Real PostgreSQL migration and RLS behavior therefore remain unverified.

See [SECURITY_AUDIT.md](SECURITY_AUDIT.md), [IMPLEMENTATION_PROGRESS.md](IMPLEMENTATION_PROGRESS.md), and [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) for the current findings and work order.
