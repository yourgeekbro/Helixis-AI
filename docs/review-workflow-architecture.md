# Server-side clinician review workflow contract (P6)

## Purpose

P6 defines the server-side boundary for recording clinician review decisions. It replaces client-supplied actor metadata with an authenticated reviewer context supplied by trusted server middleware, requires tenant scope, validates the medication group and source assertion references, and delegates append/idempotency guarantees to a repository.

## Service contract

`recordClinicianReview` accepts:
- A typed request containing the medication group key, outcome, rationale, assertion references, idempotency key, and optional superseded decision ID.
- An `AuthenticatedReviewerContext` that must be created by server authentication/authorization middleware. Client request bodies must never be mapped directly to this object.
- The server-resolved reconciliation group.
- Dependencies for the repository, server clock, and decision ID generation.

The service rejects missing tenant scope, unauthorized reviewers, mismatched groups, empty rationale, duplicate or foreign assertion references, invalid server timestamps, and supersession references not present in the group.

The actor identity and timestamp are derived from trusted server dependencies, not request fields.

## Repository contract and transactional requirements

The repository exposes only `appendIfAbsent`, with explicit tenant and medication-group scope. The idempotency fingerprint binds the normalized request to the authenticated actor ID. There is intentionally no update or delete method. A production adapter must atomically:
1. Scope the idempotency key by tenant.
2. Enforce uniqueness for (tenant_id, idempotency_key).
3. Compare the stored request fingerprint on retries; reject key reuse with a different request.
4. Append the decision exactly once and return the original record for an identical retry.
5. Persist tenant ID, decision ID, actor ID, role, timestamp, rationale, assertion references, group identity, and optional supersession reference.
6. Enforce foreign-key or equivalent integrity for tenant, group, and referenced evidence records.
7. Use a transaction or equivalent concurrency-safe operation; application-level read-then-write is insufficient.

The interface makes these guarantees a required adapter contract. The included tests use an in-memory fake to test service behavior only; it is not a production store and provides no durability.

## Tenant and authorization boundary

- Authentication must be performed server-side using an approved identity provider.
- Authorization must be checked for every operation and must be scoped to the tenant and clinical resource.
- Tenant identity must come from the verified session/token and server-side membership lookup, never from a client-controlled tenant field.
- Reviewer display name and role should be resolved from trusted identity/authorization data.
- Deny by default; log authorization failures without leaking clinical content.
- The current role permission is a service input, not an implemented role policy or authentication system.

## Append-only history and supersession

A later review must append a new decision. It must not update or erase a prior decision. Supersession is represented as an explicit reference to a prior decision within the same medication group. The repository must enforce same-tenant and same-group constraints and preserve the full chain. This P6 contract does not define institutional policy for which roles may supersede which outcomes.

## Safety and privacy

- No live patient data or real user identity is used in fixtures.
- A review decision is an auditable human action, not a source assertion and not proof that the medication status is clinically correct.
- Review must not rewrite evidence, hide contradictions, or change EBCO proof state.
- No HTTP route is exposed until real authentication, authorization, tenant resolution, CSRF/origin protections, request validation, rate limits, audit retention, and a durable repository are selected and implemented.
- No database, identity provider, EHR/HIS, or chart write-back is connected.

## Remaining implementation work

1. Select and threat-model an identity provider and server session strategy.
2. Select a database and implement transactional append-only persistence with tenant-enforced constraints and migrations.
3. Define tenant membership, reviewer roles, and supersession policy with clinical/institutional owners.
4. Add API route-level authentication, authorization, input schema validation, abuse controls, and structured security audit events.
5. Define retention, legal hold, deletion, backup, incident response, and export policy.
6. Add integration tests against the chosen database, including concurrent idempotent requests and cross-tenant isolation.
7. Only then replace the local-only UI prototype with a server-backed review flow.

## Validation boundary

Unit tests exercise the service against a deliberately small in-memory repository fake. They do not demonstrate database durability, cross-tenant isolation in a real database, authentication, or regulatory compliance.
