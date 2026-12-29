# P20 — Durable clinical access audit foundation

## Goal
Persist the P19 metadata-only claim-proof read audit event in PostgreSQL with tenant isolation, append-only enforcement, and request-level idempotency. This is a persistence foundation, not a deployed audit service.

## Schema and repository
- Migration `0004_clinical_access_audit.sql` creates a tenant-scoped audit table with request ID, verified actor issuer/subject, action, outcome, bounded reason, occurrence timestamp, SHA-256 event fingerprint, and the validated metadata event JSON.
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
