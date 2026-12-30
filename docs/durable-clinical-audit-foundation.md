# P20 — Durable clinical access audit foundation

## Goal
Persist the P19 metadata-only claim-proof read audit event in PostgreSQL with tenant isolation, append-only enforcement, and request-level idempotency. This is a persistence foundation, not a deployed audit service.

## Schema and repository
- Migration `0004_clinical_access_audit.sql` creates a tenant-scoped audit table with request ID, verified actor issuer/subject, action, outcome, bounded reason, occurrence timestamp, SHA-256 event fingerprint, and the schema version and event type markers; the repository validates the event's exact allowed field set before insertion.
- RLS is enabled and forced; every transaction sets `helixis.tenant_id` transaction-locally.
- A trigger rejects UPDATE and DELETE. Runtime role guidance is SELECT/INSERT only, non-owner, non-superuser, and NOBYPASSRLS.
- `PostgresClaimProofAuditRepository.append` inserts an event or treats an identical tenant/request retry as idempotent. Reuse of a request ID for different event content fails closed.
- The repository has no update/delete/list API. It stores only the P19 event schema; no subject reference, proof/claim identifier, evidence ID, query, cursor, clinical snapshot, or exception text is accepted.

## Delivery semantics and route boundary
- A successful append means the transaction committed; an exception means the caller must not assume the event was persisted.
- This adapter alone does not guarantee delivery to an external SIEM, WORM archive, backup, alerting, or institution-managed retention policy.
- A future route orchestrator must await durable audit acknowledgement before returning a clinical response. If success cannot be audited, it must fail closed and return a generic error rather than return clinical content. Audit-failure handling must avoid recursive audit attempts.
- Denial and failure events require a resolved, trusted tenant scope. Requests rejected before verified identity/tenant resolution need a separate institution-approved security audit channel; never place an untrusted tenant selector into this tenant-scoped clinical audit table.
- Audit data is sensitive security metadata. Production access, retention, export, monitoring, key management, and incident response require institutional policy and operational ownership.

## Validation
- Unit tests cover transaction-local tenant context, metadata-only payload shape, idempotent retries, request-ID collision, and invalid outcomes.
- PostgreSQL integration tests use a temporary non-owner, non-superuser, NOBYPASSRLS role and synthetic events to exercise tenant isolation, idempotency, and mutation denial.

## Explicit non-goals
- No HTTP route or clinical endpoint is added.
- No OIDC/session adapter, authoritative membership or subject-access implementation, runtime pool/secrets, migration runner, SIEM/WORM export, deployment, or institutional audit policy is supplied.
- No live clinical data, EHR/HIS integration, chart writes, or autonomous clinical decisions.

## Route orchestration prototype
- `ClaimProofRouteOrchestrator` is a framework-neutral GET handler prototype; it does not register a Next.js route.
- It obtains identity only through an injected trusted resolver, validates a strict tenant/subject query allow-list, delegates authorization and retrieval to `ClaimProofReadService`, and uses the P19 response/error projections.
- For an authorized read, it awaits the durable audit append before returning the claim-proof DTO. Audit failure returns a generic 500 and the clinical DTO is not returned. Responses are marked `Cache-Control: no-store` and carry a server-generated request ID.
- At the initial P20 stage, only successful authorized reads were recorded. P21 added post-membership capability and subject-access denial events, and P22 added list success and invalid-cursor denial events. Unauthenticated, malformed, invalid-membership, and pre-membership failures still do not write to the tenant clinical audit table. They require a separate institution-approved security audit channel. Never audit an untrusted tenant selector as an authorized tenant.
- The orchestrator catches infrastructure errors and returns a generic response, but it does not yet provide structured internal telemetry. That must be connected before deployment.

## Route release gates
1. Supply an institution-selected OIDC/session adapter that cryptographically verifies identity and enforces session/MFA policy.
2. Supply authoritative tenant membership and subject-access repositories.
3. Supply managed PostgreSQL connectivity, migration execution, secret management, and a runtime role with the documented restrictions.
4. Define audit outage behavior, operational alerting, backup/retention, export/WORM requirements, and institution-owned audit review.
5. Add rate limiting, request tracing, structured protected telemetry, and security review.
6. Only then add a Next.js route that composes these dependencies. Keep it read-only and inaccessible until all gates pass.


**Schema refinement after CI**
- The first migration shape check failed on PostgreSQL 16 with SQLSTATE 22P02; replacing it with `jsonb_object_length` then failed because that function is not available in the PostgreSQL runtime used by CI.
- The audit table now stores only normalized typed metadata columns (including schema version and event type), rather than a redundant JSONB event blob. This makes the database field set explicit and avoids depending on non-portable JSON object functions.
- The repository enforces the exact P19 event and actor key allow-lists before insert. Full PostgreSQL integration must pass on this schema before validation is claimed.


## P21 — Post-membership denial auditing
- `ClaimProofReadService` attaches a private audit context only to capability and subject-access denials, and only after `resolveTenantAccess` has verified an active membership whose issuer, subject, and tenant exactly match the verified identity and requested tenant.
- The context contains the resolved tenant and verified actor identity; it does not contain the subject reference, proof ID, query, or clinical content.
- `ClaimProofRouteOrchestrator` persists `DENIED` events for those two post-membership denial classes before returning the same generic 404 used for all authorization denials.
- Missing, inactive, mismatched, or invalid membership results have no audit context and therefore cannot cause a tenant-scoped clinical audit write. The route never copies the caller's tenant selector into an audit event.
- If denial-audit persistence fails, the route returns a generic 500. No clinical content is returned.
- This is not the pre-membership security audit channel. Unauthenticated and membership-resolution failures still require an institution-selected security logging/audit service with approved identity, minimization, retention, and access controls. No caller-supplied tenant or subject selector may be placed into that channel by default.


## P21/P22 — Denial and list-route orchestration
- The read-one and read-list orchestration now append metadata-only denial events for capability and subject-access denials only after the service resolves an active membership matching the verified identity.
- Invalid signed cursors are also audited only after membership, capability, and subject authorization have succeeded. Invalid or missing membership never supplies tenant audit context.
- The list handler uses strict query parsing, the scope-bound HMAC cursor codec, and one-row lookahead. It returns no more than the requested public page size and issues a next cursor only when a further row exists.
- Both successful list reads and post-membership denials are durably audited before the response. Audit persistence failure returns a generic 500. The public denial remains a generic response.
- No tenant ID, subject reference, cursor, proof identifier, or clinical snapshot is included in the audit event or list response envelope.
- These handlers remain framework-neutral. No Next.js route or live clinical endpoint is registered.


## P21/P22 — Denial and list-route orchestration
- Read-one and read-list orchestration append metadata-only denial events for capability and subject-access denials only after the service resolves an active membership matching the verified identity.
- Invalid signed cursors are audited only after membership, capability, and subject authorization have succeeded. Invalid or missing membership never supplies tenant audit context.
- The list handler uses strict query parsing, the scope-bound HMAC cursor codec, and one-row lookahead. It returns no more than the requested public page size and issues a next cursor only when a further row exists.
- Successful list reads and post-membership denials are durably audited before the response. Audit persistence failure returns a generic 500; public authorization denials remain generic.
- No tenant ID, subject reference, cursor, proof identifier, or clinical snapshot is included in the audit event or list response envelope.
- These handlers remain framework-neutral. No Next.js route or live clinical endpoint is registered.
