# Helixis AI — Engineering Log

> **Purpose:** Durable, reviewable project journal for engineers. Record implementation work, decisions, validation evidence, known limitations, and the next planned steps here. Update this file in the same pull request as each meaningful engineering change.

- **Project:** Helixis AI
- **Product statement:** An intelligence layer to help clinicians eliminate consultant blindness.
- **Repository:** https://github.com/yourgeekbro/Helixis-AI
- **Log started:** 2026-12-29
- **Current phase:** P96 authenticated clinical workspace. SAML remains disabled.
- **Current baseline:** See [engineering status](docs/current-engineering-status.md) for shipped capabilities and outstanding gates.

---

## 1. Product intent and working principles

Helixis is intended to help clinicians assemble a reliable, inspectable picture of a patient's clinical history before an encounter. The initial product direction is organized around:

1. **Clinical State Reconciliation (CSR):** construct a time-aware and coverage-aware view from source assertions, without silently discarding disagreements.
2. **Evidence-Bound Clinical Outputs (EBCO):** make each generated clinical statement traceable to evidence, with deterministic checks before presentation.
3. **Clinician control:** unresolved conflicts and uncertainty remain visible; the system must not silently make clinical decisions.
4. **Provenance and temporal integrity:** preserve source, author/context where available, effective time, recorded time, and extraction/ingestion time as distinct concepts.
5. **Missingness is not a negative finding:** an unavailable or incomplete source must never be represented as proof that a condition, medication, or event does not exist.

The first proposed workflow is consultant encounter preparation for complex General Medicine OPD patients. The first technical vertical slice should focus on medication lifecycle reconciliation and evidence proof contracts.

## 2. Work completed

### 2026-12-29 — Initial clinical intelligence workspace

**Repository change**
- Created draft PR [#1 — Build initial Helixis clinical intelligence workspace](https://github.com/yourgeekbro/Helixis-AI/pull/1).
- PR #1 is now **merged** into `main`.
- Merge commit: `a4f0a8ca873a145216edbcbeb475c18cceb31b24`.
- Feature branch: `feat/clinical-intelligence-workspace`.

**Application foundation included in the merged PR**
- Next.js application foundation with React and TypeScript.
- Responsive clinical workspace layout and navigation.
- General Medicine workspace overview.
- Patient directory preview with text search and clinical-state filtering.
- Patient context drawer.
- Reconciliation queue with sample discrepancy examples.
- Recent activity and evidence-integrity presentation.
- Lucide icon usage and responsive styling.
- README describing the product direction and demonstration boundary.

**Clinical state labels represented in the UI**
- `SUPPORTED`
- `CONFLICTED`
- `PARTIAL`
- `STALE`

These are currently presentation-level labels in a synthetic demo, not outputs of a validated reconciliation engine.

**Synthetic data currently represented**
- Sample patient identities and IDs (e.g. Ahmed Khan / HX-20481, Sara Farooq / HX-19832).
- Sample medication and temporal discrepancy queue items.
- Sample source-coverage and evidence-integrity percentages.
- Sample encounter/activity timestamps.

All such records and metrics are fabricated demonstration content. They must not be mistaken for real patient data, clinical findings, or measured product performance.

**Documentation**
- Updated `README.md` with CSR/EBCO direction, first workflow, synthetic-data scope, and safety boundaries.
- This file, `ENGINEERING_LOG.md`, is the ongoing engineering journal.

## 3. Current implementation status

| Area | Current state | Notes |
|---|---|---|
| Application shell | Implemented | Next.js / React / TypeScript baseline |
| Workspace overview | Demo UI implemented | Uses hard-coded synthetic data |
| Patient list | Demo UI implemented | Search and state filter over local sample array |
| Patient context | Demo UI implemented | Not connected to an EHR/HIS |
| Reconciliation queue | Demo UI implemented | Sample cases; not computed from source records |
| Evidence integrity | Demo UI implemented | Display-only sample percentages |
| Clinical state model | Not implemented as domain engine | Current labels are UI-level values |
| Medication reconciliation | Not implemented | First planned clinical domain |
| Evidence/proof contracts | Not implemented | First planned validation layer |
| Persistence/database | Not implemented / not verified | No production data store established in this initial slice |
| Authentication / authorization | Not implemented / not verified | Do not expose real patient data |
| HIS/EHR integration | Not implemented | No institutional connection established |
| Audit-grade event history | Not implemented | Activity feed is synthetic |
| Automated tests | Not added / not verified | Must be established before clinical logic grows |
| CI / deployment | Not verified | Confirm repository workflows and deployment target |
| Build/typecheck | Not run in the previous implementation session | Run and record actual command output before treating baseline as green |

## 4. Architecture and safety constraints

These are engineering requirements for subsequent work, not claims that the current demo already satisfies them.

### Data and domain model
- Model source assertions as immutable or append-only evidence records where feasible.
- Keep normalized interpretations separate from raw source assertions.
- Represent medication order, dispense, administration, and patient-reported use as distinct event/assertion types; do not collapse them into one generic active/inactive flag.
- Represent clinical time (effective/valid time) separately from system time (recorded/ingested time).
- Track source identity, source document/record reference, extraction method/version, and provenance.
- Represent coverage explicitly: sources queried, sources available, periods covered, retrieval status, and known gaps.
- Make conflict a first-class state. Never resolve contradictions by arbitrary source precedence without an explicit, versioned policy and visible rationale.
- Preserve units, values, reference ranges, and specimen/context for laboratory observations.

### Evidence-bound outputs
- Every clinical claim shown to a clinician should have claim-level links to supporting evidence and/or an explicit statement that evidence is insufficient or conflicting.
- Validate required proof fields deterministically before a claim can be marked supported.
- Keep generated summaries distinct from source facts and clearly identify generated content.
- Do not invent clinical facts to fill missing fields.
- Capture model, prompt/template, ruleset, and source snapshot versions for reproducibility when generative components are introduced.

### Privacy, security, and clinical safety
- No real patient data in local fixtures, screenshots, test snapshots, issue descriptions, or public logs.
- Use synthetic or properly de-identified fixtures for development.
- Any future clinical data access must be institutionally authorized, least-privilege, server-side scoped, encrypted appropriately, and auditable.
- Default to read-only integration; no chart write-back or autonomous order/diagnosis changes in the initial product scope.
- Require qualified clinician review for clinical interpretation and reconciliation decisions.
- Establish threat modeling, access controls, retention/deletion policy, and jurisdiction-specific privacy/regulatory review before handling real patient data.
- Do not describe the product as clinically validated or decision-safe until the relevant validation evidence exists.

## 5. Immediate next steps — engineering backlog

The order below is the proposed sequence. Update status and add PR/commit links as work is completed.

### P0 — Establish a reproducible baseline
- [x] Inspect the merged repository tree and confirm the actual app entry points and scripts.
- [ ] Install dependencies using the repository's package manager and lockfile policy.
- [ ] Run production build and TypeScript checks; fix baseline failures.
- [ ] Review lint command compatibility with the installed Next.js version; replace deprecated scripts if needed.
- [x] Add a minimal CI workflow for install, lint, typecheck, and build.
- [ ] Record exact commands, runtime versions, results, and any known warnings here (CI run still in progress at time of this update).

**Acceptance:** a clean checkout can install and pass the documented automated checks.

### P1 — Define the clinical domain model (no live patient data)
- [x] Write a short domain specification for source records, assertions, provenance, temporal validity, and coverage.
- [x] Define typed medication lifecycle events: order, dispense, administration, patient report, and reconciliation decision.
- [x] Define conflict, partial coverage, stale evidence, and supported-state semantics.
- [x] Add synthetic fixtures that include contradictory medication assertions and partial coverage.
- [x] Add runtime validation and unit tests for the model; execution result is pending CI.

**Acceptance:** engineers can represent contradictory medication histories without losing source-level facts or temporal context.

### P2 — Implement medication reconciliation vertical slice
- [ ] Build a deterministic reconciliation service over synthetic evidence fixtures.
- [ ] Preserve each input assertion and its provenance.
- [ ] Derive a proposed reconciled view with explicit conflict and uncertainty states.
- [ ] Add a clinician review/resolution record with actor, timestamp, rationale, and referenced evidence.
- [ ] Test duplicate, contradictory, stale, partial, and out-of-order events.

**Acceptance:** the service produces reproducible results and never silently overwrites conflicting source assertions.

### P3 — Implement evidence proof contracts
- [ ] Define a typed claim structure and evidence-reference structure.
- [ ] Define deterministic proof rules for when a medication claim may be labeled supported, conflicted, partial, or stale.
- [ ] Reject claims with missing required provenance, invalid temporal context, or insufficient evidence.
- [ ] Add positive and negative tests for each proof rule.
- [ ] Render claim-level evidence and proof failures in the UI.

**Acceptance:** every displayed state can be traced to evidence and a versioned deterministic rule.

### P4 — Connect the UI to domain services
- [ ] Replace hard-coded patient and queue arrays with typed service responses.
- [ ] Add loading, empty, error, and partial-data states.
- [ ] Make patient detail and reconciliation views display source provenance and time context.
- [ ] Keep all data synthetic until authorization, security, and institutional integration work is approved.

### P5 — Prepare for controlled institutional integration
- [ ] Document target integration standards and institutional workflow assumptions.
- [ ] Design tenant and role boundaries before adding any real clinical records.
- [ ] Define read-only access, audit events, retention, incident response, and operational monitoring.
- [ ] Conduct privacy/security threat modeling and clinical safety review.
- [ ] Do not connect production systems until approvals and safeguards are in place.

## 6. Engineering log maintenance protocol

For every meaningful change, append a dated entry with:
- **Goal:** what problem or milestone the change addresses.
- **Changes:** files/modules changed and behavior added or removed.
- **Domain decisions:** clinical semantics, assumptions, and alternatives considered.
- **Safety/privacy impact:** data touched, permissions, failure modes, and mitigations.
- **Validation:** commands run and their actual results; never mark unrun checks as passing.
- **References:** PR, commit, issue, design doc, or test report links.
- **Known limitations:** what remains incomplete or intentionally deferred.
- **Next steps:** actionable follow-up tasks.

Keep this log factual. Distinguish implemented behavior from plans, and synthetic demonstration behavior from validated clinical functionality. Update the relevant status in Section 5 as work progresses.

### 2026-12-29 — P0 baseline inspection and CI foundation

**Repository inspection**
- Confirmed the default branch is `main` and the application is a Next.js 15 / React 19 / TypeScript app using the App Router.
- Confirmed the existing application entry points: `app/page.tsx`, `app/layout.tsx`, `app/globals.css`, `next.config.ts`, and `tsconfig.json`.
- Confirmed the existing package scripts include `dev`, `build`, `start`, and `lint`; the lint command is currently `next lint`.
- Confirmed no dependency lockfile, committed `.gitignore`, ESLint configuration, or GitHub Actions workflow was present in the inspected main-branch tree.
- No local dependency installation, typecheck, lint, or production build has been executed in this session. The execution environment could not resolve github.com for a local clone, so no local build result is claimed.

**Changes prepared on `chore/ci-baseline`**
- Add a `typecheck` package script using `tsc --noEmit`.
- Add ESLint and the matching Next.js ESLint configuration package as development dependencies.
- Add a non-interactive ESLint configuration extending Next.js core-web-vitals and TypeScript rules.
- Add GitHub Actions CI for dependency installation, lint, typecheck, and production build on pull requests and pushes to `main`.
- Add standard Next.js / Node / environment exclusions in `.gitignore`.
- Add the standard App Router TypeScript environment declaration file.

**Validation and outstanding caveats**
- GitHub Actions run #3 passed on 2026-12-29: dependency installation, lint, TypeScript check, and production build all succeeded. [Run #3](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52478154502).
- A lockfile is still outstanding. The initial repository did not contain one, and this environment could not reach GitHub/npm to generate and verify a lockfile locally. CI currently uses `npm install`; move to `npm ci` after a reviewed `package-lock.json` is generated and committed.
- The existing `next lint` script is retained for the current Next.js 15 line. Revisit the command if upgrading to Next.js 16, where the built-in lint command is no longer available.

**Next**
1. Generate and commit a package lockfile from a network-enabled development environment, then switch CI to `npm ci`.
2. Continue P1 domain-model work and run its new unit tests in CI.
3. Update this log with the exact results of each subsequent CI run.

**Pull request**
- Opened PR [#2 — Establish CI and TypeScript quality gates](https://github.com/yourgeekbro/Helixis-AI/pull/2).
- Branch head at PR creation: `2975400f371ec821e0b60b4470438518d2dfe11c`.
- PR is open and not merged. CI outcome has not yet been verified.


### 2026-12-29 — PR #14 complete CI verification

**Goal**
- Verify the corrected OIDC redirect-validation test and the full required CI matrix before further authentication work.

**Pull request state**
- GitHub reports PR [#14 — Correct OIDC insecure redirect expectation](https://github.com/yourgeekbro/Helixis-AI/pull/14) as merged.
- Merge commit: `fecf4d39c563c5d3a3810d37921541b2399d0e49`. This merge is repository state reported by GitHub; do not attribute the merge action to this work.

**Validation**
- CI run [#45](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52502105270), head commit `e768b1a277f95074ca596064d7ec9dfab5a67e8b`, completed with conclusion `success`.
- `Lint, typecheck, and build`: success. All listed steps passed, including lint, typecheck, unit tests, and production build.
- `PostgreSQL repository integration`: success. PostgreSQL container initialization, dedicated integration-test step, and container teardown all passed.
- Both jobs were completed successfully; the dedicated PostgreSQL integration job was not skipped.

**Safety and scope**
- The change corrected a test expectation only. Production OIDC validation behavior was not changed; HTTPS-only callback enforcement remains in place.
- This CI result validates the repository's automated checks, not a deployed identity provider, production authentication, or clinical-system integration.

**Next**
1. Keep provider-specific OIDC implementation gated on institutional decisions: selected IdP/issuer and client model, authoritative tenant-membership source, MFA/assurance requirements, and session policy.
2. Until those decisions are supplied, continue only with provider-neutral contracts, test harnesses, and threat-model refinements; do not invent production authentication behavior.


### 2026-12-29 — P14 validation and P15 read-only proof retrieval

**P14 validation**
- GitHub Actions run [#65](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52521518349), head `172023051518fe9c918fe8d428170df49a463a6d`, completed successfully.
- Quality job passed lint, typecheck, unit tests, and production build.
- PostgreSQL repository integration job passed.
- GitHub reports validation PR [#22](https://github.com/yourgeekbro/Helixis-AI/pull/22) merged to `main` at `53fdce949d124d0184f4390ee0e23d4f25404b5d`. This is recorded as repository state, not as authorization to merge other open PRs.

**P15 goal**
- Retrieve previously persisted medication claim-proof snapshots for inspection without recalculating historical proof.

**Changes**
- Added `PostgresClaimProofReadRepository` with tenant/subject-scoped `get` and `list` methods.
- Each read sets tenant context transaction-locally, constrains by tenant and opaque subject, and returns stored claim/proof snapshots plus relational assertion references.
- List results are newest-first with a bounded limit and exclusive timestamp cursor.
- Reader validates snapshot ID/status and assertion-link consistency, failing closed on mismatches.
- Added unit tests, extended PostgreSQL integration coverage to exercise get/list using the restricted runtime role, and documented the contract in `docs/claim-proof-read-repository.md`.

**Safety and limitations**
- Reader never invokes the proof evaluator or recalculates historical proof/freshness.
- Missing proof returns `null` (or an empty list); it is not evidence of clinical absence.
- Driver-neutral repository only. No HTTP endpoint, UI, auth middleware, runtime DB pool, migration runner, or deployment wiring.
- Synthetic fixtures only; no live patient data, EHR/HIS connector, chart write, or autonomous clinical decision.

**Validation**
- P15 CI validation completed successfully in GitHub Actions run [#66](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52523832509), head `f5a73948acc481e407f78356597f8d62c814a84b`. Lint, typecheck, unit tests, production build, and PostgreSQL repository integration all passed. GitHub reports PR [#23](https://github.com/yourgeekbro/Helixis-AI/pull/23) merged to `main` at `5b5a44ed143941b43fd62de9545d4e75cc1c6af8`; this is repository state, not an instruction to merge other PRs.

**Next**
1. Add a server authorization façade only after binding reads to verified identity, active tenant membership, explicit read capability, and subject-level authorization.


### 2026-12-29 — P17 stable claim-proof pagination

**Goal**
- Remove page-boundary ambiguity when multiple immutable proof snapshots share the same evaluation timestamp.

**Changes**
- Added the structured `ClaimProofCursor` with both `evaluatedAt` and `proofId`.
- Changed list filtering to a PostgreSQL row-value comparison on `(evaluated_at, proof_id)`, matching the descending sort order and using both values as an exclusive cursor.
- Kept the list limit bounded to 1–100 and retained tenant/subject scoping and transaction-local RLS context.
- Added tests for both cursor fields, SQL tuple comparison, and malformed timestamp/empty proof ID rejection; updated the repository documentation.

**Safety and limitations**
- Read-only behavior and immutable proof snapshots are unchanged. Synthetic test data only.
- The repository accepts a structured cursor; an HTTP layer must still encode and validate both values in a tamper-resistant token before exposing pagination externally.
- No HTTP route, authentication provider, membership store, subject directory, live clinical data, EHR/HIS integration, or chart write is added.

**Validation**
- CI is pending for this branch. Do not mark P17 complete until lint, typecheck, unit tests, production build, and PostgreSQL integration pass.

**Next**
1. Validate P17 in GitHub Actions and fix concrete failures.
2. Keep P16 subject/membership repositories as institutional integration contracts until authoritative sources and policy are supplied.
3. Design a signed opaque pagination token at the future API boundary, not in the persistence adapter.


### 2026-12-29 — P17/P18 validation and P19 API boundary contracts

**P17/P18 repository state**
- GitHub reports P18 PR [#26](https://github.com/yourgeekbro/Helixis-AI/pull/26) merged to `main` at `ead9901ac2914014c398d4a43880056b665a99be`. This is repository state reported by GitHub; no merge action is attributed to this implementation session.
- P18 CI run [#75](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52550761150), head `85fb064ce22bf3f19de3510fd9a76d7734f4da05`, completed successfully: lint, typecheck, unit tests, production build, and PostgreSQL integration all passed.
- P17 CI run [#72](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52544389599) passed both quality and PostgreSQL integration jobs.
- Vercel deployment checks on PR #26 reported an account/team deployment-rate limit. This is separate from GitHub Actions CI; no successful deployment is claimed.

**P19 goal**
- Define response projection, non-enumerating public error mapping, and metadata-only audit event contracts before adding any HTTP route.

**Changes**
- Added `lib/server/clinical/claim-proof-http-contracts.ts`.
- Added explicit claim-proof response projection. It validates supported status, canonical timestamps, claim/proof metadata agreement, and evidence assertion-link consistency; tenant and opaque subject selectors are not serialized.
- Added stable public error mapping: malformed requests map to 400; all authorization denials collapse to the same 404 response; infrastructure failures map to a generic 500 without exception detail.
- Added a versioned metadata-only audit event contract with request correlation, verified actor, tenant, action, outcome, and bounded reason codes. Subject references, proof/claim IDs, evidence IDs, snapshots, query strings, cursor tokens, signing material, and exception text are excluded.
- Added unit tests and `docs/claim-proof-http-contracts.md`.

**Safety and limitations**
- These are pure contracts only. No HTTP route, error handler, audit sink, delivery guarantee, authentication adapter, authoritative membership/subject source, rate limiter, or deployment wiring is implemented.
- The response DTO contains clinical claim/proof snapshots and must only be constructed after the full authorization chain.
- A future route must integrate a durable, access-controlled audit pipeline and define audit-delivery failure behavior before exposing clinical data.
- Synthetic fixtures only; no live patient data, EHR/HIS integration, chart writes, or autonomous clinical decisions.

**Validation**
- P19 CI validation is pending. Do not mark P19 complete until lint, typecheck, unit tests, production build, and PostgreSQL integration pass.

**Next**
1. Validate P19 in GitHub Actions and fix concrete failures.
2. If validated, design route orchestration and audit-pipeline integration as separate slices; do not expose an endpoint until institutional identity, membership, subject-access, key management, and durable audit dependencies are supplied.


### P19 lint correction — 2026-12-29

**Reported failure**
- The first P19 lint run failed at `lib/server/clinical/claim-proof-http-contracts.ts` because `ClaimProofAuditEventInput` was declared as an empty interface extending `Omit<ClaimProofAuditEvent, ...>`, triggering `@typescript-eslint/no-empty-object-type`.
- The `next lint` deprecation notice is informational for the current Next.js 15 setup; it was not the failing check.

**Correction**
- Replaced the empty interface with the equivalent type alias:
  `export type ClaimProofAuditEventInput = Omit<ClaimProofAuditEvent, "schemaVersion" | "eventType">`.
- No runtime behavior or public contract shape changed.

**Validation**
- Fix committed on `feat/claim-proof-http-contracts` at `718626b65f5f334a0e3ab4e14a304fd76d786966`.
- Awaiting the updated GitHub Actions run; do not mark P19 validated until all required jobs pass.


### 2026-12-29 — P19 full CI verification and P20 durable audit foundation

**P19 final state**
- GitHub Actions run [#79](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52551789590) completed successfully after the lint correction.
- Both required jobs passed: lint, typecheck, unit tests, production build, and PostgreSQL repository integration.
- GitHub reports PR [#27](https://github.com/yourgeekbro/Helixis-AI/pull/27) merged to `main` at `d0727b7bf637a18288e63d2dfec5389eb8977f1c`. This is repository state; no merge action is attributed to this work.
- This entry supersedes the earlier P19 pending-validation notes above.

**P20 goal**
- Persist the P19 metadata-only clinical claim-proof read audit event and establish a fail-closed orchestration boundary before creating any framework route.

**Changes on `feat/durable-clinical-audit-foundation`**
- Added migration `db/migrations/0004_clinical_access_audit.sql`: tenant-scoped audit records, request-level uniqueness, payload constraints, forced RLS, and append-only mutation trigger.
- Added `PostgresClaimProofAuditRepository`: transaction-local tenant context, SHA-256 event fingerprint, idempotent retry for identical request events, and rejection of request-ID reuse with different event content. The adapter accepts only the P19 metadata event shape and exposes append only.
- Added unit and PostgreSQL integration tests for payload validation, idempotency, tenant isolation, and mutation denial using a temporary restricted runtime role and synthetic events.
- Added `ClaimProofRouteOrchestrator`, a framework-neutral GET orchestration prototype. It requires an injected trusted identity resolver, delegates authorization/read to the existing read service, awaits durable audit acknowledgement before returning the DTO, sets `Cache-Control: no-store`, and returns a generic 500 without clinical content if audit persistence fails.
- Added `docs/durable-clinical-audit-foundation.md` documenting semantics, limitations, and route release gates.

**Safety and operational limits**
- No Next.js route is registered or exposed. The orchestrator is not connected to a real authentication adapter, authoritative membership/subject repositories, managed database pool, secrets, migration runner, rate limiter, or protected telemetry.
- The initial route prototype writes tenant audit events only for successful authorized reads. Denials that lack a resolved trusted tenant are not inserted into the tenant clinical audit table. A separate institution-approved security audit channel and post-membership denial audit flow remain required.
- Durable PostgreSQL commit is not an external SIEM/WORM/backup/retention guarantee. Institutional policy and operational ownership are required.
- Synthetic test events only; no live patient data, EHR/HIS integration, chart writes, or autonomous clinical decisions.

**Initial CI failure and correction**
- Run [#81](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52552777225): lint, typecheck, unit tests, and production build passed. PostgreSQL integration failed while applying migration 0004 with SQLSTATE 22P02 (`invalid input syntax for type json`), before the new audit persistence assertions ran.
- A second JSONB object-shape attempt also proved incompatible with the PostgreSQL 16 runtime. The final correction removed the redundant JSONB event blob and stores normalized typed metadata columns; the repository validates the exact allowed top-level and actor keys before persistence.

**Validation**
- Corrected full CI run [#86](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52553662484), head `8ab2c6900d1af3ab416a6c360e7665434ecd6471`, completed successfully.
- Quality job passed dependency installation, lint, typecheck, unit tests, and production build.
- PostgreSQL job passed container initialization, dependency installation, the complete PostgreSQL integration suite (including migration 0004 and the new audit repository), and container teardown.
- P20 code and migration were CI-validated in the PR branch and PR #28 is now merged to `main`; this does not validate a deployed database, identity adapter, institutional policy, or clinical endpoint.

**Next**
1. Complete review of P21 PR #29 and P22 PR #30; do not merge stacked changes until their dependencies are reviewed together.
2. Obtain an institutional decision on the pre-membership security audit provider, event minimization, retention, access, and monitoring.
3. Add structured protected telemetry and an operational audit-outage policy before considering framework route registration.
4. Keep all actual route registration and clinical data access blocked until institutional authorization and infrastructure gates are met.


### 2026-12-29 — P21 post-membership denial audit orchestration

**Changes on `feat/audit-denial-orchestration`**
- Extended `ClaimProofReadService` denial results with a private audit context only after an active tenant membership has been authoritatively matched to the verified issuer, subject, and tenant.
- Capability and subject-access denials now carry only the resolved tenant ID and verified actor issuer/subject for internal audit use.
- `ClaimProofRouteOrchestrator` durably appends a metadata-only `DENIED` event before returning the same generic 404 response. It never records the requested subject reference, proof ID, query string, or clinical content.
- Pre-membership and invalid-identity denials remain without tenant audit context; request-supplied tenant selectors are never treated as trusted tenant scope.
- Added unit tests for capability/subject denial audit, no audit for pre-membership denial, audit persistence failure, and no sensitive selector leakage. Extended PostgreSQL integration coverage to persist and read a synthetic denial event.

**Outstanding institutional boundary**
- A separate pre-membership security audit sink is not implemented: its provider, trust boundary, data minimization, retention, access, and monitoring must be selected by the institution. No tenant-scoped audit write is attempted for missing/invalid membership.
- No route is registered. No live clinical data, EHR/HIS integration, chart writes, or autonomous clinical decisions.

**Validation**
- P21 full GitHub Actions quality and PostgreSQL integration runs are pending.


### 2026-12-29 — P23 pre-membership security-audit contract

**Goal**
- Define a separate, minimized security-audit boundary for rejected clinical-read attempts before trusted tenant membership is established. Do not place these events in the tenant-scoped clinical access audit repository.

**Changes on `feat/pre-membership-security-audit-contract`**
- Added `lib/server/clinical/pre-membership-security-audit.ts` with a versioned, fixed-shape event contract, bounded reason codes, optional independently verified actor identity, and an injected `PreMembershipSecurityAuditSink` acknowledgement interface.
- Added strict validation for canonical server timestamps, request correlation, reason codes, and verified actor fields.
- The event schema has no tenant ID, requested subject reference, proof/claim/evidence ID, query string, cursor, clinical payload, arbitrary metadata, or exception text.
- Added `tests/pre-membership-security-audit.test.cjs` for unauthenticated minimization, verified-actor handling, invalid fields, and forbidden selector absence.
- Added `docs/pre-membership-security-audit.md` describing future integration ordering, delivery expectations, institutional decisions, and release gates.

**Safety and limitations**
- Contract only: no sink implementation, vendor, network call, database migration, route integration, identity provider, membership resolver, telemetry exporter, or retry queue.
- Unauthenticated events omit actor identity. A verified issuer/subject pair may be included only after cryptographic identity verification. Caller-supplied tenant and subject selectors are never audited as trusted context.
- The sink must be institution-selected and separately owned from tenant clinical audit storage. Its retention, access, availability, incident response, and failure policy remain institutional decisions.
- No Next.js route is registered or exposed. No live patient data, EHR/HIS integration, chart writes, or autonomous clinical decisions.

**Validation**
- Full GitHub Actions run [#94](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52560253167) passed lint, typecheck, unit tests, production build, and PostgreSQL integration.
- PR #31 was subsequently merged externally to `main` at `ba13edeeead61fcc0f660655b0de8ec177e7f0ac`; no merge action was taken by the assistant.

**Next**
1. Validate P23 with full CI and fix any concrete failures.
2. After approval of an institutional security-audit provider and its operational policy, implement an adapter and explicitly integrate it into pre-membership rejection paths.
3. Keep route registration blocked until identity, membership, subject access, audit, telemetry, deployment, and institutional authorization gates are met.


### 2026-12-29 — P24 pre-membership audit sink conformance harness

**Changes on `test/pre-membership-audit-sink-conformance`**
- Added reusable `tests/helpers/pre-membership-security-audit-sink-contract.cjs` for institution-specific implementations of `PreMembershipSecurityAuditSink`.
- Defined idempotency identity as the trusted server-generated pair `(eventType, requestId)`: identical retries return `ALREADY_RECORDED`; conflicting content under the same identity must fail closed without overwriting the original event.
- Conformance checks cover first durable append, identical retry, conflicting retry, caller-event immutability, and propagation of sink failures.
- Added a synthetic in-memory fixture to run the suite and documented backend-specific acceptance gates in `docs/pre-membership-security-audit-sink-conformance.md`.

**Safety and limitations**
- The in-memory fixture validates the reusable test harness only; it is not a durable adapter and does not prove cross-process concurrency, persistence across restarts, vendor/network durability, retention, or institutional operations.
- No sink implementation, vendor, database migration, network call, identity provider, telemetry exporter, route integration, or live clinical endpoint.
- No live patient data, EHR/HIS integration, chart writes, or autonomous clinical decisions.

**Validation**
- P24 full GitHub Actions validation pending.

**Next**
1. Run full CI and fix any concrete failures.
2. Require institution-specific adapters to pass this conformance suite plus backend-level concurrency, restart, durability, retention, and access-control tests.
3. Continue to block route registration pending institutional approval and the complete identity, membership, subject-access, audit, telemetry, and deployment gates.


### 2026-12-29 — P24 verification and P25 privacy-minimized operational telemetry

**P24 final validation**
- Full GitHub Actions run [#95](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52561692900) passed both required jobs: lint, typecheck, unit tests, production build, and PostgreSQL repository integration.
- PR [#32](https://github.com/yourgeekbro/Helixis-AI/pull/32) was subsequently merged externally to `main` at `faa3ff5d987da1b59a0a7edbe22a00ed93b96f30`. No merge action was taken by the assistant.

**P25 goal**
- Define a bounded, privacy-minimized operational telemetry contract without conflating diagnostic telemetry with authorization, tenant-scoped clinical audit, or pre-membership security audit.

**Changes on `feat/privacy-minimized-operational-telemetry`**
- Added `lib/server/clinical/operational-telemetry.ts` with fixed operation, outcome, dependency, and failure-code vocabularies; canonical event timestamps; optional duration bounded to integer 0–120,000 ms; strict runtime property allow-list; and frozen event objects.
- The event schema excludes request/trace IDs, tenant and subject selectors, patient/proof/claim/assertion identifiers, actor identity, tokens, cursor/query data, arbitrary labels, clinical payloads, and exception text.
- `UNAVAILABLE` outcomes require one allow-listed dependency and failure code. Other outcomes reject those fields.
- Added a synchronous bounded-queue sink contract. `ACCEPTED` means queue admission only, `DROPPED` records backpressure, and the wrapper isolates adapter exceptions as `FAILED` without exposing exception details.
- Documented explicit separation from durable clinical audit and pre-membership security audit. Telemetry enqueue success is not durable audit acknowledgement; telemetry failure cannot change authorization or clinical response decisions and cannot bypass required durable audit.
- Added unit tests covering vocabulary, exact runtime shape, prohibited identifiers, timestamps, duration bounds, immutable events, unavailable dependencies, and accepted/dropped/failed enqueue outcomes.

**Safety and limitations**
- Contract and local boundary only: no queue implementation, exporter, network call, metrics backend, dashboard, alert, sampling policy, protected telemetry store, or route integration.
- The sink must remain bounded and non-blocking. Deployment owners still need to select queue capacity, exporter security, destination, retention, access controls, backpressure, shutdown, and incident response.
- No HTTP route is registered or exposed. No live patient data, EHR/HIS integration, chart writes, or autonomous clinical decisions.

**Validation**
- P25 validation is pending. Full GitHub Actions quality and PostgreSQL jobs must pass before this milestone is marked complete.

**Next**
1. Run full CI and correct only concrete failures.
2. After validation, define a separate institution-specific telemetry adapter acceptance suite only if an approved backend and operations owner are available.
3. Keep route registration blocked until institutional identity, membership, subject access, durable audit, protected telemetry, deployment, and authorization gates are met.


### P25 CI correction — 2026-12-29

**Initial failure**
- GitHub Actions run [#100](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52563122368): lint and application typecheck passed, but the unit-test TypeScript compilation failed because the repository's configured TypeScript library target does not include `Object.hasOwn` (TS2550).
- The failure was a library-target compatibility issue in the new contract; no test assertion or runtime behavior had failed.

**Correction**
- Replaced the three `Object.hasOwn` calls with `Object.prototype.hasOwnProperty.call`, retaining exact own-property semantics without changing the TypeScript target.
- Fix committed on this branch at `787f64c7cc155f7a09a8368e6c09b9913a00f73c`.

**Validation**
- The corrected head requires a new full GitHub Actions run. P25 remains validation-pending until lint, typecheck, all unit tests, production build, and PostgreSQL integration pass.


### P25 successful CI verification — 2026-12-29

- Corrected full GitHub Actions run [#102](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52563367746), head `3b3a1cdfc4be6d01c12f7aaf8743f2531cd81fc8`, passed both required jobs.
- Quality job passed dependency installation, lint, application typecheck, all unit tests (including the new operational telemetry contract suite), and production build.
- PostgreSQL integration job passed the full existing PostgreSQL repository integration suite.
- The earlier P25 run #100 remains recorded as a failed first attempt; its TS2550 library-target issue was corrected without raising the project TypeScript target.
- PR [#33](https://github.com/yourgeekbro/Helixis-AI/pull/33) remains open and unmerged for maintainer review. No merge action was taken by the assistant.
- Vercel reported the account/team deployment-rate limit separately from GitHub Actions. No successful deployment is claimed by this validation.
- P25 is CI-validated as a contract-only change. It does not validate an operational queue/exporter, institution-approved telemetry service, production route, or clinical endpoint.


### 2026-12-29 — P25 merge confirmation and P26 operational telemetry sink conformance

**P25 final repository state**
- PR [#33](https://github.com/yourgeekbro/Helixis-AI/pull/33) was subsequently merged externally to `main` at `12ecdb2626559791bba5d8f788263796ecf04610`.
- Full CI on the final P25 documentation-updated head passed in run [#103](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52563631856), including lint, typecheck, unit tests, production build, and PostgreSQL integration. This supersedes the earlier P25 note that PR #33 remained open.

**P26 goal**
- Establish a reusable conformance suite for institution-specific `OperationalTelemetrySink` implementations, especially bounded capacity, synchronous admission, deterministic overflow behavior, and caller-event immutability.

**Changes on `test/operational-telemetry-sink-conformance`**
- Added `tests/helpers/operational-telemetry-sink-contract.cjs`, a reusable suite parameterized by adapter factory, immutable event factory, and test capacity.
- The suite requires `ACCEPTED` until capacity is full, then `DROPPED` for new events; verifies that accepted events are not evicted or overwritten; verifies queue bounds across repeated overflow; rejects Promise/thenable-style admission; checks accepted/dropped input event immutability; and verifies that test inspection returns a snapshot rather than mutable internal queue storage.
- Added `tests/fixtures/in-memory-operational-telemetry-sink.cjs`, a synthetic bounded FIFO fixture with validated capacity. It exists only to execute the conformance harness.
- Added `tests/operational-telemetry-sink-contract.test.cjs` and `docs/operational-telemetry-sink-conformance.md`.
- Documented backend-specific acceptance evidence still required for peak-load latency, queue memory bounds, concurrent producers, exporter stalls/restarts/shutdown, transport protection, access controls, retention, and incident response.

**Safety and limitations**
- The conformance harness checks the synchronous interface and deterministic queue semantics; it does not prove low latency under real contention or production non-blocking performance.
- The in-memory queue is test-only. No production queue, exporter, network call, monitoring backend, dashboard, alert, route integration, or clinical endpoint is implemented.
- `ACCEPTED` is local queue admission only, not downstream durable delivery and never a substitute for clinical audit acknowledgement.
- No live patient data, EHR/HIS integration, chart writes, or autonomous clinical decisions.

**Validation**
- P26 full CI validation pending. Do not mark the milestone complete until lint, typecheck, unit tests, production build, and PostgreSQL integration all pass.

**Next**
1. Run full CI and resolve concrete failures.
2. An institution-specific queue/exporter may be implemented only after the backend, operational owner, service objectives, privacy classification, access controls, and retention policy are approved.
3. Continue to block route registration pending institutional identity, membership, subject access, durable audit, protected telemetry, deployment, and authorization gates.


### P26 successful CI verification — 2026-12-29

- Full GitHub Actions run [#107](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52564802041), final P26 implementation/log head `5b4022b4ac8cef2a88adc19ea0445ed989ff7cde`, passed both required jobs.
- Quality job passed dependency installation, lint, application typecheck, all unit tests (including the telemetry sink conformance suite and snapshot isolation test), and production build.
- PostgreSQL integration job passed the full existing PostgreSQL repository integration suite.
- P26 is CI-validated as a reusable contract harness plus synthetic in-memory fixture. It does not validate a real queue adapter, exporter, real contention latency, production telemetry destination, or clinical endpoint.
- PR [#34](https://github.com/yourgeekbro/Helixis-AI/pull/34) remains open and unmerged for maintainer review. No merge action was taken by the assistant.




### 2026-12-29 — P26 merge confirmation and P27 institutional operational-readiness contract

**P26 final repository state**
- PR [#34](https://github.com/yourgeekbro/Helixis-AI/pull/34) was subsequently merged externally to `main` at `dbd5e269d6f585c7486148f76e8a321cd71f4c08`. No merge action was taken by the assistant.

**P27 goal**
- Define measurable, institution-reviewable acceptance criteria for operational telemetry availability, queue saturation/loss, exporter recovery, retention, access control, audit dependencies, monitoring/incident response, and resilience.
- Make the distinction explicit between repository-level evidence, readiness for institutional review, and actual institutional approval.

**Changes on `feat/institutional-operational-readiness`**
- Added `docs/institutional-operational-readiness.md` with an operational profile acceptance matrix, measurable criteria, proposed starting points clearly marked as unapproved, mandatory invariants, required evidence package, readiness states, and review cadence.
- Defined explicit evidence requirements for availability SLI, queue occupancy/high-water/drop metrics, exporter recovery and backlog drain, retention/deletion including backups, least-privilege access, encryption/key management, audit dependency failure behavior, monitoring/on-call response, and resilience.
- Explicitly set current status to BLOCKED because no production queue/exporter, institutional SLOs, retention policy, operational owner, vendor, or approvals have been supplied.
- Reaffirmed that telemetry is diagnostic only, cannot replace durable clinical or pre-membership audit, and cannot alter authorization or clinical response behavior.
- No production integrations, routes, live patient data, EHR/HIS access, chart writes, or autonomous clinical decisions.

**Validation**
- P27 full CI validation pending. Do not mark the milestone complete until lint, typecheck, unit tests, production build, and PostgreSQL integration pass.

**Next**
1. Run full CI and correct concrete failures.
2. Only after an institution selects an approved backend and names an operational owner, translate the approved profile into adapter-specific deployment, load, recovery, retention, and access tests.
3. Keep clinical route registration and endpoint exposure blocked until all institutional identity, membership, subject-access, durable audit, protected telemetry, deployment, and authorization gates are approved and evidenced.




### 2026-12-29 — P27 merge confirmation and P28 institutional evidence register

**P27 final repository state**
- PR [#35](https://github.com/yourgeekbro/Helixis-AI/pull/35) was subsequently merged externally to `main` at `eccfbedafc580627ac12a67bbaaf00bc5544b5d5`. No merge action was taken by the assistant.
- Full GitHub Actions run [#112](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52568249204) passed both required jobs: lint, typecheck, unit tests, production build, and PostgreSQL integration.

**P28 goal**
- Add a structured, versioned deployment acceptance/evidence register that tracks required gates, evidence references, accountable owners, due dates, approvals, open risks, and decision state.
- Keep missing evidence distinct from passing evidence and distinguish internal readiness from institutional approval.

**Changes on `feat/institutional-evidence-register`**
- Added `docs/institutional-readiness-register.schema.json`, a strict JSON Schema with bounded fields and enumerated decisions, gate states, approval states, and risk severities.
- Added `docs/institutional-readiness-register.template.json`, with 16 operational, identity, authorization, audit, and deployment gates; all default to `NOT_EVIDENCED`, approvals to `NOT_REQUESTED`, and decision to `BLOCKED`.
- Added `docs/institutional-readiness-register.md` describing controlled-system usage, evidence-reference handling, gate semantics, decision rules, and privacy constraints.
- Added `tests/institutional-readiness-register.test.cjs` to guard the template/schema contract and prevent accidental promotion of missing evidence to approval.
- The schema validates structure only; it does not validate evidence truth, signatures, authorization, freshness, or decision consistency. Institutional semantic validation and access controls remain necessary.
- Updated this engineering log and CI target branch list.

**Safety and limitations**
- The register is a template and repository test artifact, not an authoritative institutional record or an approval mechanism.
- Do not embed patient data, clinical content, credentials, tokens, or raw audit payloads; store only references to controlled evidence.
- No production integration, route, live patient data, EHR/HIS connection, chart write, or autonomous clinical decision. Clinical endpoint exposure remains blocked.

**Validation**
- P28 full CI validation pending. Do not mark complete until lint, typecheck, unit tests, production build, and PostgreSQL integration pass.

**Next**
1. Run full CI and correct concrete failures.
2. Add institution-specific semantic validation and signature/access-control evidence only after an institution supplies its approved governance process and controlled evidence system.
3. Keep live clinical endpoint exposure blocked until all institutional authorization and infrastructure gates are approved and evidenced.




### 2026-12-29 — P28 merge confirmation and P29 readiness semantic validator

**P28 final repository state**
- PR [#36](https://github.com/yourgeekbro/Helixis-AI/pull/36) was subsequently merged externally to `main`.
- Full GitHub Actions run [#113](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52570227331) passed both required jobs: lint, typecheck, unit tests, production build, and PostgreSQL integration.

**P29 goal**
- Compute readiness from gate, approval, evidence-expiry, and risk state; never trust a declared decision field alone.

**Changes on `feat/readiness-register-semantic-validation`**
- Added `lib/server/governance/readiness-register-validator.ts`, a deterministic fail-closed semantic validator returning computed decision, consistency flag, and bounded issue codes/paths.
- Mandatory gates require PASS plus owner, evidence reference, and verification timestamp. Explicit not-applicable requires institutional authority approval and evidence reference.
- Added optional `evidenceExpiresAt` to the P28 gate schema and template; expired or malformed expiry blocks readiness.
- Requires SERVICE_OWNER, SECURITY, PRIVACY, CLINICAL_GOVERNANCE, and INFRASTRUCTURE approvals for internal readiness; INSTITUTIONAL_AUTHORITY is additionally required for institutionally approved state.
- Open HIGH/CRITICAL risks block readiness. Open LOW/MEDIUM risks require owner and due date and yield CONDITIONAL after all approvals and mandatory gates pass.
- Added unit tests for template blocking, fully evidenced approvals, missing approval, expired evidence, risk severity, not-applicable authorization, duplicate approvals, and malformed input.
- Added `docs/readiness-register-semantic-validation.md`.
- Updated engineering log and CI target branch list.

**Limitations**
- Validator does not authenticate evidence references, verify signatures, or establish approver authority; institution-controlled identity, evidence storage, and governance remain necessary.
- No production register store, route, telemetry integration, live patient data, EHR/HIS access, chart writes, or autonomous clinical decisions.
- Clinical endpoint exposure remains blocked.

**Validation**
- P29 full CI validation pending.




### P29 CI failure analysis and correction — 2026-12-29

- CI run [#52571100917](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52571100917) reported lint and typecheck passing, PostgreSQL integration passing, and one unit-test failure.
- Root cause: `consistent` incorrectly required an empty issue list. A correctly declared `BLOCKED` register necessarily contains gate/approval blocking issues, so the template test received `consistent: false` despite declared and computed decisions matching.
- Corrected semantics: `consistent` now means the declared decision matches the computed decision and the decision/collection envelope is valid. Blocking issues remain fully reported and continue to determine the computed decision; they are not erased or treated as readiness.
- Invalid top-level collections return `consistent: false`.
- Re-running full CI is required; no validation pass is claimed until both quality and PostgreSQL jobs complete successfully.


### P30 — Governance adversarial regression suite

- P29 was merged externally in PR #37 at `7485d35c6e105a767d13f149fc87f563889fea3b`; corrected full GitHub Actions run [#116](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52572304797) passed both quality and PostgreSQL jobs.
- P30 extends the deterministic readiness validator and regression tests to resist register tampering: expired approvals, future-dated approvals and gate verification, duplicate evidence references within a gate, missing/duplicate/unknown mandatory gates, mandatory-gate downgrade, missing institutional sign-off, and declared/computed decision conflict.
- Added nullable `approvalExpiresAt` to the approval schema and template. An approval expiry must be valid, strictly after its approval timestamp, and strictly later than trusted `now`.
- Fixed the profile's 16 mandatory gate IDs in the validator; omission, duplicate IDs, injected unknown IDs, and changing a required gate to optional all block readiness.
- Evidence references may legitimately be reused across different gates; duplicate references within one gate are rejected. No cross-gate uniqueness assumption is imposed.
- P30 is a validator/test contract only. It does not authenticate approvers, signatures, evidence, authority, or controlled register provenance.
- No production store, route, clinical endpoint, live patient data, EHR/HIS integration, chart writes, or autonomous clinical decisions.
- Full GitHub Actions validation pending; do not mark P30 complete until lint, typecheck, unit tests, production build, and PostgreSQL integration pass.


### P30 CI failure correction — 2026-12-29

- Initial P30 CI run [#52573312619](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52573312619): lint and application typecheck passed; the new expired-approval regression correctly exposed a validator defect. PostgreSQL integration was still running at the time of analysis.
- Root cause: approval expiry, future timestamp, malformed approval, and duplicate approval issues were reported but did not all participate in the computed approval gate. The decision could therefore remain `INSTITUTIONALLY_APPROVED` while an approval was expired.
- Correction: added an approval-record validity gate. Any malformed, duplicate, rejected/expired, future-dated, incomplete, or invalid-expiry approval now prevents readiness computation from accepting the approval set.
- Strengthened the duplicate-approval regression to assert that the computed decision is `BLOCKED`, not merely that an issue is emitted.
- Re-running full CI is required. No P30 validation pass is claimed until both GitHub Actions jobs succeed.


### P31 — Cryptographic governance verification contract

- Added `lib/server/governance/governance-signature-verifier.ts`: Ed25519 detached-signature verification with deterministic canonical payloads and purpose domain separation for register approvals and evidence attestations.
- Verification binds the signed payload to a caller-supplied expected payload and institution-supplied trust snapshot; checks unique key ID, signer reference, role and purpose allow-lists, key validity, revocation, timestamp, strict base64url encoding, and signature validity.
- Added tests using ephemeral Ed25519 keys for valid signatures, canonical ordering, payload mutation/replay, unknown/ambiguous/expired/not-yet-valid/revoked keys, role/purpose denial, and tampering.
- Added `docs/governance-cryptographic-verification.md` documenting required approval and evidence-attestation claims, trust-root responsibilities, cryptographic profile, and limits.
- No signing UI, key provisioning service, trust registry persistence, external identity integration, production route, or institutional authorization is implemented. Trust configuration remains an injected institutional dependency; no live clinical endpoint, patient data, EHR/HIS integration, or chart-writing capability.
- P31 validation pending. Do not mark complete until full GitHub Actions quality and PostgreSQL jobs pass.


### P31 cryptographic verifier CI correction — 2026-12-29

- Initial P31 quality job passed lint and TypeScript typecheck, then found one test-fixture issue in the signature-tampering case. Mutating the final base64url character could produce a non-canonical encoding, correctly rejected as `SIGNATURE_ENCODING_INVALID` before cryptographic verification.
- Corrected the adversarial fixture to mutate the first base64url character, preserving canonical encoding while changing the signed bytes. The expected outcome is now a validly encoded but cryptographically invalid signature.
- The implementation behavior was correct; this was a test-fixture correction. A fresh full CI run is required before P31 is marked validated.


### P31–P35 — Governance foundation merge confirmation — 2026-12-29

**Repository state**
- P31 cryptographic governance verification: PR [#39](https://github.com/yourgeekbro/Helixis-AI/pull/39) merged externally at `b3b09bbf5f6220a43c315af888aee3b27dd254b6`.
- P32 immutable versioned register persistence: PR [#40](https://github.com/yourgeekbro/Helixis-AI/pull/40) merged externally at `d706d8a0a446fbb160eac289709ae5996519963c`.
- P33 approval lifecycle: PR [#41](https://github.com/yourgeekbro/Helixis-AI/pull/41) merged externally at `2e3202b1deb9192ac67279818ea18d75ba6d6c6d`.
- P34 governance audit ledger verification: PR [#42](https://github.com/yourgeekbro/Helixis-AI/pull/42) merged externally at `ce0025a469ed4143daf263c102a5b6605fb47e67`.
- P35 institutional governance review workflow: PR [#43](https://github.com/yourgeekbro/Helixis-AI/pull/43) merged externally at `445c68e30f00f42e7073fa6f62e3277c769c1b77`.
- Cumulative validation-only PR [#44](https://github.com/yourgeekbro/Helixis-AI/pull/44) merged externally at `e6942cff2f8817957cf18ca9c6510f63a9b18b0e`.
- These merges were performed externally; no merge action was taken by the assistant.

**Validation**
- P31 full CI passed in [run #52582762601](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52582762601).
- Cumulative P32–P34 CI passed in [run #52585671761](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52585671761).
- Complete P31–P35 stack passed lint, TypeScript typecheck, unit tests, production build, and PostgreSQL integration in [run #52586641102](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52586641102).

**Boundary**
- P31–P35 add governance verification, persistence and workflow contracts. They do not establish institutional identity, production key custody, production audit archive, managed database operations, approved hosting, or a live clinical endpoint.
- No live patient data, EHR/HIS integration, chart writes, or autonomous clinical decisions.

### P36 — Institutional infrastructure integration plan — 2026-12-29

**Goal**
- Translate the completed identity, governance, PostgreSQL, audit and operational-readiness contracts into a provider-neutral, institution-facing infrastructure integration plan.
- Keep institution-specific decisions explicit and unselected until the pilot institution supplies its architecture, owners, approval and test environment.

**Changes on `docs/institutional-infrastructure-integration-plan`**
- Added `docs/institutional-infrastructure-integration-plan.md` with a provider-neutral logical architecture and request flow.
- Defined separate local, shared development, institutional staging and production environment boundaries and data restrictions.
- Documented required decisions and acceptance evidence for OIDC, authoritative membership, MFA/session assurance, trust-key custody, PostgreSQL runtime roles and migrations, independent audit checkpoints, retention, hosting/region, network ingress/egress, secrets, telemetry, incident response, backup and disaster recovery.
- Added a proposed P37–P43 integration sequence and 13 mandatory release gates. The sequence is planning only and does not authorize route exposure.
- Recorded unresolved institutional decisions without inventing provider, owner, region, SLO, RTO/RPO, retention or approval values.
- Documented the current Vercel account/team build-rate-limit check as an external deployment blocker; no successful deployment is claimed.
- Updated this engineering log.

**Explicit non-goals**
- No provider or hosting vendor selection, production credentials, real identity integration, key service, database pool, migration deployment, audit archive, telemetry exporter, clinical API route, live patient data, EHR/HIS access, chart writes, or autonomous clinical decisions.
- P36 does not claim regulatory or institutional compliance.

**Validation**
- Documentation-only milestone. Full GitHub Actions validation is pending the P36 pull request; record the final result after both quality and PostgreSQL jobs complete.

**Next**
1. Obtain a named pilot institution and accountable institutional IAM, infrastructure, database, security, privacy, records-management and clinical-governance owners.
2. Close the identity-provider, tenant/membership, hosting/region, database, KMS/HSM, audit archive, retention and SLO/RTO/RPO decisions in a superseding ADR/evidence register.
3. Only then begin P37 discovery/ADR closure and institution-approved non-production integration. Keep the clinical endpoint disabled until every release gate is evidenced and formally approved.


### P37 — Narrative clinical assertion model — 2026-12-29

**Implementation on `feat/narrative-clinical-assertion-model`**
- Added `lib/domain/clinical/narrative-assertion.ts` as a vendor-neutral domain contract for narrative clinical statements.
- Explicitly models clinical concept/domain, assertion wording, polarity (affirmed/negated/unknown), certainty (certain/possible/conditional/unknown), experiencer, attribution, clinical effective time and precision, source recorded time, source/version/location evidence locator, and extraction provenance.
- Separates extraction confidence from clinical certainty. Confidence cannot upgrade a statement into a verified fact or evidence proof.
- Preserves unknown/ambiguous temporal context and missing attribution rather than inferring them.
- Added deterministic validation with bounded issue codes and fail-closed assertion helper; no input repair or coercion.
- Added synthetic unit tests for uncertain and negated statements, patient-reported attribution, unknown time, incomplete concept coding, invalid intervals and source locators, missing metadata, and confidence/certainty separation.
- Added `docs/narrative-clinical-assertion-model.md` with field semantics, invariants, adversarial coverage, relationship to the existing medication model, and explicit non-goals.

**P36 / P46 status correction**
- P36 PR [#45](https://github.com/yourgeekbro/Helixis-AI/pull/45) is now confirmed closed and merged externally. GitHub Actions run [#52588440807](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52588440807) passed both quality and PostgreSQL integration jobs.
- Competitive strategy PR [#46](https://github.com/yourgeekbro/Helixis-AI/pull/46) remains open and unmerged. Its GitHub Actions run [#52589014361](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52589014361) completed successfully. Its Vercel check separately failed due to the account/team deployment-rate limit; this is not a GitHub Actions failure.
- No merge was performed by the assistant.

**Boundaries**
- P37 currently defines and validates a domain contract only. It does not extract from documents, run an LLM/NLP model, ingest or persist narrative content, map concepts, reconcile with structured medication assertions, or expose an API/UI.
- No live patient data, EHR/HIS integration, chart writes, autonomous clinical decisions, or clinical endpoint.
- Institutional authorization and infrastructure release gates remain mandatory before any live clinical source processing.

**Next**
1. Extend P37 with cross-field semantic checks and additional adversarial tests for copied-forward/history statements, conditional plans, family experiencer, ambiguous attribution and duplicate source passages.
2. Design deterministic narrative-to-structured reconciliation with explicit provenance links and no source-assertion mutation.
3. Validate the complete P37 stack in GitHub Actions before marking the milestone complete.


**P37 initial CI failure and correction — 2026-12-29**
- Initial full CI run [#52589584566](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52589584566) failed in both quality and PostgreSQL jobs during TypeScript compilation.
- Root cause: the optional `quotedText` field belongs to `NarrativeEvidenceLocator`, but validation mistakenly read it from the nested discriminated `location` union. This was a TypeScript contract error, not a PostgreSQL failure.
- Corrected validation to read `assertion.evidence.quotedText`; no clinical semantics or persistence behavior changed.
- A fresh complete CI run is required. Do not mark P37 validated until lint, typecheck, unit tests, build and PostgreSQL integration all pass.


### P37 continuation — Narrative cross-field semantic validation and deterministic reconciliation — 2026-12-29

**Goal**
- Continue P37 by strengthening narrative assertion internal consistency and adding a deterministic, provenance-preserving comparison contract against normalized structured assertions.

**Changes**
- Extended `lib/domain/clinical/narrative-assertion.ts` with cross-field validation:
  - Unknown attribution cannot carry actor metadata.
  - Unknown polarity requires unknown certainty.
  - Family-history concepts require a family-member experiencer.
  - Known point/interval times cannot use unknown precision.
  - Blank optional coding, source-version and attribution metadata is rejected.
- Added `lib/domain/clinical/narrative-structured-reconciliation.ts`.
- Reconciliation groups by subject, experiencer and exact concept identity (case-sensitive coding-system identifier + code, or exact normalized display/domain when uncoded).
- Outputs `AGREEMENT`, `CONFLICTED`, `NARRATIVE_ONLY`, `STRUCTURED_ONLY` or `INCOMPARABLE`, with deterministic reason codes and all member assertion IDs.
- Both original input collections are returned unchanged as preserved snapshots. No source is mutated, deleted, ranked or selected as winner.
- Unknown or non-overlapping effective times remain incomparable; they are not converted into conflict or positive agreement. Point times are expanded according to declared YEAR/MONTH/DAY precision; INSTANT remains exact.
- No fuzzy matching, terminology crosswalk, patient identity inference or source-precedence policy is applied.
- Added adversarial tests for unknown polarity/certainty, unknown attribution metadata, family-history experiencer, conditional modality, ambiguous attribution, invalid optional metadata, certainty/polarity conflict, unknown/non-overlapping time, copied-forward duplicate passages and unmatched records.
- Added `docs/narrative-assertion-reconciliation.md`.

**Safety and scope**
- Synthetic fixtures only. The structured assertion type is a comparison contract, not a live FHIR/HL7 adapter.
- No narrative extraction, NLP/LLM, document ingestion, patient identity resolution, persistence, clinician-review workflow, API/UI, live patient data, EHR/HIS integration, chart writes, autonomous clinical decisions or clinical endpoint.
- Reconciliation is a deterministic comparison result, not clinical truth, diagnosis, recommendation or proof. Clinical source assertions remain intact.

**Validation**
- PR #48 was subsequently merged externally. The observed workflow attempts were cancelled by branch concurrency, and no completed full validation result was established in this work session. Do not claim this continuation is CI-validated until a complete run passes.

**Next**
- Continue narrative reconciliation review as a P37 follow-on. Keep exact-match defaults and source preservation; do not infer clinical truth from a match.

- Follow-up review preserved coding-system identifiers as case-sensitive values to avoid collapsing distinct canonical identifiers. Initial PR workflow run #52590905653 was cancelled by the branch concurrency rule after a subsequent commit; a fresh complete CI run is required against the latest head.

- Additional semantic review found that point-time precision must affect comparison rather than being treated as an exact timestamp. Implemented precision-aware temporal bounds and added a regression where a year-precision narrative date overlaps a day-precision structured date later in that year.


### P38 — Self-service integration platform architecture — 2026-12-29

**Product decision**
- Adopt Helixis as a self-service integration platform, not a bespoke hospital integration service.
- Separate the Helixis Integration Platform, Clinical Data & Evidence Platform and Helixis Clinical Intelligence into distinct logical product layers.
- Hospitals own their connections and authorize tenant/facility/resource scopes. Third-party developers may build integrations in sandbox and submit versioned implementations for certification. Certification does not grant hospital data access; production activation requires a separately authorized institutional connection.

**Architecture**
- Added `docs/integration-platform-architecture.md` covering product layers, control/data/secret-execution planes, supported protocol posture (FHIR, SMART on FHIR/OAuth, REST/webhooks, HL7 v2, SDK and on-premises connector), lifecycle, publisher certification, source envelope, domain boundaries and P39–P43 sequence.
- Explicitly separated connection authorization, ingestion validation and clinical evidence validation. Passing one gate does not imply passing another.
- Established identity quarantine, source receipts, immutable import history, replay/idempotency safety, temporal and coverage preservation, independent revocation, least privilege and browser/server authorization boundaries.
- Preserved PostgreSQL as the existing clinical evidence, proof and append-only audit foundation.
- Firestore remains an unelected candidate for control-plane metadata only; hosting, region, IAM, backup, audit, operations and institutional requirements must be evaluated before adoption.
- Secret material must reside in an approved Secret Manager/KMS/HSM or institutional equivalent; platform records retain references and non-sensitive metadata only.
- On-premises connector direction is outbound-initiated authenticated communication, without public inbound exposure of the hospital database.

**Milestone sequence**
- P39: multi-tenant integration registry and lifecycle contracts.
- P40: connector capabilities, versioning and certification contracts.
- P41: secure connection authorization and credential-reference contracts.
- P42: normalized source receipt and import-event contracts.
- P43: sandbox conformance and integration validation framework.
- Portal UI follows stable API/domain contracts rather than preceding them.

**P37 follow-on status correction**
- Narrative cross-field validation and deterministic narrative-to-structured reconciliation were merged externally in PR #48. The workflow attempts observed during implementation were cancelled by concurrency; a complete successful CI result was not established here. This work remains a P37 continuation, not a replacement for the integration-platform milestone numbering.

**Safety and scope**
- P38 is an architecture decision record only. No Firebase/Firestore project, production identity provider, Secret Manager, connector runtime, live EHR/HIS endpoint, hospital network tunnel, live patient data integration, clinical endpoint or chart-writing capability was created or authorized.
- Synthetic data and sandbox-only demonstrations remain mandatory until institutional authorization and infrastructure release gates are evidenced.

**Validation**
- P38 full GitHub Actions run [#52591534043](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52591534043) completed successfully: lint, TypeScript typecheck, unit tests, production build and PostgreSQL repository integration all passed.

**Next**
- P39: implement multi-tenant integration registry and lifecycle contracts as vendor-neutral domain/API contracts, including organization/facility scoping, explicit state transitions, ownership and authorization checks. No live connections or secret material.


### P39 — Multi-tenant integration registry and lifecycle contracts — 2026-12-29

**Goal**
- Define vendor-neutral control-plane contracts for tenant/organization/facility-scoped integration registration and safe lifecycle changes, without selecting a database or connecting to an institution.

**Implementation on `feat/multi-tenant-integration-registry`**
- Added `lib/domain/integration/integration-registry.ts` with registration metadata, immutable environment identity, lifecycle states/actions, verified manager context, production gate attestations, transition events and a repository interface.
- Added deterministic registration validation and transition logic. Transitions require authoritative tenant, organization and complete facility scope, `INTEGRATION_MANAGE` capability, expected state version, bounded idempotency key, rationale and server timestamp.
- Defined explicit REGISTERED / ACTIVE / SUSPENDED / REVOKED / RETIRED transition rules. Retired registrations are terminal; revoked registrations can only be retired.
- Production activation requires two independent, current and exact-scope attestations: publisher certification for the exact publisher/integration/version, and institution authorization for the exact tenant/organization/facility set/integration/version.
- Environment is immutable for a registration. Promotion must create a separate registration, preserving environment-specific approval history.
- Added `tests/integration-registry.test.cjs` for tenant and facility isolation, capability denial, stale versions, invalid transitions, suspension/resumption, production dual-gate enforcement, version/scope mismatch, expiry and input immutability.
- Added `docs/multi-tenant-integration-registry.md` describing the lifecycle, authorization boundary, atomic persistence requirements and non-goals.

**Important implementation boundary**
- Actor context and production attestations are trusted server-side inputs, not browser claims. The P39 pure transition function does not authenticate or verify those dependencies.
- The repository interface is a contract only. No database schema, transaction implementation, durable idempotency, auth provider, membership/facility resolver, publisher certification authority, production connection authorization service, API route or UI is implemented.
- No credentials, secrets, network connections, FHIR/HL7 adapters, sync workers, patient data, live EHR/HIS integration, chart writes, autonomous clinical decisions or clinical endpoint.

**Validation**
- Initial P39 run [#52592015092](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52592015092) exposed one test-fixture version mismatch; the PostgreSQL integration job passed. Corrected the revocation-terminal test to submit state version 3 after revocation.

**Next**
- P40: define connector capability manifests, immutable version identity, publisher submission and version/capability-specific certification contracts. Keep certification separate from institution connection authorization.


**P39 validation and repository state correction**
- Corrected full GitHub Actions run [#52592290268](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52592290268) completed successfully. Both jobs passed: lint, typecheck, unit tests, production build and PostgreSQL repository integration.
- GitHub reports PR [#50](https://github.com/yourgeekbro/Helixis-AI/pull/50) closed and merged at `7c2312f88036b43841d69fa0ed5cec71d1229964`. This is observed repository state; no merge action was performed by the assistant.

### P40 — Connector capability manifests, versioning and publisher certification — 2026-12-30

**Product rule**
- Publisher certification is a platform decision about an exact connector artifact/version and an explicit capability subset.
- Institutional connection authorization remains a separate hospital-controlled decision scoped to tenant, organization, facilities and permitted access. A publisher certification never grants hospital access, and an institution may authorize less than the connector declares or the publisher certification covers.

**Implementation on `feat/connector-capability-certification`**
- Added `lib/domain/integration/connector-certification.ts` with versioned capability-manifest types for FHIR R4/R5, HL7 v2, REST and webhooks; interaction patterns; data direction; explicit resource types/scopes; authentication methods; data classes; incremental-sync and deletion-event declarations.
- Added deterministic manifest validation for semantic versions, SHA-256 artifact digests, immutable source commit IDs, unique capability IDs, explicit non-empty scopes, wildcard-scope rejection, supported protocol/auth/data declarations and required metadata.
- Added publisher submission and certification decision contracts. Certification is bound to publisher, integration, connector version, artifact digest, manifest digest and an explicit subset of requested capability IDs.
- Certification requires a verified reviewer context with `PUBLISHER_CERTIFICATION_REVIEW`; reviewer identity is a trusted server-side prerequisite, not a browser claim.
- Added exact-match helper for P39 production-gate consumption. It checks artifact/version/capability scope, status and expiry. Production integration must additionally verify certification authority signatures and current revocation state.
- Added `tests/connector-certification.test.cjs` covering malformed versions/digests, duplicate and wildcard scopes, unsupported declarations, reviewer authorization, artifact/version mismatch, undeclared/unrequested capabilities, rejected decisions, expiry, revocation and separation from hospital authorization.
- Added `docs/connector-capability-certification.md` describing immutable release identity, certification semantics, authority boundaries and limitations.

**Safety and scope**
- Manifest capabilities are declarations, not granted permissions or proof of connector behavior. A certified capability is not a clinical validation result.
- P40 does not download or execute connector artifacts, scan for malware, verify build provenance, run sandbox tests, implement cryptographic certification signatures/revocation storage, persist submissions, expose routes/portal, or enforce runtime scopes.
- No institutional authorization service, credentials, live network connections, FHIR/HL7 adapter, sync worker, live patient data, EHR/HIS integration, chart writes, autonomous clinical decisions or clinical endpoint.
- Synthetic metadata only. No production connector is certified by this code change.

**Validation**
- Initial P40 run [#52592922873](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52592922873): lint and typecheck passed; PostgreSQL integration passed; unit tests found one incorrect test expectation. A valid REJECTED certification decision with an empty certified-capability set is intentionally accepted as a recorded rejection, but the test incorrectly expected an exception. Corrected the test to assert the REJECTED status and empty capability set.
- Corrected full GitHub Actions run [#52593376094](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52593376094) passed both jobs: lint, typecheck, unit tests, production build and PostgreSQL repository integration.

**Next**
1. P40 is fully CI-validated by run #52593376094.
2. P41: define hospital-owned connection authorization and non-secret credential-reference contracts; ensure institution-scoped permissions remain independent from publisher certification.
3. P43: implement sandbox conformance and certification evidence test harnesses before considering executable third-party connector artifacts.


### P41 — Institutional connection authorization and credential references — 2026-12-30

**Product rule**
- The hospital independently authorizes a connector for an exact tenant, organization, facility set, artifact/version and capability subset.
- Platform publisher certification remains a separate prerequisite and never grants hospital access.
- The hospital may authorize a narrower scope than the publisher requested or the platform certified.

**Implementation on `feat/institutional-connection-authorization`**
- Added `lib/domain/integration/connection-authorization.ts` with institution-scoped verified authorizer context and an explicit `INSTITUTION_CONNECTION_AUTHORIZE` capability.
- Authorization binds tenant, organization, exact facility set, publisher, integration, connector version and artifact digest.
- Each capability grant must be certified for the exact connector artifact; scopes, resource types and authentication methods must be subsets of the manifest declaration.
- Added non-secret credential reference contract with provider class (Secret Manager, KMS, HSM or institution-managed), opaque reference and version reference. Rejects URI userinfo/query/fragment, password/token/API-key literal forms and other invalid locators. No credential value is accepted or retrieved.
- Added effective/expiry times, evidence reference, reason, authorizer identity and exact-scope matching helper.
- Tests cover cross-tenant/org/facility denial, missing capability, revoked/expired/mismatched certification, undeclared capability, scope escalation, invalid credential references, future/expired authorization, exact-scope matching and absence of credential values.
- Added `docs/institutional-connection-authorization.md`.

**Safety and limitations**
- This is a pure contract, not an authentication adapter, durable authorization store, revocation event store, secret-store integration or network connection.
- Publisher certification signature/revocation verification remains a trusted server-side integration prerequisite. No hospital endpoint is contacted.
- No live patient data, EHR/HIS integration, chart writes, autonomous clinical decisions or clinical endpoint. Synthetic metadata only.

**Validation**
- Initial P41 run [#52593985183](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52593985183) failed both jobs at TypeScript compilation. Lint passed. Root causes: TypeScript could not narrow an optional capability after a compound denial condition, and the request contract typed authentication methods as arbitrary strings rather than the manifest's ConnectorAuthMethod union. Corrected with an explicit missing-capability guard, typed auth method grants, and defensive capabilityGrants array validation. The PostgreSQL service initialized successfully; its test command stopped at the same compile errors, so no PostgreSQL assertions ran. Full rerun pending.

**Next**
- Complete P41 CI, then proceed to P42 normalized source receipts and immutable import-event contracts, followed by P43 sandbox conformance and integration validation.


**P41 second CI failure and corrective follow-up — 2026-12-30**
- Corrected rerun [#52594887113](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52594887113) failed both jobs during TypeScript compilation. The prior narrowing adjustment was insufficient: TypeScript still considered the capability lookup possibly undefined at the three property-access lines. The PostgreSQL integration command stopped at compilation; no integration assertions ran.
- Corrected the implementation with an explicit capability === undefined guard that throws the domain denial, allowing control-flow narrowing without relying on a compound never helper expression.
- Also moved defensive capabilityGrants array/non-empty/member validation ahead of .map() to avoid malformed-input runtime exceptions before the contract can deny safely.
- Fix commit: 212707b955d3423b6431f0cf71cb4efe9909cb2c. Full CI rerun required; P41 remains unvalidated until both jobs pass.


**P41 third CI failure and test correction — 2026-12-30**
- CI run [#52595453330](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52595453330) passed lint but failed the unit-test stage. The failing case changed the requested connector version and expected PUBLISHER_CERTIFICATION_REQUIRED; the implementation correctly rejects the request earlier as CONNECTOR_IDENTITY_MISMATCH because connector identity is bound to the manifest before certification status is evaluated. This was an incorrect test expectation, not a product-code defect.
- Updated the test to assert CONNECTOR_IDENTITY_MISMATCH for a connector-version mismatch. Commit: 80ab85171cdf364e1098a7dc55e98f40b9c7aced. Full CI rerun required; no PostgreSQL integration success is inferred from the prior run.


### P42 — Normalized source receipts and immutable import-event contracts — 2026-12-30

**P41 validation and repository state**
- P41 full GitHub Actions run [#52595981225](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52595981225) passed both jobs: lint, typecheck, unit tests, production build and PostgreSQL integration.
- GitHub reports P41 PR [#52](https://github.com/yourgeekbro/Helixis-AI/pull/52) merged externally at `ecf646f355011cf2e8f96423f644ec4c99cd3d99`. No merge action was performed here.

**Goal**
- Define normalized, provenance-preserving source receipts and an append-only import lifecycle without introducing a connector runtime, live data access or clinical trust claims.

**Implementation on `feat/source-receipts-import-events`**
- Added `lib/domain/integration/source-receipts.ts` with a versioned receipt contract binding tenant, integration registration, institutional connection authorization, publisher/integration, connector artifact/version, source system/instance/opaque record/version, payload digest/media type, receipt time, retrieval coverage, idempotency key and receipt fingerprint.
- Receipt metadata deliberately excludes raw payload bytes, clinical text, patient demographics, resolved subject identifiers and extracted assertions.
- Added explicit requested and observed coverage windows, completeness state and limitation codes so partial retrieval cannot be presented as complete.
- Added immutable import event types for receipt recording, transport validation pass/failure, identity quarantine, import commit and rejection.
- Added per-import event sequence and predecessor linkage, tenant/import/receipt scope checks, validation-report references, bounded reason-code requirements and terminal quarantine/rejection/failure states.
- Added deterministic lifecycle projection and replay classification for append, identical replay and idempotency conflict.
- Added driver-neutral receipt and event repository interfaces requiring atomic idempotency, expected-version compare-and-swap, tenant-scoped reads and append-only persistence.
- Added adversarial unit tests in `tests/source-receipts.test.cjs` and design boundaries in `docs/source-receipts-import-events.md`.
- Added P42 branch to the CI pull-request target allow-list.

**Trust and safety boundaries**
- Connection authorization, transport/ingestion validation and clinical evidence validation remain independent gates.
- IMPORT_COMMITTED means only that the ingestion transaction was accepted; it is not proof of patient identity, clinical validity, completeness or clinical trust.
- Hashes/fingerprints are trusted ingress inputs. The pure validator checks their format but does not hash bytes, verify signatures or authenticate the producer.
- Opaque source record references may still be sensitive in a real deployment and require institution-approved encryption, access controls, retention and logging restrictions.
- No PostgreSQL migration/adapter, RLS policy, API route, queue, connector execution, FHIR/HL7 adapter, sync worker, patient identity resolution, raw payload storage, live patient data, EHR/HIS access, chart writes, autonomous clinical decisions or clinical endpoint was added.

**Validation**
- P42 GitHub Actions validation is pending. Do not treat the contracts as validated until both the quality and PostgreSQL integration jobs complete successfully.

**Next**
- P43: sandbox conformance and integration validation framework. It should test connector behavior against declared capabilities, authorization scope and receipt/event invariants without executing untrusted artifacts against live systems or using real patient data.


**P42 full CI validation and merge confirmation — 2026-12-30**
- GitHub Actions run [#52597609368](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52597609368) passed both required jobs: lint, TypeScript typecheck, unit tests, production build and PostgreSQL repository integration.
- PR [#53](https://github.com/yourgeekbro/Helixis-AI/pull/53) was subsequently merged externally at `442cb10e0d5519c65b3c407870f2bd93e715d019`. No merge action was performed here.
- The Vercel deployment check separately reported the account/team 24-hour deployment-rate limit. GitHub CI success is not a successful Vercel deployment; no deployment is claimed.
- P42 is complete as a contract and test milestone only. Durable receipt/event persistence, cryptographic verification, connector runtime and institutional deployment remain unimplemented.


### P43 — Sandbox conformance and integration validation framework — 2026-12-30

**Goal**
- Add an offline, deterministic evaluator for sandbox evidence bundles, checking observed connector behavior against P40 capability manifests/certification, P41 institutional authorization and P42 source receipt/import-event contracts.

**Implementation on `test/sandbox-integration-conformance`**
- Added `lib/domain/integration/sandbox-conformance.ts` with strict comparisons for artifact identity, certified/authorized capability scope, observed protocol/interaction/direction/resources/scopes/auth methods, receipt binding, import-event chain and replay outcomes.
- Added synthetic-only, isolation-profile, no-inbound-listener, no-secret-exposure, outbound-host allowlist, duration and memory policy checks.
- Added adversarial tests for capability escalation, undeclared/unexercised capabilities, revoked/expired authorization, artifact/receipt mismatch, broken event chains, replay failures, network violations and isolation/resource failures.
- Added `docs/sandbox-integration-conformance.md` documenting the offline evidence model and future runner requirements.
- Added the P43 branch to the CI pull-request target allow-list.

**Critical limitation**
- The evaluator consumes evidence; it does not execute, download, import or inspect connector artifacts. It cannot enforce resource/network isolation or authenticate runner attestations. Those require a future independently operated sandbox runtime, signed evidence, artifact provenance, secret broker and tamper-evident evidence custody.
- Synthetic fixtures only. No live patient data, source-system connection, EHR/HIS access, chart writes, clinical endpoint or autonomous clinical decision.

**Validation**
- CI pending. P43 is not validated until lint, typecheck, unit tests, production build and PostgreSQL integration all pass.

**Next**
- After P43 validation, implement a trusted sandbox-runner architecture and signed evidence/attestation contracts before considering actual third-party artifact execution.


**P43 initial CI failure and test correction — 2026-12-30**
- Initial run [#52598900151](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52598900151) passed lint and typecheck but failed one unit-test assertion. PostgreSQL integration was still running at the time of inspection.
- Root cause: the test changed the execution bundle's artifact digest but left the embedded source receipt's artifact digest valid, while expecting both ARTIFACT_DIGEST_MISMATCH and RECEIPT_SCOPE_MISMATCH. The evaluator correctly reported only the execution artifact mismatch. This was a test-fixture expectation defect, not a production-code defect.
- Corrected the fixture to change both digests, so it independently exercises execution artifact identity and receipt-to-authorized-connector binding. Full CI rerun required.


### P43 — Validation result — 2026-12-30
- Corrected full CI run [#52599080054](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52599080054) passed both required jobs: lint, TypeScript typecheck, unit tests, production build and PostgreSQL repository integration.
- P43 remains an offline evaluator of synthetic sandbox evidence. It does not execute connector artifacts or prove actual isolation.

### P44 — Trusted sandbox runner and signed execution attestations — 2026-12-30
- Added an Ed25519 verification contract binding runner issuer/key identity, audience, runner identity, execution ID, connector artifact digest, canonical evidence digest, synthetic-only classification, isolation profile, nonce and short validity window.
- Added trust-key validity/revocation checks and an atomic nonce-consumption interface. Replay and nonce-store outage fail closed.
- Added tests for valid signature, signature tampering, evidence digest mismatch, untrusted/revoked/expired keys, audience/runner/artifact mismatch, unsafe classification, expiry, TTL and replay.
- Added documentation for trust anchors, key rotation, nonce durability and future runtime acceptance gates.
- No sandbox runtime, durable nonce store, trust registry service, key distribution/revocation service, artifact execution, credentials, live endpoints, patient data, EHR/HIS access or chart writes.
- P44 validates signed statements only; cryptographic signature verification does not prove the runner actually enforced its isolation claims.
- CI pending; P44 is not validated until all quality and PostgreSQL jobs pass.


### P44 — Validation and merge confirmation — 2026-12-30
- GitHub Actions run [#52599713145](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52599713145) passed both required jobs: lint, typecheck, unit tests, production build and PostgreSQL integration.
- PR [#55](https://github.com/yourgeekbro/Helixis-AI/pull/55) was subsequently closed and marked merged externally. No merge action was performed here.
- P44 remains an attestation-verification contract, not proof that a real runner enforced isolation.

### P45 — Durable sandbox runner trust registry and nonce persistence — 2026-12-30
- Added migration `0005_sandbox_runner_trust.sql` for immutable platform-scoped Ed25519 public-key records, append-only registration/revocation events and unique attestation nonce records.
- Added `PostgresSandboxRunnerTrustRepository` with public-key validation, immutable key registration, terminal revocation, active-key listing and atomic replay-safe nonce consumption. It implements P44's nonce-store interface.
- Added unit and PostgreSQL integration tests for key lifecycle, idempotency, revocation, concurrent-safe database uniqueness, nonce replay, restricted non-owner runtime role and append-only enforcement.
- Trust metadata is platform control-plane data, not tenant clinical data; no tenant RLS is applied. Dedicated role must be non-owner/non-superuser/no-BYPASSRLS and SELECT/INSERT only.
- No private key storage, operator authentication, trust-management API, HSM/KMS integration, live runner, artifact execution, patient data, EHR/HIS or clinical endpoint.
- CI pending; P45 is not validated until both required jobs pass.


#### P45 CI failure correction — 2026-12-30
- Initial run [#52600737299](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52600737299) passed lint, typecheck, unit tests and production build; PostgreSQL integration failed in one test fixture.
- Root cause: the test intended to exercise reusing an existing issuer/key ID with different public-key material, but accidentally changed the key ID. That made it a distinct valid key registration while reusing the first registration's globally unique event ID, so PostgreSQL correctly rejected the duplicate event primary key before the intended identity-conflict assertion.
- Corrected the fixture to retain the same issuer and key ID while changing only the public key. The repository should then reject the attempted key replacement as `TRUST_KEY_IDENTITY_CONFLICT`, before inserting another event.
- No production implementation change was made for this fixture error. Full CI rerun required; P45 remains unvalidated until both jobs pass.


#### P45 second PostgreSQL CI failure correction — 2026-12-30
- Corrected run [#52601154210](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52601154210) passed lint, typecheck, unit tests and production build; PostgreSQL integration failed at the final nonce-row count assertion.
- Root cause: after adding a concurrent replay test, the fixture intentionally consumed two distinct nonce values (one sequential replay case and one concurrent race case), but the final persistence assertion still expected one row. PostgreSQL correctly stored two unique nonce records.
- Corrected the expected durable nonce count from 1 to 2. The concurrent assertion separately verifies exactly one CONSUMED and one REPLAY result for the same nonce.
- No production code change. Full CI rerun required; P45 remains unvalidated until both required jobs pass.

 
### P45 — CI validation and merge confirmation — 2026-12-30
- Corrected run [#52601535501](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52601535501) passed both required jobs: PostgreSQL repository integration and lint, typecheck, unit tests and production build.
- PR [#56](https://github.com/yourgeekbro/Helixis-AI/pull/56) is closed and merged into `main` at `d33ecf26b771d9494438fd203b29499a871ab45c`. No merge action was performed here.
- P45 delivers durable platform-scoped public-key trust metadata and nonce replay persistence; it does not provide operator authentication, management workflow, a runner runtime or artifact execution.

### P46 — Sandbox trust-management authorization and revocation governance — 2026-12-30
- Added a deterministic policy contract for routine key registration/revocation with phishing-resistant MFA freshness, action-specific operator capability and an independent second-person approval bound to the exact request fingerprint.
- Added a separate emergency-revocation path requiring a dedicated emergency capability and marking the action for retrospective review.
- Added a strict metadata-only audit-event schema validator and adversarial tests for self-approval, mismatched approval binding, stale MFA, missing capability, explicit rejection and emergency review.
- Added `docs/sandbox-trust-management-governance.md` with identity, dual-control, emergency, audit and operational acceptance requirements.
- The policy module consumes trusted server-side identity context; it does not authenticate operators or persist approvals. Audit validation is not audit delivery.
- No management API, durable approval store, institutional IdP, KMS/HSM, runner runtime, connector execution, live patient data, EHR/HIS access, chart writes or clinical endpoint.
- CI pending; P46 is not validated until both quality and PostgreSQL integration jobs pass.

 
#### P46 initial CI failure and test-module resolution fix — 2026-12-30
- Initial run [#52602517700](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52602517700) passed the PostgreSQL integration job. The quality job reached the unit-test step and failed because the new P46 test required the TypeScript source path under `lib/`, while the repository test harness compiles domain modules to `.test-dist/` before running CommonJS tests.
- Root cause: the test imported `../lib/domain/integration/sandbox-trust-governance` instead of the compiled module path used by all existing domain unit tests.
- Corrected the test to require `../.test-dist/lib/domain/integration/sandbox-trust-governance.js`. No production code change.
- Full CI rerun required; P46 remains unvalidated until both jobs pass.

 
## P47–P54 — Unified identity and product access foundation — 2026-12-30

### P47 — Shared identity and access architecture
- Established a single person identity keyed by verified issuer+subject and separate organization, facility, membership, role and capability models.
- Added a closed granular permission vocabulary and system role templates. Platform authority is distinct from tenant roles; integration permissions never imply clinical permissions.
- Documented the provider-neutral shared control-plane architecture and preserved prior P9 identity/tenant contracts.

### P48 — Account lifecycle contracts
- Added provider-neutral account service contracts for registration, sign-in/MFA challenge, email verification, password recovery and sign-out.
- Password hashing and credential storage are delegated to the identity provider; Helixis code stores no password. Recovery responses are enumeration-resistant.
- No production provider is selected or configured. The account screens are intentionally not-submitting until issuer, callback, secrets, email delivery, session keys and operational policy are approved.

### P49 — Organization and facility onboarding contracts
- Added organization creation requiring a verified identity. Repository must atomically create a PENDING_REVIEW tenant and initial owner membership; pending organizations grant no product access.
- Added permission-gated facility creation. Concrete persistence and institutional onboarding approval remain adapters/policies to be selected.

### P50 — Membership, invitations and granular RBAC
- Added multi-tenant membership and multi-role permission resolution with active organization and explicit facility scope.
- Added invite creation and acceptance contracts. Invite token is high-entropy, returned once and stored only as SHA-256 digest; acceptance binds verified email and relies on atomic one-time consume in repository adapter.
- Added cross-role isolation and facility-scope tests.

### P51 — Session, MFA and offboarding security contracts
- Added provider-resolved opaque web session validation, Secure/HttpOnly/SameSite=Lax cookie policy, session revocation interfaces and ten-minute step-up checks for sensitive permissions.
- Membership is re-resolved per protected request; sessions do not preserve stale organization authorization. Provider MFA enrollment and production session issuance still require provider configuration.

### P52 — Shared web application shell
- Added central landing page and routes for sign-in, sign-up, verification, recovery, invitation acceptance and dashboard onboarding.
- Preserved the previous synthetic clinical dashboard at /demo. The account UI states clearly that the provider is not configured and does not accept passwords or simulate a successful sign-in.

### P53 — Integration Console authorization
- Added server-side authorization function separating integration/developer permission allow-list from clinical permissions and validating facility scope through active tenant membership.

### P54 — Clinical Workspace authorization
- Added server-side clinical authorization function requiring explicit facility assignment and clinical permission; integration-only permission cannot satisfy clinical access.
- No live clinical endpoint, patient data, EHR/HIS integration, chart writes or autonomous clinical decisions.

**Validation and release boundary**
- Added unit tests for role isolation, identity lifecycle delegation, recovery enumeration resistance, atomic-organization contract, facility permissions, membership and facility scope, invite token handling, session expiry/MFA and independent product authorization.
- These are provider-neutral domain/service contracts plus web shell. They do not establish a live account provider, durable membership/invitation store, session-cookie issuer, API route middleware, identity federation or institutional approval.
- CI pending. P47–P54 are not validated until both quality and PostgreSQL integration jobs pass.

 
#### P47–P54 initial CI parser correction and invitation hardening
- Initial run [#52604818726](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52604818726) failed during lint because newline escape text was accidentally written literally into the account-lifecycle and session-security TypeScript modules. No lint/typecheck/tests/build conclusions could be drawn beyond this parser failure; PostgreSQL integration was still in progress.
- Corrected both modules to contain real line breaks; account service now exposes provider-delegated MFA challenge completion and session validation checks the verified principal timestamps.
- Hardened invitation repository contracts: invitation creation must atomically re-resolve the inviter and reject non-delegable role grants; acceptance binds the verified email plus issuer and subject inside the one-time consume transaction. The raw invitation token is never persisted.
- Full CI rerun required.

 
#### P47–P54 typecheck correction — 2026-12-30
- Corrected run [#52605081912](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52605081912) passed lint, then typecheck found a missing runtime import for the strict role-permission allow-list validator in `organization-access.ts`.
- Added the explicit value import. The PostgreSQL integration job was still running at the time of this entry; full CI rerun required.

 
#### P47–P54 unit-test fixture correction and invitation response hardening
- Run [#52605295552](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52605295552) passed lint and typecheck; PostgreSQL integration passed. The unit suite exposed one test-fixture wiring error: the organization-access test passed the combined fixture object instead of its `memberships` repository. Corrected to pass the explicit repository interface; production resolver unchanged.
- Invitation creation now returns a safe invitation DTO without the stored token digest. The raw random token is returned once; the digest stays repository-side.
- Integration connection authorization and credential rotation now require an explicit in-scope facility target.
- Full CI rerun required.

 
### P46 — Final CI validation and merge confirmation
- Corrected run [#52603416029](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52603416029) passed both required jobs: lint, typecheck, unit tests, production build and PostgreSQL repository integration.
- PR [#57](https://github.com/yourgeekbro/Helixis-AI/pull/57) was externally merged into `main` at `a2f5d9f3a2aab8cf7f1ab05162770c0365916f71`. No merge action was performed here.

### P47–P54 — Final CI validation — 2026-12-30
- Corrected run [#52605622763](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52605622763) passed both required jobs.
- Quality job passed lint, TypeScript typecheck, all unit tests and production build.
- PostgreSQL repository integration job passed.
- PR [#58](https://github.com/yourgeekbro/Helixis-AI/pull/58) remains open and unmerged for review.
- These milestones deliver provider-neutral account lifecycle, organization and permission contracts plus a web portal shell. They do not activate real user registration or sign-in because no identity provider, callback/configuration, email delivery or session deployment is selected. Membership/invitation persistence adapters and protected application API middleware also remain required.
- Vercel preview/deployment is a separate status from GitHub Actions; no deployment success is claimed.

 
## P55 — OIDC server authentication and PostgreSQL session runtime — 2026-12-30
- Added concrete provider-neutral OpenID Connect Authorization Code + PKCE S256 using `openid-client` v6.9.1. Discovery, code exchange and cryptographic ID-token validation remain server-side.
- Added exact HTTPS issuer/app-origin/callback validation, explicit client authentication method (confidential basic/post or public PKCE), signature-algorithm allowlist, recent-authentication checks and minimized issuer/subject identity mapping.
- Added PostgreSQL migration `0008_oidc_sessions.sql` and runtime repository for encrypted one-time OIDC transactions and opaque revocable web sessions. Raw nonce and PKCE verifier are AES-256-GCM encrypted with state-digest AAD; callback consume is atomic; web-session cookies are random and only their SHA-256 digests are persisted.
- Added /api/auth/oidc/start, /api/auth/oidc/callback and POST /api/auth/logout handlers. The sign-in page exposes institutional SSO only when runtime configuration is complete; no local password form is active.
- Added server-side session guards to dashboard, organization, Integration Console and Clinical Workspace placeholder pages. These guards authenticate a person only; tenant membership, facility scope and product permissions remain independent checks.
- Added configuration, ID-token header/claim-mapping, encryption/tamper and PostgreSQL integration tests for concurrency, expiry, digest-only session storage and revocation.
- No IdP vendor or issuer selected; no client registration or deployment secrets configured; no provider-specific self-registration, refresh tokens, durable membership repository, clinical data endpoint, patient data, EHR/HIS, chart writes or autonomous clinical decisions.
- CI pending. Identity-provider configuration, database migration/least-privilege role and institutional security approval remain release gates.

 
#### P55 initial CI lint correction
- Run [#52608203181](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52608203181) installed dependencies, then lint failed because a literal escaped newline was present in the callback route import line. Corrected the route source to use a real line break.
- Also removed an unused destructuring binding in the invitation safe-response mapper. The one-time bearer token remains returned once; its digest is excluded from the public invitation DTO.
- CI rerun required.

 
#### P55 PostgreSQL driver typecheck correction
- Run [#52608426028](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52608426028) passed lint, then TypeScript identified the `pg` driver's generic row constraint at the adapter boundary. Kept the repository's driver-neutral generic interface and moved the cast to the two concrete `pg` query calls only.
- Removed a redundant dynamic hash import in the callback route; the existing Node crypto import is now used for provider-error state consumption.
- Lint passed on this run; typecheck and downstream jobs require a fresh full rerun.

 
#### P55 test-source newline correction
- Run [#52608650092](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52608650092) passed lint and typecheck. Unit tests then found two test files with literal escaped newline characters introduced while adding assertions: the OIDC multi-audience/azp case and the PostgreSQL session-digest assertion.
- Corrected those source files to contain real line breaks. PostgreSQL job reached TypeScript test compilation and stopped on the same syntax errors before running database assertions.
- Full CI rerun required.

 
#### P55 — CI validation and corrections — 2026-12-30
- Final validation run [#52608854774](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52608854774) passed both required jobs.
- Quality job passed lint, TypeScript typecheck, unit tests and production build.
- PostgreSQL integration passed the new OIDC transaction/session migration and repository checks, including concurrent one-time callback consumption, expired state, AES-GCM encrypted transaction material, opaque session token digest storage, session resolution and revocation.
- Initial CI failures were test/source hygiene issues: a literal escaped newline in the callback route import, a redundant invitation DTO destructuring binding, pg generic typing at the concrete driver boundary, and literal escaped newlines in two newly added tests. Each was corrected; the final run is green.
- PR [#59](https://github.com/yourgeekbro/Helixis-AI/pull/59) remains open and unmerged for review.
- Production activation remains blocked until the institution selects/registers its OIDC provider and supplies environment secrets, applies migration 0008 and configures the least-privilege runtime DB role. No provider credentials are committed. No live clinical endpoints or data integrations are enabled.


## P56 — PostgreSQL tenant authorization runtime — 2026-12-30
- Added migration 0009 for tenant-scoped organizations, facilities, system-managed role templates, memberships, membership-role/facility joins and invitation records.
- Enabled and forced PostgreSQL row-level security on every P56 tenant directory table. Each repository operation sets the tenant ID transaction-locally inside its transaction; the server repository does not trust browser-provided roles or an unverified tenant selector.
- Added PostgresOrganizationAccessRepository implementing the organization creation, facility, membership, role and invitation repository contracts. Organization creation atomically creates a PENDING_REVIEW organization, owner membership and fixed role templates; pending organizations remain denied by the normal access resolver.
- Facility creation atomically creates the facility and grants the creator membership its facility scope. Invitations re-resolve the active inviter from PostgreSQL, require organization member/role-management permissions, restrict facilities to the inviter's scope and block owner-role delegation.
- Invitation acceptance validates the verified email, locks and consumes the invitation once, and atomically creates the membership and its role/facility grants. Only the token SHA-256 digest is stored; mismatch, expiry, replay and concurrent acceptance are handled without duplicate membership creation.
- Added a shared PostgreSQL auth database adapter and getPostgresOrganizationAccessRepository server runtime factory. No HTTP endpoint was added.
- Added PostgreSQL integration coverage for pending-organization denial, role template seeding, facility scope, cross-tenant RLS, independent clinical/integration grants, digest-only invitation storage, email mismatch non-consumption, replay and concurrent acceptance, and limited runtime privileges.
- Added docs/postgres-tenant-authorization.md and updated the unified identity access foundation documentation.
- P56 implementation complete and CI-validated in [run #52612442310](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52612442310): lint, TypeScript typecheck, all unit tests, production build and PostgreSQL repository integration all passed. The integration suite used a non-owner, non-superuser, NOBYPASSRLS runtime role with the documented grants. The migration and grants have not been applied to a deployed database. Organization admin APIs/UI, invitation email delivery/revocation, membership suspension/offboarding and membership audit events remain unimplemented.
- No production identity provider, clinical API, patient data, live EHR/HIS connection, chart write or autonomous clinical decision capability is enabled.


## P57 — Organization access lifecycle and administration APIs — 2026-12-30
- Added migration 0010 for tenant-RLS access lifecycle events with forced row-level security, immutable update/delete trigger and SELECT/INSERT-only audit grants.
- Extended the PostgreSQL authorization repository with membership listing, invitation revocation, membership suspension/revocation and access-event listing.
- Invitation creation and acceptance now append lifecycle audit events. Invitation acceptance remains one-time and email-bound.
- Membership suspension/revocation re-resolves the actor's current membership and organization.members.manage permission inside the database transaction, blocks self-change and owner changes, changes the membership state, revokes active web sessions and revokes invitations issued by the offboarded identity in the same transaction.
- Added protected API handlers for invitation creation (returns a bearer token once; mail delivery is not configured), invitation acceptance, invitation revocation, membership listing and membership status changes, plus organization access-event reads.
- Mutating routes require exact Origin match to configured application origin, same-site fetch, JSON schema/size checks where applicable, server-resolved session, tenant membership and permission revalidation.
- Added PostgreSQL integration assertions for organization-admin delegation, pending invitation invalidation on offboarding, one-time revocation, session revocation, owner/self protection, permission denial, access event history and restricted column/table privileges.
- Added docs/organization-access-lifecycle.md and updated the identity and PostgreSQL authorization design records.
- P57 implementation committed to feat/organization-access-lifecycle and CI-validated in [run #52615507267](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52615507267): lint, TypeScript typecheck, all unit tests, production build and PostgreSQL repository integration all passed. The integration suite provisioned a non-owner, NOSUPERUSER, NOBYPASSRLS runtime role with only the documented column/table grants and verified session revocation, audit append-only behavior, invitation invalidation and tenant isolation. Migration 0010 and grants are not applied to deployed infrastructure.
- No institutional IdP activation, patient-data route, live EHR/HIS access, chart write, clinical recommendation or autonomous clinical decision capability is enabled.


#### P57 CI corrections — 2026-12-30
- Initial run [#52614804267](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52614804267) passed lint, typecheck, unit tests and production build; PostgreSQL integration rejected an organization-row SELECT FOR UPDATE because the runtime role correctly has no UPDATE privilege on organizations. Removed that unnecessary organization lock while retaining row locks on actor/target memberships and invitations, which use the approved narrow update grants.
- Follow-up [#52615129279](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52615129279) passed the quality job, then PostgreSQL integration exposed a test-only hash helper error: the synthetic-session fixture passed its value where the hash algorithm was required. Corrected it to use createHash("sha256").update(value).digest("hex").
- Final run [#52615507267](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52615507267) passed both jobs in full. No production authorization policy or schema was weakened to accommodate the test correction.
- PR [#61](https://github.com/yourgeekbro/Helixis-AI/pull/61) remains open and unmerged for review.


## P58 — Organization Administrator Console — 2026-12-30
- Replaced the placeholder organization workspace with a server-rendered access gate and a client-side management console at /organizations/{tenantId}. The page resolves the verified session, current tenant membership, active organization and effective permission set before providing organization data.
- Added a server-side organization overview query for organization metadata and facility metadata. Only active facilities present in the current person's own facility grant are passed to the browser as invitation choices.
- Extended the bounded membership listing with a server-computed isOwner marker derived from the organization owner identity and/or owner system role. The console marks the current membership using the server-resolved membership ID and does not offer self-removal or owner-removal controls; P57 API checks remain authoritative.
- Added bounded invitation listing. The query derives EXPIRED status for past-due pending invitations and returns only normalized email, status, role IDs, facility IDs and dates; it never returns token digests or bearer tokens.
- Added People & invitations interface with fixed system-managed role templates, facility-scope selection, member status/role/facility display, invitation status/revocation, and explicit one-time bearer token display/copy after creation. Invite creation UI is shown only when both organization.members.manage and organization.roles.manage are present.
- Added Access history interface gated by organization.audit.read. It displays the P57 database append-only access event stream without describing it as a cryptographically anchored ledger.
- All browser mutations use the existing P57 same-origin routes; all list requests call server authorization APIs. No browser-supplied role claims or facility scope are trusted.
- Added PostgreSQL integration assertions for organization/facility overview metadata, invitation listing without token digest disclosure, revoked invitation status and owner detection. Added docs/organization-admin-console.md and updated the identity/access architecture notes.
- Added feat/organization-access-lifecycle to the CI pull_request base-branch filter so the stacked P58 pull request receives both quality and PostgreSQL jobs.
- P58 implementation complete and CI-validated in [run #52680348492](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52680348492): lint, TypeScript typecheck, all unit tests, production build and PostgreSQL repository integration passed.
- Invitation email delivery, recipient-facing acceptance UI, organization creation/approval, facility creation/reassignment, owner transfer, custom roles and membership reactivation remain unimplemented.
- No live patient data, EHR/HIS connection, clinical endpoint, chart write, clinical recommendation or autonomous clinical decision capability is enabled.


#### P58 CI correction — PostgreSQL owner marker query — 2026-12-30
- Initial P58 run [#52680129621](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52680129621) passed lint, TypeScript typecheck, unit tests and production build. PostgreSQL integration failed in the newly extended membership listing because the owner-detection EXISTS clause used an incorrect SQL alias in its WHERE predicate.
- Corrected all four owner-membership alias references in both bounded membership-list query variants to match the declared JOIN alias. No privileges, authorization checks or RLS policies were changed.
- PostgreSQL and full CI rerun required.


#### P58 CI correction and final validation — 2026-12-30
- Initial run [#52680129621](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52680129621) passed lint, typecheck, unit tests and production build; PostgreSQL integration exposed an owner-marker query alias mismatch in the new membership listing.
- Corrected the owner membership EXISTS predicate in both bounded query variants to use the same declared owner-membership alias. No RLS policy, database privilege or authorization boundary was weakened.
- Final run [#52680348492](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52680348492) passed both required jobs. Quality passed lint, TypeScript typecheck, unit tests and production build. PostgreSQL integration passed the complete tenant authorization, lifecycle and P58 organization overview/invitation/owner-marker assertions.
- PR [#62](https://github.com/yourgeekbro/Helixis-AI/pull/62) remains open and unmerged, stacked on P57 PR #61.


#### P17 CI correction — encrypted OIDC nonce round trip — 2026-12-30
- PR [#8](https://github.com/yourgeekbro/Helixis-AI/pull/8) failed in CI run [#52682668524](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52682668524). Lint passed; TypeScript typecheck failed because the PostgreSQL OIDC transaction adapter returned a transaction without the required raw `nonce` field. The PostgreSQL job stopped at the same TypeScript compilation error before executing integration assertions.
- The OIDC contract requires both the raw nonce (for ID-token nonce validation) and its digest (for integrity comparison). Updated the encrypted payload to include the raw nonce, restored it on consume, and reject incomplete payloads. The raw nonce remains encrypted at rest; it is never added as a plaintext database column.
- Updated the PostgreSQL integration fixture to include a correctly derived SHA-256 nonce digest, and added an assertion that the raw nonce is not present in ciphertext as plaintext. Updated the migration comment and design documentation to describe the actual encrypted fields.
- No tenant authorization, OIDC provider configuration, clinical route, database deployment, or patient-data access was enabled by this correction. The injected cipher remains deployment-supplied; CI uses only an ephemeral test cipher.
- The corrected implementation at commit `0a7a7f671ebb07d2fc12f5771a31ce430f838ef9` passed [CI run #52683103933](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52683103933): lint, TypeScript typecheck, all unit tests, production build and PostgreSQL repository integration. The Vercel check for that head also returned success. This validates the code correction only; it does not configure or activate an institutional identity provider or production OIDC cipher.


## P59 — Facility Administration and Membership Scope Management — 2026-12-30

- Added migration `0011_facility_scope_administration.sql` to extend tenant-RLS append-only access events with facility targets and facility lifecycle / membership scope event types. The existing immutable trigger and tenant policy are retained. Invitation-acceptance events retain their existing dual invitation/membership target linkage.
- Hardened facility creation so the repository re-resolves the actor's active membership, organization state and active-role permissions inside the creation transaction. The creator receives the facility grant in the same transaction; creation appends a facility audit event.
- Added facility suspension/reactivation with row locking, current actor permission revalidation, own-facility-scope enforcement and strict ACTIVE → SUSPENDED / SUSPENDED → ACTIVE transitions. CLOSED remains terminal.
- Added membership facility grant/revoke deltas. Both member-management and facility-management permissions are required. The repository prevents self/owner changes, restricts every changed facility ID to the actor's own facility grants, permits additions only for active facilities, locks active facility rows against concurrent suspension, preserves grants outside the actor's scope, and appends only the IDs actually changed.
- Added facility-status enforcement to organization access resolution. Suspended facilities keep assignment history but no longer satisfy facility-scoped authorization; reactivation restores existing scope without recreating grants.
- Added protected facility creation/status endpoints and a membership facility-scope endpoint. Mutations retain same-origin, session, tenant, JSON, bounded-input and no-store protections. Repository transactions independently revalidate authorization.
- Extended the organization console with facility creation, facility status controls, a membership facility-scope editor and access-history details. The server page exposes only facilities already assigned to the signed-in administrator's membership; invitation choices include only active scoped facilities.
- Added PostgreSQL integration coverage for facility creation audit, out-of-scope manager denial, non-manager permission denial, membership reassignment, suspension access denial despite retained grant, reactivation, audit payloads and least-privilege facility/membership-facility grants.
- Updated facility administration, organization access lifecycle and unified identity architecture documentation.
- All fixtures remain synthetic. Migration 0011 and runtime grants are CI-tested only and have not been applied to deployed infrastructure. No clinical data, EHR/HIS route, chart write or autonomous clinical decision capability is enabled.
- P59 validation: initial run [#52685392214](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52685392214) passed PostgreSQL integration but exposed an outdated unit-test fixture that omitted the verified principal now required by facility creation. Updated the fixture to supply issuer/subject and assert IANA time-zone validation; no authorization check was relaxed. The corrected run [#52685566450](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52685566450) passed both jobs. The subsequent facility-list visibility hardening was validated by final run [#52685736692](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52685736692): lint, TypeScript typecheck, unit tests, production build and PostgreSQL integration all passed. Vercel independently reported a `build-rate-limit` restriction on this branch; no deployment is claimed. Migration 0011 and its grants remain unapplied to deployed infrastructure.


## P60 — Granular Role and Permission Administration — 2026-12-30

- Added tenant-scoped custom role create, update and retire operations, plus membership role assignment. All mutation paths re-resolve actor identity, active organization/membership and permissions inside the PostgreSQL transaction.
- Custom roles may contain only permissions currently held by the acting role administrator. The platform operations permission is excluded from custom roles. Predefined system roles remain immutable; the organization owner role cannot be assigned through invitations or membership role changes.
- Membership role assignment requires both organization role-management and member-management permissions, blocks self/owner changes, rejects inactive/retired roles and records only actual role-set deltas.
- Invitation creation and acceptance now support custom roles while preserving system-role protection and actor permission delegation for custom roles.
- Added protected role directory/create/update/retire and membership-role assignment API routes, and a Roles & Permissions tab in the organization console.
- Added migration `0012_granular_role_administration.sql` to extend the tenant-RLS append-only access ledger with role target linkage and role lifecycle/assignment event types. Added narrow, documented runtime grants for role-column updates and membership-role deletion; no broad table update/delete or audit mutation grants.
- Added synthetic PostgreSQL integration coverage for custom role creation, forbidden platform permission, custom-role invitation acceptance and retirement protection for in-use roles.
- Facility grants remain independent from role permissions; role assignment does not grant facility access. Existing facility-scope authorization remains separately enforced.
- Validation: initial run identified TypeScript narrowing errors in the create/update role API payloads; the handlers now retain the validator-narrowed request object. Corrected final-tip run [#52687294022](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52687294022) passed lint, TypeScript typecheck, unit tests, production build and PostgreSQL repository integration. Migration 0012 and its runtime grants are not applied to deployed infrastructure. No live clinical data, EHR/HIS integration, clinical endpoint, chart writing or autonomous clinical decision capability is enabled.
- References: [PR #64](https://github.com/yourgeekbro/Helixis-AI/pull/64); [final CI run #52687294022](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52687294022).


## P61 — Organization Onboarding, Verification and Ownership Lifecycle — 2026-12-30

- Added migration `0013_organization_onboarding_ownership.sql` with organization review metadata, a separately provisioned platform-operator allowlist, a platform-only pending review queue, append-only platform review events, and tenant-RLS ownership transfer requests. Existing active/closed organizations receive consistent approved/rejected review metadata during migration.
- New organization creation now inserts the pending organization, initial owner membership, system roles and platform review queue projection in one tenant-scoped transaction. Pending organizations remain inaccessible to all tenant members until platform approval.
- Added platform review queue and decision APIs plus a protected platform verification console. Review authority is based only on an exact issuer+subject record in `helixis_platform_operators`; tenant roles cannot grant platform review. The allowlist has no self-service provisioning route.
- Review decisions require a rationale and are single-use: APPROVE transitions PENDING_REVIEW to ACTIVE; REJECT transitions PENDING_REVIEW to CLOSED and records REJECTED. Both decisions are written to a separate append-only platform review event ledger.
- Added two-party ownership transfer: the current owner requests transfer to an existing active member; the target must accept with their own authenticated identity within 72 hours. The transaction locks the organization/request/memberships and rechecks owner and target before mutation.
- On accepted transfer, the new owner receives the owner system role and replaces their previous role assignments; the previous owner receives the organization-administrator system role while retaining other roles and facility grants. Facility scope is never implicitly expanded. Requests are unique per organization; expired requests are closed before another request can be made.
- Added ownership transfer request/list/accept APIs and controls in the organization administrator console. Tenant append-only access events record request and acceptance.
- Added synthetic PostgreSQL integration assertions for pending access denial, non-operator denial, approval, rejection, duplicate review rejection, ownership transfer, owner role replacement and audit events.
- Runtime grants are narrowly documented in migration 0013 and tested using a non-owner PostgreSQL runtime role. Migration 0013, platform operator provisioning and runtime grants are not applied/configured in deployed infrastructure. No live patient data, EHR/HIS integration, clinical endpoint, chart write or autonomous clinical decision capability is enabled.
- Validation: final implementation run [#52688738587](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52688738587) passed lint, TypeScript typecheck, unit tests, production build and PostgreSQL repository integration, including organization approval/rejection and ownership-transfer assertions. Vercel reports a `build-rate-limit` restriction; no deployment is claimed.
- References: [PR #65](https://github.com/yourgeekbro/Helixis-AI/pull/65); [final implementation CI run #52688738587](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52688738587).


## P62 — Platform Operator Governance and Institutional Verification Evidence — 2026-12-30

- Added migration `0014_platform_operator_governance_evidence.sql` with metadata-only institutional evidence records, issuer/source reference, SHA-256 digest, expiry, review decision metadata and distinct-submitter/reviewer enforcement.
- Added append-only institutional evidence lifecycle events with immutable update/delete rejection.
- Added platform operator change request and approval records for a future controlled enrollment/suspension/reactivation workflow. Requesters cannot approve their own requests; approvals require active platform operators and are unique per reviewer identity.
- Kept platform operator allowlist mutation DBA-only. Migration 0014 adds no application grants and no self-service operator provisioning endpoint. The two-reviewer approval records are a governance foundation only; no production application workflow or automatic allowlist mutation is implemented.
- Evidence document bytes are not stored. Only opaque references and integrity digests are modeled; no upload, arbitrary URL fetch, document store, malware scanning or authenticity verification is claimed. Patient data, clinical documents, credentials and secrets are prohibited from these metadata fields.
- Added `docs/platform-operator-governance-evidence.md` describing the schema, separation of duties, deployment limitations and future requirements.
- Migration 0014 remains CI-only pending institutional DBA review and approved infrastructure. No live patient data, EHR/HIS integration, clinical API, chart write, medical advice or autonomous clinical decision capability is enabled.
- References: P62 implementation PR and final CI evidence to be added after validation.


## P63 — Platform Governance Workflow Validation — 2026-12-30

- Confirmed P62 PR #66 merged and its CI run #52689471022 completed successfully. Subsequent review found that the configured `test:postgres` command did not include the new organization-access integration suite, so P62's migration-specific assertions had not been exercised by that CI job.
- Corrected the P62 migration's malformed dual-approval PL/pgSQL delimiter and final revoke statements; evidence review decisions now explicitly require a non-null rationale.
- Added the PostgreSQL tenant authorization integration test (which applies migrations 0008–0014 and exercises P62 evidence and operator governance assertions) to the `test:postgres` command.
- Added a P63 architecture/validation note. No new runtime grants, self-service platform operator provisioning, evidence upload, or clinical capabilities were introduced.
- P63 CI validation is pending. Do not describe migration 0014 as deployment-ready until the PostgreSQL integration job passes against the corrected migration.


#### P63 CI correction — shared PostgreSQL test isolation — 2026-12-30
- Initial P63 run [#52689777780](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52689777780) passed lint, typecheck and production build but failed the PostgreSQL job: Node's test runner executed three integration-test files concurrently against the same database. Their migration setup and teardown raced, producing missing-table and missing-role errors.
- Changed `test:postgres` to use Node's `--test-concurrency=1`, preserving the existing test files and assertions while serializing suites that share the database. No schema, RLS policy, authorization check or runtime grant was weakened.
- Rerun required; migration 0014 remains CI-only and is not deployment-approved until the serialized PostgreSQL suite passes.


#### P63 CI correction — platform review test actor mapping — 2026-12-30
- Serialized PostgreSQL run [#52690658879](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52690658879) passed lint, typecheck and build and removed the cross-suite database race. The remaining PostgreSQL failure was an integration-test caller mismatch: `reviewOrganization` accepts `actorIssuer` / `actorSubject`, but the test spread an object with `issuer` / `subject`. The operator lookup therefore received undefined identity values and correctly returned `PLATFORM_PERMISSION_DENIED`.
- Updated both approval and rejection test calls to pass the explicit actor identity fields. No production authorization logic, operator allowlist, or permission boundary was changed. A new PostgreSQL CI pass is required before P63 is validated.


#### P63 CI correction — duplicate-review actor authorization — 2026-12-30
- PostgreSQL CI run [#52692287164](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52692287164) passed lint, typecheck, unit tests and production build, but the PostgreSQL suite failed at the duplicate-review assertion. The test attempted the second review using the organization owner's identity, which is not an active platform operator; the repository correctly returned `PLATFORM_PERMISSION_DENIED` before it could evaluate the expected `INVALID_TRANSITION` state.
- Corrected the test to repeat the review using the already-authorized synthetic platform operator. This preserves the intended assertion that a valid operator cannot review an already-decided organization twice. No production authorization behavior or database policy was changed. A fresh PostgreSQL CI run is required.

#### P63 CI correction — invitation and membership lifecycle assertions — 2026-12-30
- PostgreSQL CI exposed an incorrect assertion in the custom-role invitation integration test: `acceptOrganizationInvitation` returns the newly created membership, whose status is `ACTIVE`; the invitation record itself transitions to `ACCEPTED`. The production repository already implemented these distinct states correctly.
- Corrected the test to assert the returned membership is ACTIVE, verify its assigned custom role, and independently query the invitation row to assert ACCEPTED. This strengthens coverage of the intended lifecycle without changing production code or authorization behavior.
- Test correction commit: `066bb5934f917283a4a9f1c62ffd2c94641e8b6f`. A fresh CI run is required; P63 remains unvalidated until all required jobs pass.

#### P63 CI correction — accepted membership return shape — 2026-12-30
- Fresh CI run #52693181299 passed lint, typecheck, unit tests and production build, but PostgreSQL integration failed at the subsequent custom-role membership update assertion. The invitation acceptance API returns an `OrganizationMembership` directly (ACTIVE status and top-level `membershipId`), not a wrapper containing `membership`.
- Updated the remaining test references to use `customAccepted.membershipId`. The test separately asserts the returned membership's ACTIVE status and role IDs, and the persisted invitation's ACCEPTED status. No production code changed.
- Correction commit: `e8c2252413f2c80a6bb400843fe2689e9317eeef`. Await a fresh full CI run before treating P63 as validated.


### 2026-12-30 — P63 PostgreSQL integration: isolate second-tenant fixture

**Failure evidence**
- CI run [#52693858634](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52693858634) passed lint, typecheck, unit tests, and production build; the PostgreSQL integration job failed in `tests/postgres-organization-access.integration.test.cjs` at the second-organization creation assertion.
- PostgreSQL reported SQLSTATE `23505`: duplicate key on `helixis_organizations_pkey`. The same test had already created `tenant-two` earlier for the organization-rejection lifecycle case, then reused `tenant-two` later for a separate cross-tenant isolation case.

**Correction**
- Changed only the later cross-tenant isolation fixture from `tenant-two` to `tenant-three`, including its activation, membership lookup, and isolation assertions. The earlier rejected-organization scenario remains on `tenant-two`.
- No production repository code or migration was changed; the collision was caused by a duplicated test fixture identifier, not PostgreSQL instability.

**Validation / status**
- Committed test correction; a fresh full CI run is required and pending.
- P63 remains open and unmerged until the full PostgreSQL and lint/typecheck/build jobs pass.
- All data in this test remains synthetic. No live clinical endpoint or institutional connection is enabled.

**Next**
1. Inspect the fresh PostgreSQL integration result.
2. If green, record P63 validation and proceed to P64 controlled platform-operator administration and institutional evidence-review workflow design.


## P64 — Controlled Platform Operator Workflow Controls — 2026-12-30

- Added migration `0015_platform_operator_workflow_controls.sql` to enforce seven-day default request expiry, immutable request details, valid state transitions, two-active-operator approval threshold and rejection evidence requirements.
- Serialized approval decisions by locking the request row before validating requester separation, active operator status, pending state and expiry. This prevents late approvals and concurrent approval races.
- Added append-only operator governance events automatically recording request submission and each reviewer decision, including actor identity and rationale. Approval records are immutable.
- Expanded PostgreSQL integration coverage for event attribution/order, immutable request and approval data, invalid state transitions, post-resolution approval denial and expired-request denial.
- Updated the governance documentation. No application grants, operator allowlist writes, self-service provisioning, institutional evidence upload, clinical endpoint or patient-data capability were introduced.
- Validation is pending fresh CI on the P64 branch. P64 is not complete until PostgreSQL integration and lint/typecheck/build both pass.


### P64 PostgreSQL CI correction — 2026-12-30

- CI run #52696254963 passed lint, typecheck and build but failed PostgreSQL integration because the REQUESTED audit event had been placed in a trigger function attached only to UPDATE/DELETE.
- Added a dedicated AFTER INSERT trigger and function to append the request-submission event after the request row exists. Approval event handling remains unchanged.
- Fix commit: d7247b5. Fresh CI is required; P64 remains incomplete until both jobs pass.


### 2026-12-30 — P64 PostgreSQL migration delimiter correction

**Validation failure and root cause**
- CI run [#52696876119](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52696876119) completed: lint/typecheck/build passed; PostgreSQL repository integration failed while applying migration 0015.
- PostgreSQL reported a syntax error at the submission-trigger function because its PL/pgSQL body used a single-dollar delimiter (`AS $` / `$;`) rather than the paired dollar-quote delimiter (`AS $$` / `$$;`). The P64 test cases did not execute past migration setup.

**Correction**
- Corrected both delimiters in `db/migrations/0015_platform_operator_workflow_controls.sql`.
- Commit: `a61993cf0a9996bf2f9c2d660a218707c880ae84`.

**Validation status and limitations**
- The SQL correction is committed; a fresh CI run is required. P64 remains unvalidated until the PostgreSQL integration job and lint/typecheck/build job both pass.
- No operator allowlist mutation, runtime grants, clinical endpoint, patient data access, or production deployment is introduced.

**Next**
1. Verify the fresh CI run and inspect any further PostgreSQL failures before marking P64 validated.
2. Keep PR #68 open and unmerged unless the user explicitly authorizes merging.


### 2026-12-30 — P64 follow-up: corrected SQL delimiter and CI diagnosis

- CI run [#52698148571](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52698148571): lint/typecheck/build passed; PostgreSQL integration failed applying migration 0015 at the submission-trigger function. The committed migration still contained the single-dollar delimiter, so the earlier delimiter-fix commit did not change the actual SQL file. This was verified directly against the branch file and PostgreSQL statement log.
- Corrected the exact function delimiter lines in `db/migrations/0015_platform_operator_workflow_controls.sql` to `AS $$` and `$$;`.
- Corrective commit: `10ca2f6e85d18714bc97055e8dc18dc409e75956`.
- The PostgreSQL test did not proceed past migration setup, so no P64 behavior assertions are validated by this run. Other PostgreSQL errors in service logs are from intentionally failing assertions in unrelated integration suites and are not the root failure.
- Fresh CI is required. P64 remains unvalidated; PR #68 remains open and unmerged. No runtime grants, operator allowlist changes, clinical endpoint, patient data, or deployment is enabled.


### P64 validation confirmed — 2026-12-30

- Fresh workflow run [#52698838977](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52698838977) completed successfully on commit `10ca2f6e85d18714bc97055e8dc18dc409e75956`.
- Both required jobs passed: lint/typecheck/build and PostgreSQL repository integration. P64's migration setup and governance assertions are now validated in CI.
- PR #68 remains open and unmerged; no merge authorization was given.

## P65 — DBA-controlled platform operator provisioning and revocation — 2026-12-30

- Added migration `0016_platform_operator_dba_provisioning.sql` with a dedicated non-login executor role and a narrowly scoped security-definer application function for approved ENROLL, SUSPEND and REACTIVATE requests.
- The function locks the request and serializes all allowlist mutations, revalidates two distinct currently active reviewers at application time, enforces target-state preconditions, and preserves at least two active platform operators.
- Allowlist mutation, immutable provisioning-event insertion and request transition to APPLIED are atomic. Replay and duplicate-enrollment attempts are rejected.
- Provisioning audit records capture the database session role, executor role, target/action, timestamp and a constrained change-ticket reference. Human attribution remains dependent on institution-controlled database authentication/audit logs.
- No application runtime EXECUTE privilege, direct allowlist DML grant, or DBA-group membership is created. Institutional DBAs must explicitly grant EXECUTE to an approved DBA group after review; the migration remains CI-only and is not deployed.
- Expanded PostgreSQL integration coverage for runtime privilege denial, ENROLL/SUSPEND/REACTIVATE, replay, duplicate target and immutable audit events.
- Validation: workflow run [#52700091552](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52700091552) passed both required jobs on implementation commit `19ddab737d962fc88f7019af8fca936a9ef0dbe6`: PostgreSQL repository integration and lint/typecheck/unit tests/production build. P65 implementation is CI-validated.
- No live clinical endpoint, patient data, EHR/HIS integration, chart-write capability or autonomous clinical decision capability is introduced.


## P66 — Platform Operator Recertification and Emergency Recovery — 2026-12-30

- Added migration `0017_platform_operator_recertification_recovery.sql`.
- Added time-bounded recertification cycles and per-operator assignments. Operators self-attest using opaque evidence references and SHA-256 digests; a distinct currently active operator must confirm or reject with rationale. Assignment and evidence fields are immutable after submission, and audit events are append-only.
- Added a derived status view that surfaces overdue attestations without automatically suspending or changing operator access.
- Added a separate DBA-managed institutional recovery-custodian allowlist, independent of the platform-operator allowlist. Emergency ENROLL/REACTIVATE requests require institutional evidence metadata, a 24-hour expiry, requester/reviewer separation and two distinct active recovery custodians.
- Added a dedicated NOLOGIN recovery executor and narrowly scoped security-definer application function. It revalidates custodians at execution, serializes allowlist changes with the P65 advisory lock, and records immutable DBA-session/change-reference provisioning evidence. The workflow remains unavailable to the application runtime; an institution must explicitly grant execution to its approved DBA group.
- Expanded PostgreSQL integration tests for recertification transitions, independent review, overdue visibility, immutable events, emergency recovery with zero active platform operators, replay rejection and runtime privilege denial.
- Validation: workflow run [#52702209544](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52702209544) passed both PostgreSQL repository integration and lint/typecheck/unit tests/production build on implementation commit `7548b19cdf59b2b26919d00b3fa051455625c3fb`. P66 is CI-validated on that commit; a fresh run will validate this engineering-log update.
- No institutional recovery custodians, DBA grants, live clinical endpoints, patient data, EHR/HIS integration or chart writes are provisioned.


## P67 — Platform Governance Monitoring, Expiry Automation and Operational Alerts — 2026-12-30

- Added migration `0018_platform_governance_monitoring_alerts.sql`.
- Added an institution-configured, DBA-managed minimum active-operator quorum policy. The health view reports `NOT_CONFIGURED`, `AT_OR_ABOVE` or `BELOW_THRESHOLD`; no universal quorum threshold is assumed and no automatic operator suspension occurs.
- Added a read-only governance health view covering active operator count, configured quorum, overdue and due-soon recertifications, pending/expiring/expired recovery requests, and approved-but-expired recovery requests.
- Added a controlled expiry function that marks only expired PENDING recovery requests as EXPIRED and writes an immutable database-session-attributed lifecycle event. APPROVED-but-expired requests remain visible and cannot be applied; they are not silently rewritten.
- Added an idempotent metadata-only alert outbox for overdue recertifications, expiring/expired recovery requests, approved-but-expired recovery requests and quorum breaches. Stable deduplication keys prevent repeated refreshes from generating duplicate alerts.
- Added a dedicated NOLOGIN governance executor. Expiry and alert-refresh functions are not executable by PUBLIC or the web/auth runtime; an institution must explicitly grant them to an approved DBA/operations group.
- Expanded PostgreSQL integration tests for quorum health, expiry event immutability, alert generation/deduplication, quorum warnings and runtime privilege denial.
- No scheduler, notification provider, delivery worker, operator auto-suspension, institutional policy threshold, DBA grant or production deployment is configured. Alert delivery is not implemented; the outbox is a durable integration boundary only.
- No live clinical endpoint, patient data, EHR/HIS integration, chart writes or autonomous clinical decision capability is introduced.

- P67 PostgreSQL integration cleanup hardening: check whether the per-run organization-auth role still exists before `DROP OWNED BY`; keep `DROP ROLE IF EXISTS` as the final cleanup step. This prevents teardown from failing when the role has already been removed. Awaiting CI validation.

- P67 CI follow-up: migration `0018` now drops its named recovery-event decision constraint if it already exists before recreating it. PostgreSQL CI exposed a duplicate-constraint failure when the migration ran against a database where that named constraint was already present. Revalidation required.

- P67 CI follow-up: PostgreSQL integration exposed a missing `SELECT` privilege on the alert outbox conflict-target column. The SECURITY DEFINER alert refresh function inserts with `ON CONFLICT (dedupe_key) DO NOTHING`; the governance executor now receives column-scoped `SELECT (dedupe_key)` in addition to INSERT. This is limited to deduplication and does not grant alert browsing. Revalidation required.


## P68 — Audited Platform Governance Alert Acknowledgement — 2026-12-30

- Added migration `0019_platform_governance_alert_acknowledgement.sql`.
- Added a narrowly scoped SECURITY DEFINER acknowledgement function. It locks the alert row, requires a currently ACTIVE platform operator, accepts only PENDING or DELIVERY_FAILED alerts, and records a non-empty rationale.
- Added issuer/subject attribution and rationale fields to acknowledged alerts, plus a separate append-only acknowledgement event ledger.
- Hardened alert lifecycle mutation so acknowledged records cannot subsequently be changed. Duplicate acknowledgement/replay is rejected.
- Extended PostgreSQL integration coverage for successful acknowledgement, actor attribution, rationale, replay denial, immutable alert/event history and application-runtime privilege denial.
- No application runtime grants, alert dispatcher, notification provider, scheduler, delivery worker or production deployment is introduced. Acknowledgement does not imply delivery or remediation.
- All fixtures are synthetic. No live clinical endpoint, patient data, EHR/HIS integration, chart writes or autonomous clinical decisions are enabled.


### P68 CI correction — 2026-12-30

- First CI run exposed a malformed escaped newline in the PostgreSQL integration test privilege assertions. Replaced it with a real source newline.
- The acknowledgement scenario was initially positioned after the test suspended every active platform operator. Moved it before the suspension so the active-operator authorization precondition is tested correctly.
- Initial CI failed before migration execution in that test file; migration-level behavior remains subject to the rerun.


## P68 CI follow-up — cleanup syntax correction
- The rerun exposed a second malformed literal `\\n` in the PostgreSQL integration test cleanup block, which prevented the test module from parsing and also caused the unit-test runner to fail when loading that file.
- Replaced the literal backslash-n with a real source newline. No test behavior or migration logic was changed in this correction.
- Commit: `e363d107e49a7dc8fc02e9c25d89c278aa531038`.
- P68 remains unverified until PostgreSQL integration, lint, typecheck, unit tests, and production build all pass in CI.


## P68 CI follow-up — create alert fixture before acknowledgement
- The next PostgreSQL run passed all application checks but failed because the acknowledgement test selected a PENDING alert before invoking the explicit P67 alert-refresh function. The outbox is intentionally not populated by a scheduler or trigger; refresh is an explicit DBA/operations action.
- Updated the integration test to call `helixis_refresh_platform_governance_alerts()` after creating an overdue synthetic recertification fixture, assert that at least one alert was emitted, and then acknowledge the resulting PENDING alert.
- This preserves the production boundary: no scheduler, dispatcher, notification provider, or runtime grants are added.
- Commit: `930b5ee313e41647772cfd9615e12d8d5e2b6a88`.
- P68 remains unverified until PostgreSQL integration and all other CI gates pass.


### P68 PostgreSQL fixture correction
- The first P68 integration run reached the acknowledgement assertion but found no PENDING alert. The P67 alert outbox is intentionally populated only by the explicit operations refresh function; it is not auto-populated by recertification writes.
- Updated the synthetic PostgreSQL test to explicitly invoke `helixis_refresh_platform_governance_alerts()` after creating the overdue synthetic recertification, assert that at least one alert was emitted, and then acknowledge the generated PENDING alert.
- This preserves the production boundary: no scheduler or automatic dispatcher is introduced. P68 remains incomplete until PostgreSQL integration and the full CI gate pass.


### P68 follow-up: PostgreSQL alert count assertion
- CI run 52732492659 passed six of seven PostgreSQL integration tests. The remaining failure was a legacy P67 assertion requiring at least three newly inserted alerts in one refresh.
- The outbox uses stable dedupe keys and the refresh function returns only rows newly inserted during that invocation. The test independently verifies that RECERTIFICATION_OVERDUE, RECOVERY_REQUEST_EXPIRING and RECOVERY_REQUEST_EXPIRED records exist, so the hard-coded emitted-count threshold was redundant and brittle.
- Relaxed the count assertion to require at least one new alert while retaining the per-type assertions and second-refresh idempotency check. P68 remains unverified pending a complete passing CI run.


## P69 — append-only governance-alert follow-up evidence — 2026-12-30

**Goal**
- Preserve accountable operational follow-up after an alert has been acknowledged, without treating acknowledgement as remediation.

**Changes**
- Added migration `0020_platform_governance_alert_followup_evidence.sql` and table `helixis_platform_governance_alert_followups`.
- Added four explicit follow-up types: `INVESTIGATION_STARTED`, `REMEDIATION_REPORTED`, `FALSE_POSITIVE_REPORTED` and `ESCALATED`.
- Follow-up records require an active platform operator, a rationale and an already-acknowledged alert. Optional evidence reference and SHA-256 digest must be supplied as a pair.
- Follow-up history rejects UPDATE and DELETE. A narrowly scoped SECURITY DEFINER function is owned by the existing NOLOGIN governance executor; PUBLIC and application runtime receive no execution or table privileges.
- Added PostgreSQL integration coverage for event attribution, evidence metadata, immutable history, incomplete evidence and inactive actor rejection.
- Updated `docs/platform-operator-governance-evidence.md`.

**Safety and limitations**
- `REMEDIATION_REPORTED` is explicitly an operator-reported disposition, not independent verification or proof that remediation occurred.
- No evidence bytes, patient data, notification delivery, scheduler, production grant, clinical endpoint, EHR/HIS integration or chart-write capability is introduced.
- Migration remains CI-only pending review and institutional DBA deployment.

**Validation**
- Validated by CI run 52735088749: PostgreSQL integration and lint/typecheck/unit tests/production build all passed. PR #73 was subsequently merged to main at commit `e6e3328bcfd0e9e09a93e07caf163fee3ed69ef9`.

**Next**
- P70 should extend governance alert lifecycle controls only after P69 passes CI; preserve the separation between reported follow-up and independently verified closure.

- **P69 CI failure diagnosis and correction (2026-12-30):** The PostgreSQL integration test applied migrations only through 0019, so the P69 function/table were absent when the new assertions ran. Added migration 0020 to the integration setup and added the follow-up table to teardown ordering. This was a test harness omission, not a reason to weaken the SQL assertions. Fresh CI is required before P69 is complete.


## P69 validation and merge — 2026-12-30

- PostgreSQL repository integration passed in CI run 52735088749.
- Lint, typecheck, unit tests and production build passed in the same run.
- PR #73 was subsequently merged to main by the repository owner; merge commit: `e6e3328bcfd0e9e09a93e07caf163fee3ed69ef9`.
- The P69 migration remains a reviewed, CI-tested schema change only; it has not been deployed by this work.

## P70 — independent governance-alert remediation verification — 2026-12-30

**Goal**
- Distinguish operator-reported remediation from an independent assessment by another active platform operator.

**Changes**
- Add migration `0021_platform_governance_alert_independent_verification.sql` with an append-only verification ledger linked to a P69 `REMEDIATION_REPORTED` follow-up.
- Support explicit `VERIFIED`, `NOT_VERIFIED` and `INCONCLUSIVE` outcomes, verifier issuer/subject, rationale and optional paired opaque evidence reference/SHA-256 digest.
- Require a currently ACTIVE platform operator who is not the remediation reporter. Lock the follow-up row while recording the assessment.
- Reject UPDATE and DELETE; expose the SECURITY DEFINER write function only through the dedicated NOLOGIN governance executor, with no PUBLIC or application-runtime grants.
- Extend PostgreSQL integration tests for successful independent verification, self-verification denial, immutable history and the invariant that verification does not change alert status.

**Safety and limitations**
- Verification is an operator assessment under the institution's process, not cryptographic proof that evidence is authentic, proof of delivery, or a clinical safety determination.
- A verification result does not close, suppress, or otherwise mutate the alert. No scheduler, notification delivery, clinical endpoint, patient data, EHR/HIS integration or chart write is enabled.
- Evidence bytes remain outside PostgreSQL in an institution-approved evidence store. Migration remains CI-only pending review and institutional DBA deployment.

**Validation**
- Pending PostgreSQL integration and lint/typecheck/unit/build CI on the P70 implementation commit. Do not mark P70 complete until both required CI jobs pass.


### P70 CI failure diagnosis and correction — 2026-12-30

- CI run 52736126108: lint, typecheck, unit tests and production build passed; PostgreSQL repository integration failed.
- Exact failure: `An active platform operator is required to verify reported remediation` at the P70 integration assertion.
- Root cause: the P69 follow-up was submitted by `independent-reviewer`, but the P70 success fixture attempted to verify it as `owner-1`. The test fixture had not provisioned `owner-1` as a platform operator. This was not a reason to weaken the database's active-operator guard.
- Corrected the P70 success fixture to use the already-provisioned active `independent-reviewer-2`, distinct from the P69 reporter. The explicit self-verification rejection continues to use `independent-reviewer`.
- Required next validation: fresh PostgreSQL integration and lint/typecheck/unit/build CI. P70 remains incomplete until both pass.


### P70 PostgreSQL privilege correction — 2026-12-30

- CI run 52737237018: lint, typecheck, unit tests and production build passed; PostgreSQL integration failed in the tenant-authorization integration test when the P70 SECURITY DEFINER function attempted `SELECT ... FOR UPDATE` on the P69 follow-up row.
- PostgreSQL requires both SELECT and UPDATE privilege for `SELECT ... FOR UPDATE`. P70 already granted table SELECT to the dedicated NOLOGIN governance executor, but did not grant the additional row-lock privilege.
- Added only column-scoped `UPDATE (followup_id)` to the governance executor on the P69 follow-up table. The existing BEFORE UPDATE/DELETE immutable-history trigger remains in force; no table-wide UPDATE grant or application-runtime grant was added.
- The prior CI run's active-operator fixture correction remains in place. The latest failing assertion is the database privilege requirement, not the active-operator check.
- Required next validation: rerun PostgreSQL repository integration and lint/typecheck/unit/build. P70 remains incomplete until both jobs pass.


## P70 validation and merge — 2026-12-30

- PR #74 was merged to main at commit `7cc7602b60ffcc6654e49fd111c0faf4c388830d`.
- CI run 52737907950 passed PostgreSQL repository integration and lint/typecheck/unit tests/production build.
- The final PostgreSQL correction grants only column-scoped UPDATE on the P69 follow-up key to permit `SELECT ... FOR UPDATE`; immutable-history enforcement remains in place.
- P70 is CI-validated. Migration 0021 remains undeployed pending institutional DBA review and deployment.

## P71 — controlled governance-alert resolution — 2026-12-30

**Goal**
- Add a formal, auditable resolution record after independent verification without mutating the immutable acknowledged alert.

**Changes**
- Add migration `0022_platform_governance_alert_controlled_resolution.sql` with a separate append-only resolution ledger linked to the alert, remediation follow-up and P70 verification.
- Permit resolution only from the latest `VERIFIED` assessment. A later `NOT_VERIFIED` or `INCONCLUSIVE` assessment invalidates an earlier VERIFIED assessment for resolution purposes.
- Require a currently ACTIVE resolver distinct from both the remediation reporter and independent verifier.
- Enforce one resolution record per alert and preserve paired optional evidence-reference/SHA-256 metadata.
- Serialize resolution against P70 follow-up-locked assessment writes, and reject any new verification append after resolution. Keep the alert row and its ACKNOWLEDGED status unchanged. Deny PUBLIC/application-runtime function and table privileges.
- Extend PostgreSQL integration tests for negative and inconclusive assessments, stale verification, actor separation, inactive resolver, immutable resolution history, duplicate resolution and unchanged alert state.

**Safety and limitations**
- Resolution is an institutional governance record based on an operator assessment, not proof of evidence authenticity, delivery, remediation quality or clinical safety.
- No alert auto-closure, scheduler, notification delivery, production grant, clinical endpoint, patient data, EHR/HIS integration or chart write is enabled.
- Migration remains CI-only pending review and institutional DBA deployment.

**Validation**
- Pending PostgreSQL integration and lint/typecheck/unit/build CI. P71 is not complete until both required jobs pass.


### P71 CI correction — PostgreSQL migration setup — 2026-12-30

- CI run 52739430332 passed the quality job but PostgreSQL integration stopped before P71 assertions: the test attempted to inspect the new resolution function's privileges before applying migration 0022.
- Added migration 0022 to the PostgreSQL integration setup and added the resolution table to teardown ordering. The failure was test setup ordering; it did not exercise or invalidate the P71 SQL behavior.
- A fresh run is required. P71 remains incomplete until PostgreSQL integration and lint/typecheck/unit/build both pass.


### P71 CI failure diagnosis and SQL correction — 2026-12-30

- CI run 52739662891: lint/typecheck/unit/build passed; PostgreSQL integration failed while applying migration 0022.
- Root cause 1: the P71 verification-after-resolution trigger function used mismatched dollar-quote delimiters. Corrected the function body to use matching `$$` delimiters.
- Root cause 2: the resolver locks the P69 follow-up row with `SELECT ... FOR UPDATE`, so PostgreSQL requires column-scoped UPDATE privilege on `followups.followup_id`, not on the P70 verification table. Corrected the grant to the P69 follow-up key; immutable-history trigger remains active and no application-runtime grant is added.
- Correction committed as `1ea1581db9cc56b7ee98642236c4d891244df3e4`. A fresh full CI run is required; P71 remains incomplete until both required jobs pass.


### P71 follow-up correction — 2026-12-30

- CI run 52741061660 confirmed the verification-after-resolution trigger still had single-dollar delimiters; the earlier attempted edit had not changed the migration content. Corrected the exact function block and verified the updated file content before committing.
- SQL correction commit: `e939bbae3595934e880f0f6f5bfe186afd8967be`. The prior follow-up-key column-scoped UPDATE grant is present in the migration.
- Fresh PostgreSQL integration and quality/build CI are required. P71 remains incomplete until both pass.


## P71 validation and merge — 2026-12-30

- PR #75 merged to `main` at merge commit `9829b0a334a7ae619196c80a8b6d5e7b430ba6af`.
- CI run 52741450006 passed PostgreSQL repository integration and lint/typecheck/unit tests/production build.
- The final migration correction uses matching PostgreSQL dollar-quote delimiters for the verification-after-resolution guard; the follow-up row-lock grant remains column-scoped.
- P71 is CI-validated. Migration 0022 remains pending institutional DBA review and deployment; it has not been deployed to a live clinical environment.

## P72 — derived governance-alert lifecycle projection — 2026-12-30

**Goal**
- Provide a consistent read-only lifecycle status that reflects P71 resolution without mutating the immutable P68 alert record.

**Changes**
- Add migration `0023_platform_governance_alert_lifecycle_projection.sql` with a security-barrier view joining the immutable alert outbox to its append-only resolution ledger.
- Derive `lifecycle_status=RESOLVED` only when a P71 resolution record exists; otherwise preserve the source alert status. Expose `source_status` separately so consumers can distinguish the original acknowledged state from the derived lifecycle state.
- Include resolution attribution and links to the follow-up and independent verification records.
- Grant view SELECT only to the dedicated NOLOGIN governance executor; revoke PUBLIC access and do not grant application-runtime access.
- Extend PostgreSQL integration tests to verify the RESOLVED projection, preserved ACKNOWLEDGED source status, linked resolution metadata, and denial of application-runtime SELECT.

**Safety and limitations**
- RESOLVED is a governance workflow projection, not proof of evidence authenticity, remediation quality, delivery, or clinical safety.
- The projection does not update or close the source alert and does not enable clinical endpoints, patient-data access, EHR/HIS integration, chart writes, schedulers, or notification delivery.
- Migration 0023 is CI-only pending review and institutional DBA deployment. All test identities and evidence references remain synthetic.

**Validation**
- CI run 52742079432 passed both required jobs: PostgreSQL repository integration, and lint/typecheck/unit tests/production build.
- P72 is CI-validated on implementation commit `afc3a7ed7c92485147b2701dd05c3a0400f1bb4c`. PR #76 remains open for review; migration 0023 is not deployed and remains pending institutional DBA review.


## P72 merge-status correction — 2026-12-30

- The final P72 pull request, #76, was merged to main at merge commit 16897b3a3d51f6bfb5016608d63632d34269b82c.
- The final PR workflow run 52742299919 passed both required gates: PostgreSQL repository integration, and lint/typecheck/unit tests/production build.
- The Vercel status remained a separate build-rate-limit failure; it is not a GitHub CI failure and is not recorded as a successful deployment.
- Migration 0023 remains a CI-tested schema change pending institutional DBA review/deployment. No live clinical endpoint or production connection is enabled.

## P73 — durable tenant-scoped integration onboarding registry — 2026-12-30

**Goal**
- Persist integration registration metadata and lifecycle history behind tenant isolation, with atomic idempotency and append-only enforcement.

**Changes**
- Add migration \`0024_durable_integration_onboarding_registry.sql\` for immutable integration registration identity and a separate append-only lifecycle event ledger.
- Enable and FORCE row-level security on both tables using transaction-local \`helixis.tenant_id\`; revoke PUBLIC privileges. Runtime grants are deployment-provisioned and should be limited to SELECT/INSERT.
- Add a database trigger that serializes lifecycle writes, enforces registration/version sequencing and the lifecycle transition graph, and blocks PRODUCTION activation/resumption until the P74–P78 operational release gates have been established.
- Add \`PostgresIntegrationRegistryRepository\` with transaction-local tenant scoping, advisory-lock serialization, registration idempotency, optimistic version checks, immutable identity checks and conflicting-replay denial.
- Add PostgreSQL integration coverage for tenant isolation, registration creation/replay, event projection, lifecycle append/replay, stale versions, conflicting idempotency keys, append-only denial and production activation blocking.
- Add the new PostgreSQL test to \`npm run test:postgres\`.
- Add \`docs/integration-onboarding-persistence.md\` with the trust boundary and proposed P74–P78 sequence.

**Safety and limitations**
- This is control-plane metadata only. No credential value/reference, connector payload, patient data, source endpoint, connector execution, sync worker, clinical endpoint or chart-write capability is introduced.
- ACTIVE is a registry lifecycle state, not proof a connector process is running or authorized to access a source system.
- Production activation is blocked in the database for this milestone. The next milestones must not remove that guard without verified operational evidence and an explicit institution-approved release path.
- All tests use synthetic identifiers and metadata. Migration 0024 is not deployed.

**Validation**
- CI run 52744441576 passed both required gates: PostgreSQL repository integration, and lint/typecheck/unit tests/production build.
- P73 is CI-validated on implementation commit `825a1e577d64b754817ef0c21435104ab655e5c5`. PR #77 remains open for review/merge; migration 0024 is not deployed.



## P73 merge and main-branch validation — 2026-12-30

- PR #77 was merged to main by the repository owner at merge commit 0c2c0ff500497bbe090f972c7478bd4643a3d5b5.
- PR CI run 52744683368 passed PostgreSQL integration and lint/typecheck/unit tests/production build on the P73 implementation plus engineering-log validation commit.
- Post-merge main CI run 52745194207 also passed both required jobs.
- The Vercel status remained separately rate-limited; no successful deployment is inferred. Migration 0024 remains undeployed pending institutional DBA review.

## P74 — durable institutional connection authorization — 2026-12-30

**Goal**
- Persist institution-owned connector authorization independently from platform publisher certification, with append-only suspension, resumption and revocation history.

**Changes**
- Add migration \`0025_institutional_connection_authorization_persistence.sql\` with immutable tenant-scoped authorization records, normalized capability grants and an append-only lifecycle event ledger.
- Bind each grant to the exact P73 registration, tenant, organization, facility set, publisher, integration and connector version; retain the artifact digest and capability-level grant subset validated by the P41 pure decision.
- Store only a non-secret external credential locator (provider class, opaque reference and version). No credential value is accepted or stored.
- Derive current status from the latest lifecycle event and expiry; enforce one unexpired non-revoked authorization per registration.
- Add forced RLS, PUBLIC privilege revocation, immutable mutation triggers, registration/authorization advisory locks, grant sealing after initial authorization, and database lifecycle/version/expiry checks.
- Add \`PostgresInstitutionalConnectionAuthorizationRepository\` with server-supplied actor context, transaction-local tenant scoping, idempotent creation, immutable identity checks, status projection, history reads and optimistic transition appends.
- Extend the P41 domain contract with state versions and institution-managed SUSPEND/RESUME/REVOKE decisions. Management requires a separately resolved institutional connection management capability.
- Add pure and PostgreSQL integration coverage for scope denial, idempotency, current-authorization uniqueness, suspension/resumption/revocation, stale versions, tenant RLS and append-only controls.
- Update \`npm run test:postgres\` and add \`docs/institutional-connection-authorization-persistence.md\`.

**Safety and limitations**
- Publisher certification and institution authorization remain separate decisions and revocation paths.
- P74 does not authenticate institutional actors, verify publisher-certification signatures/revocation feeds, retrieve secrets, connect to source systems, run connectors, ingest source records, or expose clinical routes.
- Credential locators are sensitive metadata and require narrow institutional database access. No credential-manager adapter or encryption/key-management integration is selected by this milestone.
- P73 production activation remains blocked; P74 cannot activate a production connector. All test identities and evidence references are synthetic. Migration 0025 is not deployed.

**Validation**
- CI run 52746903778 passed both required gates on implementation commit `e3e3ec1d5a8ca06e25babf500ec34d741075b73d`: PostgreSQL repository integration, and lint/typecheck/unit tests/production build. P74 is CI-validated; PR #78 remains open for review/merge. Migration 0025 is not deployed.

## P75 — combined integration onboarding preflight — 2026-12-30

**Goal**
- Compose P40 publisher certification, P41 institution authorization, P43 offline sandbox-conformance evidence and the P73 registration into one deterministic, read-only preflight decision.

**Changes**
- Add `evaluateIntegrationOnboardingPreflight` to bind the exact registration, tenant, organization, facility set, publisher, integration, connector version, artifact digest, manifest digest, certification, authorization and synthetic sandbox execution/receipt.
- Derive the required capability set from the persisted institutional authorization grants rather than trusting a caller-supplied capability list. Require each grant's scopes, resource types and authentication methods to remain within the exact manifest declaration and require publisher certification for every institution-granted capability.
- Extend the P43 conformance contract to accept an explicit required capability subset while preserving the legacy default of all declared manifest capabilities. Reject observed operations outside the institution-authorized subset, even when declared or platform-certified.
- Bind the synthetic source receipt to the exact P73 registration ID and P74 authorization ID; retain artifact, receipt, event-chain and replay-claim checks.
- Return a deterministic PREFLIGHT_PASSED/BLOCKED result with issue codes and, only on success, an immutable scope/evidence binding. The result explicitly reports productionActivationAllowed=false.
- Add adversarial synthetic tests for capability narrowing, unauthorized observed operations, manifest-digest mismatch, facility mismatch, registration/authorization receipt binding, invalid grants, suspended registration, non-synthetic evidence, malformed evidence and expired authorization.
- Add `docs/combined-integration-onboarding-preflight.md` and update the P73–P78 onboarding sequence documentation.

**Safety and limitations**
- P75 is a pure offline evaluator; it does not persist preflight results, mutate registration/authorization, retrieve credentials, connect to endpoints, execute artifacts, ingest source data or expose clinical routes.
- P75 consumes the manifest digest and certification/authorization/sandbox evidence as trusted service inputs. It does not verify publisher or runner signatures, trust-key revocation, runner identity or durable nonce replay protection; those remain P76 work.
- The sandbox report is not proof of enforced isolation. All test identities, manifests, receipts and evidence are synthetic. P73's database-level production activation block remains intact. No live patient data, EHR/HIS connection, chart writes or autonomous clinical decisions are enabled.
- P74 PR #78 remains open and unmerged; this P75 branch is intentionally stacked on the P74 branch so it cannot be merged independently of its prerequisite.

**Validation**
- CI run 52749399715 (attempt 3) passed PostgreSQL repository integration and lint/typecheck/unit tests/production build on P75 implementation head `58ebdfe0ae64e6049d9f6534ad300031d70c1b6`. This is implementation-head validation; the subsequent engineering-log-only head is rechecked separately.
- PR #79 targets main to match the workflow's pull-request branch allowlist; the P75 head retains P74 ancestry, and PR #78 must merge first.

## P76 — trusted sandbox operational validation — 2026-12-30

**Goal**
- Bind the P44 Ed25519 runner attestation and P45 durable trust/replay records to the P43 conformance result and exact P73/P74 integration scope.

**Changes**
- Extend `PostgresSandboxRunnerTrustRepository` with `verifyAttestation`, which reads the authoritative runner key and revocation state, verifies the signed evidence and consumes its nonce within one database transaction.
- Use a per-(issuer,key ID) PostgreSQL advisory transaction lock for both trusted verification and key revocation. If revocation commits first, verification sees the revoked key; if verification holds the lock first, successful nonce consumption commits before revocation proceeds.
- Preserve P45's append-only key history and nonce primary key. No new migration is required; the trusted registry and durable nonce table remain platform control-plane records.
- Strengthen P44 time validation so an attestation's issue time must fall inside its trusted key validity interval; reject invalid TTL/skew policy values.
- Add `validateTrustedSandboxOperationalEvidence`, requiring the transactional trust-service contract and combining signature/replay verification with manifest validation, current publisher certification, institution-authorized capability subset, exact facility/registration/authorization receipt binding and P43 conformance.
- Return an immutable trusted operational binding only when every gate passes; otherwise return BLOCKED with no binding. A valid signature alone is insufficient.
- Add synthetic unit tests for trusted validation, signature failure, non-synthetic evidence, scope escalation, malformed scope and missing transactional trust service.
- Extend PostgreSQL P45 integration coverage for concurrent verification of one signed attestation and revocation-before-verification denial. Add the P45 PostgreSQL integration test to `npm run test:postgres`.
- Add `docs/trusted-sandbox-operational-validation.md` and update the P73–P78 milestone sequence.

**Safety and limitations**
- P76 verifies attestation claims and consumes replay nonces; it cannot prove the runner actually enforced isolation, host integrity, or truthfulness of reported observations.
- No runner is deployed, no connector artifact is downloaded or executed, no credential is retrieved and no source endpoint is contacted. All identities, keys, manifests, receipts and evidence in tests are synthetic.
- The trusted operational binding is a service result, not yet a durable tenant release record; P78 will package it with the other release evidence.
- No patient data, EHR/HIS integration, clinical route, chart write or autonomous clinical decision is enabled. Existing P73 production activation/resumption block remains unchanged.

**Validation**
- CI run 52751943916 (attempt 1) passed PostgreSQL repository integration and lint/typecheck/unit tests/production build on implementation head `b5ebfe4690e05b3a87c60c52a016c4b5bd07919a`. The engineering-log-only final head is rechecked separately.


## P77 — durable source receipts and import-event persistence — 2026-12-30

**Goal**
- Persist normalized source receipt metadata and an append-only, replay-safe import event chain, bound to the exact tenant, P73 registration and P74 institutional authorization.

**Changes**
- Add migration `0026_durable_source_receipts_import_events.sql` with tenant-scoped source receipts and import event history, forced RLS, PUBLIC revocation, append-only triggers, registration/authorization foreign keys and DB-enforced connector scope/current authorization checks.
- Store provenance identifiers, connector/artifact identity, payload digest/media type, timestamps and explicit requested/observed coverage metadata; no payload bytes are accepted or stored.
- Add canonical SHA-256 receipt and event fingerprints, registration/idempotency uniqueness, transaction advisory locks, optimistic import sequence checks, event predecessor binding and terminal lifecycle enforcement.
- Add `PostgresSourceReceiptImportEventRepository` for atomic receipt/event append, idempotent replay classification, scoped reads and ordered event history.
- Add synthetic unit and PostgreSQL integration coverage for receipt fingerprinting, idempotency, tenant isolation, append-only denial, event chaining, validation/commit progression and invalid replay attempts.
- Add `docs/source-receipt-import-event-persistence.md` and include the P77 PostgreSQL test in the CI gate.

**Safety and limitations**
- Receipt payload digests are metadata only; the adapter has no payload-byte, network, credential or connector execution interface. A digest does not establish source authenticity or clinical correctness.
- Callers must perform server-side authorization and P76 trusted operational validation before persisting source receipts. P77 does not itself re-verify runner signatures or independently prove source coverage declarations.
- All fixtures and digests are synthetic. Migration 0026 is CI-tested only and is not deployed. No live source connection, patient data, clinical endpoint, chart write or production activation is enabled.


**P77 CI follow-up — 2026-12-30**
- The migration syntax correction passed the earlier setup stage, and the PostgreSQL suite now reaches the P77 behavioral assertions. One negative idempotency test constructed a modified replay without recomputing its fingerprint, so the repository correctly rejected it at fingerprint validation before reaching the intended idempotency-conflict check.
- Corrected the fixture to recompute the modified event fingerprint and assert the specific `SOURCE_IMPORT_IDEMPOTENCY_CONFLICT` path. This was a historical pending-validation note; P77 was subsequently validated and merged as recorded in the final validation section below.


## P77 final validation and merge-status correction — 2026-12-30

- The corrected P77 implementation head `71a50809e7d4e74905660cb7b65362bd80058106` passed PostgreSQL repository integration and lint/typecheck/unit/build in CI run 52757060589.
- Post-merge main commit `da31453cb185b5ad30f815bc539636158c3a56d9` passed the same required checks in CI run 52757439458.
- PR #81 is merged. P77 is complete and CI-validated. Migration 0026 remains CI-tested only and is not deployed; this does not enable a live connection or production activation.

## P78 — final release-readiness evaluator and operator evidence package — 2026-12-30

**Goal**
- Compose the P73–P77 control-plane evidence into a deterministic, read-only final release-readiness decision and a sanitized operator evidence package.

**Changes**
- Add `evaluateIntegrationReleaseReadiness` to recheck a PRODUCTION registration in REGISTERED state, the current exact publisher certification, and the current P74 institutional authorization.
- Require a passed P75 preflight result and a passed P76 trusted operational result, including exact registration/facility/artifact/authorization/execution/receipt binding, transactional trust-and-nonce mode, durable nonce consumption and a verified runner attestation.
- Require P77 receipt and import-event history to be read through the trusted tenant-scoped repository path; recompute receipt/event fingerprints, validate the exact tenant/registration/authorization/artifact scope, verify the predecessor chain and require RECEIPT_RECORDED → TRANSPORT_VALIDATION_PASSED → IMPORT_COMMITTED.
- Require explicit, current institution-owned release approval bound to the same registration, organization, facilities, artifact, manifest, authorization and capability set.
- Require eight current operational-control attestations with unique control IDs, SHA-256 evidence digests, named verifiers, validity windows and designated INSTITUTION or PLATFORM authority.
- Generate an allow-listed operator evidence package with per-gate outcomes, evidence references/digests, source-import history summary, issue codes, safety limitations and a deterministic SHA-256 package digest. Raw authorization objects, credential locators/values, source-record identifiers, payload bytes and clinical content are not serialized.
- Add synthetic unit tests for positive readiness, deterministic package integrity, data minimization, stale/invalid/scope-mismatched evidence, certification/authorization expiry, P76 nonce requirements, P77 fingerprint/chain validation, institution approval and operational-control failures.
- Add `docs/release-readiness-evaluator.md` and update the P73–P78 onboarding sequence.

**Safety and limitations**
- P78 is a read-only domain evaluator. It does not mutate P73/P74 lifecycle state, persist approvals, retrieve credentials, contact endpoints, execute connector code, deploy infrastructure, ingest patient data or write to charts.
- `productionActivationAllowed` is always false. The P73 database trigger remains authoritative and continues to block production activation; this P78 result cannot override it. Any later activation path requires a separately reviewed database/authorization change and institutional DBA deployment.
- Readiness means READY_FOR_CONTROLLED_REVIEW only when every supplied trusted evidence gate passes. The evaluator does not independently authenticate the people or external evidence behind references; those must be resolved by trusted server-side adapters.
- A runner signature and conformance report do not prove actual host integrity/isolation, source authenticity, complete source coverage, patient identity or clinical correctness. Migrations 0024–0026 remain undeployed. No live clinical endpoint, patient data access, chart write or autonomous clinical decision is enabled.

**Validation**
- PR #82 head `5aae493715d364128c436be4139ed23b63112c90` passed PostgreSQL repository integration and lint/typecheck/unit tests/production build in CI run 52762342430.
- PR #82 merged to `main` at `7be18b6b32a12e928c1fdf3a937ff9d6cf6ae107`. Post-merge `main` CI run 52773165315 passed both required jobs. P78 is complete and CI-validated; migrations 0024–0026 remain undeployed.


## Repository cleanup — 2026-12-30

**Changes**
- Extract canonical source-receipt and import-event SHA-256 fingerprint generation into `source-receipt-fingerprints.ts`, shared by the PostgreSQL adapter, P78 evaluator and tests. The canonical envelope algorithm is unchanged to preserve fingerprint compatibility.
- Remove the duplicate fingerprint implementation/export from the PostgreSQL adapter and update all consumers to import the domain utility directly.
- Replace stale P77/P78 pending-validation statements with their final CI and merge outcomes.

**Validation**
- PR #83 head `92f3d7e67936bfa52f006c9523821e6e8bb32171` passed lint, typecheck, unit tests and production build, plus PostgreSQL repository integration, in CI run 52774206462.
- PR #83 merged to `main` at `a396c1eb6e3c6407c912829b5cabc79960333968`. Post-merge CI run 52774899013 passed PostgreSQL repository integration and lint/typecheck/unit/build.

**Branch maintenance**
- The repository inventory contains four merged feature branches awaiting deletion: `feat/authorized-claim-proof-read-service`, `feat/governance-audit-ledger-verification`, `feat/p74-durable-institution-connection-authorization` and `feat/versioned-governance-register-store`. `main` is retained. Branch deletion must be completed through a GitHub control with delete-branch permission; the available repository connection in this session does not expose that operation.


## Database migration audit — 2026-12-30

**Scope and baseline**
- Completed a source-level audit of all 28 SQL migration files on baseline `main` commit `a396c1eb6e3c6407c912829b5cabc79960333968`, the migration-related package scripts, PostgreSQL CI workflow, selected PostgreSQL integration tests, and P73–P77 persistence code.
- No staging, production, or live database was accessed. No migration was executed.
- The complete findings and implementation sequence are recorded in [`docs/database-migration-audit.md`](database-migration-audit.md).

**Principal findings**
- The migration directory contains 28 SQL files but only 26 distinct numeric prefixes (`0002` and `0005` are duplicated).
- Migrations `0002_oidc_authorization_transactions.sql` and `0008_oidc_sessions.sql` define incompatible versions of the same OIDC transaction table. Their isolated tests do not exercise the sequential migration path; the auth-runtime PostgreSQL test is not part of `npm run test:postgres`.
- No canonical migration runner, manifest, checksum/version ledger, or runner advisory lock is present. The current test command applies selected files independently rather than validating the full schema chain.
- Executor-role bootstrap migrations do not explicitly reset all powerful role attributes on the existing-role path, although those roles own or execute SECURITY DEFINER functions.
- P77's source-receipt trigger does not bind the receipt artifact digest to the P74 authorization artifact, does not verify the latest P73 registration lifecycle state, and uses a different advisory-lock key from P74 authorization lifecycle changes.
- Migration transaction, backup/restore, and failure-recovery execution policy still needs to be implemented and rehearsed.

**Disposition**
- Database migration deployment is **blocked** pending the high-severity schema, role-hardening, receipt-scope/concurrency, runner, and full-chain test work.
- Approved next engineering sequence: resolve OIDC schema lineage; correct role and receipt enforcement; implement a checksummed, advisory-locked, transaction-per-migration runner; test the complete chain on disposable PostgreSQL 16; then rehearse backup/restore and recovery.
- Existing production activation restrictions remain unchanged. CI validation does not authorize migration deployment or clinical/source-system activation.

## DBM-001 — OIDC transaction schema compatibility — 2026-12-30

**Changes**
- Add forward migration `0027_oidc_transaction_schema_compatibility.sql` to reconcile the P17 KMS-envelope and P55 sealed-transaction representations without rewriting the historical 0002/0008 files.
- Keep both encrypted storage representations as mutually exclusive row formats. The database constraint rejects partial or mixed representations; the P55 digest, sealed payload length and redirect URI constraints are enforced on the unified schema.
- Preserve existing legacy transaction rows byte-for-byte. The migration does not decrypt, re-encrypt, expire or delete short-lived transactions.
- Update the P17 and P55 PostgreSQL integration tests to exercise the compatibility schema. The P55 integration test now applies 0002 → 0008 → 0027 and seeds a synthetic legacy transaction before the later migrations to prove its fields survive unchanged.
- Add the P55 auth-runtime PostgreSQL integration test to `npm run test:postgres`, which previously omitted it.
- Document the ordered OIDC migration chain and runtime compatibility contract.

**Safety and deployment boundary**
- This is a forward-only schema change intended for an approved privileged migration role. The app runtime grants are separate and remain narrowly scoped.
- The P55 adapter continues to use its configured transaction encryption key; the P17 adapter continues to receive its cipher from the deployment/KMS boundary. The migration does not choose a production key-management service.
- No live, staging or production database was accessed and no migration was deployed. OIDC/clinical production activation remains subject to the broader DBM-002–DBM-007 blockers and institutional approval.

**Validation**
- PR #86 implementation head `b7695c6fb43f92d196301ad18f43d2a66cbcf918` passed PostgreSQL repository integration and lint/typecheck/unit tests/production build in CI run 52782670697.
- The engineering-log-only follow-up head is rechecked separately. Migration 0027 is CI-tested only and has not been deployed.

## DBM-003 — platform executor-role hardening — 2026-12-30

**Changes**
- Add migration `0028_harden_platform_executor_roles.sql` for the three platform SECURITY DEFINER executor roles.
- Explicitly enforce NOLOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOINHERIT, NOREPLICATION and NOBYPASSRLS; clear role-level settings.
- Remove role memberships in both directions, and revoke broad direct database/schema creation grants while preserving the narrow object grants needed by the owned functions.
- Fail closed if an expected executor role is missing or unsafe attributes, membership, or broad creation privileges remain.
- Add PostgreSQL adversarial coverage that pre-creates all three roles with unsafe attributes, broad memberships and grants, then verifies hardening.

**Validation**
- PR #87 implementation head `c670ed843773db0eca0a9b74f67869c247abf3bb` passed PostgreSQL repository integration and lint/typecheck/unit tests/production build in CI run 52786077235. The log-only follow-up head is rechecked separately. No institutional database was accessed; migration 0028 is not deployed.

## DBM-004 — P77 source receipt authorization enforcement — 2026-12-30

**Changes**
- Add migration `0029_enforce_source_receipt_authorization_binding.sql` to replace the P77 source receipt trigger without rewriting migration 0026.
- Require the latest P73 registration state to be REGISTERED or ACTIVE and the latest P74 authorization state to be AUTHORIZED and effective/unexpired at the receipt timestamp.
- Compare the exact P77 receipt artifact digest with the digest stored in the exact P74 authorization.
- Serialize receipt insertion against P73 registration transitions and P74 authorization events using their exact shared advisory-lock keys.
- Add adversarial PostgreSQL tests for a wrong artifact digest, suspended/revoked/retired registrations, and a receipt racing an in-flight authorization revocation.

**Safety and deployment boundary**
- All test identities, records and digests are synthetic. The P73 production activation/resumption block is unchanged. Migrations 0028 and 0029 have not been deployed; production/source connectivity remains disabled.

**Validation**
- PR #87 implementation head `c670ed843773db0eca0a9b74f67869c247abf3bb` passed PostgreSQL repository integration and lint/typecheck/unit tests/production build in CI run 52786077235. The log-only follow-up head is rechecked separately. No institutional database was accessed; migration 0029 is not deployed.

## DBM-002 — checksummed PostgreSQL migration runner — 2026-12-30

**Changes**
- Add `db/migrations/manifest.json` for all 31 SQL migrations, with contiguous explicit ordering, full-filename immutable identities and declared prerequisites.
- Preserve the two pre-existing duplicate numeric-prefix groups (0002 and 0005) as exact legacy exceptions. The manifest validator rejects any other collision, duplicate identity/sequence, missing dependency, missing SQL file or unlisted SQL file.
- Add `scripts/migrate.cjs` with `migrate:status`, read-only `migrate:plan` and explicitly confirmed `migrate:apply`.
- Record complete filenames, manifest sequence, per-file SHA-256, applied timestamp, effective database role and confirmed target in `public.helixis_schema_migrations`.
- Use a session advisory lock to serialize runner instances and a separate transaction per migration. DDL and its ledger row commit atomically; a failed migration rolls back without recording success.
- Fail closed on checksum drift, invalid/non-contiguous ledger history, missing prerequisites, target mismatch, standby target or unprivileged application identity. The current migration set requires a separately approved PostgreSQL superuser because it transfers SECURITY DEFINER function ownership and hardens global executor roles.
- Do not automatically adopt a pre-existing schema or manufacture baseline history. Existing databases require independent DBA reconciliation.
- Add `tests/postgres-migration-runner.integration.test.cjs` and a PostgreSQL 16 CI step that applies the full 31-file manifest to a new disposable database and verifies final schema, checksums, a no-op second run, checksum/dependency rejection, advisory-lock serialization, explicit target confirmation and failed-migration transaction rollback.
- Add `docs/database-migration-runner.md` describing the commands, manifest, safety gates and remaining operational deployment conditions.

**Validation**
- Final PR #88 head `3c5d28051af5b7187fe3517387b5a923c7b7f8a4` passed PostgreSQL repository integration (including the clean ordered 31-migration run) and lint/typecheck/unit tests/production build in CI run 52788213896.
- CI used a disposable PostgreSQL 16 database. No staging, production or institutional database was accessed and no migration was deployed.

**Remaining**
- DBM-007 still requires an institution-approved backup/PITR, restore, lock/duration and operational recovery rehearsal. Passing CI does not authorize institutional deployment.

## DBM-007 — post-migration verification and recovery runbook — 2026-12-30

**Changes**
- Add `npm run migrate:verify`, a read-only verification command that requires a complete checksum-valid migration ledger with no pending manifest entries.
- Verify required OIDC, tenant, governance and source-import relations/columns, enabled P73/P74/P77 validation triggers, the validated 0027 OIDC row-format constraint, and the P73 production activation/resumption database block.
- Verify all platform executor roles are non-login, non-superuser, NOINHERIT, non-BYPASSRLS, have no elevated role attributes or role-level settings, no memberships in either direction, and no database/schema CREATE privileges.
- Exercise the verification helper and the actual CLI against the fresh PostgreSQL database after all 31 migrations; assert verification rejects a partial ledger after injected migration failure.
- Add `docs/database-migration-recovery-runbook.md` covering institution-led preflight, backup/PITR evidence, isolated restore, plan/apply/verify, lock/duration assessment, failure handling and abort criteria.

**Validation**
- PR #89 final implementation head `d35362b520284a569aa20c4e6cba1df27d0cf646` passed PostgreSQL repository integration (including full-chain apply and CLI verification) and lint/typecheck/unit tests/production build in CI run 52789712336.
- CI used disposable PostgreSQL 16 databases. No institutional backup, staging or production target was accessed.

**Remaining operational gate**
- The actual institution-approved backup/PITR restore, representative dataset lock/duration rehearsal and recovery drill have **not** been performed. These require the institution's DBA/security/clinical-governance approval and staging-equivalent infrastructure; deployment remains blocked until evidence is recorded.

## P79 — tenant-scoped OIDC provider registry foundation — 2026-12-30

**Changes**
- Add a server-side provider registry contract keyed by the exact tenant ID and provider ID. Provider configuration is not selected using a browser-supplied issuer or discovery URL.
- Add an immutable in-memory registry for local development and deterministic tests; validate issuer/client configuration, provider status, tenant/provider uniqueness, callback-path binding and secret-reference handling.
- Bind each registered callback URI to both tenant and provider identifiers using the path `/api/auth/oidc/callback/{tenantId}/{providerId}`, avoiding ambiguous tenant routing.
- Require a secret-manager reference for confidential clients and reject plaintext client secrets in registry records. Public `none` clients must not carry a secret reference.
- Fail closed for missing/disabled providers, invalid request scope, registry failures, invalid records and tenant/provider mismatches.
- Add synthetic tests for cross-tenant isolation, duplicate registrations, caller-supplied issuer URL rejection, callback-path binding, secret handling, defensive copies and registry failure.
- Document current limitations: the existing single-issuer OIDC routes remain unchanged; persistent provider storage, secret resolution, provider-admin workflows and SAML are future work.

**Safety and deployment boundary**
- No OIDC provider was selected or connected. No real issuer discovery, provider credentials, secret manager, paid hosting, institutional database or clinical system was used.
- The registry does not authenticate users or grant membership, facility scope, roles or clinical/integration permissions. Verified identity remains exact issuer + subject; Helixis authorization remains separate.
- DBM-007 institutional recovery rehearsal remains pending and institutional database deployment remains blocked.

**Validation**
- PR [#90](https://github.com/yourgeekbro/Helixis-AI/pull/90) implementation head `7855e3758de5d10ae1f897adb17eee30f1ee0883` passed lint, typecheck, unit tests, production build, PostgreSQL repository integration and the clean ordered migration-chain validation in [CI run #52801339475](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52801339475).
- PostgreSQL tests used disposable CI databases only. Passing CI validates this registry contract; it does not authorize institutional database deployment or establish production IdP readiness.

## P80 — persistent institution-controlled OIDC federation — 2026-12-30

**Changes**
- Add migration `0030_oidc_provider_registry.sql` and manifest sequence 32 for a persistent tenant-scoped OIDC provider registry linked to existing organizations.
- New provider rows default to DISABLED. Enforce tenant/provider and tenant/issuer uniqueness, supported authentication modes, environment-secret references, scopes/algorithm constraints and callback URI shape.
- Enable and FORCE RLS on provider registrations. The application reads only an exact tenant/provider record in a transaction-local lookup scope; the application role receives SELECT only after institutional DBA provisioning.
- Add a PostgreSQL provider registry adapter, an environment-backed client-secret resolver and provider-specific runtime configuration.
- Add tenant/provider-specific OIDC Authorization Code + PKCE start and callback routes. Callback URI, transaction, tenant ID and provider ID must agree before session creation.
- Add institution-specific sign-in links while preserving the legacy single-provider route for compatibility.
- Keep client secret values outside PostgreSQL, Git, browser requests and logs. The zero-cost environment resolver can later be replaced by a managed secret-store adapter.
- Update migration verification, runbooks, OIDC runtime documentation and synthetic unit/PostgreSQL integration coverage.

**Security and operational boundary**
- Provider registration is institution-controlled through approved DBA provisioning. No public registration/admin API or browser-controlled issuer/discovery URL is introduced.
- Provider lookup and successful authentication do not grant membership, facility scope, roles or clinical/integration permissions. Helixis authorization remains separate.
- No SAML adapter, live external identity-provider connection, institutional database, production credential or paid hosting is used.
- DBM-007 institutional recovery rehearsal remains pending and institutional database deployment remains blocked. Migration 0030 is CI-only and has not been applied outside disposable PostgreSQL tests.

**Validation**
- Implementation head `63e06c9e9906161c9baabfaae74bd2d424027e2e` passed lint, typecheck, all unit tests, production build, PostgreSQL repository integration (including P80 tenant-isolated provider lookup and runtime write-denial coverage), and the complete ordered 32-migration chain in [CI run #52805416055](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52805416055).
- CI used disposable PostgreSQL 16 databases and synthetic provider registrations/secrets. This validates code and migration behavior only; it is not institutional recovery evidence and does not authorize an institutional database deployment.


## P81 — controlled OIDC provider administration — 2026-12-30

**Changes**
- Add the dedicated `organization.identity_providers.manage` permission to the permission contract and built-in organization owner/admin role templates.
- Require recent MFA (ten-minute window) for identity-provider administration at the API, repository boundary and database write trigger.
- Add organization-scoped provider administration APIs for registration, listing, audit history, configuration/secret-reference changes, enable request, independent approval and immediate disable.
- Require an active organization, active membership, exact issuer+subject match and the dedicated permission for each tenant-scoped operation. Tenant/provider IDs are validated and SQL statements are parameterized.
- Add provider versions and optimistic concurrency checks. New providers start DISABLED; config changes force DISABLED; enablement requires a distinct authorized identity to approve the exact pending version.
- Add immutable registration event snapshots with actor identity, version, rationale and provider configuration (secret reference only). Existing records receive explicitly marked migration-baseline events rather than fabricated historical actors.
- Keep client secret values outside PostgreSQL and API responses; admin responses expose only whether a secret reference exists.
- Update the migration manifest, schema verifier, provider administration documentation and adversarial PostgreSQL lifecycle tests.

**Security and operational boundary**
- No IdP claim, email address or personal sign-in alone grants provider administration; Helixis tenant membership, granular permission and recent MFA are required.
- No self-approval. Disabling an enabled or pending provider is immediate. Stale versions and invalid status transitions fail closed.
- The institution must review and provision the narrowly scoped runtime grants in migration 0031. The audit event ledger is append-only and is not writable directly by the runtime role.
- No live IdP, production credential, institutional database or paid service is used. Migration 0031 is intended for disposable CI validation only; institutional deployment remains blocked pending DBM-007 backup/PITR and recovery rehearsal.

**Validation**
- Final P81 head `0761408a20e1b6f13821717f0e1a6c90725b56f9` passed lint, typecheck, unit tests, production build, PostgreSQL repository integration and the complete ordered migration-chain validation in [CI run #52810800272](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52810800272). Tests use synthetic identities and disposable PostgreSQL only; this is not institutional backup/PITR or recovery evidence. Do not apply migration 0031 to an institutional database before the institution-approved migration plan and DBM-007 operational evidence.


## P82 — OIDC provider administration interface and onboarding — 2026-12-30

**Changes**
- Add an organization-console identity-provider section gated by the server-resolved `organization.identity_providers.manage` permission.
- Add controlled OIDC provider registration with a tenant/provider-bound callback URI, issuer/client configuration, scopes, signing algorithm, authentication-age settings and client-authentication selection.
- Accept only approved environment-secret references; never accept or display client-secret values. Leave an existing write-only reference unchanged when an administrator edits other configuration fields, and clear it when switching to public-client authentication.
- Add provider inventory, configuration editing, lifecycle status, enablement request, independent approval, immediate disable and provider audit-history views.
- Add an MFA recovery path that opens the configured sign-in or an enabled tenant provider in a separate tab. Read-only inventory remains available to authorized tenant administrators so they can identify an IdP for step-up; audit and mutations continue to require recent MFA.
- Add unit tests for callback construction, scope parsing, secret-reference validation and authentication-age bounds; extend PostgreSQL lifecycle tests for read-only inventory and secret-reference preservation.
- Document the organization UI, onboarding sequence and limitations. The UI does not perform live IdP discovery/connectivity tests or create IdP applications/secrets.

**Security and operational boundary**
- Provider administration is visible only with the existing active tenant membership and granular provider-management permission. Personal sign-in alone grants no tenant, facility or clinical access.
- All mutations and provider audit reads remain protected by recent MFA at the API/repository/database layers. The two-person enablement rule remains enforced server-side and in PostgreSQL.
- Secret values remain outside the database and browser. The interface stores and shows only whether a secret reference exists.
- No live IdP, institutional database, clinical data or paid service is used. Migration 0031 has not been applied to an institution. DBM-007 backup/PITR and recovery rehearsal remains pending.

**Validation**
- Implementation head `ead598c46579660eb91d024b189506f0d8caf832` passed lint, typecheck, unit tests, production build, PostgreSQL repository integration and the complete ordered migration-chain validation in [CI run #52814457122](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52814457122). CI uses synthetic identities and disposable PostgreSQL only; it does not validate institutional recovery or authorize institutional database deployment.


## P83 — OIDC federation metadata validation — 2026-12-30

**Changes**
- Add a tenant/provider-bound, MFA-protected metadata preflight for registered OIDC providers, including DISABLED and PENDING_APPROVAL records.
- Validate the exact discovery issuer, HTTPS authorization/token/JWKS endpoints, Authorization Code response/grant support, configured ID-token signing algorithm overlap and configured token-endpoint client-authentication method.
- Report omitted PKCE capability metadata as a warning for interoperability; reject an explicit metadata list that does not include S256. The sign-in runtime continues to send PKCE S256.
- Reuse the configured openid-client discovery path with an eight-second outbound request timeout, redirect rejection, HTTPS-only endpoint requests and a one-megabyte response limit.
- Add an organization-console Check OIDC metadata action with provider-version binding and visible issue/warning details.
- Keep validation read-only: it does not update status, write credentials, exchange tokens, verify client-secret acceptance, complete a user sign-in or alter two-person enablement.
- Add deterministic metadata-compatibility tests and provider-validation documentation.

**Security and operational boundary**
- Validation requires the existing personal session, active tenant membership, organization.identity_providers.manage and recent MFA. It loads only the exact tenant/provider registration from the server-side registry; no browser-supplied issuer or discovery URL is accepted.
- Client-secret values remain server-only. The metadata check is not proof of successful sign-in and does not grant tenant membership, facility scope, roles or clinical access.
- The check follows issuer metadata endpoints; institution deployment egress controls must constrain reachable networks. No live provider credentials, institutional database, clinical data or paid service are used.
- DBM-007 institution-led backup/PITR and recovery rehearsal remains pending; institutional database deployment remains blocked.

**Validation**
- Final implementation head `f2f58045b3ef87dcdfd8510a0d3c98223f9cf9aa` passed lint, typecheck, all unit tests, production build, PostgreSQL repository integration and the clean ordered migration-chain validation in [CI run #52817684493](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52817684493).
- CI used disposable PostgreSQL and synthetic test data only. No institutional database was accessed and no migration was deployed.


## P84 — OIDC outbound network destination hardening — 2026-12-30

**Changes**
- Replace the global-fetch OIDC transport with a bounded Node HTTPS transport for discovery, token and JWKS requests.
- Resolve every OIDC request host, require every returned address to be public unicast, and pin the selected resolved IP into the HTTPS connection while retaining the hostname for TLS certificate/SNI validation.
- Reject loopback, private, link-local, carrier-grade NAT, documentation, benchmarking, multicast, reserved, unique-local, transition and other non-global IPv4/IPv6 ranges, including IPv4-mapped IPv6 addresses.
- Reject HTTP redirects, non-HTTPS targets, URL credentials/fragments, unsupported request bodies and compressed response negotiation.
- Preserve the eight-second request timeout and one-megabyte response cap across the complete response body, not only the declared content length.
- Add deterministic unit coverage for public/private IPv4 and IPv6, mixed DNS answers, invalid addresses and empty resolutions.
- Document application-level protections and the continuing need for institution-managed outbound network restrictions.

**Security and operational boundary**
- The transport is shared by metadata discovery and the existing OIDC runtime; an issuer or endpoint cannot cause the server to connect to a resolved private/loopback address through this adapter.
- DNS resolution is pinned to the selected checked IP for the TLS connection; the DNS hostname remains the TLS server name.
- This does not replace deployment firewall/egress controls, protect other unrelated application HTTP clients, or authorize any provider. OIDC identity still does not grant membership, facility scope, roles or clinical access.
- No live IdP credentials, institutional database, clinical data or paid service are used. DBM-007 remains pending.

**Validation**
- Implementation head `827aaf34c5fdd375ccb6432ac09804fed40dc689` passed lint, typecheck, unit tests, production build, PostgreSQL repository integration and clean ordered migration-chain validation in [CI run #52819373116](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52819373116).
- CI used disposable PostgreSQL and synthetic test data only. No institutional database was accessed and no migration was deployed.


## P85 — bounded OIDC DNS resolution — 2026-12-31

**Changes**
- Bound hostname resolution in the P84 OIDC outbound HTTPS transport to a three-second deadline, within the existing eight-second request budget.
- Fail closed with a stable DNS-timeout error; never fall back to unchecked DNS or an unpinned request.
- Preserve public-address validation for literal IP endpoints without invoking DNS.
- Add deterministic tests for stalled DNS, successful resolution and literal-IP handling.

**Security and operational boundary**
- DNS timeout is defense in depth and does not replace institutional egress firewalling, DNS monitoring or network segmentation.
- No live identity provider, institutional database, clinical data or paid service is used. DBM-007 remains pending; institutional database deployment remains blocked.

**Validation**
- Final P85 head passed lint, typecheck, unit tests, production build, PostgreSQL repository integration and ordered migration-chain validation in [CI run #52822120179](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52822120179). Tests use injected DNS behavior and synthetic public addresses only.


## P86 — absolute OIDC request deadline — 2026-12-31

**Goal**
- Make the configured eight-second OIDC HTTP timeout a true end-to-end deadline covering DNS resolution, HTTPS connection, response headers and the complete response body.

**Changes**
- Start one absolute deadline before DNS lookup.
- Limit DNS to three seconds and to the remaining overall request budget.
- Apply the remaining absolute budget to the HTTPS request and destroy the request when the deadline expires, including during a slow-drip response.
- Retain the socket inactivity timeout as an additional guard.
- Add deterministic tests for remaining-budget calculation and expired/invalid deadlines.
- Document the distinction between an absolute deadline and a socket inactivity timeout.

**Security and operational boundary**
- DNS/IP validation, pinned-address TLS and redirect/response-size protections remain unchanged.
- Timeout failures do not trigger an unchecked fallback or alternate transport.
- No live identity provider, institutional database, clinical data or paid service is used. DBM-007 remains pending.

**Validation**
- Final P86 merge-commit CI run [#52823146946](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52823146946) passed lint, typecheck, unit tests, production build, PostgreSQL repository integration and ordered migration-chain validation.


## P87 — adversarial OIDC transport integration tests — 2026-12-31

**Goal**
- Exercise the actual bounded OIDC HTTPS transport under adversarial timing and cancellation conditions without live DNS, an external identity provider, institutional infrastructure or paid services.

**Changes**
- Refactor the bounded transport into a factory with production-safe defaults and narrow dependency injection for deterministic tests. Production continues to use the existing eight-second deadline, public-address DNS resolver and Node HTTPS request implementation.
- Add integration-style tests against the real transport logic using a fake DNS resolver and event-driven HTTPS request/response doubles.
- Cover DNS time consumed from the absolute budget, DNS failure before any outbound request, slow-drip response expiry despite ongoing body activity, successful response completion, and caller abort.
- Verify the transport passes only the remaining wall-clock budget to the HTTPS request and fails closed after DNS overruns the deadline.
- Document the test boundary and why these tests intentionally avoid external network dependencies.

**Security and operational boundary**
- Test dependency injection is confined to the transport factory; default production behavior is unchanged.
- No real IdP, DNS server, institutional network, clinical data, database migration or paid service is used. DBM-007 remains pending.

**Validation**
- P87 pull request [#98](https://github.com/yourgeekbro/Helixis-AI/pull/98) was merged at `f325a54c38176feaeccdc22394ae9cae75bb5140`. Final merge-commit CI run [#52825427481](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52825427481) passed lint, typecheck, unit tests, production build, PostgreSQL repository integration and ordered migration-chain validation. Tests used synthetic DNS answers, in-memory HTTPS doubles and disposable CI PostgreSQL only; no institutional database or live IdP was used.


## P88 — SAML federation architecture and security contract — 2026-12-31

**Decision and scope**
- Define the next federation protocol milestone as SAML 2.0 Service Provider (SP)-initiated sign-in alongside the existing tenant-scoped OIDC implementation. OIDC remains unchanged.
- Keep P88 documentation-only: no SAML runtime, XML parser, cryptographic dependency, migration, route, provider UI, live IdP or production configuration.
- Record the security profile, identity mapping, transaction/replay requirements, trust and certificate lifecycle, test plan, dependency-selection gate and follow-on implementation sequence in `docs/saml-federation-architecture.md`.

**Security invariants**
- Preserve exact Helixis identity key `(issuer, subject)`; SAML issuer is the validated IdP entity ID and subject is a deterministic collision-safe encoding of validated NameID value, format and qualifiers. Email and display name are not identity keys; no automatic OIDC/SAML email linking.
- SAML authentication proves personal identity only. Helixis-owned membership, facility scope, roles and granular permissions remain authoritative; IdP groups/attributes do not grant access.
- First profile is SP-initiated HTTP-Redirect AuthnRequest and HTTP-POST response only. Unsolicited/IdP-initiated responses, Artifact, SOAP, ECP, Single Logout and encrypted assertions remain out of scope.
- Require hardened XML parsing, verified-node signature validation, pinned institution-approved certificates, modern algorithms, exact issuer/audience/recipient/destination/ACS/correlation checks, bounded time conditions, atomic replay protection, strict size/deadline limits and fail-closed behavior.
- Certificate changes and provider enablement remain subject to institution control, recent MFA, independent approval and immutable audit.

**Operational boundary**
- No SAML library was selected or added. A maintained library must pass a separate security/dependency review before runtime implementation.
- Tests and future implementation use synthetic fixtures and local infrastructure; no paid services are required.
- No live IdP, clinical data, institutional database or migration deployment. DBM-007 remains pending and institutional database deployment remains blocked.

**Validation**
- Documentation-only review; automated CI pending on this pull request. P88 does not claim that Helixis currently supports SAML.


## P89.1 — Node.js SAML library security evaluation — 2026-12-31

**Scope and decision**
- Completed a preliminary public-source comparison of `@node-saml/node-saml` 5.3.0 and `samlify` 2.15.1 against the P88 SP-initiated Redirect/POST profile.
- Retain Node-SAML as the preferred candidate for deeper P89.2 review because its framework-agnostic SP-only core best matches Helixis' architecture. Retain samlify as an alternative.
- No package was selected, installed, imported or executed. The recent Node-SAML 5.3.0 release and multiple December 2026 advisories require a deeper source, dependency and adversarial review before approval.
- Record package licensing, architecture fit, known security history, mandatory configuration, explicit exclusions and P89.2 exit criteria in `docs/p89-saml-library-evaluation.md`.

**Security findings**
- Node-SAML's critical signature-verification flaw through 5.0.1 was fixed in 5.1.0; reviewed December 2026 advisories identify fixes in 5.2.0 or 5.3.0. The library's `validateInResponseTo` default is `never`, so the Helixis profile must explicitly use `always`, exact IdP issuer validation, signed assertions/responses and a durable atomic shared replay cache.
- Samlify's signature-wrapping issue before 2.10.0 and XML-injection issue before 2.13.0 have published fixes; a further AuthnRequest/LogoutRequest signature-wrapping issue was fixed in 2.15.0. Its documented signature requirements default off and schema validation must be explicitly configured.
- Neither candidate has passed the full P89.2 review. Public advisory review is not a source audit or penetration test.

**Operational boundary**
- No runtime, route, migration, provider configuration, IdP connection, clinical data or institutional deployment was changed. OIDC remains unchanged.
- No paid service or hosting is required. DBM-007 remains pending and institutional database deployment remains blocked.

**Validation**
- Documentation/research only. CI validation is pending on this pull request; no SAML runtime behavior is claimed.


## P89.2 — Node-SAML exact-release source and dependency review (interim) — 2026-12-31

**Scope and findings**
- Inspected the exact upstream `@node-saml/node-saml@5.3.0` source tag, published package manifest and lockfile, plus selected `xml-crypto@6.4.0` and `@xmldom/xmldom@0.8.15` source paths.
- Correctly resolved the npm lockfile's nested package paths: 17 production package entries, including two nested XPath versions and a nested xmlbuilder version. All enumerated package licenses are MIT except `sax@1.6.1` (BlueOak-1.0.0).
- Confirmed meaningful signature protections: one same-document reference, parent-element binding, duplicate referenced-ID rejection, signature-count/transform limits, and extraction from xml-crypto's verified signed reference output.
- Confirmed material integration gaps: `validateInResponseTo` defaults to `never`; assertion replay protection defaults off; atomic `consumeAsync` is optional and otherwise falls back to non-atomic read/delete; Destination/Recipient mismatches are warning-only in this release; inbound algorithm allowlisting is not exposed by the reviewed options; POST response validation has no internal body-size or absolute-deadline control; the parser helper does not explicitly reject DTDs.
- Helixis must provide a strict verified-XML policy adapter, pre-parser DTD rejection, bounded POST ingress, explicit modern inbound algorithm checks, and a persistent atomic tenant/provider-scoped replay store before any candidate can pass P89.2.
- Found an independent baseline hygiene issue: current `package.json` declares `openid-client`, `pg` and `@types/pg`, but current `package-lock.json` root metadata and package entries omit them. This must be reconciled separately before adding any dependency.

**Decision**
- Node-SAML remains the leading candidate, not approved or selected. P89.2 is explicitly **interim / in progress**; remaining parser, full dependency advisory/source, adapter, replay concurrency and adversarial test gates are recorded in `docs/p89-saml-source-security-review.md`.
- No SAML package was installed or added. No runtime route, migration, provider record, secret, IdP connection, clinical data or production configuration was changed. OIDC remains unchanged. No paid service or institutional infrastructure was used. DBM-007 remains pending.

**Validation**
- Static source/lockfile inspection only. No SAML runtime test or security test is claimed. PR CI validation will be recorded after it completes.


## P89.2 — Node-SAML review follow-up and merged validation — 2026-12-31

**Additional documentation/source review**
- Rechecked the current npm documentation for the exact `@node-saml/node-saml@5.3.0` release and upstream `@xmldom/xmldom` 0.8.15 release notes.
- Recorded that `getSamlResponseXml()` returns unverified original response XML and must not be used for identity or authorization decisions.
- Recorded that the Node-SAML 5.x line may accept some non-profile inbound algorithm identifiers with deprecation warnings; Helixis must enforce an explicit inbound signature/digest/canonicalization/transform allowlist.
- Recorded SHA-1 outbound signing defaults: any future outbound signing must explicitly configure approved signature and digest algorithms and reject invalid configuration.
- Clarified that xmldom 0.8.15 contains fixes for published earlier 0.8.x parser issues, but this does not prove DTD/entity prohibition or eliminate the need for Helixis ingress limits and adversarial tests.

**Validation**
- PR #102 merged as `b6f631e4a166ba5e5c883a5810517cef746a6b61`.
- Post-merge GitHub Actions CI run #52829243743 completed successfully.
- CI validates repository checks only; no SAML runtime or adversarial security test is claimed.

**Decision / boundary**
- Node-SAML remains a leading candidate only; P89.2 remains open and P89.3/P89.4 remain blocked.
- No dependency, runtime route, migration, provider record, secret, live IdP, clinical data or production configuration was changed. OIDC remains unchanged. DBM-007 remains pending.


**Additional advisory cross-check**
- Recorded the three Node-SAML advisories reported fixed in 5.3.0: GHSA-595x-9cv7-rg8f (XMLDSig Transform-counting CPU exhaustion), GHSA-5v8g-mvp7-q3pr (Redirect `SigAlg` ReDoS), and GHSA-p963-3f26-437m (replay-cache collision).
- These fixes support keeping the exact 5.3.0 release as the leading candidate only; they do not close Helixis' independent input-bound, algorithm, namespacing or replay-concurrency test gates.


## P89.2 — exact-tag source recheck — 2026-12-31

- Re-read the immutable Node-SAML v5.3.0 package manifest, src/xml.ts, src/saml.ts, src/types.ts, src/algorithms.ts, src/in-memory-cache-provider.ts, and README.
- Clarified that the optional consumeAsync hook is not rejected at construction when request correlation is enabled: v5.3.0 warns and falls back to non-atomic get/remove. Helixis must fail closed unless both atomic cache operations are present.
- Confirmed issuer, request-correlation, replay, assertion-age and clock-skew defaults; Destination/Recipient checks are deprecation warnings, not strict rejection.
- Confirmed POST body/XML size and CPU processing bounds are not supplied by the library; Redirect size limit does not cover POST.
- Confirmed outbound signing helpers fall back to SHA-1 for omitted/unrecognized options; this does not supply an inbound algorithm allowlist.
- Confirmed getSamlResponseXml() returns original unverified Response XML; only verified assertion output may supply identity fields.
- Expanded parser test requirements for DTD/entity/XInclude, malformed XML, namespace/attribute exhaustion and strict error escalation.
- Updated the P89.2 exit matrix. Full lock-graph advisory scan, full transitive source/license review, adversarial runtime fixtures, durable multi-instance replay proof and independent security review remain pending.
- No SAML dependency, runtime route, migration, provider configuration, secret or live IdP was added. P89.2 remains open; P89.3/P89.4 remain blocked.

**Validation:** targeted static source inspection only. No candidate package execution, Helixis runtime test, penetration test, or security approval is claimed. PR CI result will be recorded after it completes.


- Added CVE-2026-142213 to the candidate transitive-dependency risk register: xml2js 0.6.2 is affected when Builder cdata mode is enabled. Static Node-SAML v5.3.0 source inspection found no cdata:true configuration; its Builder wrapper uses default options and its response parser uses xml2js.Parser. Treat as conditional/unproven reachable, retain a regression constraint, and recheck upstream remediation before any package pin.
- Upstream xml2js fix proposal PR #724 was open/unmerged when checked; proposed global CDATA terminator replacement and multi-terminator round-trip test.


## P89.2 — isolated candidate test and dependency-audit harness — 2026-12-31

- Added `scripts/p89/candidate-probe.cjs` and `scripts/p89/dependency-report.cjs` on branch `test/p89-candidate-security-repro`.
- Added `.github/workflows/p89-saml-candidate-review.yml`, which checks out upstream Node-SAML v5.3.0 separately from Helixis, installs only in that candidate checkout, runs the complete upstream test suite, captures production and full dependency `npm audit` reports, emits a lockfile/license inventory, and uploads the evidence artifact.
- Candidate probes cover the upstream signed SHA-1 fixture with mismatched Destination/Recipient, parser doctype/malformed-XML behavior, conditional xml2js CDATA round-trip behavior, and a deterministic concurrent request-ID race with/without atomic consume.
- The harness is expected to reproduce candidate limitations; passing the harness does not mean the candidate is secure or approved.
- First PR CI run, audit database results, package license review and runtime probe evidence are pending. The review branch does not add SAML to Helixis `package.json` or `package-lock.json` and does not change application runtime behavior.
- P89.2 remains open. Independent SAML security review and residual-risk acceptance remain external gates.


## P89.2 — completed technical assessment: no-go for both reviewed candidates — 2026-12-31

- Ran the isolated Node-SAML v5.3.0 candidate workflow at exact source commit 5157a14e85df395e8a6fc906fab70668f9f31bd0; all 806 upstream tests passed.
- Captured production npm audit --omit=dev with 0 reported vulnerabilities. Full graph audit recorded 9 development-only vulnerable packages (2 high, 6 moderate, 1 low); detailed package paths/advisories are in the Actions artifact.
- Reproduced Node-SAML P88 blockers: signed SHA-1 Response/Assertion accepted, mismatched Destination/Recipient accepted, DOCTYPE and malformed XML parser acceptance, and non-atomic get/remove request ID race allowing two successful callbacks. Atomic consume control admitted one.
- Reproduced CVE-2026-142213 conditional xml2js 0.6.2 CDATA-builder corruption with multiple terminators; Node-SAML does not enable cdata in its reviewed default Builder, so reachable impact is not established.
- Re-reviewed samlify 2.15.1 at release commit be4a2cd5c0a54ebf76e1da0d10fd52a5d3baa734: parser error fail-closed defaults and schema validation requirement are positive, but missing Destination/Recipient are allowed, inbound algorithm restriction omits Canonicalization/Transform controls, assertion-signature receive enforcement is unproven, POST limits are external, and request/replay state is caller supplied.
- Recorded advisory patch boundaries for samlify (2.10.0, 2.13.0 and 2.15.0) without treating version ranges or direct-package scans as full transitive assurance.
- Final technical decision: Node-SAML 5.3.0 NO-GO; samlify 2.15.1 NOT APPROVED; no library selected. P89.3/P89.4 and all SAML runtime implementation remain blocked.
- Added an independent reviewer checklist. Independent review and written residual-risk acceptance remain an external gate and are not self-attested.
- No SAML package, runtime route, adapter, provider record, migration, secret, live IdP or clinical data path changed. OIDC unchanged. DBM-007 remains pending.

**Validation evidence:** candidate-review GitHub Actions run #5 and its uploaded artifact; PR #105 normal CI is tracked separately. Exact final run results will be appended after it completes.


## P89.2 — candidate evidence quality correction — 2026-12-31

- Inspected PR #105's exact candidate-review Actions artifact (run #52918333665, artifact #18310656779; SHA-256 `7fe4ab98d2235800c375bea71aee3f664067fadee9b8ebd6cac26d45efc73cdf`).
- Verified Node-SAML v5.3.0 upstream tests: 806 passing. Production dependency audit: 0 reported vulnerabilities across 17 locked production package entries; licenses: 16 MIT and one BlueOak-1.0.0. Full graph audit: 9 development dependency advisories (2 high, 6 moderate, 1 low), with fix availability varying by dependency.
- Verified samlify 2.15.1 upstream tests: 481 passing and TypeScript build successful. Its isolated npm production audit reported 0 known vulnerabilities for the generated package lock.
- **Evidence defect found:** the first samlify parser probe loaded `build/api.js`, but the exact release emits `build/src/api.js`. The probe caught the module-not-found error and mislabeled it as a rejected DOCTYPE. That parser result is invalid and is explicitly withdrawn. A correction now loads the actual emitted module and distinguishes direct DOM parser behavior from the pre-parser SAML ingress guard.
- The samlify source probe uses static source-pattern checks for several controls; it is not a substitute for end-to-end negative fixtures. The independent reviewer checklist remains mandatory.
- The corrected workflow additionally records a complete production dependency/license inventory for the generated samlify npm lockfile.
- Technical disposition remains Node-SAML 5.3.0 **NO-GO** and samlify 2.15.1 **NOT APPROVED**. No SAML library is selected or integrated. Independent security review and written residual-risk acceptance cannot be self-attested and remain an external approval gate.


- Follow-up audit coverage correction: PR #105's first samlify npm audit covered only a generated production dependency graph, not samlify's complete Yarn lockfile/dev graph. The corrected workflow now captures `yarn audit --json` against the exact frozen Yarn lockfile and a full installed-tree license inventory. Node-SAML's full npm audit and production inventory remain as previously recorded.
- The first samlify parser probe correction was reviewed against the exact release TypeScript output path (`build/src/api.js`). The updated probe now executes the default parser on DTD-bearing and malformed XML inputs, while separately reporting the SAML ingress's pre-parser DOCTYPE guard. This corrected result must be obtained from the rerun before being cited as runtime evidence.


## P89.2 — final candidate-review workflow evidence — 2026-12-31

**Workflow results**
- PR #105 merged at `96338020e7e1db27176ab8d64f55823f0603fdb0`.
- Final candidate-review workflow run #52921657209 completed successfully. Its sole job, **Exact-release source, tests, audit, and adversarial probes**, completed all 18 substantive steps, including Node-SAML exact-tag checkout and upstream tests, production/full dependency audits, Helixis candidate probes, samlify exact-release tests/build, full Yarn audit, and evidence upload.
- Final regular CI run #52921657167 passed both required jobs: lint/typecheck/unit tests/production build; and PostgreSQL repository integration plus clean ordered migration-chain validation.
- Candidate evidence artifact #18311992109 (`p89-saml-node-saml-5.3.0-review`, SHA-256 `173efb8f03d4dfa115f1749681367ee9749e53d2ac8bba558316482b9b3cbe36`) was downloaded and inspected.

**Verified Node-SAML evidence**
- Exact candidate: `@node-saml/node-saml@5.3.0`; upstream suite: 806 passing.
- Production dependency audit: 0 reported vulnerabilities. Full dependency graph audit: 9 advisories (2 high, 6 moderate, 1 low).
- Executed candidate probes reproduced acceptance of signed SHA-1 signatures/digests and mismatched Destination/Recipient; DOCTYPE was accepted and remained present in the DOM; malformed XML was not rejected by the tested parser path.
- Deterministic request-ID race: get/remove fallback accepted both concurrent callbacks; atomic consume control accepted one and rejected the other.
- xml2js 0.6.2 CDATA multi-terminator round-trip failed in the probe. The reviewed Node-SAML Builder does not enable CDATA, so reachable impact in this candidate configuration is not established.

**Verified samlify evidence**
- Exact candidate: `samlify@2.15.1`, source commit `be4a2cd5c0a54ebf76e1da0d10fd52a5d3baa734`; upstream suite: 481 passing; TypeScript build passed.
- Full frozen Yarn lockfile audit covered 343 dependencies and reported 2 critical, 3 high and 15 moderate advisories. The isolated generated production npm audit reported zero vulnerabilities; that narrower result must not be confused with the full graph audit.
- Corrected exact-release parser probe: DOCTYPE input was rejected by the tested default parser; malformed XML was not rejected by that parser probe. The SAML ingress pre-parser DOCTYPE guard was separately detected. These probe outcomes do not prove all parser attack classes are blocked.
- Static/source probes found missing strict controls around canonicalization/transform allowlisting, assertion-signature enforcement, response Destination/Recipient handling, and POST resource bounds. These are review findings, not end-to-end exploit demonstrations.

**Disposition and remaining gates**
- Technical disposition remains Node-SAML 5.3.0 **NO-GO** and samlify 2.15.1 **NOT APPROVED**. No library is selected; no SAML dependency or runtime implementation is permitted by this assessment.
- P89.2's reproducible candidate evidence is now recorded. Independent reviewer examination of the evidence and written residual-risk acceptance remain mandatory external approval gates; they are not self-attested by this project work.
- P89.3/P89.4 and SAML implementation remain blocked pending an acceptable candidate and the independent security gate. No change to OIDC, application runtime, migrations, provider configuration, secrets, live IdP connectivity or clinical data paths occurred. DBM-007 remains pending.

**Evidence interpretation:** a green workflow means the reproducibility harness completed and captured evidence. It does not mean either SAML candidate passed the security contract.


## P88 — signature coverage and cryptographic allowlist clarification — 2026-12-31

**Approved contract clarification**
- The approved first-profile signature policy accepts one valid signature when it cryptographically covers the exact Assertion consumed by Helixis: either a direct Assertion signature referencing the exact Assertion ID, or a Response signature referencing the exact Response ID and covering the complete Response including the single Assertion.
- A Response signature is not additionally mandatory for the directly signed Assertion mode; an Assertion signature is not additionally mandatory when the complete Response is validly signed.
- If both signatures are present, every present signature must independently pass the certificate, algorithm, reference-target and verification requirements. Any invalid, unexpected, extra, ambiguous or improperly targeted signature rejects the message; there is no fallback.
- In Assertion-only mode, the Response envelope is unauthenticated. Signed Assertion `SubjectConfirmationData.InResponseTo` and Recipient bind the callback to the server-held transaction and registered ACS. Unsigned Response `InResponseTo`, `Destination`, `Issuer` and `Status` are consistency checks only and never establish identity, trust, correlation, routing or authorization.
- In Response-signature mode, the signature must cover the complete Response and the exact Assertion consumed. Response-level values may be relied upon only after that exact Response is verified.

**Initial cryptographic allowlist**
- SignatureMethod: RSA-SHA256 URI `http://www.w3.org/2001/04/xmldsig-more#rsa-sha256` only.
- DigestMethod: SHA-256 URI `http://www.w3.org/2001/04/xmlenc#sha256` only.
- SignedInfo CanonicalizationMethod: Exclusive C14N 1.0 without comments URI `http://www.w3.org/2001/10/xml-exc-c14n#` only.
- Reference transforms, in exact order: Enveloped Signature URI `http://www.w3.org/2000/09/xmldsig#enveloped-signature`, then Exclusive C14N 1.0 without comments URI `http://www.w3.org/2001/10/xml-exc-c14n#`; no parameters or additional transforms.
- RSA signing keys must be at least 2048 bits. Reject SHA-1, unknown/unlisted algorithms, DSA/HMAC/unapproved key families, XPath/XPath Filter 2.0/XSLT/XPointer/custom transforms, weak keys, algorithm downgrade and invalid or additional signatures.
- Algorithm identifiers follow W3C XML Signature 1.1; the RSA key-size floor follows the 112-bit security-strength guidance in NIST SP 800-131A Rev. 2. Future algorithm expansion requires a separate P88 amendment and security review.

**Validation plan**
- P88 synthetic adversarial fixtures now explicitly cover both signature modes, invalid extra signatures, signature/reference tampering, unsigned Response-envelope manipulation, exact URI allowlists, transform ordering, key-strength checks, and transaction/authorization boundaries.
- This is an architecture/security-contract clarification only. No SAML dependency, runtime code, route, migration, provider record, secret, IdP connection or clinical data path is added. OIDC remains unchanged. P89.3/P89.4 and SAML implementation remain blocked by the independent human review and candidate-approval gates.
- References: [W3C XML Signature 1.1](https://www.w3.org/TR/xmldsig-core1/); [NIST SP 800-131A Rev. 2](https://csrc.nist.gov/pubs/sp/800/131/a/r2/final).



## P89.6 — Java SAML cryptographic API compatibility and non-exportable signing — 2027-01-01

- The SAML implementation remains vendor-neutral. No AWS KMS SDK, IAM assumption/policy, ARN setting, AWS topology, or other KMS-vendor SDK/configuration is approved. Defer AWS KMS, GCP Cloud KMS, Azure Key Vault or HSM selection until a concrete deployment target or hospital security requirement exists.
- Keycloak and Microsoft Entra ID remain the intended federation IdPs. Helixis remains authoritative for tenant membership, facility scope, roles, granular permissions and clinical access. The earlier Firebase Auth suggestion is architectural drift and is withdrawn for this SAML workstream; do not conflate Firebase Authentication, Keycloak/Entra federation and Helixis authorization. Existing OIDC is unchanged.
- The SP Redirect signing interface is an operation, not a key-export API: `SamlRequestSigningKeyProvider.signRedirectQuery(tenantId, providerId, providerVersion, signingInput)` returns signature bytes only. The application does not receive a `PrivateKey` object or private-key bytes and does not execute local RSA signing. The no-backend implementation throws `SAML_REQUEST_SIGNING_KEY_BACKEND_UNAVAILABLE`; no generated, bundled, software or static fallback is allowed.
- Verification keys remain behind `SamlVerificationKeyProvider`, returning a key set bound to the exact tenant/provider/configuration version. The resolver validates active status, validity dates, RSA key strength, digital-signature usage, validity metadata and SHA-256 fingerprint before accepting certificates. Missing, empty, invalid, expired, revoked, wrong-version or unreachable material rejects authentication.
- Handoff encryption remains behind `SamlKmsKeyWrapper`; no concrete backend is selected. Missing, unreachable or invalid wrap/unwrap material rejects the handoff; no software/static fallback is allowed.
- OpenSAML 5.3.0 API compatibility: semantic validation uses the pinned library's singular `AuthnContextClassRef` and declaration accessors. The implementation must validate the exact signature-covered Assertion object, and any invalid additional signature continues to reject the message.
- Test suites remain separate: (1) synthetic/mocked IdP SAML assertion/signature/correlation/replay/handoff; (2) independent Helixis tenant/facility/role/permission authorization; (3) missing/invalid/expired/revoked/wrong-version/unreachable key-material rejection. Test-only signing keys are ephemeral under Maven `target/`; no private test key is committed. No test suite is claimed to have passed by this entry.
- This entry records API and architecture corrections only. It does not select a KMS vendor, provision production secrets, enable a live IdP, authorize clinical access, or satisfy independent security review.


## P89.7 — enabled-provider signing-key rollover and consistent trust snapshots — 2027-01-01

- The earlier certificate lifecycle trigger required providers to be DISABLED before certificate add/retire/revoke. That made overlap rollover impossible for an enabled IdP. Migration 0035_saml_enabled_provider_key_rollover.sql permits certificate mutations while the provider is DISABLED or ENABLED, but rejects them while status is PENDING_APPROVAL so the two-person enable decision cannot be applied to a changed trust set.
- A certificate add/retire/revoke transaction increments the parent provider version exactly once. The provider audit ledger records CERTIFICATE_SET_UPDATED and the certificate ledger records the specific CERTIFICATE_ADDED, CERTIFICATE_RETIRING or CERTIFICATE_REVOKED event. These changes are atomic. Every mutation remains gated by the existing tenant actor, permission, rationale and recent-MFA checks.
- TRUSTED and RETIRING certificates remain accepted during the overlap phase. REVOKED is excluded immediately. The last active key may be revoked for emergency compromise response; if no currently valid key remains, the authentication registry and verifier reject the enabled provider (fail closed) until an approved key is installed and lifecycle state is restored.
- The admin adapter permits staging a certificate with a future notBefore date, provided it is correctly parsed, has RSA >= 2048, explicit digitalSignature key usage, and notAfter remains in the future. The runtime registry filters out future certificates until their activation time.
- The read-side provider transaction uses PostgreSQL REPEATABLE READ so provider configuration/version and certificate-set rows come from one MVCC snapshot during a concurrent rotation.
- Security/availability tradeoff: any trust-set mutation increments provider version and invalidates outstanding SAML authentication transactions from the prior version. An in-flight browser login may need to restart, while the provider remains enabled and fresh logins can use the overlap set. Do not describe this as preserving in-flight transactions.
- PostgreSQL integration tests cover add-new-key while enabled, overlap with a RETIRING key, immediate revocation, last-key fail-closed state, version/audit records and blocking mutation during PENDING_APPROVAL. Java tests cover future-dated certificate staging and acceptance of RETIRING keys. Results are determined only by the corresponding CI jobs.
- This remains vendor-neutral: no AWS KMS SDK, IAM policy, ARN, cloud topology or other concrete KMS/HSM integration is selected. Keycloak and Microsoft Entra ID remain IdPs; Helixis remains the authorization authority; OIDC is unchanged.


## P89.8 — SP-initiated AuthnRequest Redirect signing contract — 2027-01-01

- Added contract tests around the actual OpenSAML AuthnRequest factory, not only the standalone signing-key interface. The test signer uses an ephemeral in-memory 2048-bit RSA key and verifies the resulting Redirect signature over the exact encoded `SAMLRequest`, `RelayState`, and `SigAlg` bytes in the required order. No test private key is written to a file or committed.
- Tests assert the signer receives the exact tenant ID, provider ID and provider version, and that the raw-DEFLATE request decodes to the expected destination, ACS URL, SP issuer and persistent NameID policy. The signer returns signature bytes only; the production application receives no private-key object or bytes.
- Added negative coverage for no signer bean / fail-closed default, unreachable signer, invalid signature length, mismatched transaction binding, and reserved SAML query parameters. A reserved or ambiguous destination is rejected before invoking the signing backend.
- Corrected transaction binding enforcement to include `idpSsoBinding`, in addition to tenant, provider, version, SP entity ID, ACS URL and IdP SSO URL. A transaction with a stale or mismatched transport binding cannot be used to construct a request.
- This is a protocol-boundary/test improvement only. It does not implement or select a production signing backend, KMS/HSM vendor, cloud topology or key custody model. AWS KMS SDK, IAM assumptions and ARN config remain prohibited; OIDC is unchanged. Production remains disabled pending institutional provisioning and independent security review.
- CI determines test status; this entry makes no test-pass or approval claim.


## P91.1 — protocol-state database grants and atomic consume validation — 2027-01-01

- Corrected a least-privilege mismatch in the SAML protocol-state datasource contract. JdbcSamlProtocolStateStore checks that the parent provider remains ENABLED at the exact configuration version during transaction creation, lookup, response consumption and handoff operations. Those same-transaction gates query only tenant_id, provider_id, version and status from helixis_saml_provider_registrations.
- The previous state-role grant description omitted that read and incorrectly implied the state role needed no provider-table permission. A role provisioned with only the migration-0034 table grants could not execute the adapter's provider-gating subqueries. The required addition is column-level SELECT on those four lifecycle fields only, under the provider table's existing FORCE RLS policy and transaction-local helixis.tenant_id context.
- The state role does not receive provider configuration fields, IdP certificates, administration events, provider writes, membership/session access or clinical access. It remains a separate non-owner, NOSUPERUSER, NOBYPASSRLS identity; replay identifiers remain INSERT-only.
- Added PostgreSQL integration coverage using a non-login least-privilege role. The test checks column grants and denied sensitive access, tenant RLS, current provider/version gates, duplicate Response and Assertion rollback behavior, concurrent DELETE .. RETURNING consumption across two sessions, and browser-bound one-time handoff consumption.
- No migration checksum was changed and no KMS/HSM vendor, AWS SDK, IAM assumption, ARN or cloud topology was selected. OIDC remains unchanged; SAML remains disabled pending institutional provisioning and independent human security review.
- Test status is determined by CI for the exact PR head; this entry does not claim a test pass or security approval.


## P91.2 — preserve insert-only replay privileges with unqualified conflict handling — 2027-01-01

- PostgreSQL integration testing exposed that the JDBC replay insert used `ON CONFLICT (identifier_type,identifier_digest) DO NOTHING`. On PostgreSQL 16, naming an arbiter conflict target requires SELECT privilege on the target columns, so an INSERT-only state role correctly rejected the statement.
- Replaced the targeted clause with `ON CONFLICT DO NOTHING` in the Java adapter and its PostgreSQL contract test. PostgreSQL permits an omitted conflict target for DO NOTHING; the current replay table has only its primary-key uniqueness constraint, so duplicate Response/Assertion digests continue to produce an insert count of zero without granting read access.
- Extended the role test to assert the replay type/digest columns remain unreadable while replay insertion remains permitted. This preserves the intended non-owner, NOSUPERUSER, NOBYPASSRLS role and insert-only replay table contract; no SELECT, UPDATE or DELETE replay privilege is introduced.
- The integration test now covers the actual source of the permission failure as well as atomic rollback when either replay insert encounters a duplicate. No migration checksum changes. OIDC and provider-neutral key boundaries remain unchanged; no KMS vendor, AWS SDK, IAM assumption, ARN or cloud topology is introduced.
- CI status is determined only by checks on the latest PR head. This is not independent human security review or production approval.


## P92.1 — private SAML protocol workload authentication and runtime wiring — 2027-01-01

- The private Java protocol controller and Next.js handoff consumer existed, but the service SecurityFilterChain did not register `SamlProtocolWorkloadAuthenticationFilter` or authorize the protocol workload authority. The catch-all `denyAll` therefore blocked every protocol endpoint even when the API was explicitly enabled. This was an availability/integration defect; it did not create an unauthenticated access path.
- Registered the protocol workload filter before AuthorizationFilter and added a separate `/internal/v1/saml/**` authorization rule requiring `SAML_PROTOCOL_WORKLOAD` plus the explicit protocol-api enabled flag. The more-specific SAML administration rule remains separate and retains its own authority.
- The protocol filter accepts only a TLS-validated leaf certificate with current validity, digitalSignature key usage, TLS clientAuth EKU and the exact configured SPIFFE URI SAN. The TLS trust store remains responsible for certificate-chain validation. A missing or mismatched certificate rejects the request before controller execution.
- Disabled servlet-container auto-registration for both admin and protocol workload filters. They must execute only at their explicit Spring Security filter-chain positions so certificate identity cannot be lost or evaluated outside the SecurityContext lifecycle.
- Added explicit protocol-api configuration defaults: disabled, mTLS disabled unless the shared TLS setting is enabled, empty workload URI SAN and a 262144-byte form-body limit. This also supplies the previously missing required positive maxFormBodyBytes record property at application startup.
- Removed the duplicate identity-envelope configuration class, which could create duplicate bean definitions or demand a key-wrapper bean when no approved backend exists. The remaining crypto configuration activates only when the operator explicitly enables crypto and supplies a `SamlKmsKeyWrapper` bean. No backend means no handoff service and no fallback.
- Added direct filter tests and a Spring Boot security-chain test for configured workload acceptance, missing-certificate rejection, explicit body-limit binding and disabled outer servlet-filter registration.
- Confirmed the existing PostgresAuthRepository computes session expiry as the minimum of configured session TTL and VerifiedIdentity.expiresAt. The SAML ACS route therefore reuses existing identity/session behavior without extending the accepted SAML validity window.
- No production key backend, AWS KMS SDK, IAM assumption, ARN configuration, cloud topology, mTLS private certificate, live IdP, or institutional trust was added. SAML/protocol API/crypto defaults remain disabled. OIDC and Helixis-owned membership/facility/role/permission authorization remain unchanged.
- Test outcomes are determined by CI for the exact PR head. This entry does not claim test success, independent human review, institutional approval or production readiness.


## P92.2 — Spring SAML service constructor and JDBC proxy startup compatibility — 2027-01-01

- The first full Spring application-context test found that `SamlResponseProcessingService` and `SamlAuthenticationTransactionService` each had a production constructor plus a package-private test-clock constructor, but neither selected the production constructor with `@Autowired`. Spring therefore attempted to instantiate them through a nonexistent no-argument constructor. The intended public production constructors are now explicit injection points; the package-private deterministic test constructors remain available to tests.
- The same context test exposed that the three JDBC `@Repository` adapters (provider registry, protocol state store and optional provider administration) were final. Spring's repository exception-translation post-processor uses the configured class-based proxy strategy and could not create a CGLIB proxy for the final classes. Their class declarations are now proxy-compatible while the implementations still expose the same narrow interfaces and method behavior.
- The integration test now loads the actual Spring Boot application context with the protocol API explicitly enabled for test, then verifies the real `FilterChainProxy` admits only the expected certificate workload and rejects missing client certificates. It also verifies explicit protocol body-limit binding and disabled outer servlet registration.
- On the latest tested head at the time of this entry, Java Maven verification completed with 45 tests, zero failures/errors/skips. The result must remain tied to that immutable head and the corresponding GitHub Actions job. This is automated application/test evidence only.
- No production service enablement, mTLS material, KMS/HSM backend, AWS SDK, IAM assumption, ARN or cloud topology was added. OIDC behavior remains unchanged, and the service continues to fail closed without institutional trust and an approved key backend.


## P92.3 — strict Next.js verified SAML handoff envelope validation — 2027-01-01

- The ACS route previously decoded the private Java `byte[]` identity envelope with permissive Node Base64/UTF-8 conversion and performed partial field validation inline. The source is an mTLS-authenticated Java workload, but the web-session creation boundary must still enforce a precise, versioned identity contract rather than relying on TypeScript shape assertions or permissive parsers.
- Extracted `parseVerifiedSamlHandoff` into a server-only auth contract module and made the ACS route call it before constructing a session. It checks canonical standard Base64, byte/encoded-size bounds, fatal UTF-8 decoding, valid JSON object shape, exact outer and inner key sets, schema version 1, positive safe provider version and exact tenant/provider/version/ACS binding.
- The parser requires the encrypted-envelope metadata to match the authenticated consume response, including SP entity ID and ACS URL, and requires a syntactically valid originating AuthnRequest ID. It enforces the fixed identity-only fields and bounds (issuer, 512-character subject, 160-character display name and optional assurance), rejects control characters and unexpected claims such as groups, roles, permissions, MFA or membership data, and accepts only strict UTC ISO instants with valid calendar dates. Authentication cannot be more than 60 seconds in the future; identity expiry must be in the future and later than authentication.
- The ACS continues to create the existing session only after the complete consume response and inner envelope pass validation. Session lifetime remains capped by VerifiedIdentity expiry through the existing repository. No tenant membership or clinical authorization is created.
- Added adversarial unit coverage for malformed/non-canonical Base64, invalid UTF-8/JSON, oversized envelopes, unexpected claims, field bounds/control characters, invalid dates, expired/future identity times and mismatched scope/version/SP/ACS bindings.
- The helper's test results must be tied to CI for the exact immutable PR head. This work does not add a key backend, change mTLS, enable SAML, select a KMS vendor, modify OIDC or replace independent human/institutional review.

## P93.1 — synthetic Next.js SAML login route assurance — 2027-01-01

- Added a Node test harness that compiles and invokes the actual Next.js SAML initiation and ACS route handlers. Protocol-service, infrastructure and session-repository dependencies are replaced with synthetic in-process stubs; no live IdP, credentials, certificates, database or clinical data are used.
- Initiation coverage verifies tenant/provider scope rejection before protocol invocation, HTTPS IdP redirect handling, a fresh 256-bit browser-correlation value, short-lived HttpOnly/Secure/SameSite=None host-only cookie attributes, and no-store/referrer protections.
- ACS coverage exercises the real route sequence: bounded form intake and browser correlation, protocol response validation, one-time handoff consumption, strict versioned envelope parsing, and creation of the existing Helixis web session. Negative cases assert no session call for missing/malformed correlation, invalid content type, declared or streamed oversized body, validation/expired-transaction failure, malformed handoff code, cross-tenant/provider route scope, mismatched outer/inner handoff metadata, malformed envelope, unavailable consume service and unavailable session persistence.
- The successful synthetic case asserts that the session receives only the fixed VerifiedIdentity fields and that no group, role, membership or permission claim is created or forwarded. This is session establishment only; it does not create tenant membership, facility scope, roles, permissions or clinical access.
- The test TypeScript project now includes only the two relevant route handlers in addition to its existing library sources, so tests execute compiled production handlers rather than copied route logic.
- This is the first Next.js route-boundary slice of P93, not complete end-to-end SAML assurance. Java protocol cryptographic processing, real mTLS transport verification, PostgreSQL replay/atomic-consume integration and broader cross-component transaction tests remain subsequent P93 work. CI results must be tied to the exact immutable PR head; no independent human security review or institutional approval is implied.
- OIDC behavior remains unchanged. SAML and protocol API remain disabled by default; no production credentials, institutional trust, key backend, KMS vendor, AWS SDK, IAM assumption, ARN or cloud topology is introduced.

## P93.2 — synthetic mutual-TLS protocol transport assurance — 2027-01-01

- Added an integration-style Node test that invokes the actual Next.js SAML protocol-service client against a local HTTPS server requiring a client certificate. The test creates a disposable local CA and short-lived server/client certificates at runtime; no certificate, private key or trust material is committed or reused outside the test.
- Exercised all three private protocol operations over the same mutually authenticated TLS boundary: AuthnRequest start, SAML POST response validation, and one-time handoff consumption. The server asserts a verified client-certificate chain and the synthetic workload URI SAN, plus the exact HTTP method, route, content type, tenant/provider/correlation headers and request bodies.
- Added fail-closed cases for an untrusted server certificate, missing client-key configuration, an oversized outbound request, non-2xx service response, wrong response media type, invalid UTF-8, non-object JSON and an oversized response. No request is sent for an oversized outbound body or absent client-key configuration.
- Hardened the protocol client to require application/json on successful responses, decode UTF-8 with fatal error handling, require a JSON object, enforce the existing response byte limit and reject non-2xx responses without parsing potentially untrusted error bodies. Failures remain normalized to SamlProtocolServiceError; there is no alternate transport or authentication fallback.
- The test uses ephemeral synthetic certificates and an in-process HTTPS server, not the deployed Java service or production certificate authority. The separate Spring tests continue to validate Java workload-certificate attributes and filter-chain enforcement; this slice establishes the Next.js side's actual TLS client behavior.
- P93 remains incomplete. A live Next.js-to-Spring service deployment test, Java HTTP-controller orchestration coverage, and direct use of the production JdbcSamlProtocolStateStore in an integrated transaction test remain subsequent assurance work. Existing Java/OpenSAML synthetic validation tests and PostgreSQL transaction/replay/consume integration tests remain separate suites.
- OIDC is unchanged. SAML and protocol API remain disabled by default. No production certificates, institutional trust, KMS vendor, AWS SDK, IAM assumption, ARN or cloud topology is introduced. This is automated evidence only, not independent human security review, institutional approval or production readiness.


## P93.3 — Java private protocol HTTP-controller orchestration — 2027-01-01

- Added Spring MVC route-level tests against the actual `SamlProtocolController` mappings. The success path exercises the real AuthnRequest factory, outstanding browser transaction lookup, bounded POST decoder, hardened XML parser, OpenSAML signature verifier, semantic validator, atomic response-consume port, encrypted identity handoff service and one-time consume endpoint as one controller sequence.
- The synthetic IdP signing key and handoff data-key wrapper are generated or used only by the test fixture. The test uses an in-memory implementation of `SamlProtocolStateStore`; it does **not** exercise `JdbcSamlProtocolStateStore`, PostgreSQL RLS, SQL grants or database concurrency. The in-memory adapter is a controller orchestration test double, not evidence of durable-state integration.
- Negative route coverage rejects a cross-tenant request, mismatched browser correlation, tampered signed assertion, oversized form body, repeated response after transaction consumption, wrong handoff browser correlation, wrong provider version and a missing handoff crypto service. Rejected pre-consumption responses leave the valid transaction available for a subsequent valid response.
- The successful handoff returns only the existing verified identity envelope. The test asserts no groups, roles, permissions or membership claims are present; the Java protocol controller does not create a web session or Helixis authorization grants.
- P93 remains incomplete. A Java integration test that invokes the production `JdbcSamlProtocolStateStore` against PostgreSQL, including the configured least-privilege state role, remains outstanding. A deployed Next.js-to-Spring service test also remains outstanding; prior Next.js mTLS client tests and Spring certificate-filter tests are separate synthetic boundaries. Automated route tests are not independent human security review or institutional approval.
- No production key provider, KMS/HSM vendor, cloud topology, AWS SDK, IAM assumption, ARN, live IdP, production certificate, institutional trust or SAML activation was added. SAML and protocol API remain disabled by default; OIDC is unchanged. Test outcomes are determined only by CI for the exact immutable PR head.


## P93.4 — production JDBC SAML protocol state integration — 2027-01-01

- Added a Java integration test that instantiates the production `JdbcSamlProtocolStateStore` with the production Spring `JdbcTemplate` / `TransactionTemplate` execution model and connects to an isolated PostgreSQL database through a dedicated LOGIN role created as `NOSUPERUSER NOBYPASSRLS`. No in-memory store is used for this persistence slice.
- The temporary database creates the provider lifecycle columns and three protocol-state tables with the migration-0032/0034 column, key, foreign-key, expiry and FORCE-RLS contract needed by the adapter. The test uses a schema fixture, not a full migration runner; the existing PostgreSQL repository/migration integration workflow continues to validate the complete ordered migration chain separately.
- The test verifies tenant RLS isolation, provider enabled/version gates, browser-correlation matching, the four-column-only provider lifecycle SELECT grant, no provider configuration read, and INSERT-only replay privileges. It drives real adapter calls for transaction creation/lookup, atomic DELETE plus Response/Assertion replay inserts, rollback when either replay digest is duplicated, concurrent transaction consumption, provider disable/version invalidation, and browser-bound concurrent one-time handoff consumption.
- The Java CI job now provisions its own PostgreSQL 16 service and supplies only ephemeral test admin connection variables. The integration test creates uniquely named temporary database/role resources and drops them after execution; the test role and synthetic envelope data are not deployment credentials or production key material.
- This test directly exercises the production JDBC adapter but does not run the whole Spring Boot HTTP service against that database or combine a live mTLS handshake with a real IdP. It is database/adapter integration evidence only. P93 still requires deployed Next.js-to-Spring assurance and independent human security review/institutional provisioning before activation.
- OIDC behavior is unchanged. No KMS/HSM vendor, AWS SDK, IAM assumption, ARN, cloud topology, production certificate, live IdP, tenant membership/session grant or clinical authorization path is introduced. SAML and the protocol API remain disabled by default. Automated CI is not human security approval or production readiness.


## P93.5 — Next.js protocol client to Spring Boot over mTLS with PostgreSQL-backed state — 2027-01-01

- Added a cross-component integration test that starts the real Spring Boot SAML service with an ephemeral HTTPS server certificate and required client-certificate authentication, then launches the compiled production TypeScript `saml-protocol-service-client` in a separate Node.js process. The Node client calls the real `/requests`, `/responses/validate` and `/handoffs/consume` HTTP routes; no HTTP controller or protocol client is stubbed.
- Spring resolves the enabled provider and signing certificate through the real `JdbcSamlProviderRegistry` read pool and persists transaction, replay and handoff state through the production `JdbcSamlProtocolStateStore`. The temporary PostgreSQL database gives provider configuration to a separate read-only registry role and gives protocol state to a non-owner `NOSUPERUSER NOBYPASSRLS` role with only lifecycle-column SELECT, transaction/handoff read-write-delete and replay INSERT grants. All state tables and provider lookup tables enforce tenant RLS.
- The test creates ephemeral CA/server/client certificates. The authorized client certificate has clientAuth EKU, digital-signature key usage and the exact Next.js SPIFFE URI SAN. A second CA-trusted client certificate with a different URI SAN completes TLS but is rejected by the Java workload filter before any transaction row is created.
- After the real Next.js client creates an AuthnRequest, the Java test retrieves the matching persisted transaction and generates an assertion signed by the ephemeral synthetic IdP key. The actual Next.js client POSTs that response to the real Spring service; OpenSAML validates the signature and semantic bindings, PostgreSQL atomically consumes the transaction and inserts Response/Assertion replay identifiers, and the test-only RSA wrapper protects the AES identity envelope before it is stored. The real client then attempts a consume with the wrong browser correlation (rejected without burning the handoff) and successfully consumes with the original browser correlation.
- The test asserts one transaction is created by the authenticated start call, the wrong workload certificate creates none, the valid response leaves two replay digests and no outstanding transaction, and the successful one-time handoff leaves no stored handoff. It validates the returned identity-only envelope and explicitly checks that group, role, permission and membership fields are absent.
- The Spring protocol controller is no longer declared `final`, allowing its existing `@Validated` method-validation advice to create the class proxy required by the real service runtime. The integration test exercises this runtime rather than a standalone MockMvc controller.
- The synthetic RSA wrapper exists only in the Java test configuration, with `helixis.saml.crypto.enabled=false` for this app instance. It does not supply a production key backend, does not alter the provider-neutral key-provider interfaces, and does not choose a KMS/HSM vendor. The test TLS material, test DB roles and temporary database are deleted after execution.
- The Java CI job now installs Node.js dependencies, compiles the existing TypeScript test build, provisions PostgreSQL 16 and runs the cross-component test as part of Java Maven verification. The test is skipped by default outside the explicit CI integration environment.
- This is a deployed-style local integration test using an embedded real Spring server, actual Node HTTPS client and PostgreSQL—not a production deployment or a real institutional IdP. No production certificate, IdP credential, tenant membership, Helixis session or clinical authorization is created. P93 still requires institutional provisioning and independent human security review before activation; SAML remains disabled by default in normal deployments and OIDC is unchanged. Exact CI outcomes must be tied to the immutable PR head.


## P93.6 — end-to-end ACS and existing Helixis session assurance — 2027-01-01

- Extend the P93.5 real Next.js-to-Spring mTLS/PostgreSQL integration so the Node process invokes the compiled production Next.js SAML start and ACS route handlers, not only the private protocol client directly.
- The real start route creates the browser-correlation value and host-only cookie. Java reads the resulting persisted transaction, generates the synthetic signed Assertion, and submits the SAML POST to the real ACS route with that same browser cookie.
- The real ACS route calls the production mTLS protocol client for response validation and one-time handoff consumption, runs the strict verified-handoff contract, and creates the existing PostgresAuthRepository web session in the temporary PostgreSQL database. The bridge then resolves the opaque cookie through that same production PostgreSQL session repository; the cookie value is never written to logs or returned to the Java harness.
- Add a separate temporary authentication-runtime role with NOSUPERUSER NOBYPASSRLS and only SELECT, INSERT on the platform web-session table. The test asserts cookie security attributes, persisted/resolvable identity and absence of groups, memberships, facilities, roles, capabilities and permissions.
- A wrong browser-correlation callback must leave the transaction outstanding and create no session. A successful callback creates exactly one session; replaying the same SAML POST must not create another session or change the replay set. The Java protocol state continues to use its separate registry and protocol roles.
- All IdP keys, mTLS credentials, browser correlation values, database roles and session data are disposable synthetic test fixtures. The session table shape mirrors the existing platform session contract; no tenant membership or clinical authorization row is created.
- No production credentials, IdP trust, live institutional connection, key backend or KMS/HSM vendor is introduced. AWS KMS SDKs, IAM assumptions and ARN settings remain prohibited; OIDC behavior is unchanged. SAML/protocol API defaults remain disabled. CI results are recorded only after exact-head verification; this test is not independent human security review or institutional approval.


## P94.1 — scope-bound, vendor-neutral SAML handoff key wrapping — 2027-01-01

- Replaced the unscoped `SamlKmsKeyWrapper.currentKeyId()/wrap(keyId)/unwrap(keyId)` interface with `SamlDataKeyWrappingProvider`. Every operation now receives a validated `SamlDataKeyWrappingContext` containing tenant ID, provider ID, immutable provider configuration version and the fixed `IDENTITY_HANDOFF` purpose.
- Wrapping returns a bounded `SamlWrappedDataKey` containing an opaque immutable key-version reference and wrapped data-key bytes. The existing PostgreSQL `encryption_key_id` field stores that reference; no migration is required. Unwrap receives the same scope and exact stored reference; the contract prohibits mutable alias resolution and current-key fallback.
- Retained AES-256-GCM handoff encryption and the existing associated-data binding. The cipher uses scoped context for both wrapping and unwrapping, clones the transient data-key buffer passed to the wrapper and clears the clone and generated data-key buffer after use.
- Added a fail-closed provider that rejects both operations. Spring handoff crypto still requires explicit crypto enablement and an institution-supplied provider bean. No default provider, local key, software KEK, environment secret or alternate-backend fallback is introduced.
- Updated synthetic test-only RSA wrappers to assert exact tenant/provider/version/purpose context and return opaque test references. These are disposable fixtures only, not an approved production wrapping algorithm or provider.
- Updated service-boundary and SAML architecture documentation plus the independent-review checklist for scope binding, immutable key references and institutional key-custody decisions.
- No AWS KMS SDK, IAM assumption/policy, ARN setting, GCP/Azure SDK, vendor endpoint, cloud topology, secret or production key backend is added. Keycloak and Microsoft Entra ID remain IdPs; Helixis remains the sole membership/facility/role/permission authority; OIDC behavior is unchanged.
- SAML, protocol API and handoff crypto remain disabled by default. Production activation still requires institution-specific key-custody and operational-lifecycle decisions plus independent human security review. This change is not a production deployment or security approval; exact CI outcomes must be tied to the immutable PR head.


## P94.2 — institutional SAML key-custody and lifecycle decision record — 2027-01-01

- Added `docs/saml-institutional-key-custody-decision-record.md` as a versioned, vendor-neutral institutional decision template covering key ownership, accountable role slots, separation of duties, isolation scope, asset inventory, provisioning/activation, rotation, emergency revocation, recovery/backup, availability, audit, jurisdiction/contracts and production gates.
- Kept every institution-specific selection unresolved. Service-wide, institution, tenant, provider and layered isolation are presented as alternatives with trade-offs; none is selected. Named institutional owners, approval references, cryptoperiods, RTO/RPO, SLOs, recovery design and legal determinations remain blank/NOT DECIDED.
- Explicitly separates SP signing keys, IdP public verification certificates, handoff wrapping keys, transient handoff DEKs and workload mTLS credentials. P89.7 IdP certificate lifecycle is distinguished from internal Helixis cryptographic key custody.
- Preserves the P94.1 contract: each wrap/unwrap is scoped by tenant, provider, immutable provider configuration version and the only current purpose, `IDENTITY_HANDOFF`; unwrap uses the exact immutable persisted key reference. No current-key/mutable-alias substitution or backend fallback is allowed.
- Records the contract-fit issue that P94.1 context has no institution identifier. If institution-level isolation spans multiple tenants, an authoritative institution-to-tenant mapping or separately reviewed narrow context amendment is required. No speculative context field, purpose enum value or lifecycle API is added.
- Defines G0–G6 institutional/engineering gates. All remain BLOCKED until the institution completes and signs the record, approved isolation is checked against the contract, an adapter is independently reviewed/tested, provisioning and operational rehearsals are evidenced, and production activation is separately authorized.
- Updated the SAML architecture, Java service boundary and P89 independent-review checklist to reference the decision record.
- Documentation-only change. No code, migration, production key, backend, vendor SDK, cloud/IAM/ARN/endpoint/secret configuration, workload credential, live IdP, or SAML activation is added. AWS-specific SDK/IAM/ARN assumptions remain prohibited; no GCP/Azure or other vendor is selected. OIDC and Helixis-owned authorization remain unchanged. SAML, protocol API and handoff crypto remain disabled by default.
- The decision template and repository checks are not institutional approval, independent human security review, or production readiness. Exact CI outcomes must be recorded against the immutable PR head.


## P94.3 — SAML handoff key-provider consumer conformance assurance — 2027-01-01

- Added `SamlDataKeyWrappingProviderConformanceTest` to exercise the actual AES-GCM identity-envelope cipher at the provider boundary. The test-only, in-memory providers are deliberately non-cryptographic fixtures and are not production algorithms or adapters.
- The suite verifies exact tenant/provider/provider-version/`IDENTITY_HANDOFF` context, immutable reference use through a synthetic rotation, denial of revoked and unknown references without current-key substitution, AES-GCM authentication failure for tenant/provider/version/key-reference tampering, cipher-boundary failure with the no-backend provider, and rejection of a provider returning a non-AES-256 data key.
- Added `docs/saml-key-provider-conformance.md` with normative behavior for any future adapter and a separate evidence list covering wrong-scope/version, revocation propagation, concurrency, outage/timeout/throttling, backup restoration, least privilege and audit.
- The tests establish only application-consumer behavior. They do not claim an actual key service, wrapping algorithm, custody control, lifecycle operation, provider authorization or institutional adapter has passed. An approved implementation must supply its own exact-config conformance evidence and independent review.
- No production backend, vendor SDK, cloud/IAM/ARN/endpoint/secret configuration, key provisioning or lifecycle API is added. No new purpose value is added; P94.1 remains tenant/provider/version plus `IDENTITY_HANDOFF`. P94.2 institutional decision and G0–G6 production gates remain BLOCKED. SAML/protocol API/handoff crypto remain disabled by default; OIDC and Helixis-owned authorization remain unchanged.
- CI outcomes are to be recorded only against this milestone's exact immutable PR head. Synthetic test keys/data are isolated to the test process and are not reusable deployment material.


## P94.4 — SAML plaintext data-key buffer ownership and lifetime — 2027-01-01

- Defined explicit byte-array ownership in `SamlDataKeyWrappingProvider`: wrap receives a borrowed read-only plaintext DEK buffer that must not be retained or mutated; unwrap transfers ownership of a fresh mutable 32-byte DEK buffer to the caller.
- The cipher now creates the AES-256 DEK directly in its method-owned byte array with `SecureRandom`, avoiding an intermediate JCE `SecretKey` object/encoding copy. The method-owned DEK is cleared in `finally`.
- The cipher clears the borrowed wrap buffer after provider success or exception and clears the unwrapped DEK after decryption success or AES-GCM failure.
- Added tests proving wrap-input clearing on both successful and exceptional provider calls and unwrap-output clearing after successful decrypt and authentication failure.
- Explicitly limited the claim: application array clearing reduces avoidable copies but does not prove complete JVM/JCE, garbage collector, crash-dump, diagnostic or hardware zeroization. Future adapter reviews must assess the exact implementation/runtime and internal key-material handling.
- No provider/backend, key material, vendor, SDK, cloud/IAM/ARN/endpoint/secret, migration, new key purpose or deployment topology is added. P94.2 institutional decisions remain unresolved; SAML/protocol API/handoff crypto remain disabled by default; OIDC and Helixis-owned authorization remain unchanged. Exact-head CI is required before this work is considered validated.


## P94.5 — SAML plaintext identity-envelope buffer lifetime — 2027-01-01

- The Java handoff service now treats the cipher's decrypted identity-envelope byte array as a temporary owned buffer. It makes the defensive ConsumedHandoff snapshot and clears the original decrypt-result array in a finally block.
- ConsumedHandoff continues returning defensive copies and now exposes an idempotent clear operation for its service-owned snapshot.
- The private protocol controller copies the payload once into the existing response DTO and clears the service-owned snapshot in a finally block after transfer.
- Added service-level coverage for preserving the payload in the defensive snapshot while clearing the cipher-returned array, plus HTTP-controller coverage asserting the service-owned snapshot is cleared while the serialized response remains byte-for-byte compatible.
- The response DTO remains live until framework serialization. Jackson/JVM/transport internals, garbage collection, diagnostics and the receiving Next.js process can hold independent copies; this work does not claim complete runtime or hardware zeroization. The Next.js consumer's own plaintext lifecycle remains a separate review item.
- No API/schema/DB changes, key-provider/backend/vendor/SDK/KMS/HSM/cloud/IAM/ARN/secret configuration, new key purpose, production key, SAML activation or authorization change. SAML remains disabled by default; OIDC and Helixis-owned authorization remain unchanged. Exact-head CI is required before validation is recorded.


## P94.6 — Next.js plaintext handoff buffer lifecycle — 2027-01-01

- The mTLS protocol client now takes owned copies of response chunks and clears those chunk copies plus the assembled response-body Buffer after JSON parsing. Chunks are also cleared on oversized, aborted, malformed and failed response paths.
- The strict handoff parser clears its Base64-decoded plaintext-envelope Buffer in a finally block after decoding/JSON parsing, including later schema and binding rejection paths.
- The ACS route clears its bounded SAML POST stream chunks after assembly, clears the raw form Buffer after the mTLS validation call completes or fails, and blanks the encoded identity-envelope reference on the mutable consume response after strict parsing succeeds or throws.
- Added tests for decoded-buffer cleanup after accepted and rejected handoff envelopes, response chunk/body cleanup over the synthetic mTLS server, and ACS encoded-envelope reference release on valid and invalid handoffs.
- JavaScript strings and parsed identity fields remain immutable; TextDecoder/JSON/V8, TLS/HTTP, diagnostics, garbage collection and session persistence may create additional copies. This is application-owned buffer lifetime hardening, not complete Node.js/V8/transport zeroization.
- No API/schema/session/database/key-provider/backend/vendor/SDK/KMS/HSM/cloud/IAM/ARN/secret configuration, new key purpose, production key or SAML activation. Strict protocol bindings, identity-only claims, existing Helixis session creation and Helixis-owned authorization remain unchanged; OIDC behavior is unchanged. Exact-head CI is required before validation is recorded.

## 2027-01-01 — PostgreSQL integration CI coverage repair (foundation closure)

- Goal: close the confirmed CI coverage gap identified during the read-only engineering audit; preserve the existing separate ordered migration verification step.
- The old explicit `test:postgres` list omitted the clinical evidence, claim-proof, clinical-access audit, governance register, governance approval-event and governance audit integration suites. The general unit-test job does not configure the disposable database URL, so discovering the files there was not proof of execution.
- Replaced the fixed list with `scripts/test-postgres.cjs`, which discovers all `tests/postgres-*.integration.test.cjs` suites, sorts them deterministically, runs them serially, and selects the migration-runner suite only for `test:migrations`. Both commands require `HELIXIS_TEST_DATABASE_URL` and reject missing TAP summaries, zero tests, skips and TODOs. Existing individual tests remain unchanged.
- Added runner unit tests for file discovery, migration separation, missing database configuration and skip/TODO/empty/missing summary rejection. The three runner unit tests and script syntax check passed locally on Node 24.24.0; absent-database invocation exited nonzero as intended. The full Node 20/PostgreSQL 16 CI result is pending exact-head verification; no live database was accessed.
- No schema/migration, identity, SAML activation, authorization, clinical-data, production deployment or institutional configuration changes. P94.7 remains an independent draft workstream; institutional key custody and independent security review remain blocked.
- Next: validate all discovered suites in disposable GitHub CI, correct any genuine isolated-suite failures, and record exact-head evidence before merge.

## 2027-01-01 — PostgreSQL coverage repair validation and synthetic layout separation

- PR #140 exact head `d128de968c729dd5838599877d5d241cfdce3463` passed CI run 53158857938 and candidate-review run 53158857905. The PostgreSQL job executed 17 repository suites (21 tests passed, zero skips/TODOs) and the separate migration suite (one test passed, zero skips/TODOs). PR merged into main at `090e073eb60b40f100ef8184ea6e7bb988716840`. No institutional database was accessed.
- P94.7 PR #139 remains draft. The engineering review identified an early HTTP response/outstanding write ownership question; it needs targeted regression evidence before merge. The comment is not independent human security approval.
- Added `docs/current-engineering-status.md` as a maintained index of current capabilities, active work and externally blocked gates, linked from README. Historical milestone entries remain intact.
- Goal: remove the fixture-backed clinical shell and client state provider from the shared root layout. Public, authentication and protected administration pages no longer compose the demo shell.
- Added an explicit `/demo/workspace` layout and overview with the existing routed clinical demo pages, demo-only links, clear synthetic labeling and exit link. Preserved `/demo` as the original standalone medication-evidence prototype. Legacy top-level demo page URLs redirect to the corresponding demo route with only their permitted single-value fixture selector; no authorization is granted by a redirect.
- Existing demo data and clinical services are unchanged. No authentication/authorization, institutional data endpoint, schema, production infrastructure, key configuration or SAML activation changes.
- Demo routing helper tests passed locally on Node 24.24.0 using native TypeScript loading (two tests); actual project compilation and full Node 20 CI remain pending exact-head verification. Browser appearance and interaction have not been independently exercised.
- Next: check CI exact head, then build the authenticated organization discovery/dashboard journey. Maintain all institutional release gates.

## 2027-01-01 — Synthetic layout validation and authenticated organization selection

- PR #141 exact head `38299520b902745e25b7afb3b581cb4e4d4c13a8` passed CI run 53159226481 and candidate-review run 53159226523 and merged at `71e00e4b427fc8ed5e2d844517f3fb3a591c6cbc`. Browser interaction and deployment remain unverified.
- Goal: begin the real authenticated organization dashboard without introducing a cross-tenant database enumeration or weakening RLS. The user enters a known organization identifier supplied by their administrator; the server resolves active membership and roles before fetching the minimal organization overview. Only explicitly assigned ACTIVE facilities and permission-eligible navigation are rendered. Invalid, suspended, mismatched or unavailable directory results show generic denial/unavailable states. The downstream route remains independently responsible for access checks.
- Fixed an integration defect: shared organization API context, organization repository default configuration and logout previously required legacy single-provider OIDC configuration even for a verified institution-specific session. They now use the existing shared infrastructure configuration. Legacy OIDC start/callback still require their original configuration. Logout retains exact Origin and cross-site checks and session revocation.
- Added empty private SAML protocol environment placeholders to the example; these do not configure or enable SAML.
- Added tests for selected-tenant access, facility filtering, permission/navigation projection, denial before overview access, directory failure, provider-neutral API/session composition and logout, including cross-origin rejection. Full CI pending exact-head validation; no claim of local execution or browser QA.
- This is an explicit-selection slice, not global organization discovery. No migration or RLS change, no live clinical or integration endpoint, external credential, production deployment or institutional activation. Cross-tenant self-discovery requires a separate narrowly scoped authorization design and tests; do not enumerate tenants or use browser-provided identities. P94.7 transport-review question and P94.2 institutional gates remain unresolved.

## P94.7 — SAML request-side buffer ownership — 2027-01-01

- The ACS route now treats Fetch ReadableStream chunks as borrowed input. Accepted chunks are copied into application-owned Buffers and only those copies are cleared after bounded body assembly; the source chunks are not mutated. An over-limit source chunk is rejected without being retained or cleared by the route.
- The existing assembled raw form Buffer remains ACS-owned and is cleared after the mTLS validation call succeeds or fails.
- The mTLS protocol client distinguishes borrowed caller Buffers from JSON-serialization Buffers it owns. Client-owned serialized JSON bytes are cleared only after the request-write callback or terminal request close (or before submission for construction/oversize rejection). Both successful and failed calls wait for transport release before settling, so caller-owned bytes remain valid until the caller can safely clear them. Early responses do not prove that outbound writing has finished; timeout/error destroys the request but does not itself prove release.
- Added synthetic mTLS coverage asserting serialized JSON payload-buffer cleanup, caller-provided raw POST Buffer preservation, and unchanged request bytes. Added ACS route coverage proving a source ReadableStream chunk is not mutated while the owned copies are cleared.
- Node TLS/socket/kernel internals may retain outbound copies; JS strings and object values are immutable and runtime-managed. This reduces application-owned byte-buffer lifetime only and does not claim complete Node/V8/transport/hardware zeroization.
- No API/schema/session/database/key-provider/backend/vendor/SDK/KMS/HSM/cloud/IAM/ARN/secret configuration, new key purpose, production key or SAML activation. OIDC unchanged; strict SAML validation, mTLS, one-time handoff, existing Helixis session and Helixis-owned authorization semantics remain unchanged. Exact-head CI is required.
- Follow-up regression coverage verifies early success and rejection, timeout/write failure, premature close and synchronous end failure. Five targeted tests and the synthetic mTLS test passed locally on Node 24; repository exact-head CI and candidate review remain required. Independent human security approval is not claimed.

- P94.7 merged in [PR #139](https://github.com/yourgeekbro/Helixis-AI/pull/139) at `d01e376aa72aa727f46db96cf674c68cea034d48`. Exact head `f165fab742f74e8b8e27660e8fbb4ff38a2e6652` passed [CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53163215618) and [candidate review](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53163215435). SAML remains disabled; independent human approval remains outstanding.

## Dashboard — session-bound organization discovery — 2027-01-01

- Implement a bounded directory projection from the current verified web session and original cookie digest. Active membership and organization status are rechecked by the database. Existing tenant selection and product authorization remain independent.
- Add migration 0036 and a dedicated non-login, non-member, non-BYPASSRLS executor with minimal column grants, fixed search path and explicit active-row policies. No ordinary runtime cross-tenant table grants. Explicit environment-specific EXECUTE grant required; PUBLIC denied. No environment applied or activated.
- Add migration verification and synthetic negative/positive repository integration tests. Two local directory unit tests passed; exact-head full CI is required. No production data or live clinical access.

- Directory merged in [PR #143](https://github.com/yourgeekbro/Helixis-AI/pull/143) at `677e0480e3b085e9075d4bc17108664cb8fa8e25`. Exact head `ce66d235ab79920f6026b99920e32e9e9f34107d` passed [CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53163873654) and [candidate review](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53163873699); [main CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53164130948) passed. PostgreSQL: 22 repository tests across 18 suites plus one ordered migration test, zero skips or failures. Environment-specific EXECUTE grant remains outstanding.

## Authenticated onboarding and invitation acceptance — 2027-01-01

- Add a verified-session and verified-email organization request form and strict POST endpoint. Server generates a tenant UUID and fixed initial owner role, reuses atomic pending review creation; no self-activation. Owner-only status lookup uses exact issuer/subject, tenant RLS and active owner membership; pending status is not an access grant. The dashboard links to both workflows.
- Replace invitation placeholder with authenticated recipient form. Use same-origin POST with no token in URLs or persistent storage; password field cleared on submission. Require the existing 43-character token format and bound streamed JSON bodies to 4096 bytes independently of Content-Length. Preserve existing one-time consumption and authorization semantics.
- Add API regression tests for origin, session, verified email, unexpected fields, owner identity, replay, stream bounds and response projections; extend the PostgreSQL lifecycle suite for owner-only pending/active/closed status. Exact-head CI and candidate review required; no deployed browser testing, email delivery, rate limiter, deduplication, live migration, institutional approval or clinical activation.

- Onboarding [PR #144](https://github.com/yourgeekbro/Helixis-AI/pull/144) merged at `a84644fb33facb629a0a76922c60ebab47b1a921`. Exact head `1c02caf4c0d3dff2fcd1b90ee3d04e5db898a087` passed [CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53164747443), [candidate review](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53164747480) and [post-merge CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53165058471). PostgreSQL: 22 repository tests and one ordered migration test, no skips/failures. Production operational and institutional gates remain.

## Synthetic clinical workspace — subject grants and fixture reconciliation — 2027-01-01

- Implement migration 0037: synthetic-only opaque subject references, fixed case catalog, exact tenant/facility/membership foreign keys, time-limited revocable grants, forced RLS and no PUBLIC access. Facility-scope removal cascades dependent grants; reassigning does not restore case access. No automatic seed or runtime write privileges.
- Clinical page rechecks modern patient-context permission, exact live session/cookie digest, tenant, facility, membership, role and explicit grant. Evidence permission separately required for selected case; use server-side existing deterministic medication reconciliation on fixed fabricated inputs, not persisted patient records. No patient/claim proof retrieval or review writes. No clinical decision or production activation.
- Three focused local tests passed (Node 24 native TypeScript scratch copies); new PostgreSQL suite and ordered migration verification require exact-head CI. DBA-approved synthetic case/grant provision, SELECT-only runtime grants, independent release/security review, clinical audit and real patient mapping remain outstanding.

## Synthetic clinical workspace — persistent evidence publication — 2027-01-01

- PR #145 merged at `044ab7be152a12b704121c64e7da82c1430d284d`; [post-merge CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53166130082) passed.
- Migration 0038 binds an immutable, forced-RLS synthetic publication to the existing synthetic subject and persisted claim proof. Operator-only provisioning writes the fixed fabricated evidence and proof via existing repositories in a pinned transaction, validates readback, and publishes a point-in-time copy. Web runtime does not require raw clinical table privileges.
- Selected-case reads recheck the exact current session/grant/role in one authorization statement, validate the publication against the fixed catalogue, display persisted proof and recomputed reconciliation, and fail closed on missing or malformed content. No implicit fixture substitution, automatic seed, clinical decision write, or production activation.
- Exact-head CI and approved synthetic staging provisioning remain required. See [synthetic publication boundary](docs/synthetic-evidence-publication.md). SAML and independent institutional release gates remain unchanged.

## Synthetic clinical workspace — evidence review and audit history — 2027-01-01

- PR #146 merged at `cea703b24a29dd753bdb8a68a81c161ef82fbb70`; [post-merge CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53167004897) passed.
- Migration 0039 adds a subject/publication/proof-bound append-only ledger; single immutable acknowledgement/defer assessment per reviewer, fixed reason codes, idempotent replay, no arbitrary clinical content or claim mutation.
- Shared authorization predicate checks exact live session, tenant, facility, membership and grant. Writes also require evidence review and recent MFA at the application and INSERT boundaries; audit history separately requires audit plus evidence/context read. The UI and bounded same-origin API are synthetic only.
- No legacy review table grants needed. Operational provisioning, full security audit, supersession policy, independent institutional review and live clinical activation remain outstanding. See [synthetic review events](docs/synthetic-review-events.md).

## Controlled synthetic healthcare integration — offline source import — 2027-01-01

- PR #147 merged at `c0d96b7f7be5595e8e2ed6dbdffc5599066c4e12`; [post-merge CI](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53167865731) passed.
- Built-in fixed data-only source artifact, SHA-256 payload/artifact identity, exact source mapping into V1 clinical evidence and deterministic proof. No network, external artifact execution, or arbitrary inputs.
- Trusted operator-only import requires active exact single-facility SANDBOX registration and current authorization, fixed capability and no-credential reference. Under existing lifecycle locks, one pinned transaction writes P77 receipt/event chain, publishes normalized evidence and proof and links the exact committed import via migration 0040. Exact replay verified; no retroactive provenance; rollback on failure.
- Authorized clinical page displays immutable import metadata only, with no web raw integration grants. No P76 external attestation/certification, live clinical activation, automatic staging provisioning or institutional release. See [synthetic source import](docs/synthetic-source-import.md).

## Synthetic encounter preparation

- Group unresolved medication evidence, ordered source records, exact coverage requirements, stored proof and permitted reviewer history in one read-only view.
- Recheck clinical.encounter.prepare in the application and in the same database statement as the case grant. Preserve discrepancies after assessment. No additional grants, migrations, patient data or external calls.

## Facility-scoped integration console

PR #149 passed post-merge CI. Replaced the integration placeholder with a server-rendered list of authorized single-facility synthetic registrations, latest receipt state and restricted history. Added versioned sandbox suspension and resumption using existing domain transitions and lifecycle events. A dedicated staging connection separates console privileges from the clinical runtime. See [setup and access boundaries](docs/sandbox-console.md).


## Sandbox console staging role

Added a one-time isolated staging role script. The PostgreSQL console fixture uses its exact grants separately from organization lookups and checks restrictions on clinical reads and lifecycle mutations. See [staging setup](docs/sandbox-console.md).


## P95 — Permanent synthetic clinician regression

Reconciled #150–157, including Chrome console coverage and the signed OIDC change. The temporary staging branches were closed without merging. The [clinical journey](docs/clinical-journey.md) now runs with an isolated fixture build, a synthetic TLS issuer, disposable PostgreSQL and Chrome. No test resolver or test identity is part of the application build.

## P96 — Authenticated clinical workspace

Shared navigation connects organization selection, active facilities, assigned case search, reconciliation, source details, claim proof, authorized review and encounter preparation. Directory results are limited to the first 100 authorized cases. Only the case reference and permitted progress label enter the search component. Review status is scoped to the current reviewer. Raw snapshots, provenance, history and MFA decisions remain on the server until a case is opened with the required permissions.

The permanent journey now checks search, review progress, evidence disclosure and narrow-screen overflow. No new database grants, real patient identities or external services are required.
