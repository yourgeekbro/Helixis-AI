# Helixis AI — Engineering Log

> **Purpose:** Durable, reviewable project journal for engineers. Record implementation work, decisions, validation evidence, known limitations, and the next planned steps here. Update this file in the same pull request as each meaningful engineering change.

- **Project:** Helixis AI
- **Product statement:** An intelligence layer to help clinicians eliminate consultant blindness.
- **Repository:** https://github.com/yourgeekbro/Helixis-AI
- **Log started:** 2026-12-29
- **Current phase:** Initial application shell / synthetic-data demonstration
- **Current baseline:** Initial workspace PR #1 merged into `main` (merge commit `a4f0a8ca873a145216edbcbeb475c18cceb31b24`).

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
- PR #2 was merged into `main` at `70bb70422edd91f26da4794190993251feea0766`. The push-triggered CI run #3 passed all four gates: dependency installation, lint, typecheck, and production build. [Run #3](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52478154502).


### 2026-12-29 — P1 clinical domain model (implementation in progress)

**Goal**
- Establish the first typed clinical evidence model for the medication lifecycle, aligned to Clinical State Reconciliation and the initial medication reconciliation vertical slice.

**Changes on `feat/clinical-domain-model`**
- Added `lib/domain/clinical/medication.ts` with typed evidence sources, source-level medication assertions, separate clinical effective and source-recorded timestamps, coverage records, typed order/dispense/administration/patient-report events, human reconciliation decisions, and evidence assessments.
- Added non-mutating runtime validators for medication assertions and coverage records.
- Added a deterministic assessment primitive that retains all input assertions and exposes independent conflict, incomplete-coverage, and stale signals alongside a primary state.
- Added fabricated contradictory Metformin assertions and complete/partial coverage fixtures. The fixture values are explicitly synthetic.
- Refined conflict detection to require overlapping effective-validity intervals, preventing a historical STOPPED assertion followed by a later ACTIVE assertion from being mislabeled as a conflict.
- Clarified that an empty evidence set is PARTIAL (with a separate stale signal), not a supported state.
- Added `docs/clinical-domain-model.md` describing semantics, invariants, assumptions, and limitations.

**Domain decisions**
- Source assertions remain facts about what a source reported; assessment does not overwrite or choose between them.
- Clinical effective time and source-recorded time are distinct.
- Order, dispense, administration, and patient/caregiver report are separate event types and must not be treated as interchangeable evidence.
- Missing or incomplete coverage is not evidence of absence.
- Conflicted is the primary state when determinate assertions disagree during overlapping effective-validity intervals; sequential non-overlapping statuses are not a conflict. Partial-coverage and stale signals remain independently visible.
- This is a deterministic data model, not a clinically validated reconciliation algorithm or medical recommendation.

**Validation**
- Added Node built-in test cases for valid/invalid temporal intervals, explicit coverage limitations, contradictory assertions, partial coverage, stale evidence, UNKNOWN assertions, sequential non-overlapping statuses, and empty evidence.
- Added a dedicated TypeScript test compilation config, a Node built-in test runner suite, and an `npm test` CI step. PR #3 CI passed on the latest branch head, including the test stage and production build: [run #8](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52478770064).
- The merged P0 baseline passed dependency installation, lint, typecheck, and production build.

**Safety/privacy**
- No live patient data, identifiers, EHR/HIS connection, chart write, or autonomous clinical decision logic added.
- All fixtures are fabricated and marked as demonstration data.

**Known limitations**
- Runtime validation is hand-written TypeScript validation rather than a formal JSON Schema/Zod contract.
- Coverage assessment is intentionally conservative and does not yet reconcile requested source/scope/period against every assertion.
- Medication concept normalization and lifecycle-event reconciliation are deferred to later slices.

**Next**
1. Review and merge PR #3 after human approval.
2. Review the P2 deterministic reconciliation service in PR #4.
3. Generate and commit a package lockfile from a network-enabled development environment, then switch CI to `npm ci`.


**Additional implementation update**
- Added `tsconfig.test.json` to compile only the domain model into an ignored temporary output directory.
- Added `npm test` using Node's built-in test runner, with tests covering the initial model invariants.
- Extended GitHub Actions to execute the test suite before the production build.


**Pull request**
- Opened PR [#3 — Provenance-aware clinical medication domain model](https://github.com/yourgeekbro/Helixis-AI/pull/3).
- Branch: `feat/clinical-domain-model`.
- PR head at opening: `3be15e459ce26533735b3322e4d49c07b87e500b`.
- Initial CI run [#4](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52478573343) was cancelled by the workflow's concurrency policy when follow-up commits were pushed. A fresh run is triggered for the latest branch head; its result is pending.


### 2026-12-29 — P2 deterministic medication reconciliation engine (implementation in progress)

**Goal**
- Turn the P1 medication evidence primitives into a deterministic, read-only reconciliation service without choosing a winning source or overwriting source assertions.

**Changes on `feat/medication-reconciliation-engine`**
- Added `lib/domain/clinical/reconciliation.ts`.
- Added conservative grouping: normalized concept ID when present; otherwise exact normalized display + strength + form. No fuzzy matching, synonym expansion, or inferred equivalence.
- Added exact duplicate-cluster detection using same medication group, source ID, source-local record ID, asserted status, effective interval, and recorded timestamp. Every assertion remains in the output.
- Reused P1 evidence assessment so conflicts require overlapping effective-validity intervals and incomplete coverage/staleness remain independent signals.
- Added human review validation and coverage tracking (`NEEDS_REVIEW`, `PARTIALLY_REVIEWED`, `REVIEWED`). Decisions with cross-group references or missing actor/rationale/time details are rejected and reported.
- Added tests for deterministic grouping, no fuzzy matching, concept-ID grouping, duplicate preservation, review coverage, cross-group rejection, retained conflict state after human review, and invalid decisions.
- Added `docs/medication-reconciliation.md` documenting grouping, duplicate, conflict, review, determinism, and limitation policies.

**Domain decisions**
- A medication group is a deterministic evidence bucket, not a claim that all records refer to the same clinically interchangeable product when only a display fallback is available.
- Duplicate detection is a review signal; it never removes a source assertion.
- A human review record and the source evidence assessment remain separate. A group can be marked reviewed while its evidence state remains CONFLICTED.
- Review decisions are only applied when all referenced assertion IDs belong to the same medication group.
- Invalid review decisions are not silently ignored; they are returned in a deduplicated rejection list with reasons.

**Validation**
- Added P2 test cases to the existing `npm test` suite. GitHub Actions run #9 passed all gates on 2026-12-29: dependency installation, lint, typecheck, unit tests, and production build. [Run #9](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52487146503). The run used commit `59b26ce21a0c2fcb9aeb92c4056e353c294610e5`; subsequent branch commits updated documentation/log only. No local test/build is claimed because the current execution environment cannot install dependencies or clone the repository.
- P1 CI passed on the latest P1 branch head: [run #8](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52478770064).

**Safety/privacy**
- No live patient data, EHR/HIS connection, chart writes, clinical recommendation, or autonomous decision logic added.
- All test fixtures remain fabricated.

**Known limitations**
- Coverage is currently supplied as a shared evidence-set input and passed to each medication group; per-source, per-scope, per-period matching remains future work.
- Concept identifiers are accepted as supplied; no terminology server validates them.
- The service is in-memory and deterministic; no persistence or audit database is connected.

**Next**
1. Run P2 tests, lint, typecheck, and production build in GitHub Actions; address any failures.
2. Open PR #4 targeting the P1 branch. Merge order is PR #3 first, then PR #4.
3. After P2 review, connect the service to a review-oriented UI without changing source facts.
4. Generate a package lockfile and move CI to `npm ci` when a network-enabled development environment is available.

**Pull request dependency**
- PR #3 remains open and unmerged at the time of this entry. P2 is stacked on `feat/clinical-domain-model` and must not merge to `main` before PR #3.

**CI workflow adjustment**
- Updated the P1 base branch and this branch so pull-request CI also runs when a stacked pull request targets `feat/clinical-domain-model`, while retaining CI for PRs targeting `main`.
- This avoids treating an untriggered workflow as a passing check. PR #4 run #9 completed successfully.

**Validation result**
- P2 CI run #9: SUCCESS — install, lint, typecheck, unit tests, and production build all passed.
- PR #4 remains open and stacked on PR #3. No PR has been merged as part of this work.


### 2026-12-29 — P3 evidence-bound clinical claim contracts (implementation in progress)

**Goal**
- Add deterministic proof checks for a narrow, structured clinician-facing medication-status statement. A claim must not be labeled supported unless all declared evidence, provenance, temporal, coverage, and freshness checks pass.

**Changes on `feat/evidence-bound-clinical-claims`**
- Added `lib/domain/clinical/claim-proof.ts` with a structured medication-status claim contract and deterministic proof checker.
- Claim evidence IDs must exactly cover all supplied assertions for the medication identity; omitted contradictory assertions and unrelated extra references prevent a positive proof.
- Claims require explicit source IDs, coverage scope, and required coverage period. Every source contributing an assertion must have a declared coverage requirement, and each requirement must be satisfied by complete, fresh coverage.
- Proof checks include source provenance, clinical effective time, recorded/captured timestamps, active status agreement at the claim's as-of time, source coverage, and freshness.
- Proof outputs include status, independent check flags, reasons, assertion IDs, and inspectable source-record provenance.
- Display wording is generated from structured medication identity/status/as-of fields, rather than accepting free-form statement text that could contradict the fields being checked.
- Added tests for positive proof, omitted contradictory evidence, temporal conflict, missing coverage, stale evidence, unsupported expected status, missing citations, future-dated evidence, and generated statement wording.
- Added `docs/evidence-bound-claims.md` documenting proof states, invariants, safety boundaries, and limitations.

**Domain decisions**
- `PROVEN` means consistent with all supplied evidence and explicitly declared coverage under deterministic rules; it does not mean the patient is taking the medication or that the medication is clinically appropriate.
- Only assertions effective at the claim's clinical as-of time participate in status agreement; proof evaluation time is a separate clock.
- A claim cannot cherry-pick supporting assertions: every supplied assertion matching the medication identity must be cited.
- Every source contributing evidence must have explicit coverage requirements. Missing coverage cannot be treated as proof of absence.
- The statement text is generated from structured fields to avoid mismatch between prose and the expected status being proved.

**Validation**
- P3 tests are integrated into the existing Node test runner. GitHub Actions run #10 passed dependency installation, lint, typecheck, unit tests, and production build: [run #10](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52487711548).
- No local test/build is claimed; the current execution environment cannot install dependencies or clone the repository.
- P2 CI passed install, lint, typecheck, unit tests, and production build: [run #9](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52487146503).

**Safety/privacy**
- No live patient data, EHR/HIS connection, chart writes, autonomous clinical decisions, or medical recommendations are introduced.
- All tests use fabricated data.

**Known limitations**
- The proof contract is intentionally narrow: medication status only.
- Coverage requirements are caller-declared; no source registry or institution-level completeness policy is connected.
- Concept IDs are not externally validated.
- This is an engineering proof contract, not a clinically validated algorithm or certification.

**Next**
1. Review PR #5 targeting the P2 branch. Merge order remains PR #3, then #4, then #5.
2. After proof contracts are reviewed, connect the reconciliation and proof results to the clinician workspace UI with explicit evidence inspection and non-authoritative state labels.
3. Generate a package lockfile from a network-enabled environment and switch CI to `npm ci`.

**Pull request dependency**
- P3 is stacked on `feat/medication-reconciliation-engine` and must not merge to `main` before PR #4.

**Pull request and validation**
- Opened PR [#5 — Evidence-bound medication claim proof contracts](https://github.com/yourgeekbro/Helixis-AI/pull/5).
- PR #5 targets `feat/medication-reconciliation-engine` and is stacked on PR #4.
- CI run #10 passed all gates on 2026-12-29: install, lint, typecheck, unit tests, and production build. [Run #10](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52487711548).
- No PR has been merged as part of P2/P3 work.


### 2026-12-29 — P4 evidence inspection workspace integration (implementation in progress)

**Goal**
- Surface P1-P3 reconciliation and proof results in the existing clinician workspace so users can inspect the source evidence behind a clinical state.

**Changes on `feat/evidence-inspection-workspace`**
- Connected the patient drawer to the P1 medication evidence fixtures, P2 reconciliation service, and P3 medication-status proof checker.
- Added a structured proof panel for the synthetic Ahmed Khan / Metformin example, including proof status, reconciliation state, human review coverage, individual deterministic checks, and proof reasons.
- Added inspectable source assertion cards showing source kind, display name, source-local record ID, source-asserted status, effective date, recorded date, and assertion ID.
- Kept source status labels distinct from reconciliation states; ACTIVE/STOPPED are source assertions, while SUPPORTED/CONFLICTED/PARTIAL/STALE are derived evidence states.
- Other synthetic patient rows explicitly state that no patient-specific proof fixture is wired; they do not reuse the Ahmed Khan evidence.
- Added responsive proof panel styling and `docs/evidence-inspection-workspace.md`.

**Domain/UI decisions**
- The UI consumes domain-service outputs; it does not independently calculate proof or reconciliation state.
- The current contradictory fixture intentionally renders CONFLICTED, and no UI action can convert it to supported or rewrite source evidence.
- Evidence proof is shown as a structured contract result, not as a clinical recommendation or claim of adherence.

**Validation**
- Initial P4 CI run #11 failed at lint because of one unescaped apostrophe in JSX and existing unused imports/state; no typecheck, tests, or build ran in that attempt. These lint issues were corrected. Intermediate run #12 was cancelled by the concurrency policy when the engineering log was updated. Latest run #13 passed dependency installation, lint, typecheck, unit tests, and production build: [run #13](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52488315003). P3 CI passed all gates: [run #10](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52487711548).
- No local build is claimed because this environment cannot clone/install the repository.

**Safety/privacy**
- All patient and evidence records remain fabricated.
- No live clinical data, EHR/HIS integration, chart writes, or autonomous decisions are added.

**Known limitations**
- The proof panel is currently wired to one synthetic patient fixture only.
- The dashboard's existing queue and resolved controls remain demonstration-only and are not persisted clinician review records.
- Live loading, error, and source-authorization states remain future work pending an approved integration.

**Next**
1. Run lint, typecheck, tests, and production build for the UI integration.
2. Open PR #6 targeting `feat/evidence-bound-clinical-claims`; merge order remains PR #3, #4, #5, then #6.
3. Replace the local-only demonstration interactions with a persisted, auditable clinician review workflow after the evidence contract is reviewed.
4. Design security, tenancy, source authorization, and audit controls before any live institutional integration.


**CI correction**
- Removed unused UI imports and unused setter, escaped the JSX apostrophe, and removed an unused binding in the reconciliation helper.
- Latest CI run #13 passed all five gates on the corrected P4 branch head.

**Pull request and validation**
- Opened PR [#6 — Connect evidence proof and source inspection to workspace](https://github.com/yourgeekbro/Helixis-AI/pull/6).
- PR #6 targets `feat/evidence-bound-clinical-claims` and is stacked on PR #5.
- Latest CI run #13 passed install, lint, typecheck, unit tests, and production build. [Run #13](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52488315003).
- No PR has been merged as part of P4.


### 2026-12-29 — P5 clinician review interaction prototype (implementation in progress)

**Goal**
- Demonstrate the human review step against the P2 reconciliation service while keeping source assertions and evidence proof state separate.

**Changes on `feat/clinician-review-prototype`**
- Added a local-only review interaction to the synthetic Metformin evidence panel.
- Reviewer can select ACCEPTED, REJECTED, or DEFERRED and provide a rationale.
- The UI creates a typed `ReconciliationDecision` with synthetic actor metadata, timestamp, rationale, and references to all assertions in the group.
- The P2 reconciliation service re-evaluates the group with the decision; review coverage updates to REVIEWED and latest decision is displayed.
- Evidence assessment and P3 proof status remain CONFLICTED, demonstrating that a review record does not rewrite source evidence or turn conflict into proof.
- Added responsive review controls and `docs/clinician-review-prototype.md`.

**Domain and safety decisions**
- The interaction is explicitly local-only and ephemeral; React component state is not durable storage or an audit log.
- Actor metadata is synthetic and must never be trusted for production audit records. Production actor identity must be derived server-side from an authenticated session.
- No EHR/HIS integration, chart write, or autonomous decision is introduced.
- Reloading the page clears the local demo decision.

**Validation**
- P5 CI run #14 passed dependency installation, lint, typecheck, unit tests, and production build: [run #14](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52488733324). P4 UI CI also passed all five gates: [run #13](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52488315003).
- No local build is claimed because this environment cannot clone/install the repository.

**Known limitations**
- No durable persistence, authenticated identity, role authorization, tenant isolation, or server-side audit trail exists.
- No concurrency/idempotency controls or institutional decision supersession policy exists.
- The UI uses a synthetic clinician identity and synthetic medication evidence only.

**Next**
1. Run CI for P5 and address any lint/typecheck/test/build failures.
2. Open PR #7 targeting `feat/evidence-inspection-workspace`; merge order remains PR #3, #4, #5, #6, then #7.
3. Design a server-side append-only review API and audit store before any production review workflow.
4. Add authentication, role/tenant authorization, audit retention, and security threat model before live clinical integration.


**Pull request and validation**
- Opened PR [#7 — Clinician review interaction prototype](https://github.com/yourgeekbro/Helixis-AI/pull/7).
- PR #7 targets `feat/evidence-inspection-workspace` and is stacked on PR #6.
- CI run #14 passed install, lint, typecheck, unit tests, and production build. [Run #14](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52488733324).
- No PR has been merged as part of P5.


### 2026-12-29 — P6 server-side clinician review workflow contract

**Goal**
- Define a secure server-side review recording boundary without introducing a misleading mock API or claiming persistence before authentication and database infrastructure are selected.

**Changes on `feat/server-side-review-workflow`**
- Added `lib/domain/clinical/review-workflow.ts` with typed authenticated reviewer context, review request/result contracts, and an append-only repository interface.
- Added deterministic validation for reviewer identity, authorization capability, tenant scope, group identity, rationale, unique and in-group assertion references, server timestamp, and same-group supersession references.
- Reviewer identity and decision timestamp are populated from trusted server-side context/dependencies; neither is accepted from the review request.
- Added tenant-scoped idempotency contract. Repository implementations must atomically append once, return the original record for an identical retry, and reject reuse of a key with a different request fingerprint.
- Added `tests/review-workflow.test.cjs` for trusted actor/timestamp, authorization and tenant checks, foreign assertion rejection, idempotent retries, and rationale/reference validation.
- Added `docs/review-workflow-architecture.md` describing authentication, authorization, transaction requirements, append-only history, tenant isolation, supersession, and remaining production work.
- Updated CI pull-request base filters to include the P5 and P6 stacked branches.

**Domain and architecture decisions**
- The repository API exposes append-if-absent only; there is no update/delete operation.
- Idempotency is scoped by tenant. A production adapter must enforce uniqueness and fingerprint comparison atomically inside a transaction or equivalent concurrency-safe operation.
- A review decision remains separate from source evidence and proof state. Review does not erase contradictions or establish medication truth.
- Supersession is an explicit link to a prior decision, not mutation of that decision.
- The service receives an authenticated reviewer context; actual identity-provider integration and role policy remain outside this milestone.

**Safety/privacy**
- No live patient data, actual user identity, database, identity provider, EHR/HIS connection, chart write, or HTTP API route was added.
- The in-memory repository exists only in unit tests. It is not durable and must not be deployed as production storage.
- Tenant scope and authorization are contract inputs, not claims that production isolation or access control is already enforced.

**Validation**
- Added service-level unit tests compiled by the existing TypeScript test build and executed by Node's test runner in CI.
- CI results are pending; no local dependency install, test, lint, typecheck, or production build is claimed.

**Known limitations**
- A production database adapter must implement atomic append/idempotency and enforce tenant/group/evidence constraints.
- Authentication, tenant membership lookup, role policy, API route protections, audit retention, and institutional supersession policy are not implemented.
- No database concurrency or cross-tenant integration test is possible until the production persistence technology is selected.

**Next**
1. Run the full CI pipeline and fix any failures.
2. Review the contract with engineering/security and clinical workflow owners.
3. Select the identity and persistence architecture before implementing a server route or replacing the local-only UI.
4. Add transactional database and authorization integration tests once those dependencies are approved.

**Pull request**
- Opened [PR #8 — Define server-side clinician review workflow](https://github.com/yourgeekbro/Helixis-AI/pull/8), targeting `feat/clinician-review-prototype` and stacked on PR #7. PR head: `b347b3ebe9e8226f5f038a91384e13d01409fa06`.
- GitHub Actions run [#15](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52494249695) was queued when this log was last checked; no passing CI result is claimed yet.


### 2026-12-29 — P7 review audit persistence foundation

**P6 validation correction**
- The earlier P6 entry recorded CI as pending at the time of its first check. Subsequent GitHub Actions runs #23 and #25 completed successfully. Run [#25](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52494294341) passed install, lint, typecheck, unit tests, and production build on commit `aa9c0f69ff70ff8ee52bf5b845fe54e1841f3c3f`.

**Goal**
- Add a tenant-scoped PostgreSQL persistence schema and repository adapter for P6 review decisions, while keeping the application decoupled from a specific SQL driver and avoiding claims of a deployed database.

**Changes on `feat/review-audit-persistence-foundation`**
- Added `db/migrations/0001_review_decisions.sql` with tenant-scoped decision identity, tenant-scoped idempotency uniqueness, medication group identity, optional same-tenant/same-group supersession foreign key, JSON decision snapshot, and database creation timestamp.
- Enabled and forced PostgreSQL row-level security using a transaction-local `helixis.tenant_id` setting.
- Added an append-only trigger rejecting UPDATE and DELETE. Runtime role provisioning guidance explicitly excludes UPDATE, DELETE, TRUNCATE, ownership, and BYPASSRLS.
- Added `PostgresReviewDecisionRepository`, which sets tenant context in the transaction, uses unique-conflict-safe insert semantics, returns the original record for matching idempotent retries, and rejects idempotency-key reuse with a different fingerprint.
- Added a driver-neutral transactional SQL interface; no database package or connection secret was added.
- Made medication group scope an explicit repository input rather than parsing it from the fingerprint. Bound the stable request fingerprint to the authenticated actor ID as well as normalized review request fields, preventing an idempotency key from replaying under a different reviewer.
- Added fake-SQL adapter tests and `docs/review-audit-persistence.md` describing deployment requirements and validation limits.
- Expanded CI pull-request base filters for the P7 stacked branch.

**Architecture and safety decisions**
- PostgreSQL is the proposed persistence target for review audit records; this is a schema/adapter implementation, not a connected or deployed service.
- Runtime tenant isolation depends on PostgreSQL RLS plus a non-owner, non-BYPASSRLS application role. A verified server identity must supply tenant context; request-body tenant IDs are not trusted.
- The adapter requires a transaction abstraction pinned to one connection. Production use must validate concurrency and isolation behavior against a real PostgreSQL instance.
- Review snapshots remain distinct from source assertions and evidence proof. The schema does not invent a patient/evidence data model or imply clinical correctness.
- The schema does not implement legal retention, correction, deletion, export, or institutional audit policy.

**Validation**
- Added unit tests for transaction-local tenant setting, append result, matching idempotent retry, fingerprint mismatch, and migration security invariants.
- CI for P7 is pending at the time of this log update. No PostgreSQL integration test or deployed database validation is claimed.

**Known limitations**
- Migration has not been applied to a running database; no driver, database URL, secret, identity provider, or API route is configured.
- Fake SQL tests cannot prove PostgreSQL RLS, triggers, unique-index concurrency, role permissions, or connection-pool transaction behavior.
- Assertion references are checked by the P6 service but are not database foreign keys until a normalized evidence store is designed.
- Production deployment requires privileged migration role, restricted runtime role grants, real database integration tests, backup/recovery controls, and institutional retention policy.

**Next**
1. Run CI and fix any TypeScript/test/lint/build failures.
2. Add PostgreSQL integration tests using a real ephemeral PostgreSQL service and least-privilege runtime role.
3. Review identity provider/session architecture and tenant membership resolution before exposing any API route.
4. Define evidence/source persistence and audit retention with clinical, security, and institutional stakeholders.

**Pull request**
- Opened [PR #9 — Tenant-scoped review audit persistence foundation](https://github.com/yourgeekbro/Helixis-AI/pull/9), targeting `feat/server-side-review-workflow` and stacked on PR #8.
- CI run [#27](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52496004226) was queued when first checked; subsequent commits to the branch retrigger CI. Final status is pending.


### 2026-12-29 — P8 PostgreSQL integration validation

**Goal**
- Replace the P7 fake-SQL-only confidence gap with repeatable integration checks against a real PostgreSQL server and the same restricted role model documented for runtime use.

**Changes on feat/postgres-integration-tests**
- Added tests/postgres-review-repository.integration.test.cjs, which applies the P7 migration to an ephemeral PostgreSQL database and exercises the actual repository adapter through a pg transaction wrapper.
- The test provisions a temporary runtime role that is explicitly non-superuser, non-owner, and NOBYPASSRLS, with SELECT/INSERT grants only.
- Added assertions for transaction-local tenant context, forced RLS metadata, cross-tenant read isolation, cross-tenant write rejection, denied UPDATE/DELETE/TRUNCATE privileges, append-only trigger behavior, same-group supersession foreign-key enforcement, concurrent same-key inserts, matching idempotent retry behavior, and mismatching fingerprint rejection.
- Added the pg package as a development dependency and the npm run test:postgres script. The production application has no new database connection configuration.
- Added a dedicated GitHub Actions job with a disposable PostgreSQL 16 service container. The normal unit-test run skips the integration test when HELIXIS_TEST_DATABASE_URL is absent.
- Updated docs/review-audit-persistence.md with the test contract, local invocation, CI behavior, and explicit limits.
- Expanded the CI pull-request base-branch filter for this stacked P8 branch.

**Architecture and safety decisions**
- The integration test creates and destroys a temporary database role and test table/function inside the disposable CI database; it does not configure or connect to an institutional or production database.
- The restricted runtime role has only SELECT and INSERT. Separate privileged migration/test operations validate the append-only trigger; production runtime credentials are not present.
- PostgreSQL 16 CI results validate only the tested schema/adapter behavior. They do not establish the behavior of a managed production database, pooler, secret manager, backup system, or institution-specific role configuration.
- No API route, authentication provider, tenant membership resolver, patient data model, EHR/HIS connection, chart write, or live patient data is introduced.

**Validation**
- P7 standard CI run #30 completed successfully: dependency installation, lint, typecheck, unit tests, and production build. https://github.com/yourgeekbro/Helixis-AI/actions/runs/52496115980
- First P8 run [#32](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52497450084) passed lint, typecheck, unit tests, and production build. The PostgreSQL assertions executed through the expected RLS, permission, foreign-key, and append-only checks, but test teardown failed because the temporary role still held a schema grant. Added DROP OWNED before DROP ROLE and corrected the cleanup statement; rerun is pending. Do not claim PostgreSQL integration tests pass until the rerun reports success.
- No local test/build is claimed.

**Known limitations**
- CI uses PostgreSQL 16 in an ephemeral service; the target production PostgreSQL version and deployment topology remain unselected.
- The test harness uses a privileged connection to provision the test role and apply the migration; production provisioning and secret management remain unimplemented.
- Authentication, tenant membership, role/capability policy, server API route, audit retention, backup/recovery, and institutional review remain outstanding.
- The schema does not yet enforce source assertion references with foreign keys because a normalized evidence store has not been designed.
- Passing this suite would not establish production security, clinical safety, regulatory compliance, or institutional readiness.

**Next**
1. Verify both P8 CI jobs and fix any PostgreSQL, lint, typecheck, unit-test, or build failures.
2. Review identity/session and tenant membership architecture before adding a review API route; do not accept tenant or actor identity from request bodies.
3. Define a normalized evidence/source persistence model and its referential-integrity strategy.
4. Agree retention, correction, export, backup/recovery, and privileged-access controls with institutional stakeholders.

**Pull request**
- P8 branch: feat/postgres-integration-tests, based on P7 branch feat/review-audit-persistence-foundation.
- Opened [PR #10 — Verify review audit persistence against PostgreSQL](https://github.com/yourgeekbro/Helixis-AI/pull/10), targeting feat/review-audit-persistence-foundation and stacked on PR #9. CI run details are pending.


### 2026-12-29 — P9 identity and tenant authorization boundary

**Goal**
- Define a provider-neutral trust boundary for verified identity, tenant membership, and reviewer capability before exposing any server-side clinical review API.

**Changes on feat/identity-tenant-authorization-contract**
- Added lib/server/auth/contracts.ts with a verified-principal contract, explicit clinical capability names, tenant membership record, authoritative membership repository interface, and resolved tenant access context.
- Added lib/server/auth/tenant-access.ts to deny missing tenant selection, invalid/expired identity timestamps, missing/inactive memberships, and issuer/subject/tenant scope mismatches. A client-selected tenant is treated only as an untrusted lookup selector.
- Added lib/server/auth/reviewer-context.ts to create the P6 reviewer context only when the resolved tenant membership explicitly grants clinical:medication-review:write. Actor identity is namespaced by issuer and subject; display name and role are taken from tenant membership.
- Added tests/server-auth.test.cjs for active membership, missing/suspended membership, mismatched subject/tenant, invalid/expired timestamps, and capability denial.
- Added docs/identity-and-tenant-authorization.md with the trust boundary, proposed OIDC/session baseline, institutional decisions, tests, and explicit non-implementation statements.
- Expanded the CI pull-request base-branch filter for P9.
- P8 PR #10 is merged in GitHub state into feat/review-audit-persistence-foundation. Its PostgreSQL 16 integration run [#35](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52497790821) passed both jobs: standard quality checks and PostgreSQL repository integration.

**Architecture and safety decisions**
- No identity-provider vendor is selected. No token verification, sign-in, session cookie, tenant directory, role mapping, API route, or production auth is implemented.
- VerifiedIdentity may only be constructed by a future server authentication adapter after signature, issuer, audience, nonce/state/PKCE, time, and assurance checks. The P9 helpers only perform basic timestamp and membership consistency checks.
- Tenant ID supplied by a client is never trusted as authority; the membership repository must bind issuer + subject + requested tenant to an active tenant-scoped membership.
- Authorization is capability-based and deny-by-default. Institutional owners must define role-to-capability mapping and supersession rules.
- No live patient data, EHR/HIS integration, chart writes, medical advice, or autonomous clinical decisions.

**Validation**
- P8 PostgreSQL CI run #35 passed: https://github.com/yourgeekbro/Helixis-AI/actions/runs/52497790821
- P9 CI run [#37](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52499029064) completed successfully: lint, typecheck, unit tests, production build, and PostgreSQL repository integration all passed.
- No local test/build is claimed; validation evidence is from GitHub Actions.

**Known limitations**
- A TypeScript interface cannot prove a principal was cryptographically verified; the future auth adapter and module boundaries must enforce this trust contract.
- The tenant membership repository is an interface only; no authoritative directory or provisioning/deprovisioning flow exists.
- Role-to-capability mapping, MFA/assurance requirements, session duration/revocation, CSRF strategy, audit retention, and incident response require institutional/security decisions.
- No server API route is exposed and the local-only review prototype remains non-durable.

**Next**
1. Run and review P9 CI; correct any implementation or test failures.
2. Decide the institutional identity provider, OIDC application model, session strategy, MFA requirements, and tenant membership source after a threat model.
3. Implement the actual server authentication adapter and authoritative membership repository only after those choices.
4. Add a server review route with schema validation, CSRF/origin protection, capability checks, idempotency, rate limits, and structured security audit events.
5. Define evidence/source persistence and tenant-scoped referential integrity before broadening beyond the synthetic review fixture.

**Pull request**
- P9 branch: feat/identity-tenant-authorization-contract, based on P8 merge commit 337024bd1f7a0b074c73f48152ccf5ea733a9356.
- Opened [PR #11 — Identity and tenant authorization boundary](https://github.com/yourgeekbro/Helixis-AI/pull/11). It remains open and unmerged.
- CI run [#37](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52499029064) passed both jobs.


### 2026-12-29 — P10 authentication threat model and provider decision record

**Goal**
- Convert the P9 identity/tenant boundary into a reviewable security design baseline, while avoiding an unsupported identity-provider or membership-directory choice.

**Changes on `docs/authentication-threat-model`**
- Added `docs/authentication-threat-model.md` covering security objectives, assets, trust boundaries, threat scenarios, required mitigations, a minimum protected-request authorization sequence, pre-launch verification gates, open institutional decisions, and explicit limitations.
- Added `docs/identity-provider-decision.md` as ADR-001. It records that provider selection is deferred until a pilot institution confirms its IdP, tenant model, authoritative membership source, MFA/assurance policy, session requirements, and operational ownership.
- Updated this engineering log with P9 PR #11 and CI run #37 final results.

**Architecture and security decisions**
- Retain the P9 provider-neutral contracts. Do not choose Entra ID, Okta, Keycloak, Auth0, or another provider by assumption; examples in ADR-001 are illustrative only.
- Protected operations must fail closed across identity verification, session validation, membership resolution, capability checks, tenant-scoped database context, request validation, and durable audit append.
- Explicitly cover cross-tenant access through routes, repositories, connection pools, caches, background jobs, and audit retrieval—not only the initial membership lookup.
- No provider-specific adapter, login, session, membership directory, API route, or production security control is implemented in P10.

**Validation**
- P9 GitHub Actions run [#37](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52499029064) passed both jobs: lint/typecheck/unit tests/production build and PostgreSQL repository integration.
- P10 CI run [#39](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52499552754) passed both jobs: lint/typecheck/unit tests/production build and PostgreSQL integration. No local build or tests are claimed.
- P9 PR [#11](https://github.com/yourgeekbro/Helixis-AI/pull/11) remains open and unmerged.

**Safety and privacy**
- No live patient data, EHR/HIS connection, chart write, medical advice, or autonomous clinical decision logic added.
- The threat model is a design baseline, not an institutional security assessment, penetration test, compliance attestation, or production-readiness claim.

**Known limitations**
- The participating institution has not supplied its identity provider, membership authority, MFA/assurance requirements, session policy, deployment architecture, or role-to-capability policy.
- No production authentication, authorization directory, protected route, session lifecycle, security monitoring, or incident response capability exists yet.
- Threats and controls require validation by institutional security/privacy stakeholders and against the actual deployment topology.

**Next**
1. Review P10 threat model and ADR with the pilot institution; record actual IdP and membership source decisions before coding a vendor adapter.
2. Once those decisions exist, implement the provider adapter and server-managed session with protocol-level tests for signature, issuer, audience, time, nonce/state/PKCE, key rotation, revocation, and assurance.
3. Implement the authoritative tenant membership repository and institutional role-to-capability mapping, including revocation freshness.
4. Only after the trust chain is implemented and tested, design the protected review API route and verify CSRF/origin, tenant isolation, audit persistence, idempotency, rate limits, and security events.

**Pull request**
- P10 branch: `docs/authentication-threat-model`, based on `feat/identity-tenant-authorization-contract`.
- Opened [PR #12 — Authentication threat model and provider decision record](https://github.com/yourgeekbro/Helixis-AI/pull/12), targeting `feat/identity-tenant-authorization-contract`.
- PR #12 CI run [#39](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52499552754) passed both jobs.


### 2026-12-29 — P11 vendor-neutral OIDC integration seam

**Goal**
- Make safe implementation progress on authentication without selecting an identity provider or inventing institutional membership policy.

**Changes on `feat/oidc-integration-seam`**
- Added `lib/server/auth/oidc-contracts.ts` with OIDC deployment configuration, server-side authorization transaction/store interfaces, an authentication-adapter interface, and a configuration-shape validator.
- Added `tests/oidc-contracts.test.cjs` for HTTPS endpoint constraints, required OIDC scope, explicit asymmetric algorithm allowlist, malformed scope rejection, authentication-age validation, and URL credential/fragment rejection.
- Added `docs/oidc-integration-seam.md` with the future adapter's protocol obligations: Authorization Code + PKCE, one-time state/nonce transaction consumption, issuer/audience/signature/time/nonce/assurance validation, JWKS rotation, secret minimization, and fail-closed behavior.
- No provider SDK, OIDC discovery, token exchange, JWT/JWKS verification, callback route, login UI, session cookie, transaction-store implementation, or membership directory was added.

**Validation**
- P10 CI run [#39](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52499552754) passed both jobs: lint/typecheck/unit tests/production build and PostgreSQL repository integration.
- P11 CI has not yet been observed; validation is pending GitHub Actions.
- No local test/build is claimed.

**Security boundaries and limitations**
- Configuration validation checks shape only; it does not authenticate users or validate an issuer/token.
- The OIDC interfaces are contracts only. A future implementation must use vetted protocol libraries and independently tested transaction storage and session management.
- Institutional IdP, authoritative membership source, MFA/assurance, session policy, deployment topology, and operational ownership remain undecided.
- No live patient data, EHR/HIS integration, chart write, medical advice, or autonomous clinical decision logic added.

**Next**
1. Run P11 CI and resolve any lint, type, unit, build, or PostgreSQL integration failures.
2. Obtain the pilot institution's identity provider and membership-source decisions; then implement a concrete adapter using a maintained OIDC library and protocol-level integration tests.
3. Implement server-managed session lifecycle and authoritative membership resolution before exposing any protected review API.
4. Revisit the OIDC configuration policy with institutional security, including any strictly isolated local-development exception.

**Pull request**
- P11 branch: `feat/oidc-integration-seam`, descended from the P10 authentication design commit.
- Opened cumulative [PR #13 — Tenant authorization and OIDC integration contracts](https://github.com/yourgeekbro/Helixis-AI/pull/13), targeting `feat/review-audit-persistence-foundation`. PR #13 remains open and unmerged.
- GitHub Actions run for the P11 head commit has not yet appeared; verify CI and resolve any failures before treating this milestone as validated.


### 2026-12-29 — P11 CI failure triage and correction

**Trigger**
- Reviewed the uploaded GitHub Actions Unit tests log for run [#43](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52501250327).
- The suite reported 49 passed, 1 failed, and 1 skipped. The sole failure was the OIDC redirect validation test: `javascript:alert(1)` is parsed by the platform URL parser, then rejected by the validator's HTTPS-only policy as `REDIRECT_URI_MUST_USE_HTTPS`; the test incorrectly expected `REDIRECT_URI_INVALID`.

**Correction**
- Updated `tests/oidc-contracts.test.cjs` to assert `REDIRECT_URI_MUST_USE_HTTPS` for a syntactically parseable but insecure callback scheme.
- No production validator behavior was weakened or changed. The HTTPS-only callback policy remains intact.
- Created branch `fix/oidc-redirect-validation-test` from the merged P11 foundation and committed the test correction.

**Validation**
- The uploaded run #43 log establishes the original failure. A new CI run for the correction is pending; no passing rerun is claimed.
- The PostgreSQL integration test was skipped in this run's general unit-test job; the dedicated PostgreSQL workflow job must be checked separately.

**PR state clarification**
- GitHub currently reports PR #13 merged at merge commit `68ab809fc1381614f7f4cc348d5906c2f10f913e`. This merge occurred in repository state outside this assistant's action; do not attribute it to this work.
- The correction is on `fix/oidc-redirect-validation-test`; open a follow-up PR against `feat/review-audit-persistence-foundation` and verify its checks.

**Next**
1. Open the focused test-correction PR and inspect all CI jobs, including the dedicated PostgreSQL integration job.
2. If CI passes, retain the correction; if it fails, inspect the failing job logs and fix the underlying issue.
3. Resume concrete OIDC implementation only after the pilot institution identifies its IdP, authoritative membership source, MFA/assurance and session policies.


### 2026-12-29 — Provider-neutral OIDC transaction-store conformance harness

**Goal**
- Add executable, reusable contract tests for the atomic one-time OIDC authorization transaction store before any provider-specific integration is selected.

**Changes**
- Added `tests/helpers/oidc-transaction-store-contract.cjs`, a reusable suite for unknown state, one-time consumption, concurrent callback consumption, and expiry behavior.
- Added `tests/oidc-transaction-store-contract.test.cjs` with a test-only in-memory reference fixture and duplicate-digest coverage.
- Added `docs/oidc-transaction-store-conformance.md` describing how a future real persistence adapter must run the same suite and what the harness does not prove.
- No runtime authentication, OIDC adapter, login route, database store, or production configuration was added.

**Security/domain decisions**
- Consumption must be atomic across concurrent requests and across application processes; a process-local map or mutex is not an acceptable production implementation.
- Expired transactions are rejected at the supplied server time. The real store must implement atomic consume and expiry semantics in its persistence layer.
- Test fixture values are synthetic and the in-memory fixture is isolated under `tests/`; it must never be used by application code.

**Validation**
- CI is the validation source for this repository. The PR must report the unit-test suite and dedicated PostgreSQL integration job separately.
- No local dependency install or test run is claimed in this environment.

**Known limitations**
- The harness does not test cryptographic randomness, PKCE exchange, nonce verification, ID-token signature/claim validation, session management, or tenant membership.
- No institution-selected IdP, authoritative membership source, MFA/assurance policy, or session policy has been supplied; provider-specific implementation remains gated on those decisions.

**Next**
1. Run the conformance harness in CI.
2. When a real transaction-store adapter is selected, run this same suite against its ephemeral integration database and add encryption, retention, isolation, and failure-mode tests.
3. Continue with provider-neutral session-security contracts only after reviewing the institution's required session lifecycle.


### 2026-12-29 — PR #16 CI failure triage and corrections

**CI evidence**
- Run [#52504789273](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52504789273) failed in both required jobs.
- Quality job: lint and typecheck passed; unit tests failed and production build was skipped. The four nested OIDC transaction-store tests were cancelled because the parent test did not await the promises returned by `t.test()`.
- PostgreSQL job: the concurrent idempotency case raised SQLSTATE `23505` on `helixis_review_decisions_pk`. The insert handled only the idempotency unique constraint, while both concurrent requests used the same decision primary key.
- Node.js 20 action deprecation was a warning and was not the cause of either job failure.

**Corrections prepared**
- Made the reusable OIDC contract helper asynchronous, await all nested test results, and await the helper in its parent test.
- Changed the review repository insert to untargeted `ON CONFLICT DO NOTHING`, so any unique conflict falls through to the idempotency-key lookup. A primary-key collision without a matching idempotency row remains an explicit error rather than silently returning another decision.

**Validation status**
- Corrections are committed to the PR #16 branch; CI rerun is required. Do not claim the fixes pass until both the general quality job and dedicated PostgreSQL integration job complete successfully.
- No production OIDC authentication or provider integration was added.


### 2026-12-29 — PR #16 corrected CI verification

**Validation evidence**
- Corrected head commit: `64f39c0f6ab031f5d6a0c80b4cc18e8c000f8c13`.
- GitHub Actions run [#50](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52506220283) completed successfully.
- `Lint, typecheck, and build`: success. Lint, typecheck, unit tests, and production build all completed.
- `PostgreSQL repository integration`: success. PostgreSQL integration tests completed, including concurrent idempotency coverage.
- Vercel reported the PR preview deployment as Ready.
- PR [#16](https://github.com/yourgeekbro/Helixis-AI/pull/16) remains open and unmerged. No merge was performed by this work.

**Outcome**
- Awaiting nested test registrations resolves the cancelled OIDC contract tests.
- Untargeted `ON CONFLICT DO NOTHING` resolves the duplicate-primary-key race without treating an unrelated primary-key collision as a successful idempotent retry; a matching idempotency-key record is still required before returning an existing decision.
- The OIDC transaction-store fixture remains test-only. No runtime authentication, provider integration, or persistent OIDC transaction store has been added.

**Next gate**
- Do not implement provider-specific authentication or session lifecycle behavior until the pilot institution supplies its IdP, authoritative membership source, MFA/assurance policy, session lifecycle/logout/revocation requirements, and operational ownership.
- Safe independent work can continue on clinical evidence persistence and data-integrity design, using synthetic data and without connecting to a live EHR/HIS.


### 2026-12-29 — P12 clinical evidence persistence foundation

**Goal**
- Establish a tenant- and subject-scoped PostgreSQL persistence schema for source provenance, medication assertions, and coverage records without connecting to live systems.

**Changes**
- Added `db/migrations/0002_clinical_evidence.sql` with source, assertion, and coverage tables; composite tenant/subject foreign keys; temporal/coverage constraints; forced RLS; and append-only triggers.
- Added `tests/postgres-clinical-evidence.integration.test.cjs` with synthetic rows and a temporary non-owner, non-superuser, non-BYPASSRLS role.
- Added `docs/clinical-evidence-persistence.md` documenting the schema, controls, and limitations.
- Expanded the PostgreSQL test command and CI PR-base filter to include this milestone.

**Domain/security decisions**
- Source assertions and coverage remain separate append-only records. Reconciliation does not overwrite source evidence.
- Composite foreign keys bind evidence to both tenant and opaque subject reference.
- Raw source text/document content is excluded until encryption, key management, retention, and access controls are reviewed.
- All fixtures are synthetic. No patient registry, source connector, EHR/HIS connection, chart write, or clinical decision logic is added.

**Validation**
- GitHub Actions must pass lint, typecheck, unit tests, production build, and PostgreSQL integration. No local test/build is claimed.

**Known limitations**
- No runtime repository/driver or migration deployment process exists for these tables; subject/source reference generation is not implemented.
- Evidence-to-review foreign keys, lifecycle-event persistence, raw source storage, encryption/key rotation, retention, export, and recovery remain future work.

**Next**
1. Inspect both CI jobs, especially PostgreSQL RLS, foreign-key, constraint, and append-only behavior.
2. Add a typed repository only after subject-reference and encryption/key-management boundaries are agreed.
3. Design claim-proof persistence after the evidence repository contract is established.


### 2026-12-29 — P12 PostgreSQL validation completed

**CI evidence**
- GitHub Actions run [#57](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52516296833) completed with conclusion `success`.
- Quality job passed lint, TypeScript typecheck, unit tests, and production build.
- PostgreSQL integration job passed service initialization, dependency installation, and `npm run test:postgres`.
- The run validates the current P12 head `54a8462e2174e8b9f1d43782fc28faf3c4044f70`.

**Result and boundary**
- The P12 schema/integration test slice is CI-validated for the behaviors exercised by the synthetic fixtures: tenant isolation, source-reference tenant/subject binding, interval and coverage checks, and append-only/runtime permission enforcement.
- This is not a production security certification and does not establish suitability for live patient data.
- PR [#19](https://github.com/yourgeekbro/Helixis-AI/pull/19) remains open and unmerged, stacked on PR #16. No merge was performed.

**Next engineering step**
- Review and specify a typed server-side evidence repository contract, preserving transaction-local tenant scoping and opaque subject references. Keep source content out of persistence; do not add live data connectors or patient identity mapping.


### 2026-12-29 — P13 typed evidence repository adapter

**Changes**
- Added `PostgresMedicationEvidenceRepository` with atomic source/assertion/coverage append and tenant/subject-scoped read operations.
- The adapter sets transaction-local tenant context, uses explicit tenant/subject predicates, and validates assertion/coverage references before opening a transaction.
- Deliberately excludes `MedicationAssertion.sourceText` from persistence and read reconstruction; P12 stores metadata only.
- Added unit tests for tenant scoping, invalid reference rejection, coverage validation, raw-text exclusion, and database-row mapping.
- Added `docs/typed-clinical-evidence-repository.md` with deployment requirements and limitations.

**Limitations**
- Driver-neutral adapter only; no PostgreSQL driver, pool, migration runner, secrets, tenant-membership mapping, or opaque subject-reference resolver is configured.
- No live patient data or EHR/HIS connector. Do not use for production clinical records until identity, encryption, retention, access, and operational controls are reviewed.

**Validation**
- CI is required for this milestone; record results after all quality and PostgreSQL jobs finish.


### 2026-12-29 — P13 validation gate

- P13 typed evidence repository adapter and unit tests are committed on the P12 branch after the successful P12 run #57.
- Added a dedicated stacked validation PR so GitHub Actions evaluates the complete tree containing P12 and P13 together.
- P13 is not considered validated until both the quality/build job and PostgreSQL integration job complete successfully on that validation PR.


### 2026-12-29 — P14 claim-proof persistence foundation

**Changes**
- Added `db/migrations/0003_claim_proofs.sql` for tenant/opaque-subject scoped immutable claim-proof snapshots and relational assertion references.
- Added `PostgresClaimProofRepository`, which verifies claim/proof identity, exact cited-reference correspondence, and same-tenant/subject assertion existence before atomically appending a proof snapshot and its evidence links.
- Added focused adapter tests and `docs/claim-proof-persistence.md`.
- Preserves all five proof outcomes; persistence does not modify evidence or convert a human review decision into proof.

**Limitations**
- Driver-neutral adapter and migration only; no deployed database service, API, auth middleware, migration runner, encryption/key management, retention, backup/recovery, or monitoring.
- No raw source text, live patient data, EHR/HIS connector, chart write, or autonomous clinical decision.

**Validation**
- P14 is not yet CI-validated. Run lint, typecheck, unit tests, production build, and PostgreSQL integration tests before treating the slice as validated.
- PostgreSQL integration test files share the same ephemeral CI database; the `test:postgres` script runs them with concurrency 1 to prevent migrations and teardown from racing across test processes.



### 2026-12-29 — P14 CI run #63 failure triage

- Lint and TypeScript typecheck passed.
- Unit tests exposed a test-fixture accounting bug: the missing-evidence case counted the required transaction-local tenant-context SELECT as an insert.
- Corrected the test to increment its insert counter only for SQL containing `INSERT INTO`; repository behavior was unchanged.
- PostgreSQL integration job was still running when this failure was triaged. P14 remains unvalidated until both required jobs pass on the corrected head.

- Validation branch retargeted to the corrected P14 head after the first CI run exposed a test-only counter bug; a fresh full run is required on this exact head.
