# P33 — Signed approval lifecycle

P33 adds a signed event lifecycle for each (tenant, register, register version, approval role) scope.

## Events and states

- `REQUESTED`: SERVICE_OWNER-signed event; moves NOT_REQUESTED, REVOKED, EXPIRED, or SUPERSEDED to PENDING.
- `APPROVED`: signed by a key authorized for the target approval role; requires an expiry later than trusted current time.
- `REVOKED`: signed by INSTITUTIONAL_AUTHORITY, requires a bounded reason, and applies only to an active APPROVED state.
- `SUPERSEDED`: signed by INSTITUTIONAL_AUTHORITY, requires a reason and a later register version; applies to PENDING or APPROVED.
- `EXPIRED`: derived from an APPROVED event when its expiry is reached; no mutable status update is needed.

The reducer enforces contiguous event sequence and valid transitions. The recording service verifies the Ed25519 lifecycle signature against the exact event payload, required signer role, trust-key snapshot, and actor reference before append.

## Persistence

Migration `0006_governance_approval_events.sql` stores the signed event payload, signature envelope, verification metadata, and idempotency fingerprint. Events reference an existing immutable P32 register version. Forced tenant RLS and append-only UPDATE/DELETE trigger apply. Runtime role is non-owner, NOBYPASSRLS, SELECT/INSERT only.

## Concurrency and verification

The event sequence primary key serializes competing writers: one event wins a sequence; a concurrent loser must reload and retry with the next sequence. A successful append is durable only when the database transaction commits. Independent replay and signature re-verification are part of P34.

## Limits

The trust-key snapshot and actor context must come from institution-controlled systems. This does not provide key provisioning, institutional identity authentication, a route, notification service, or review UI. No live patient data, clinical endpoint, EHR/HIS integration, chart writes, or autonomous clinical decisions.
