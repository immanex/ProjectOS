# ProjectOS Security Audit

**Audit date:** December 4, 2026  
**Scope:** Local source, migrations, current working tree, and test source. No production database or hosted Edge Function was accessed. No PitchNest project was accessed.

Severity reflects architectural impact if the capability is used in production. “Remediation in this worktree” is not equivalent to deployment or verified mitigation.

| Finding | Severity | Evidence and impact | Remediation/status | Remaining risk |
|---|---|---|---|---|
| External document ACL and selective ingestion were absent | Critical | No knowledge index existed, and connection-to-resource sharing policy was not modeled before adding external RAG | New migration introduces private-by-default resource catalog, explicit workspace/project grants, current-membership RLS checks, revoke RPCs, a backfill for existing mappings, and mapping-to-project grant transaction. Notion sync, retry, and conflict handlers now require an active grant for the exact mapped project or workspace | Migration is unapplied; real RLS, Edge Function behavior, and the full ingestion/revocation pipeline are unverified |
| Personal OAuth connection owner was not enforced at database boundaries | High | Workspace admins could see connection rows; Notion Edge Functions generally authorized workspace administrators | Migration adds owner/scope fields, owner-visible private rows, guards against other admins mutating personal credentials or mapping use, and `getNotionContext` checks owner | PostgreSQL trigger behavior and all RPC edge cases remain untested; OAuth creation is still admin-only |
| Provider permissions cannot be compared per employee | High | Current Notion credentials represent one connected account, not each ProjectOS member's Notion identity | Require explicit ProjectOS resource audience; documents forbid treating connection as a broad provider ACL proof | External group/user mapping, provider ACL sync, and denial behavior are incomplete |
| RLS migration has no local database verification | Critical | Docker, Deno, psql, and Supabase ports 54321/54322 are unavailable in this environment | Added `tests/rls.integration.ts` coverage; kept `npm run test:rls` isolated/local-only | Migration SQL and actual PostgreSQL RLS behavior are not verified. Do not call this production-ready |
| External knowledge content, vector search, and caches have no lifecycle yet | High | No content index exists; future stale text could survive grant/provider revocation without cascade | Define source provenance and revocation requirements before ingestion | Must implement deletion/invalidation and test cache isolation before enabling external RAG |
| Action execution is not a general authorization/approval engine | High | Current AI extraction is human-reviewed; Notion sync is specialized and not a generic natural-language tool interface | Specify exact-parameter approval, provider allowlists, idempotency, and uncertain outcomes in `ACTION_ENGINE.md` | No persisted action approvals or general execution records yet |
| Retrieved content is untrusted and prompt injection cannot be solved with delimiters alone | High | AI context contains user/provider text; system prompt and serialization reduce confusion but cannot establish authority | Keep external data separate from system instructions; allowlist tools and validate server-side | No tool execution exists yet; add adversarial tests when ingestion/actions land |
| SQL migrations and database behavior are not validated on PostgreSQL | High | The new trigger, partial unique-index inference, security-definer functions, and FK behavior cannot be checked by TypeScript build | Added versioned migration and real RLS test source | Run in isolated local Supabase before applying remotely; review rollback and existing data behavior |
| External action retries and duplicate prevention need per-provider validation | Medium | Notion sync has outbox/reconciliation logic, but general action engine is absent | Reuse durable patterns; never blindly retry uncertain writes | Must test each provider's idempotency semantics |
| Main frontend JavaScript bundle exceeds 500 kB | Low | `npm run build` reports a 742 kB minified main JS chunk | Existing optional optimization item; no security impact | Performance and load-time cost should be measured |

## Positive controls observed

- Native workspace and project access uses RLS and server-side RPC validation.
- AI query uses a user-scoped client to read project records, checks workspace/project state, and rate-limits before calling the AI provider.
- Integration credentials are encrypted and have no authenticated SELECT policy.
- OAuth codes and provider tokens are handled by server-side Edge Functions; the frontend receives an authorization URL, not the credential.
- Upload validation, private file storage, generated storage paths, cleanup state, and safe error responses are present in the reviewed source.
- Versioned migrations use `SECURITY DEFINER` functions with an empty `search_path` and narrow execution grants in the existing architecture.

## Verification performed

- `npm run typecheck`: pass after implementation.
- `npm run lint`: pass after implementation.
- `npm run test:run`: 11 files, 47 tests pass after implementation.
- `npm run build`: pass; existing large-chunk warning remains.
- RLS runtime suite: not run; no local database endpoint or Docker runtime.
- Deno Edge Function check: not run; Deno is not installed.
- Live Notion, Microsoft Foundry, and hosted Supabase checks: not run.

## Required next security checks

1. Apply all migrations to a disposable local ProjectOS Supabase stack, then run `npm run test:rls`.
2. Add database tests for all new RPCs, direct table writes, owner changes, shared-scope transitions, grant revocation, connection disconnect, and resource deletion.
3. Verify migration behavior on an isolated copy of ProjectOS dev schema before any hosted operation.
4. Add permission-aware content ingestion/retrieval only after grant checks are proven against PostgreSQL.
5. Add prompt-injection, cache, citation, action approval, uncertain-write, and provider permission-revocation tests before enabling those flows.
