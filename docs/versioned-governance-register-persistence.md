# P32 — Immutable, versioned governance register persistence

## Data model

Migration `0005_governance_register_versions.sql` creates a tenant-scoped append-only version table. Each row stores the register ID and sequential version, immediate predecessor, profile version, computed decision, canonical JSON snapshot, SHA-256 snapshot digest, request fingerprint, verified actor issuer/subject, idempotency key, and database timestamp.

The composite primary key prevents two versions with the same tenant/register/version. A self-referential foreign key and sequence check require every version after 1 to point to its immediate predecessor. Tenant-scoped idempotency prevents duplicate appends on retry; a reused key with different content fails closed.

## Repository contract

`PostgresGovernanceRegisterRepository`:
- computes canonical JSON and SHA-256 server-side;
- verifies snapshot register ID/profile/decision match the append metadata;
- requires sequential version metadata;
- sets `helixis.tenant_id` transaction-locally on every operation;
- appends once and returns the original record for an identical retry;
- rejects conflicting idempotency-key reuse and version collisions;
- provides tenant-scoped get and bounded newest-first history listing.

The repository is driver-neutral. Callers must validate snapshots against the strict register schema and obtain tenant/actor fields from verified server context. The database does not prove that the snapshot's claims or references are authentic.

## Database security

RLS is enabled and forced. The application role must be non-owner, non-superuser, NOBYPASSRLS, and have SELECT/INSERT only. UPDATE/DELETE are blocked by an append-only trigger; TRUNCATE and DDL privileges must also be withheld operationally. Migration execution uses a separate privileged role.

## Explicit limits

This is a persistence foundation, not a production deployment. No runtime pool, secret manager, migration runner, institution identity provider, membership resolver, signature enforcement at write time, backup/retention/export service, UI, or HTTP route is supplied. Snapshots must contain only the approved governance register and opaque evidence references; do not place patient data, clinical content, credentials, or raw audit payloads in them.

No live patient data, EHR/HIS integration, chart writes, autonomous clinical decisions, or clinical endpoint is introduced.
