# P16 — Authorized claim-proof read service

## Purpose

Provide an application-service boundary around persisted claim-proof retrieval. The repository remains a storage adapter; callers must not expose it directly to routes or UI code.

## Authorization sequence

1. Receive a `VerifiedIdentity` created by a trusted authentication adapter. This service does not validate tokens, sessions, OIDC signatures, or construct identities from request data.
2. Resolve the requested tenant against the authoritative `TenantMembershipRepository`.
3. Require the explicit `clinical:medication-review:read` capability. Write capability alone does not grant read access.
4. Resolve the opaque subject reference through `ClaimProofSubjectAccessRepository`, which must enforce the institution's authoritative user-to-subject access policy.
5. Only after all checks pass, call the read-only proof repository using the resolved tenant ID and authorized opaque subject reference.

Both `get` and `list` use the same sequence. Denials are returned as typed results and do not invoke the proof repository. Repository/database failures are allowed to propagate to the hosting application for controlled error handling and monitoring.

## Invariants

- Client-supplied tenant and subject selectors are untrusted. Tenant scope comes from active membership; subject scope must be independently authorized.
- No subject lookup or proof read occurs after failed identity, membership, capability, or subject checks.
- The service does not append, update, delete, or recalculate proof snapshots.
- A successful read returning `null` or an empty list means no matching stored proof was found in the authorized scope; it is not proof of clinical absence.
- Pagination remains bounded to 1–100 and uses the repository's stable composite `(evaluatedAt, proofId)` cursor, supplied externally as a signed scope-bound token.
- Synthetic fixtures only. No live patient data, HTTP route, OIDC provider implementation, membership database, subject directory, runtime database pool, deployment wiring, EHR/HIS integration, chart writes, or autonomous clinical decisions are included.

## Required integration work before exposure

- Implement and review the authoritative membership and subject-access repositories.
- Supply only identities produced by a validated authentication/session adapter.
- Wire the read-only database role and transaction adapter with forced RLS.
- Add route-level request/response validation, rate limiting, security audit events, operational error handling, and integration tests for the actual institutional identity and subject-access sources.
- Complete institutional privacy, security, and clinical safety review before any real clinical data is considered.


## P21/P22 audit and pagination behavior
- Capability and subject-access denials include a private audit context only after active membership has been validated against the verified issuer, subject, and tenant. The context is for server-side orchestration only and is not a public response.
- List reads use one extra repository row to determine whether a next page exists. The service returns `items` plus a structured composite `nextCursor`; the route encodes that cursor with the configured HMAC codec.
- A signed cursor that fails verification after authorization is represented as `CURSOR_INVALID` and carries the trusted audit context. Malformed query values rejected before membership resolution do not produce tenant-scoped audit events.


## P21/P22 audit and pagination behavior
- Capability and subject-access denials include a private audit context only after active membership has been validated against the verified issuer, subject, and tenant. This context is for server-side orchestration only and is not a public response.
- List reads use one extra repository row to determine whether a next page exists. The service returns `items` plus a structured composite `nextCursor`; the route encodes that cursor with the configured HMAC codec.
- A signed cursor that fails verification after authorization is represented as `CURSOR_INVALID` and carries trusted audit context. Malformed query values rejected before membership resolution do not produce tenant-scoped audit events.
