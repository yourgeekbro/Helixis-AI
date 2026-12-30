# P78 — Final release-readiness evaluator and operator evidence package

## Purpose

P78 composes the production integration control-plane evidence from P73–P77 into one deterministic, read-only decision and an allow-listed operator evidence package. It checks the exact registration, current publisher certification, current institutional authorization, P75 preflight result, P76 trusted sandbox result, P77 persisted source receipt/import history, explicit institutional release approval, and the required operational-control attestations.

The evaluator is a server-side domain function. Evidence must be loaded through trusted server adapters; browser-supplied tenant, operator, authorization, or approval claims are not authoritative.

## Required release gates

1. **Registration:** exact production registration, still REGISTERED and eligible for the controlled release review.
2. **Publisher certification:** current certification for the exact manifest, artifact, connector identity, and institution-authorized capability set.
3. **Institutional authorization:** P74 authorization remains AUTHORIZED, in its effective/expiry window, and exact to tenant, organization, facilities, publisher, integration, version, artifact, and granted capabilities.
4. **P75 onboarding preflight:** a passed preflight binding the exact same registration, authorization, manifest, artifact, capability set, execution, and receipt.
5. **P76 trusted operational validation:** a passed result with valid attestation and conformance, transactional trust-and-nonce verification, durable nonce consumption, and the same scope/execution/receipt binding.
6. **P77 persisted source import:** source receipt and ordered import events are read from the tenant-scoped P77 repository; receipt and event fingerprints are recomputed; scope, predecessor chain and lifecycle are checked; the chain must end in IMPORT_COMMITTED.
7. **Institutional release approval:** an explicit, current approval from the institution's release authority, bound to the exact tenant, organization, facility set, registration, artifact, manifest, authorization and capability set.
8. **Operational controls:** one current, fingerprinted evidence record for each required control, supplied by its designated authority:
   - Institution: identity/tenant access; secret management/rotation; source endpoint/network approval; audit/monitoring/incident response; database migration/backup/recovery; data protection/clinical governance; operational ownership/support.
   - Platform: trusted runner deployment/isolation.

All controls must be VERIFIED, have a named verifier, reference and SHA-256 evidence digest, and remain within their validity window. Missing, duplicate, unknown, stale, wrongly-owned, rejected or pending controls block readiness.

## Result and evidence package

The evaluator returns READY_FOR_CONTROLLED_REVIEW only when every gate passes. Otherwise it returns BLOCKED with stable issue codes and per-gate results. The operator package includes the exact scope, allow-listed evidence identifiers/digests, event-chain summary, approvals, control evidence references, issue codes, limitations, and a deterministic SHA-256 package digest.

The package deliberately excludes credential locators/values, patient or source-record identifiers, payload bytes, clinical content, and raw connector data. It is an evidence index, not a copy of the underlying source evidence.

## Production boundary

P78 is read-only. It does not transition a registration, authorize access, activate a connector, retrieve credentials, contact a source endpoint, execute connector code, deploy infrastructure, or ingest patient data. `productionActivationAllowed` is always false. The existing P73 database-level production activation guard remains authoritative and cannot be overridden by this result. Any future production activation path requires a separately reviewed migration, institutional DBA deployment, trusted server-side orchestration, and explicit approval; passing this evaluator alone is not an activation command.

An attestation signature and sandbox report do not prove host integrity, effective isolation, source authenticity, declared coverage truthfulness, patient identity, clinical correctness or clinical safety. Migrations 0024–0026 remain separate deployment/DBA work; no live clinical connection, patient-data access, chart write or autonomous clinical decision is enabled by P78.

## Validation

Synthetic unit tests cover the all-gates-passed result, deterministic package digest, package data minimization, missing/blocked/stale evidence, exact scope mismatches, current authorization/certification, nonce-consumption requirement, receipt/event fingerprint tampering, broken event chain, uncommitted import, missing/expired/duplicate controls, authority mismatch and non-production/transitioned registrations.
