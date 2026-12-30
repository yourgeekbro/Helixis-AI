# Multi-tenant integration registry and lifecycle contracts

**Milestone:** P39  
**Status:** Vendor-neutral domain and persistence contracts; no deployed registry  
**Data boundary:** Synthetic identifiers only. No hospital connection or patient data.

## Purpose

P39 defines how a hospital organization registers an integration for a tenant and one or more facilities, and how an authorized institutional operator changes its lifecycle. The registry records connector identity/version and non-secret metadata. It does not connect to an EHR/HIS, store credentials, certify publishers, or grant data access by itself.

## Registration identity and scope

A registration is bound to:
- One tenant and organization reference.
- A non-empty, unique set of facility references.
- A publisher reference, integration reference and immutable connector-version string.
- One environment: `SANDBOX`, `CERTIFICATION` or `PRODUCTION`.
- A lifecycle state and monotonically increasing state version.

Environment is immutable for a registration. Promotion between sandbox, certification and production must create a separately scoped registration and pass the target environment's gates; changing an environment field in place would blur certification and authorization history.

The registry stores opaque references, not authoritative identity claims. The server must resolve the tenant, organization and facility membership from verified identity and institutional access services. A browser-supplied tenant or facility selector is never proof of access.

## Lifecycle

| Current state | Action | Result |
|---|---|---|
| REGISTERED | ACTIVATE | ACTIVE |
| REGISTERED | REVOKE / RETIRE | REVOKED / RETIRED |
| ACTIVE | SUSPEND / REVOKE | SUSPENDED / REVOKED |
| SUSPENDED | RESUME / REVOKE / RETIRE | ACTIVE / REVOKED / RETIRED |
| REVOKED | RETIRE | RETIRED |
| RETIRED | any | denied |

Every transition requires:
- Verified actor context from a trusted server-side identity/membership adapter.
- Tenant, organization and complete facility scope match.
- Explicit `INTEGRATION_MANAGE` capability.
- Expected state version (optimistic concurrency), nonblank reason and bounded idempotency key.
- Server-generated timestamp, not a client clock.

The pure transition function returns a new immutable registration snapshot and an actor-attributed lifecycle event. The original record is not mutated.

## Production activation is two independent gates

A production registration can become active only when both trusted server-side dependencies supply current, scope-matched attestations:

1. **Publisher certification:** exact publisher, integration and connector version are certified, with an evidence reference and unexpired validity.
2. **Institution connection authorization:** exact tenant, organization, facility set, integration and connector version are authorized, with an evidence reference and unexpired validity.

Neither attestation substitutes for the other. Certification is not hospital authorization; hospital authorization is not publisher certification. These P39 input contracts anticipate P40/P41 and do not implement their trust registries or verification. Callers must never accept attestations directly from a browser or an untrusted request body.

## Atomic repository contract

`IntegrationRegistryRepository` describes tenant-scoped lookup and atomic lifecycle persistence. A concrete implementation must, in one database transaction:
- Verify tenant and registration identity.
- Compare the current state version with `expectedStateVersion`.
- Enforce uniqueness on tenant + registration + idempotency key.
- Return `ALREADY_RECORDED` only for the same canonical command/result; conflicting reuse must fail closed.
- Append the lifecycle event and update/append the versioned registry snapshot atomically (prefer immutable version history).
- Enforce tenant isolation in storage and reject cross-tenant lookups without revealing existence.

The interface is intentionally not a claim that those database guarantees already exist. A durable PostgreSQL/control-plane design and migration are separate follow-on work after institutional store selection.

## Explicit non-goals and limitations

- No database schema, repository implementation, HTTP route, auth provider, membership resolver, facility directory, publisher registry, certification authority or production authorization service.
- No Firestore/Firebase selection or deployment; no credential or secret material.
- No FHIR/HL7/REST connector, network tunnel, sync worker or live endpoint.
- No patient data, EHR/HIS integration, chart writes, clinical decisions or evidence promotion.
- A lifecycle state is control-plane metadata, not proof that a source is reachable, data is valid, or clinical evidence is trustworthy.

## P39 verification coverage

Synthetic tests cover registration shape, duplicate facility scope, cross-tenant and unauthorized organization/facility access, missing capability, stale versions, invalid transitions, suspension/resumption, production dual-gate enforcement, version/scope mismatch, expired attestations, immutable input handling and revocation behavior.
