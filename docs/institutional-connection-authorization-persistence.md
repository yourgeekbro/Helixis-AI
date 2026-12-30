# P74 — Durable institutional connection authorization

## Goal and trust separation

P74 persists the hospital's own approval to use a specific registered connector. It remains independent from platform publisher certification:

- Publisher certification approves an exact publisher, connector version, artifact digest and capability subset at platform level.
- Institutional authorization approves the use of that exact connector within one tenant, organization and facility set, for a narrower capability/scope subset.
- Neither decision substitutes for the other. Expiry and revocation are independent.

The P41 pure authorization decision must run before persistence using a trusted server-resolved institutional actor, the declared manifest and the current publisher-certification input. P74 persistence does not authenticate the actor or verify a publisher certification signature/revocation feed; those remain separate trusted service inputs and later release gates.

## Durable model

- An immutable authorization record binds tenant, P73 registration, organization, exact facility set, publisher, integration, connector version and artifact digest.
- Capability grants are stored in a separate normalized child table and are sealed after the initial authorization event.
- The record stores only a non-secret external credential locator (provider class, opaque reference and version). It never stores a password, access token, API key, private key or credential bytes. The locator is sensitive operational metadata and must be access-controlled; it is not a credential-management adapter.
- An append-only event ledger records AUTHORIZE, SUSPEND, RESUME and REVOKE events with actor, reason, idempotency key, request fingerprint, timestamp and monotonically increasing state version.
- Current status is projected from the latest event and expiry. Expiry is derived; the original authorization and history are not rewritten.
- At most one unexpired, non-revoked authorization may exist per integration registration. A new authorization can follow explicit revocation or expiry.
- The database validates that tenant/organization/facility/publisher/integration/version scope matches the P73 registration. Capability-level certification and manifest comparison are verified by the P41 trusted domain decision before the repository call.

## Isolation and mutation controls

All three tables use forced tenant RLS with transaction-local helixis.tenant_id. PUBLIC access is revoked. A deployment-provisioned non-owner, non-superuser, NOBYPASSRLS integration service identity receives only SELECT/INSERT. UPDATE and DELETE are rejected by immutable-history triggers.

Registration- and authorization-scoped advisory locks serialize competing authorization creation and lifecycle appends. Database triggers enforce event ordering, the transition graph, expiry constraints, exact registration scope, and the initial authorization actor binding. Identical retries return the original result; conflicting idempotency-key reuse and stale versions fail closed.

The lifecycle manager requires a trusted server-side actor with the institution-connection-management capability, separately from the initial authorizer. Production role mapping uses the existing organization integration-management permission; the resolver must produce the explicit domain capability, not accept a browser-supplied flag.

## Lifecycle

- AUTHORIZE creates state version 1.
- SUSPEND moves AUTHORIZED to SUSPENDED.
- RESUME moves SUSPENDED to AUTHORIZED while the authorization remains unexpired.
- REVOKE is terminal.
- An expired authorization is projected as EXPIRED and cannot be resumed. Revocation and expiry do not mutate the authorization record.

## Safety and operational limits

P74 does not retrieve credentials, connect to a source endpoint, execute connector code, run synchronization, ingest source records, or register a clinical endpoint. Authorized metadata is not proof of a running connector or source-system access. No patient payloads, patient identifiers, clinical text, EHR/HIS connection or chart writes are introduced.

Publisher certification signature verification, institutional identity-provider integration, secret manager access, sandbox runner validation, source receipt ingestion, production network controls, operational approvals and production activation remain pending. The P73 database-level production activation block remains intact through P78.

## Validation

PostgreSQL tests use synthetic identities and metadata. They cover RLS, exact registration scope, one-current-authorization enforcement, sealed capability grants, create idempotency, lifecycle ordering, stale-version denial, revocation, immutable history and tenant isolation. CI is the acceptance gate; the migration remains undeployed pending institutional DBA review.
