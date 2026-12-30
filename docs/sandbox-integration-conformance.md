# P43 — Sandbox conformance and integration validation

**Status:** Offline conformance-evidence evaluator and synthetic fixtures  
**Execution boundary:** This milestone does not execute connector artifacts or connect to any external system.

## Purpose

P43 adds a deterministic evaluator for evidence produced by a future, separately operated connector sandbox. It compares observed behavior with P40 capability declarations, P40 publisher certification, P41 institution authorization, and P42 source receipt/import-event contracts.

The evaluator is deliberately an offline consumer of an evidence bundle. It does not download, import, execute, inspect, or dynamically load connector code. It cannot prove that a runner's statements are truthful or that an isolation boundary actually existed; the runner's identity, attestations, artifact provenance and evidence signatures must be established by a future trusted infrastructure layer.

## Conformance checks

- Manifest validity and exact connector artifact/version identity.
- Current publisher certification and institutional authorization for the declared capability set and exact tenant, organization and facility scope.
- Observed operation protocol, interaction, direction, resource types, scopes and authentication method against declared capabilities and institutional grants.
- Every certified capability exercised in the evidence bundle; undeclared capabilities and privilege escalation rejected.
- Synthetic-only data classification, ephemeral no-production-network isolation profile, no inbound listeners, no exposed secret material.
- Bounded execution duration and memory; outbound hosts constrained to a policy allowlist.
- Source receipt validity and binding to tenant, authorization, publisher, integration, connector version and artifact digest.
- Import event ordering, predecessor linkage and tenant/import/receipt scope.
- Explicit evidence that identical retries return the original result and conflicting retries are rejected.

## Evidence contract and limitations

The evidence bundle is a report format, not an execution API. A future sandbox runner must produce it after operating in an independently enforced environment. A production runner will need signed attestations, immutable artifact acquisition, isolated ephemeral compute, deny-by-default network policy, secret brokering, resource enforcement, test-case orchestration, evidence retention and tamper-evident audit.

The current policy input supplies local resource ceilings and an outbound-host allowlist. The evaluator checks the supplied report against those values; it does not enforce CPU, memory, network or wall-clock limits itself. It does not verify a source receipt's payload hash or event fingerprint bytes. Those require trusted ingress hashing and cryptographic verification.

## Safety and non-goals

- Synthetic fixtures only; no patient data or real source-system payloads.
- No FHIR/HL7/REST adapter, live endpoint, hospital connection, connector artifact execution, browser execution, worker, queue, container runtime, credential retrieval or secret access.
- No production certification issuance, institutional authorization mutation or live revocation feed.
- No clinical evidence validation or clinical trust decision. Passing P43 conformance would not imply clinical validity, completeness, patient identity resolution or permission to write to a source system.
- No live EHR/HIS integration, chart writes or autonomous clinical decisions.

## Acceptance

P43 code acceptance requires all deterministic conformance tests and the repository CI suite to pass. A separate future infrastructure milestone must establish and independently verify the sandbox runner, isolation, attestation signing, evidence custody and operational controls before any untrusted connector code is executed.
