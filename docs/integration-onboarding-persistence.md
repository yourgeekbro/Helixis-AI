# P73 — Durable integration onboarding registry

## Goal and scope

P73 turns the existing vendor-neutral integration registration and lifecycle contracts into tenant-scoped PostgreSQL persistence. It is the first implementation milestone in the proposed P73–P78 controlled integration onboarding and operational validation sequence.

The registration is control-plane metadata. It identifies a publisher, integration, immutable connector version, tenant organization, facility scope and target environment. It does not store credential values, secret locators, source payloads, patient identifiers, or clinical data.

## Persistence model

- A registration row stores the immutable onboarding identity and initial creation timestamp.
- An append-only lifecycle event ledger records REGISTERED, ACTIVATE, SUSPEND, RESUME, REVOKE and RETIRE events.
- State and state version are projected from the latest event; the registration row itself is never updated.
- A unique tenant/registration/state-version constraint and tenant/registration/idempotency-key constraint prevent duplicate history.
- Request fingerprints distinguish identical retries from conflicting reuse of an idempotency key.
- A transaction-scoped advisory lock serializes concurrent creates and lifecycle appends. A database trigger independently enforces the lifecycle state machine and next-version ordering.
- Both tables use forced row-level security and transaction-local helixis.tenant_id. Runtime roles must be non-owner, non-superuser and NOBYPASSRLS.
- PUBLIC receives no table privileges. Deployments must provision a dedicated tenant-scoped application role with only SELECT and INSERT on these tables. No UPDATE or DELETE privilege is required.

## Lifecycle and authorization

The caller must first resolve a verified identity, active organization membership, facility scope and INTEGRATION_MANAGE capability using trusted server-side authorization. Browser-supplied tenant or role claims are not authoritative.

The pure lifecycle decision remains responsible for validating the actor context, state transition, expected state version, idempotency key, reason and (where applicable) publisher certification and institutional authorization attestations. The persistence adapter independently checks immutable registration identity, transition consistency, event binding, tenant context and version progression.

Identical event retries return ALREADY_RECORDED. Reusing an idempotency key with different content fails closed. Stale versions and illegal state transitions are rejected. The append-only ledger preserves historical events.

## Production boundary

P73 intentionally blocks activation or resumption of registrations whose environment is PRODUCTION, including at the database trigger boundary. P74–P78 must establish the additional operational validation and release evidence before a later change can consider relaxing this restriction. The presence of a publisher certification or institution authorization record alone is insufficient.

This milestone does not create a network connection, retrieve credentials, execute connector code, run a sync, ingest source records, create a clinical endpoint, or expose patient data. SANDBOX and CERTIFICATION registrations remain metadata-only lifecycle states; ACTIVE does not mean a connector process is running.

## Validation

PostgreSQL integration tests cover tenant isolation, forced RLS, registration idempotency, append-only history, event ordering, stale-version rejection, conflicting replay, event projection, and the production activation block. The migration is CI-tested only and is not deployed by this pull request.

## Remaining P76–P78 sequence

- P74: Implemented in the P74 branch: durable institutional connection authorization and append-only suspension/revocation lifecycle, still separate from publisher certification.
- P75: Implemented in the stacked P75 branch: deterministic combined preflight binds exact registration, artifact/manifest digest, institution-authorized capability subset, facility scope, certification, authorization and synthetic sandbox conformance. It is read-only and cannot activate production.
- P76: Implemented in the P76 branch: transactional current-key/revocation lookup, Ed25519 runner-attestation verification and durable nonce consumption under the same issuer/key advisory lock used by revocation; compose this with P43 conformance and exact P73/P74 scope into a trusted operational binding.
- P77: Implemented and merged: tenant-scoped source receipt persistence, canonical fingerprints, idempotent writes and append-only import-event chaining. Migration 0026 remains undeployed.
- P78: Implemented in the final release-readiness branch: rechecks P73–P77 scope and evidence, requires explicit institutional release approval and eight owner-specific operational controls, and emits a sanitized operator evidence package. It reports READY_FOR_CONTROLLED_REVIEW or BLOCKED; it never authorizes production activation.

P75 is a pure evaluator with no persistence or connector runtime. P76 uses the existing durable P45 platform trust-key and nonce tables; its final operational binding remains a service result for P78 to package. P77 persists source provenance metadata and import history. P78 composes these records but is not an activation API. CI validation and PR merge are separate acceptance steps. Institutional identity provider, secret manager, trusted sandbox infrastructure, source endpoints, operational owners and approvals must be provisioned and evidenced by the responsible parties. Migrations 0024–0026 remain pending DBA deployment.
