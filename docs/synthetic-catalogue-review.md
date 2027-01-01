# P99: Multi-claim synthetic review and encounter preparation

V2 fabricated catalogue cases now support separate clinician assessments of each published medication claim. Migration 0042 adds an append-only tenant-scoped event ledger bound to the exact publication proof, facility, clinician identity, and applicable evidence citation. Source assertions and stored V1/V2 proof snapshots are never amended.

## Review lifecycle

- An authenticated clinician with a current facility/case grant, patient-context and evidence-read/review permissions, and recent MFA may acknowledge or defer evidence review, flag a claim for further review, or propose a different reported status for a specifically cited synthetic assertion.
- The correction is a proposal, never a clinical order, treatment recommendation, or automatic change to evidence. Only fixed reason codes/statuses and exact case proof citations are accepted; no free-text fields or live data.
- Each reviewer has a separate revision chain for each proof. A superseding event names that reviewer's latest revision, preserves earlier assessments, and is atomically constrained by the database. Concurrent stale revisions conflict. Exact request retries replay the original outcome; a changed payload or a cross-proof/cross-reviewer predecessor cannot replay.
- The actual INSERT rechecks live session, cookie digest, active membership, facility/subject grant, permissions and MFA, and matches the exact validated V2 snapshot. No website route exposes raw proof links or clinical tables. The ordinary approved staging web role needs SELECT/INSERT only on `public.helixis_synthetic_catalogue_review_events`; never UPDATE, DELETE, TRUNCATE, ownership, BYPASSRLS or raw clinical privileges.
- The worklist marks a case reviewed only when the current reviewer has acknowledged every claim in its latest revision. Deferrals, correction proposals and escalations stay in their own workflow states. Other reviewers' identities and detailed history require the independent clinical-audit permission.
- An authorized audit viewer sees latest reviewer aggregate disagreements, outstanding correction/escalation flags and bounded immutable assessment history. Distinct proposals remain distinct; no majority voting or automatic adjudication. Escalation is a visible review flag, not a notification to a hospital or a clinical resolution.

## Encounter preparation

The authenticated encounter brief retains medication assertions, chronology, required source windows, unknown/stale/conflicting evidence and separate proof checks. It displays the current reviewer's latest assessments and, where independently authorized, the immutable audit and reviewer disagreement. Review states never change reconciliation states or clinical source facts. Diagnoses, allergies, labs, symptoms and treatment plans remain outside this synthetic medication workflow; absence is not inferred.

## Verification and release boundary

Tests cover strict request parsing, live membership and MFA, exact proof/citation scope, idempotency, supersession, correction proposals, separate reviewer escalation, audit gates and revocation. The isolated authenticated browser journey records and supersedes an assessment, checks that source snapshot contents remain unchanged and verifies encounter readback and revocation. Existing V1 review behavior is retained. Execute the complete CI, PostgreSQL and migration verification before merging.

This is closed synthetic engineering, not clinical effectiveness validation, medical decision authorization, external escalation, or a hospital release. Independent security and clinical evaluation, authorized staging credentials and institutional approvals remain separate.
