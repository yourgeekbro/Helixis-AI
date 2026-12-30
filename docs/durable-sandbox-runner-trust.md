# P45 — Durable sandbox runner trust registry and nonce persistence

**Status:** PostgreSQL migration and driver-neutral repository adapter; CI pending  
**Scope:** Platform control-plane trust metadata only. Not clinical evidence and not tenant patient data.

## Registry model

- Public Ed25519 keys are registered under immutable (issuer, key ID) identity.
- Each key record binds runner IDs, audiences, validity interval and a SHA-256 fingerprint.
- Private keys are never accepted or persisted.
- Registration and revocation are append-only events with actor reference, reason, timestamp, idempotency key and request fingerprint.
- Revocation is terminal for a key ID. Rotation registers a new key ID; old key material remains in history but is excluded from the trusted-key listing.
- Conflicting key-ID reuse or idempotency payloads fail closed.

## Nonce replay protection

The nonce table uses a database primary key over (issuer, key ID, nonce). The repository inserts with `ON CONFLICT DO NOTHING`; only the first insert returns `CONSUMED`, all repeats return `REPLAY`. This is safe across application workers when backed by the same PostgreSQL primary and transaction semantics. The nonce is never overwritten by a later execution.

The attestation verifier from P44 can receive this repository instance as its `SandboxAttestationNonceStore`. The registry listing can supply the verifier's trusted key input. Revocation is reflected by excluding the key from future listings; deployments must ensure bounded cache lifetime and fail closed if the trust store cannot be read.

## Database boundary

The trust registry is deliberately platform-scoped, not tenant clinical data, so it does not use tenant RLS. It requires a dedicated platform trust-service database role, not table ownership, superuser or BYPASSRLS, with SELECT/INSERT only. Triggers reject UPDATE/DELETE. No runtime DELETE or TRUNCATE permission is granted. Expired nonce cleanup, if ever required, must be a separate privileged retention operation with an approved retention policy; no such cleanup is implemented here.

## Institutional security boundary

The repository does not authenticate operators or establish their authority. A future management API must require a verified platform security identity and a dedicated trust-management capability, strong approval/dual-control policy for registration and revocation, protected audit, key provenance review, emergency revocation, alerting and change monitoring. No public endpoint is added.

## Non-goals

No private-key custody, HSM/KMS integration, automated key distribution, trust registry cache, operator identity provider, management route, deployment wiring, sandbox runner, connector artifact execution, credentials, live source connections, patient data, EHR/HIS access, chart writes or clinical decision-making.
