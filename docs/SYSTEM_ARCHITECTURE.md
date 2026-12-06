# ProjectOS System Architecture

**Updated:** December 4, 2026

## Runtime shape

```mermaid
flowchart LR
  User[Authenticated user] --> Web[React + TypeScript SPA]
  Web -->|JWT and RLS| Auth[Supabase Auth]
  Web -->|JWT and RLS| DB[(Supabase PostgreSQL)]
  Web -->|JWT| EF[Supabase Edge Functions]
  Web -->|signed access| Store[Private Supabase Storage]
  EF -->|user-scoped reads and RPCs| DB
  EF -->|narrow credential access| SecretDB[(Encrypted integration credentials)]
  EF -->|authorized, bounded context| Foundry[Microsoft Foundry]
  EF -->|provider adapter| Provider[Notion and future providers]
  DB --> ACL[Workspace, project, resource, action policy]
  ACL --> EF
```

The browser holds the Supabase URL and public key. Provider tokens, AI keys, and the service-role key remain server-side. Edge Functions authenticate the caller and use user-scoped reads for authorization-sensitive data. Elevated database access is limited to credential handling and narrow server operations; a service role must not become the default retrieval client.

## Engine boundaries

### Security and Governance Engine

Resolve authenticated user, workspace membership, project membership, connection owner/scope, resource audience, and current connection status from trusted database state. Reject access before information reaches the AI. Recheck before external execution. Write safe audit metadata.

### Knowledge and Memory Engine

Discover resources through provider adapters; store stable provider/account/resource identity; index only selected content; attach source provenance, freshness, and grants; retrieve through RLS or an equivalent server-side policy check. No external content index is present yet.

### Project Intelligence Engine

Assemble bounded context from authorized native records and, later, permission-filtered knowledge. The current `ai-query` handles one project and native messages/tasks/decisions. It does not perform workspace-wide graph reasoning or external retrieval.

### Action and Execution Engine

Expose allowlisted operations with typed schemas. The model proposes an operation; trusted code validates identity, destination, parameters, capability, and approval, then calls a provider adapter. No arbitrary URL, SQL, shell, or unrestricted provider proxy is exposed to the model.

## Integration seams implemented now

- `supabase/functions/_shared/integrations/contracts.ts` defines provider-neutral resource identity and operation metadata types.
- `supabase/functions/_shared/integrations/registry.ts` registers provider adapters.
- `supabase/functions/_shared/integrations/notion-adapter.ts` normalizes discovered Notion data sources into stable catalog metadata.
- The data-source discovery Edge Function persists catalog metadata through an authenticated RPC.
- The new migration stores connection ownership/scope, resource metadata, explicit grants, RLS checks, and grant/revoke RPCs.
- Saving a Notion project mapping calls a transaction-wrapped RPC that records the project audience for the selected source.

These seams are groundwork only. There is no generic provider action executor or external knowledge retrieval yet.

## Trust and data flow

1. Authenticate the user through Supabase Auth.
2. Resolve workspace/project scope from database rows and current membership.
3. Apply connection and resource policy before selecting source records.
4. Treat provider content as untrusted data and serialize it as data, not instructions.
5. Send only the bounded allowed context to the configured Microsoft Foundry endpoint.
6. Validate output and citations before displaying or persisting derived data.
7. For a future action, revalidate permissions and approval immediately before provider execution and record the verified outcome.

## Data and systems of record

ProjectOS's database owns native workspace/project records, identity and policy, integration references, catalog metadata, and future execution/audit records. A provider remains authoritative for external pages, events, cards, and messages. Store normalized content only where needed for authorized retrieval, with explicit provenance and deletion behavior.

## Deployment boundaries

Use local versioned migrations and Edge Functions. Hosted operations must name the ProjectOS dev reference explicitly (`yylvfqvihxuvazcipakg`). No migration or Edge Function was deployed during this implementation. PitchNest is out of scope.
