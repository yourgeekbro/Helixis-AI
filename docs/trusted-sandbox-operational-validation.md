# P76 — Trusted sandbox operational validation

## Purpose

P76 closes the gap between P43's offline behavioral-conformance report, P44's Ed25519 runner-attestation verifier and P45's durable platform runner-key/nonce registry. It produces a trusted operational validation result only after the exact runner statement is verified against the authoritative key registry, its nonce is consumed durably, and the underlying sandbox report passes P43 conformance.

This remains a control-plane evidence evaluator. No sandbox runner is deployed by this milestone.

## Atomic trust and replay verification

`PostgresSandboxRunnerTrustRepository.verifyAttestation` is the production verification entry point. It performs these steps in one database transaction:

1. Acquire a transaction-scoped advisory lock for the exact issuer and key ID.
2. Read the key, runner IDs, audiences, validity interval and terminal revocation state from the authoritative P45 registry.
3. Verify the Ed25519 signature, audience, runner identity, execution ID, artifact digest, canonical evidence digest, synthetic-only classification and attestation time bounds.
4. Insert the (issuer, key ID, nonce) into the P45 nonce table with `ON CONFLICT DO NOTHING`.
5. Commit the verification and nonce consumption together.

Key revocation takes the same advisory lock before appending its terminal revocation event. Therefore, if revocation commits first, later verification observes the revoked key and fails; if verification holds the lock first, its successful nonce consumption commits before revocation can commit. Two concurrent uses of one attestation cannot both succeed.

The original P44 verifier remains a lower-level primitive for deterministic tests and controlled adapters. Production callers must not pass browser-supplied key lists or in-memory nonce stores; use the transactional P45 repository method.

## Combined operational evaluation

`validateTrustedSandboxOperationalEvidence` requires a trust service explicitly exposing the transactional trust-and-nonce verification contract. It then:

- Verifies registration, tenant, organization, exact facility set, publisher, integration, connector version and artifact scope.
- Checks the manifest and current publisher certification.
- Derives required capability IDs from the institution's authorization grants and confirms each grant is a non-empty subset of declared scopes, resource types and auth methods.
- Checks current institutional authorization for the exact registration scope.
- Verifies the runner's signed statement against the P45 repository and durably consumes its nonce.
- Evaluates the execution evidence through P43, requiring synthetic-only data, bounded resources, no inbound listeners or secret exposure, declared and authorized operations, exact receipt/authorization/registration binding, valid import-event order and replay-safety claims.
- Emits `TRUSTED_CONFORMANCE_PASSED` and an immutable binding only when all checks succeed. Otherwise it emits `BLOCKED` with no binding.

The returned binding identifies the exact registration, authorization, facilities, artifact, execution, receipt, runner, trusted key, audience, evidence digest, attestation interval and verification time. It marks durable nonce consumption and the transactional verification mode explicitly.

## Failure and retry semantics

- Missing/unavailable trust records, revoked or out-of-validity keys, signature mismatch, wrong runner/audience, expired or overlong attestations, altered evidence, nonce replay and trust-store/nonce-store outage fail closed.
- The signed attestation nonce is consumed after successful cryptographic and identity verification, before behavioral conformance is evaluated. If the report then fails P43, that attestation cannot be retried; a new sandbox execution and fresh nonce are required.
- The P45 key registry and nonce ledger are append-only. P76 reuses the P45 schema; no additional persistence migration is required. The final trusted binding is a service result, not a new durable tenant record. P78 will compose the evidence package and release-readiness result.

## Validation

Synthetic unit tests cover successful operational validation, bad signatures, non-synthetic evidence, capability escalation, malformed scope and missing transactional trust service. P45 PostgreSQL integration coverage now also verifies signed attestations through the live repository adapter, races two uses of the same attestation, and confirms revocation is observed before nonce consumption. The P45 PostgreSQL test is included in `npm run test:postgres` so CI exercises the durable key registry and nonce store instead of leaving that integration test out of the acceptance gate.

## Trust and safety limitations

An Ed25519 signature proves that the trusted key signed the supplied statement; it does not prove that the runner actually enforced isolation, that its host was uncompromised, or that the evidence is truthful. Trusted key provenance, key custody/distribution, runner deployment, isolation enforcement, clock synchronization, operational monitoring, incident response and institutional approvals remain external prerequisites.

No connector artifact is downloaded or executed. No credentials are retrieved, no source endpoint is contacted, and no source records or patient data are ingested. No live EHR/HIS connection, clinical endpoint, chart write or autonomous clinical decision is enabled. All tests use synthetic identities, keys, manifests, receipts and evidence.
