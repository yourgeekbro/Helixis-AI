# P18 — Claim-proof API boundary contract

This defines a future read-only HTTP boundary. It adds no route and exposes no clinical data.

## Strict request parsing
The list query allow-list is `tenantId`, `subjectRef`, `limit`, and `cursor`. Duplicate or unknown keys are rejected. Tenant selector length is 1–128, opaque subject selector 1–256, limit is canonical decimal 1–100, and cursor is 20–2,048 characters. Identity and permissions must never be accepted from query/body/cookies.

## Signed cursor
Opaque `keyId.payload.signature` HMAC-SHA-256 token. Version and audience are fixed; payload contains composite `(evaluatedAt, proofId)`, tenant and subject scope, issued-at and expiry. Secrets are injected server-side and must contain at least 256 bits. Active key signs new tokens; prior configured keys may verify during rotation. Lifetime is at most 15 minutes. Verification uses constant-time signature comparison, strict base64url and exact payload shape, canonical timestamps, expiry and scope checks.

A cursor is pagination state, never authorization. Each page repeats identity verification, active membership, explicit read capability, and authoritative subject-access checks. The service decodes only after these checks, then sends a structured cursor to the persistence adapter.

## Mandatory future route order
1. Strictly parse URL query (unknown/duplicate keys rejected).
2. Obtain cryptographically verified identity from trusted server middleware.
3. Resolve active membership for requested tenant.
4. Require `clinical:medication-review:read`.
5. Check subject access against an authoritative institutional policy.
6. Verify cursor bound to resolved tenant and authorized subject.
7. Invoke read-only service/repository.
8. Validate minimal response and sign next cursor from final row.

No repository read, clinical serialization, or proof metadata disclosure before step 5. Authorization dependency failure fails closed.

## Operational constraints
Generic denial responses must not reveal existence of unauthorized subjects/proofs. Do not log query strings, tokens, cursor payloads, signing material, or clinical snapshots. Eventual route needs security audit events, correlation IDs, rate limiting, timeouts, safe error mapping, and private/no-store cache policy. Empty reads are not clinical absence.

## Not implemented / institutional gates
No HTTP route, OIDC/session adapter, authoritative membership store or subject directory, production key manager, audit pipeline, rate limiter, deployment wiring, live data, EHR/HIS integration, chart writes, or autonomous decisions. Institutional authorization and privacy/security approval remain mandatory.
