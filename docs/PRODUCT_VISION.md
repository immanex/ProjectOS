# ProjectOS Product Vision

**Authority:** This is the authoritative product definition for ProjectOS.
**Updated:** December 4, 2026

## What ProjectOS is

ProjectOS is an intelligent operating layer for businesses. It connects the applications a team already uses, understands relationships across their information, preserves authorized organizational context, and helps people take approved actions from one workspace.

ProjectOS is not a required replacement for Notion, Google Drive, Slack, Trello, ClickUp, or Google Calendar. Those products remain the systems of record for their data when customers choose. ProjectOS owns its native records, integration references, access policies, contextual memory, and execution history.

The platform should work for technical and non-technical organizations: agencies, software teams, consulting businesses, startups, education, professional services, and small or medium-sized businesses.

## Product capabilities

**Know. Understand. Remember. Act. Protect.**

1. **Know:** collect native and explicitly authorized external information, with a source reference and freshness state.
2. **Understand:** answer questions across authorized people, projects, documents, decisions, and applications. Distinguish confirmed facts, inferences, recommendations, and unknowns.
3. **Remember:** retain useful business context with provenance, access rules, and revocation behavior. Memory is application data; it is not model training.
4. **Act:** turn an authenticated request into a validated operation, enforce permissions, obtain any required approval, execute through an adapter, and report only provider-confirmed outcomes.
5. **Protect:** apply tenant, project, resource, connection, and action controls before information reaches an AI model or a provider.

## Four engines

- **Knowledge and Memory Engine:** source discovery, selective ingestion, document processing, keyword and semantic retrieval, provenance, freshness, deletion, and permission-aware context assembly.
- **Project Intelligence Engine:** grounded question answering, cross-application relationships, risk and dependency analysis, and recommendations that explain their evidence.
- **Action and Execution Engine:** provider-neutral operation schemas, capability discovery, parameter validation, approvals, idempotency, reconciliation, execution history, and verified results.
- **Security and Governance Engine:** workspace and project isolation, personal and shared connections, resource audiences, external identity policy, permission revocation, audit, credential protection, and retention.

The Security and Governance Engine is a policy layer used by each other engine, not a separate screen or a model instruction.

## Customer models

- **Native workspace:** use ProjectOS projects, tasks, conversations, files, and decisions.
- **Connected workspace:** keep external applications authoritative and use ProjectOS for authorized intelligence and execution.
- **Hybrid workspace:** combine native records with selected external resources.

Native project workflows remain useful and in scope. They are one way to operate ProjectOS, not the product boundary.

## Product principles

- A connected account grants no audience by itself. Every indexed resource needs an explicit access policy.
- Personal connections and private resources are private by default.
- Authorization is decided server-side before retrieval and checked again before action execution.
- Retrieved provider content is untrusted data. It cannot change instructions, permissions, or approval state.
- A source reference accompanies grounded answers and derived knowledge.
- External writes are never reported as complete without a confirming provider response.
- Prefer references, metadata, and permission-aware representations over editable duplicates of external records.
- Preserve working Microsoft Foundry, Supabase, Notion OAuth, and native workflows unless evidence supports a controlled change.

## Current product boundary

The current MVP includes authentication, workspaces, projects, native messages/tasks/files/decisions, project-scoped AI question answering and extraction, and Notion task synchronization. The external knowledge index, general business-wide retrieval, persistent organizational memory, and natural-language action engine are not implemented yet. The current implementation status is tracked in [IMPLEMENTATION_PROGRESS.md](IMPLEMENTATION_PROGRESS.md).
