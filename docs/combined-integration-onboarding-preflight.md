# P75 — Combined integration onboarding preflight

## Purpose

P75 composes the P40 publisher certification, P41 institutional authorization, P43 offline sandbox-conformance evidence and P73 tenant-scoped registration into one deterministic, read-only preflight decision. It binds those inputs to the same registration, tenant, organization, facility set, publisher, integration, connector version, artifact digest and manifest digest.

This is a control-plane evidence check. A passing preflight is not a connection, a deployment approval or a clinical readiness decision.

## Required bindings and checks

- The P73 registration must be structurally valid and not suspended, revoked or retired. Its publisher, integration and connector version must match the manifest.
- The manifest must pass P40 validation. The caller must resolve its immutable SHA-256 manifest digest from the trusted submission/registry path; the P75 evaluator compares that digest with the publisher certification record. P75 does not calculate a digest over non-canonical caller JSON.
- Publisher certification must be current and match the exact publisher, integration, version, artifact digest and immutable manifest digest.
- The required capability set is derived from the institution's persisted authorization grants. The caller cannot supply a broader or narrower set to bypass granted scopes. Every grant must be a non-empty subset of the exact manifest capability's scopes, resource types and auth methods, and every required capability must be covered by current publisher certification.
- Institutional authorization must be current, AUTHORIZED and match the exact P73 tenant, organization, facility set, publisher, integration, connector version and manifest artifact digest.
- Sandbox evidence is evaluated only for the institution-authorized capability subset. Observed operations outside that subset are rejected, even when declared or platform-certified by the publisher.
- The synthetic source receipt must bind the exact P73 registration and P74 authorization IDs. The existing evaluator also checks artifact identity, receipt shape, import-event ordering and replay claims.
- The result returns an immutable evidence binding with the record IDs, exact facility set, artifact and manifest digests, capability IDs, execution ID and receipt ID.

The sandbox conformance evaluator retains its legacy default of checking every manifest capability when no explicit required capability subset is supplied. P75 supplies the subset derived from the institution's grants.

## Result semantics

The evaluator returns PREFLIGHT_PASSED only when every check succeeds; otherwise it returns BLOCKED with issue codes and no evidence binding. It does not mutate the registration or authorization, grant permissions, resolve credentials or persist source receipts. It always returns productionActivationAllowed=false, including for a production-environment registration.

P73's database-level production activation/resumption block remains in force. P75 is not the P78 release-readiness evaluator and cannot override any database or institutional release gate.

## Trust and operational limitations

- P75 consumes certification, authorization and sandbox evidence as trusted service inputs. It does not verify publisher or runner signatures, trusted-key status, revocation-feed freshness, runner identity or durable nonce replay protection; P76 is responsible for trusted operational validation.
- The supplied manifest digest must originate from an authoritative immutable manifest submission/registry resolver. P75 compares it but does not establish that resolver's provenance.
- The sandbox evaluator is offline. It does not download or execute connector code, enforce actual CPU/memory/network isolation, inspect source systems, retrieve credential values or create network connections.
- The preflight result is not persisted and is not an attestation of clinical correctness, source completeness, patient identity or safe clinical use.

All tests use synthetic identities, manifests, receipts and execution evidence. No patient data, live EHR/HIS access, source endpoint, synchronization, chart writes, clinical routes or autonomous clinical decisions are enabled.
