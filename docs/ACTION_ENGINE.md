# Action and Execution Engine

**Status:** Not implemented as a general natural-language action engine.

## Existing behavior

- AI extraction can return proposed tasks and decisions for a user to review before local creation.
- Notion task synchronization supports defined create/update/refresh/conflict/retry paths and records provider outcomes in durable sync tables.
- No general-purpose tool planner, cross-provider action catalog, action approval table, or natural-language external execution flow exists.

## Target operation contract

Each provider adapter should advertise only operations its implementation supports. An operation definition includes:

- stable standard operation name;
- typed input schema with required fields and validation rules;
- required connection and resource scopes;
- read/write/sensitive-write effect;
- approval policy;
- idempotency or reconciliation policy;
- a provider implementation and normalized result shape.

Current shared TypeScript contracts define these fields, but only resource normalization is implemented. Do not advertise a standard operation until a real server handler exists.

## Execution lifecycle

`proposed -> awaiting_approval -> approved -> executing -> completed | partially_completed | failed | outcome_uncertain | cancelled`

An approval binds to the exact actor, workspace, operation, destination, normalized parameters, provider connection, and expiry. Any material parameter or destination change invalidates it. The server rechecks workspace membership, project/resource access, connection state, provider capability, and approval immediately before the external request.

## Reliability controls

- Prefer provider idempotency keys; otherwise store a local operation key and reconcile before retrying.
- Never blindly retry a non-idempotent request after a timeout or lost response.
- Record provider request/response identifiers and safe outcome metadata, not tokens or unnecessary confidential payloads.
- Distinguish confirmed success, partial success, failure, and uncertain outcome.
- Keep multi-step operations as explicit steps with dependencies and compensating/reconciliation logic; do not claim an all-or-nothing guarantee across providers.
- Use mocked providers for deterministic unit/integration tests, then run separate live verification only with authorized accounts.

## Approval classes

Always require a fresh, parameter-bound confirmation for sending external email or team messages, deleting records, modifying sharing/permissions, bulk changes, invitations, and sensitive business record changes. A project may also require confirmation for lower-risk writes. Reads need no approval after authorization.

## Implementation order

1. Add operation schema validation and discovery with read-only capabilities.
2. Add action request and audit persistence with server-derived identity.
3. Add preview/approval and execution attempt lifecycle.
4. Add one low-risk provider action through an adapter.
5. Add idempotency, uncertainty reconciliation, and end-to-end tests before more writes.
