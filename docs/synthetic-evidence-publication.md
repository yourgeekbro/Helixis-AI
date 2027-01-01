# Synthetic evidence publication (V1)

This is a fabricated staging-only capability, not clinical activation or prescribing guidance.

## Trust boundary

- Migration 0038 adds a tenant-RLS, append-only publication keyed to the existing synthetic subject and persisted proof. It does not seed cases or grant runtime privileges.
- A trusted staging operator invokes `provisionSyntheticEvidence(database, {tenantId, subjectRef, confirmation: "SYNTHETIC_ONLY"})` from the server module `lib/server/clinical/postgres-synthetic-evidence-provisioner.ts`. No HTTP endpoint, automatic provisioning, or production execution is provided. The operator must independently establish the isolated synthetic target and provision the active subject/grant per migration 0037.
- The operator transaction must pin a connection and roll back on error (including a partial write); it locks the subject row, checks absence of existing evidence and proofs, appends the fixed catalogue via the existing repositories, reads it back, verifies the exact V1 snapshot, and publishes it atomically. Retry of an identical valid publication is idempotent; arbitrary existing records are never adopted. Only trusted operators may write these records. Do not run against a database containing patient records.
- Grant the approved non-owner staging web role SELECT on `public.helixis_synthetic_evidence_publications` alongside the existing 0037 subject/grant permissions. Do not grant web access to raw evidence/proof tables, or any INSERT, UPDATE, DELETE, TRUNCATE, ownership or BYPASSRLS privilege on the publication. The provisioner requires its own controlled credentials and subject row lock permission; never reuse web credentials.
- The read joins the immutable publication to the same statement that rechecks session, identity, active tenant/membership/facility, roles, subject, grant and evidence permission. List views and context-only roles receive no snapshot. Stored JSON is validated against the exact fabricated catalogue before display; missing publication displays an unpublished state, malformed publication fails closed. Never substitute an in-memory fixture.
- The proof records a deterministic evaluation of conflicting fabricated source assertions, not truth. Reconciliation is recomputed from the published snapshot, while the historical proof is displayed as stored. The publication is a point-in-time copy: subsequent evidence rows do not change it. No clinician review, audit signing, real subject mapping, EHR access or institutional release is enabled.

## Verification

The dedicated PostgreSQL test covers physical evidence/proof/link writes, idempotent retry, immutable publication, denied raw table privileges, denied write privileges, no publication before provisioning and current grant/role/session boundaries. Unit tests exercise exact catalogue rejection and unpublished state. Run the complete CI and PostgreSQL ordered migration chain before merging. Operational provisioning and independent approval remain outstanding.
