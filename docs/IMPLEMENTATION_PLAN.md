# ProjectOS Implementation Plan

**Updated:** December 4, 2026

The existing native MVP remains in service. This plan layers the connected operating platform onto the current code in reversible vertical slices.

| Phase | Work | Status |
|---|---|---|
| 0. Audit | Inspect source, migrations, RLS, providers, tests, and docs | Source audit documented. Hosted schema and runtime remain unavailable |
| 1. Contracts and permission foundation | Provider-neutral resource identity; personal/shared connection metadata; private-by-default resources; explicit workspace/project grants; revoke operations; tests | Source/migration added; typecheck/lint/unit tests pass. Migration and RLS runtime not verified |
| 2. Connection and resource UX | Let connection owner see personal connection; select Notion pages/data sources; explicit audience grants; status, freshness, disconnect and access management | Not started |
| 3. Knowledge ingestion | Notion page/block retrieval; selective source ingestion; provenance, bounded chunks, freshness, deletion and ingestion jobs | Not started |
| 4. Permission-aware retrieval | Keyword first; optionally embeddings after workload evidence; source citations; summaries inherit source grants; cache invalidation | Not started |
| 5. Project/workspace intelligence | Broaden current project AI safely; distinguish facts/inferences/recommendations/unknowns; cross-source dependencies and risks | Not started |
| 6. Action execution | Operation discovery and schemas; validation; preview; exact approvals; execution/outbox/reconciliation/audit; one low-risk provider action | Contracts only; execution not started |
| 7. Product experience | Home, Assistant, Knowledge, Integrations, Activity, Team, Settings aligned to authorization | Existing navigation is partial; Knowledge/Activity/governance UX not started |
| 8. Production readiness | Real RLS/security tests, Deno validation, performance/cost/backup review, staged deployment and rollback | Not started; no deployment performed |

## Dependencies

Security checks precede external ingestion. Resource selection and permission management precede external RAG. Permission-filtered retrieval precedes cross-workspace intelligence. Exact action authorization and audit precede provider writes.

## Rollback posture

- Add schema only through new versioned migrations.
- Keep Notion sync tables and imported task data during the transition.
- Do not reset, drop, delete hosted records, or remove existing Edge Functions as part of these phases.
- Disable new read/write paths at the feature boundary if a migration or provider fails.
- Apply migrations only after local verification and an explicit ProjectOS dev review. Do not use `db reset` against hosted projects.
