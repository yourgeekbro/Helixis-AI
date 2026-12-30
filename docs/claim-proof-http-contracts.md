# P19 — Claim-proof HTTP response, error, and audit contracts

## Scope
This slice defines pure boundary contracts for a future read-only API. It adds no route, middleware, persistence adapter, audit sink, or deployment configuration.

## Response projection
- A successful authorized read is projected to an explicit DTO: proof/claim IDs, proof status, timestamps, claim and proof snapshots, and evidence assertion references.
- Tenant and opaque subject selectors are deliberately excluded from the response body.
- The projection validates canonical timestamps, indexed/snapshot metadata agreement, supported proof status, and evidence-link consistency before serialization.
- The DTO still contains clinical claim/proof content. It must only be constructed after the complete identity, tenant membership, capability, and subject authorization chain.

## Public error mapping
- Invalid request: HTTP 400 with a stable `INVALID_REQUEST` envelope.
- Every authorization denial maps to the same HTTP 404 `NOT_FOUND` envelope. Do not expose whether a tenant, subject, or proof exists.
- Infrastructure failure maps to a generic HTTP 500 `INTERNAL_ERROR`. Exception text and database details stay in protected internal telemetry.
- This module does not catch errors or write logs; a future route must connect controlled error handling to the institution's monitoring system.

## Audit event contract
- Versioned `CLINICAL_CLAIM_PROOF_READ` event includes timestamp, request correlation ID, verified actor issuer/subject, tenant, action, outcome, and a bounded reason code for non-success outcomes.
- The event intentionally excludes subject references, proof/claim IDs, evidence IDs, snapshots, query strings, cursor tokens, signing material, and exception text.
- Event creation is a pure validation/projection function. No durable audit sink or delivery guarantee is implemented.
- A production route must emit the event through a durable, access-controlled audit pipeline and define failure behavior before any clinical data is exposed.

## Safety and limitations
- No HTTP route, authentication provider, authoritative membership/subject adapter, audit pipeline, rate limiter, runtime DB pool, deployment wiring, or live data.
- No EHR/HIS integration, chart writes, or autonomous clinical decisions.
- Synthetic fixtures only. Institutional privacy, security, and clinical safety review remains a prerequisite.
