# P35 — Institutional governance review workflow

P35 composes the P29 readiness validator, P31 signature verifier, P32 immutable register repository, P33 approval lifecycle, and P34 audit ledger into a framework-neutral review workflow.

## Workflow operations

1. `publishRegisterVersion`: requires injected authorization for GOVERNANCE_REGISTER_WRITE, strict snapshot validation, and a new immutable version. Initial register snapshots must have every approval NOT_REQUESTED; JSON approval claims cannot bypass signed lifecycle events. The P29 validator must compute the same BLOCKED decision before the version is appended.
2. `recordApproval`: requires GOVERNANCE_APPROVAL_WRITE, binds the signed event actor to the verified actor context, confirms the target register version exists, verifies the event signature and role through P31/P33, appends the immutable lifecycle event, then appends a P34 audit event.
3. `evaluateRegister`: requires GOVERNANCE_REVIEW_EXECUTE, loads the immutable register version, derives approval states only from P33 signed event streams, runs P29 semantic validation, and appends a metadata-only P34 decision-computed audit event before returning the result.

If audit persistence fails, the workflow fails closed with AUDIT_UNAVAILABLE. The underlying append may already have committed; clients must retry using the same idempotency key. P32/P33/P34 repositories provide idempotency to make this safe.

## Authorization and trust boundaries

The workflow accepts an injected `GovernanceWorkflowAuthorizer`; it does not authenticate tokens or invent tenant scope. The authorizer must resolve tenant and actor from verified institutional identity and enforce capability, membership, and register access. The snapshot validator must implement the institution-approved strict JSON Schema and reject unapproved properties. Trust keys must come from an institution-controlled key registry.

## Limits

This is a server-side orchestration contract, not a Next.js route, UI, notification service, or deployed institutional workflow. No real identity provider, membership directory, trust-key store, runtime database pool, migration runner, operational audit archive, or deployment configuration is supplied. All tests use synthetic governance metadata and ephemeral test keys.

No live clinical endpoint, patient data integration, EHR/HIS access, chart-writing capability, or autonomous clinical decision-making is introduced. Institutional authorization and infrastructure approval remain mandatory.
