# P46 — Sandbox trust-management authorization and revocation governance

## Purpose and scope
P46 defines a vendor-neutral policy contract for administering the platform-level P45 sandbox-runner trust registry. It governs registration and revocation requests; it does not authenticate users, provision keys, write to PostgreSQL, expose a management API, or operate a runner.

## Routine two-person control
- The initiating operator must arrive through a trusted server-side identity adapter as a verified platform identity with phishing-resistant MFA no older than ten minutes.
- Registration requires `SANDBOX_TRUST_REGISTER`; routine revocation requires `SANDBOX_TRUST_REVOKE`.
- A distinct verified operator must hold `SANDBOX_TRUST_APPROVE` and approve the exact immutable request fingerprint.
- The initiator cannot approve their own request. Duplicate approvals by one actor, stale MFA, mismatched request binding, malformed timestamps, missing capability and explicit rejection fail closed.
- The request binds issuer, key ID, public-key fingerprint, action, reason, idempotency key and server request time. Private key material is never part of the request.

## Emergency revocation
- Emergency revocation is a separate capability: `SANDBOX_TRUST_EMERGENCY_REVOKE`.
- It may proceed without waiting for a second operator so a compromised runner key can be disabled promptly.
- It is explicitly marked `EMERGENCY_APPROVED_REVIEW_REQUIRED`; it is not equivalent to ordinary dual-control approval. A separate retrospective review event is required by the future workflow.
- This contract does not define institutional incident command, notification deadlines or the identity of the retrospective reviewer; those require platform security-owner approval.

## Audit and persistence boundary
- Audit events are strict metadata-only records with a fixed field allow-list. They exclude public/private key bytes, credentials, tenant/patient identifiers, subject references, clinical payloads, arbitrary metadata and exception text.
- The validator checks shape only. It does not persist or cryptographically sign events.
- A future adapter must append request, approval/rejection, emergency and retrospective-review events to a protected durable audit ledger and return only after durable acknowledgement. Audit failure must prevent routine trust changes; emergency revocation requires a separately approved fail-safe design so audit outage cannot leave a known-compromised key trusted.
- The future management service must perform authorization, governance evaluation, append-only P45 registry mutation and audit append in a coordinated, idempotent workflow. No browser-supplied capability or approval is trusted.

## Operational controls still required
- Platform identity provider and phishing-resistant MFA assurance.
- Capability assignment and separation-of-duties administration.
- Trusted key provenance checks and independent fingerprint verification.
- Approval timeout, cancellation and stale-request handling.
- Emergency incident command, retrospective reviewer assignment and completion SLA.
- Durable request/approval state, tamper-evident audit, alerting, break-glass monitoring and periodic access review.
- Cache invalidation and verifier fail-closed behavior after revocation.

## Non-goals and safety
No operator authentication adapter, management API, database migration/repository, durable approval workflow, KMS/HSM, secret storage, runner runtime, connector artifact execution, source-system connection, live patient data, EHR/HIS access, chart writes or clinical endpoint is added. This is a policy contract and synthetic unit-test milestone only.
