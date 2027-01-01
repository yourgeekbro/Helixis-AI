# Current engineering status

**Updated:** 2027-01-02  
**Purpose:** Current-state index complementing the historical [engineering log](../ENGINEERING_LOG.md). Historical milestone statements are not current implementation assertions.

## Product scope and boundaries

Helixis supports the development of a verification-first clinical intelligence and healthcare integration platform. The first intended workflow remains General Medicine encounter preparation and medication evidence reconciliation. All product demonstrations and development data remain synthetic. A successful build or authentication session is not clinical validation or authorization to access institutional patient data.

## P95 beta baseline

The [main CI run after #155](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53191139294) passed 456 general tests with 20 skipped, 23 PostgreSQL tests and the ordered migration check. The signed OIDC adapter now checks ID tokens against issuer keys for both entry points. The sandbox console and its staging role shipped in #150–151. The Chrome console fixture in #152 uses simulated session and storage modules.

The [temporary clinician run](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53191854743) combined real application sessions, database roles and Chrome with fabricated identities. P95 retains that journey as a [repeatable check](clinical-journey.md). It exercises a single medication case, including independent hospital approval, invitation, explicit case grant, source disagreement, reviewer permission, synthetic MFA and revocation. These results do not demonstrate a deployed service, clinical efficiency, clinician adjudication, live SSO or patient-data readiness.

## P97 synthetic catalogue candidate

The versioned 30-case catalogue and snapshot contract are merged in PRs #160 and #161. P97.3 introduces an isolated, explicit operator provisioning/assignment/revocation path, tenant-RLS publication and proof links, and authorized read-only multi-claim display. See [catalogue provisioning](synthetic-catalogue-provisioning.md). P99 subsequently enables V2 clinician review. Approved isolated provisioning and separate clinical and security gates remain required.

## P98 scoped reconciliation candidate

P98 introduces source-, scope-, period- and medication-specific coverage assessment, independent freshness and temporal checks, and an inspectable evidence/proof view. Fixed V1/V2 publications remain unchanged. [Post-merge CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53205046347) passed. See [scoped reconciliation](scoped-medication-reconciliation.md). Clinical validation and reviewed release remain separate gates.

## P99 synthetic review candidate

Per-claim multi-reviewer V2 assessment revisions, explicit correction/escalation flags, immutable audit and encounter readback are introduced without altering published evidence. See [synthetic catalogue review](synthetic-catalogue-review.md). [PR #164](https://github.com/yourgeekbro/Helixis-AI/pull/164) merged and [post-merge CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53207240800) passed. Operator approval and independent clinical/security evaluation remain required.

## P100 closed synthetic beta onboarding candidate

Invitation-only portal wording, explicit institution selection, provider-owned recovery guidance, owner-scoped idempotent organization requests, private invitation packet handling, and atomic authenticated mutation quotas. See [closed-beta authentication and onboarding](closed-beta-auth-onboarding.md). [PR #165](https://github.com/yourgeekbro/Helixis-AI/pull/165) merged after [exact-head CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53207762461) passed; [main CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53208126091) passed. Actual external invitation delivery, ingress/IdP controls, persistent hosting and clinical release remain independently governed.

## P101 temporary synthetic staging acceptance verified

The permanent CI staging journey now covers all 30 synthetic cases, 35 claim outcomes, seven scenario families, responsive sample checks, worklist/search, encounter readback and an isolated logical backup/restore. The aggregate result is commit-bound; it excludes raw data, credentials, screenshots and backups. See [closed-beta release checklist](closed-beta-release-checklist.md) for the human usability protocol, deployment sequence and exact external no-go gates. [PR #166](https://github.com/yourgeekbro/Helixis-AI/pull/166) merged; [post-merge CI and aggregate evidence](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53208652077) passed on `9ea1e0266ecec9e5ac982189b907567b97fa03e6`. Automated P101 engineering acceptance is complete; external beta remains NO-GO pending persistent staging, human usability and independent approvals. No persistent staging or external beta release is authorized by this change.

## Historical milestones

- P94.7 [PR #139](https://github.com/yourgeekbro/Helixis-AI/pull/139) merged at `d01e376aa72aa727f46db96cf674c68cea034d48`; exact-head [CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53163215618) and [candidate review](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53163215435) passed. Independent human security review and institutional key decisions remain outstanding.
- [PR #140](https://github.com/yourgeekbro/Helixis-AI/pull/140) merged at `090e073eb60b40f100ef8184ea6e7bb988716840`, restoring discovery and execution of all 17 PostgreSQL repository integration suites. Exact PR head `d128de968c729dd5838599877d5d241cfdce3463` passed [CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53158857938) and [candidate review](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53158857905). PostgreSQL reported 21 passed repository tests plus one passed migration test, no skips or TODOs.
- [PR #141](https://github.com/yourgeekbro/Helixis-AI/pull/141) merged at `71e00e4b427fc8ed5e2d844517f3fb3a591c6cbc`: isolates the fixture-backed demonstration under `/demo/workspace`, preserving legacy redirects and the standalone `/demo`. Exact head `38299520b902745e25b7afb3b581cb4e4d4c13a8` passed [CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53159226481) and [candidate review](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53159226523). Browser rendering in that historical demo-only slice remains unverified.
- [PR #142](https://github.com/yourgeekbro/Helixis-AI/pull/142) merged at `56bbbdc4c86c7a4c5cd1211584d2078aa63f9497`; [main CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53159880405) passed. This dashboard selection slice removes the legacy global OIDC requirement from shared organization API/session logout paths. An authenticated person can select a known tenant identifier, resolve their active membership through existing RLS-scoped repositories, and view only assigned active facilities and eligible navigation. 
- [PR #143](https://github.com/yourgeekbro/Helixis-AI/pull/143) merged at `677e0480e3b085e9075d4bc17108664cb8fa8e25`; [CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53163873654), [candidate review](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53163873699) and [post-merge CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53164130948) passed. The active organization directory is implemented; approved runtime EXECUTE grant remains necessary.
- Onboarding [PR #144](https://github.com/yourgeekbro/Helixis-AI/pull/144) merged at `a84644fb33facb629a0a76922c60ebab47b1a921`; [CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53164747443), [candidate review](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53164747480) and [main CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53165058471) passed. Actual environment configuration, independent review, provider/ingress limits and email delivery remain outstanding; P100 adds authenticated mutation limits.
- [PR #145](https://github.com/yourgeekbro/Helixis-AI/pull/145) merged at `044ab7be152a12b704121c64e7da82c1430d284d`; [post-merge CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53166130082) passed.
- The synthetic clinical scope slice introduces tenant-RLS subject/grant tables and server-rendered fixture reconciliation gated by a live session, active membership, facility, explicit case grant and evidence permission. Exact-head CI, approved synthetic provisioning and role grants are required; no live records or durable review endpoints are exposed.

- This candidate adds explicit synthetic-only publication through existing evidence and claim-proof repositories; the web role reads only the immutable publication, with no raw clinical table privileges. Staging provisioning, exact-head CI and independent release gates remain required.

- [PR #146](https://github.com/yourgeekbro/Helixis-AI/pull/146) merged at `cea703b24a29dd753bdb8a68a81c161ef82fbb70`; [post-merge CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53167004897) passed. This candidate adds a synthetic-only review ledger with recent MFA, one immutable assessment per reviewer/publication and separately authorized history. No live clinical decisions or production MFA provider activation.

- [PR #147](https://github.com/yourgeekbro/Helixis-AI/pull/147) merged at `c0d96b7f7be5595e8e2ed6dbdffc5599066c4e12`; [post-merge CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53167865731) passed. This candidate introduces an offline, fixed synthetic source import with explicit sandbox scope, existing receipt/event persistence and an immutable clinical provenance link. No external runner or live connector is enabled.

## Synthetic encounter preparation

PR #148 passed [post-merge CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53168920453). The clinical case now links to a read-only medication brief under /clinical/[tenantId]/encounter. The selected publication requires context, evidence and encounter preparation permissions with the live session and grant. Audit history retains its own access check. Missing encounter domains remain explicitly unavailable. No chart write-back or production activation.

## Facility sandbox console

Use the dashboard facility link with integration.registry.read. The [console setup](sandbox-console.md) describes the dedicated role and synthetic-only lifecycle controls. [PR #149 post-merge CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53180461486) passed.

## Capability register

| Area | Repository implementation | Remaining work |
|---|---|---|
| Identity | OIDC runtime, sessions, organization/facility authorization, administrative APIs and consoles | Real IdP and MFA enrollment, invitation delivery, recovery and operational controls |
| SAML | Private Java protocol adapter, PostgreSQL replay/state, mTLS and handoff tests | Institutional key decisions and independent approval |
| Clinical domain | Typed evidence, medication reconciliation, deterministic claim proof, narrative reconciliation, review services and persistence | Real subject mapping, independently adjudicated clinical evaluation and further longitudinal review |
| Integration | Registry, certification, institutional authorization, preflight, attestations, receipts, readiness evaluator | Operator tooling, external connector execution, synchronization runtime and identity mapping |
| Governance | Versioned registers, approval lifecycle, audit chains and platform governance | Approved key custody, operational archive/checkpoints, telemetry, response procedures |
| Database | 45 ordered migrations, checksum ledger, verification and restricted roles | Approved staging/production provisioning and DBM-007 operational recovery rehearsal |
| UI | Public portal and administration pages, isolated synthetic workspaces | Human usability testing and accessibility evaluation; automated staging checks cover the synthetic catalogue |

## Active work sequence

1. P95 keeps permanent regression coverage and separates validation evidence from launch decisions.
2. P96 connects the authenticated dashboard, assigned-case search, review progress, evidence inspection and encounter brief. The public demo remains isolated. The worklist covers the first 100 granted cases.
3. Expand synthetic case diversity and controlled grant provisioning. Verify coverage by source, scope and time before expanding medication groups.
4. Extend encounter preparation, clinical review and adjudicated evaluation. Retain uncertainty and immutable evidence.
5. Complete beta operations and a persistent synthetic deployment before inviting external users. Maintain the following gates before a live pilot.

## External release gates

- [P94.2 key custody G0–G6](saml-institutional-key-custody-decision-record.md): BLOCKED.
- [Independent SAML review](p89-saml-independent-review-checklist.md): not completed.
- [Institutional readiness register](institutional-readiness-register.md): BLOCKED.
- [DBM-007 recovery rehearsal](database-migration-recovery-runbook.md): not performed.
- Integration readiness never grants production activation ([P78](release-readiness-evaluator.md)).
- Vercel deployment account/build-rate limit was observed at the audit baseline; successful CI does not establish successful deployment.

Maintain vendor-neutral contracts, no production credentials in Git, and no live healthcare data exposure. Do not infer an institution, cloud, key backend, retention period or clinical approval.
