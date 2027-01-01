# Current engineering status

**Updated:** 2027-01-01  
**Purpose:** Current-state index complementing the historical [engineering log](../ENGINEERING_LOG.md). Historical milestone statements are not current implementation assertions.

## Product scope and boundaries

Helixis supports the development of a verification-first clinical intelligence and healthcare integration platform. The first intended workflow remains General Medicine encounter preparation and medication evidence reconciliation. All product demonstrations and development data remain synthetic. A successful build or authentication session is not clinical validation or authorization to access institutional patient data.

## Current baseline

- P94.6 SAML security work is merged; [P94.7 PR #139](https://github.com/yourgeekbro/Helixis-AI/pull/139) remains draft pending review of request-buffer lifetime and terminal transport release. Its exact-head CI and candidate-review workflow passed; this is not independent human security review.
- [PR #140](https://github.com/yourgeekbro/Helixis-AI/pull/140) merged at `090e073eb60b40f100ef8184ea6e7bb988716840`, restoring discovery and execution of all 17 PostgreSQL repository integration suites. Exact PR head `d128de968c729dd5838599877d5d241cfdce3463` passed [CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53158857938) and [candidate review](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53158857905). PostgreSQL reported 21 passed repository tests plus one passed migration test, no skips or TODOs.
- This application-layout change separates the fixture-backed demonstration from the root portal and institutional pages. The routed demo is under `/demo/workspace`; legacy demo paths redirect there. The existing `/demo` clinical prototype remains available. Exact-head CI for this change must be verified before merge.

## Capability register

| Area | Repository implementation | Remaining work |
|---|---|---|
| Identity | OIDC runtime, sessions, organization/facility authorization, administrative APIs and consoles | Account/organization discovery, onboarding, invitation acceptance and approved environment configuration |
| SAML | Private Java protocol adapter, PostgreSQL replay/state, mTLS and handoff tests | P94.7 transport review; institutional key decisions and independent approval |
| Clinical domain | Typed evidence, medication reconciliation, deterministic claim proof, narrative reconciliation, review services and persistence | Authoritative subject access; synthetic server-backed workflow; encounter composition and clinical validation |
| Integration | Registry, certification, institutional authorization, preflight, attestations, receipts, readiness evaluator | Synthetic adapter, execution and synchronization runtime, identity mapping and operational UI |
| Governance | Versioned registers, approval lifecycle, audit chains and platform governance | Approved key custody, operational archive/checkpoints, telemetry, response procedures |
| Database | 37 ordered migrations, checksum ledger, verification and restricted roles | Approved staging/production provisioning and DBM-007 operational recovery rehearsal |
| UI | Public portal and administration pages, isolated synthetic workspaces | Complete organization dashboard and permissions-based navigation; server-backed clinical/integration product UI |

## Active work sequence

1. Resolve the P94.7 transport-lifetime question without activating SAML.
2. Maintain complete PostgreSQL CI; keep the current-state index and engineering log accurate.
3. Separate synthetic demonstration routing and public/authenticated layouts.
4. Connect the authenticated dashboard to authoritative organization and facility discovery, permissions and onboarding.
5. Deliver server-backed synthetic clinical evidence, reconciliation, claim proofs and durable review.
6. Develop one controlled synthetic integration data path, then expand encounter composition and evaluation.
7. Complete approved institutional operational and clinical readiness gates before any live pilot.

## External release gates

- [P94.2 key custody G0–G6](saml-institutional-key-custody-decision-record.md): BLOCKED.
- [Independent SAML review](p89-saml-independent-review-checklist.md): not completed.
- [Institutional readiness register](institutional-readiness-register.md): BLOCKED.
- [DBM-007 recovery rehearsal](database-migration-recovery-runbook.md): not performed.
- Integration readiness never grants production activation ([P78](release-readiness-evaluator.md)).
- Vercel deployment account/build-rate limit was observed at the audit baseline; successful CI does not establish successful deployment.

Maintain vendor-neutral contracts, no production credentials in Git, and no live healthcare data exposure. Do not infer an institution, cloud, key backend, retention period or clinical approval.
