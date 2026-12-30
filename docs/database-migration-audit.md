# Database migration audit

**Date:** 2026-12-30  
**Repository baseline:** `yourgeekbro/Helixis-AI` `main` at `a396c1eb6e3c6407c912829b5cabc79960333968`  
**Scope:** Static review of all SQL migration files, migration-related package scripts, PostgreSQL CI configuration, selected PostgreSQL integration tests, and P73–P77 persistence code.  
**Execution boundary:** No migration was applied to a live, staging, or production database. No database credentials or target environment were supplied. Findings below are source-level observations; dynamic validation of the full migration chain remains outstanding.

## Executive assessment

**Status: NOT READY FOR DATABASE DEPLOYMENT.** The repository is ready to begin migration-runner design, but not to apply the current SQL chain to an institutional database.

The inventory contains **28 SQL files with 26 distinct numeric prefixes**. The duplicate prefixes are `0002` and `0005`. More importantly, the two OIDC migrations define incompatible versions of the same table, and the current PostgreSQL CI command does not run the OIDC session/auth-runtime integration test that uses the newer definition.

There is no repository-level migration command, canonical migration manifest, schema-version/checksum ledger, or advisory-locking migration runner. Existing PostgreSQL tests apply isolated migration files directly to disposable test databases; they do not validate the complete ordered migration chain from an empty database.

The P77 receipt trigger also falls short of the scope guarantees described by the design: it does not compare a receipt's artifact digest with the bound authorization, does not check the current P73 registration lifecycle state, and uses a different advisory-lock key from P74 authorization lifecycle changes.

## Inventory and dependency outline

The migration directory contains these files:

- `0001_review_decisions.sql`
- `0002_clinical_evidence.sql`
- `0002_oidc_authorization_transactions.sql`
- `0003_claim_proofs.sql`
- `0004_clinical_access_audit.sql`
- `0005_governance_register_versions.sql`
- `0005_sandbox_runner_trust.sql`
- `0006_governance_approval_events.sql`
- `0007_governance_audit_ledger.sql`
- `0008_oidc_sessions.sql`
- `0009_tenant_authorization.sql`
- `0010_organization_access_lifecycle.sql`
- `0011_facility_scope_administration.sql`
- `0012_granular_role_administration.sql`
- `0013_organization_onboarding_ownership.sql`
- `0014_platform_operator_governance_evidence.sql`
- `0015_platform_operator_workflow_controls.sql`
- `0016_platform_operator_dba_provisioning.sql`
- `0017_platform_operator_recertification_recovery.sql`
- `0018_platform_governance_monitoring_alerts.sql`
- `0019_platform_governance_alert_acknowledgement.sql`
- `0020_platform_governance_alert_followup_evidence.sql`
- `0021_platform_governance_alert_independent_verification.sql`
- `0022_platform_governance_alert_controlled_resolution.sql`
- `0023_platform_governance_alert_lifecycle_projection.sql`
- `0024_durable_integration_onboarding_registry.sql`
- `0025_institutional_connection_authorization_persistence.sql`
- `0026_durable_source_receipts_import_events.sql`

Key dependency edges visible in migration comments, foreign keys, and object references:

- `0003` builds on clinical evidence established by `0002_clinical_evidence`.
- `0008` introduces the web-session table and a second definition of the OIDC transaction table originally created by `0002_oidc_authorization_transactions`.
- `0010` depends on tenant authorization (`0009`) and OIDC sessions (`0008`).
- `0011` depends on `0009` and `0010`; `0012` extends the same access-event schema; `0013` extends organization onboarding/ownership and access-event constraints.
- `0014` depends on platform operators established in `0013`; `0015` extends its operator-change records; `0016` provisions the approved DBA workflow.
- `0017` extends platform operator recertification/recovery; `0018` builds the governance alert outbox and recovery monitoring on it; `0019`–`0022` add acknowledgement, follow-up, verification, and resolution; `0023` projects the resulting lifecycle.
- `0025` depends on the P73 registry from `0024`; `0026` depends on both `0024` and `0025`.

This is a review outline, not yet a machine-checked dependency manifest. The migration runner must use a declared, deterministic ordering and fail if a prerequisite is absent.

## Findings

### DBM-001 — Conflicting OIDC transaction table definitions

**Severity: Blocker**

`0002_oidc_authorization_transactions.sql` creates `helixis_oidc_authorization_transactions` with encrypted payload columns: `encryption_key_id`, `encryption_nonce`, `encryption_auth_tag`, and `encrypted_payload`.

`0008_oidc_sessions.sql` attempts to create the same table name with a different shape: `nonce_digest`, `sealed_transaction`, and `redirect_uri`. Both statements use `CREATE TABLE IF NOT EXISTS`. When `0002` has already created the table, `0008` silently leaves that old table unchanged; it does not add or rename columns.

The tests do not catch this sequence:
- `postgres-oidc-transaction-store.integration.test.cjs` applies `0002` on its own.
- `postgres-auth-runtime.integration.test.cjs` applies `0008` on its own, against a clean test schema.
- `npm run test:postgres` does not include `postgres-auth-runtime.integration.test.cjs`.

**Required remediation:** decide the canonical OIDC transaction data model, then create an explicit forward migration that safely transforms the earlier schema. Account for still-live, unexpired authorization transactions before removing or changing encrypted columns. Add a test that applies `0002` followed by `0008` and asserts the final schema and repository behavior.

### DBM-002 — No canonical migration executor or schema ledger

**Severity: Blocker**

The package scripts define `test:postgres`, but no `migrate`, `migrate:status`, or validation command. No migration runner, ordered manifest, migration-history table, checksum ledger, or migration advisory lock was found in the repository tree.

The SQL files are not consistently re-runnable. Some use `IF NOT EXISTS`; others use plain `CREATE TABLE`, unconditional constraint creation, or data/constraint rewrites. They must not be blindly replayed after an uncertain or partial deployment.

**Required remediation:** build a controlled runner with:
- immutable migration identity (use the full migration filename as the legacy identity; do not treat the duplicated numeric prefix as unique);
- explicit deterministic ordering and documented prerequisites;
- per-file SHA-256 checksum recorded with the successful migration in the same transaction as its DDL;
- a PostgreSQL advisory lock preventing concurrent runners;
- one transaction per migration, with failure rollback and no success ledger entry on failure;
- checksum-drift and missing-prerequisite failure;
- read-only status/plan mode and explicit target database confirmation;
- a separate privileged migration identity, never the application runtime identity.

Do not create automatic destructive down-migrations for append-only or audit data. Prefer reviewed roll-forward corrections, plus tested restore procedures.

### DBM-003 — Existing executor roles are not fully hardened

**Severity: High**

The role bootstrap blocks in `0016`, `0017`, and `0018`/`0019` create non-login executor roles with `NOLOGIN NOINHERIT NOBYPASSRLS`. On the existing-role path, however, `ALTER ROLE` only sets those three attributes; it does not explicitly reset `SUPERUSER`, `CREATEDB`, or `CREATEROLE` (or other powerful attributes).

These roles own or are assigned `SECURITY DEFINER` functions. A pre-existing role with elevated attributes could therefore remain more powerful than the migration intends, despite the partial hardening.

**Required remediation:** explicitly enforce the complete required role-attribute set on both create and existing-role paths; verify role memberships and effective privileges; fail closed if the environment cannot be brought to the approved state. Add a PostgreSQL test that pre-creates each role with unsafe attributes, runs the bootstrap, and asserts the resulting attributes and grants.

### DBM-004 — P77 source-receipt authorization binding is incomplete

**Severity: High**

The P74 authorization row stores an `artifact_digest` (migration `0025`). P77 source receipts also store an `artifact_digest` (migration `0026`). However, `helixis_validate_source_receipt()` reads the authorization's effective time, expiry, and latest status, but does not select or compare its artifact digest with `NEW.artifact_digest`. The repository adapter passes the supplied digest through to the insert and does not perform that comparison.

The trigger also reads the immutable P73 registration identity fields but does not inspect the latest P73 lifecycle event. Consequently, a receipt can be accepted while its registration has subsequently been suspended, revoked, or retired, provided the separate P74 authorization still appears current.

Finally, P74 authorization lifecycle events use an advisory-lock key derived from `institution-authorization-event:<tenant>:<authorization>`; the P77 receipt trigger locks `source-receipt:<tenant>:<registration>`. Those locks do not serialize a receipt insert against a concurrent authorization suspension or revocation. The status check can observe the previous authorization event while a concurrent lifecycle change is uncommitted.

**Required remediation:**
- compare the receipt artifact digest to the exact P74 authorization artifact digest in the database;
- require the current P73 registration state to be eligible at receipt time;
- serialize receipt insertion with P74 authorization transitions using a common, authorization-scoped lock or an equivalent row-locking protocol;
- add adversarial and concurrent PostgreSQL tests for wrong artifact digest, suspended/revoked registration, authorization revocation racing receipt insertion, and authorization expiry.

P78 performs a later read-only readiness evaluation; that later gate does not replace the P77 persistence-time scope check.

### DBM-005 — PostgreSQL CI does not validate the full integration/migration surface

**Severity: High**

The PostgreSQL job runs only the seven test files named explicitly in `package.json`. Several other PostgreSQL integration test files exist but are not in that command, including `postgres-auth-runtime.integration.test.cjs`. Those tests are not a substitute for a single fresh-database test applying every migration in order.

The existing tests generally apply one or a small number of migration files directly, provision a test role, exercise a repository, and drop the objects afterward. This validates those isolated repository paths, not the deployable schema as a complete sequence.

**Required remediation:** add a disposable PostgreSQL 16 job that applies the complete manifest from an empty database, verifies the ledger/checksums and key schema invariants, then runs the full supported PostgreSQL integration suite. Explicitly include the auth-runtime test. Keep test fixtures synthetic.

### DBM-006 — Migration numeric prefixes are not unique

**Severity: Medium**

The directory has two `0002` files and two `0005` files. Plain numeric version columns or code that treats the first four digits as the unique identity would collide.

**Required remediation:** use the complete migration basename as the immutable legacy key and checksum identity. Reserve unique, monotonically increasing identifiers for new migrations, and reject duplicates in the manifest/CI validator. Do not rename already-applied files without a compatibility plan.

### DBM-007 — Migration transaction and recovery policy is not yet defined

**Severity: Medium**

The files do not consistently declare their own transaction boundaries and contain non-repeatable DDL, role changes, constraint replacements, and a data backfill (including the organization review backfill in `0013`). No documented migration backup/restore drill or database recovery runbook was found alongside the migration pipeline.

**Required remediation:** the runner must apply each eligible migration atomically; operational rehearsal must capture lock behavior and duration, backup/PITR readiness, restore validation, failure injection, and post-migration schema checks. For large institutional datasets, assess table locks and backfill volume before execution. No production execution should be inferred from a successful CI run.

## Recommended implementation sequence

1. Resolve DBM-001 OIDC schema lineage and define the supported final table contract.
2. Correct DBM-003 executor-role hardening and DBM-004 P77 scope/concurrency enforcement, with focused PostgreSQL regression tests.
3. Define the canonical migration manifest and implement the versioned/checksummed, advisory-locked, transaction-per-migration runner.
4. Build a clean-database migration-chain test on PostgreSQL 16 and include all supported PostgreSQL integration tests.
5. Add failure-injection, checksum-drift, repeat-run, interrupted-run, and restore/recovery tests.
6. Rehearse on a disposable staging-equivalent database, then prepare a separate institution/DBA-reviewed deployment plan.

## Deployment gate

Until the blocker/high findings are corrected and the complete chain is validated:
- do not apply migrations `0024`–`0026` to staging or production;
- do not enable production connector activation, source connections, patient-data access, clinical endpoints, or chart writes;
- do not treat P78 `READY_FOR_CONTROLLED_REVIEW` as production activation approval;
- require the institution's DBA, security owner, and clinical governance owners to approve the target environment, backup/recovery plan, role grants, and change window.

**Audit conclusion:** migration work may proceed in code and disposable CI databases. Institutional database deployment remains blocked.

## Remediation addendum — DBM-001, DBM-003 and DBM-004 — 2026-12-30

The following source-level remediations are implemented on a follow-up branch and are subject to PostgreSQL 16 pull-request CI:

- **DBM-001:** PR #86 merged. Migration 0027 introduces mutually exclusive P17/P55 OIDC transaction row formats and preserves legacy encrypted rows. The ordered compatibility path and both adapter tests passed CI.
- **DBM-003:** migration 0028 explicitly resets all elevated PostgreSQL role attributes for the three platform executor roles, clears role settings, removes role memberships in both directions, and verifies that broad database/schema creation privileges are absent. A dedicated adversarial integration test starts from intentionally unsafe role configurations.
- **DBM-004:** migration 0029 replaces the P77 receipt validation trigger to compare the exact P74 artifact digest, require a current eligible P73 registration and current P74 authorization, and take the same advisory locks used by P73 registration and P74 authorization lifecycle events. Tests cover digest mismatch, suspended/revoked/retired registrations and revocation-versus-receipt concurrency.

The following remediations are now implemented and CI-validated on the stacked PR branches:

- **DBM-001:** PR #86 merged. Migration 0027 reconciles mutually exclusive P17/P55 OIDC transaction row formats while retaining legacy encrypted rows byte-for-byte. Sequential migration and both adapter tests passed.
- **DBM-003:** migration 0028 fully hardens the three platform executor roles, resets elevated attributes/settings, removes memberships in both directions and revokes broad creation privileges. Unsafe pre-existing role state is covered by an adversarial PostgreSQL test.
- **DBM-004:** migration 0029 enforces exact P74 artifact binding, current eligible P73 state and current P74 authorization; it serializes receipt insertion against P73/P74 lifecycle events. Tests cover wrong digests, suspended/revoked/retired registrations and revocation racing with receipt insertion.
- **DBM-002:** PR #88 adds a full-filename identity manifest, dependency ordering, SHA-256 checksum ledger, session advisory lock, explicit target/privileged-role confirmation, and one transaction per migration. Existing databases are not auto-adopted.
- **DBM-005:** the PostgreSQL 16 CI workflow now creates a fresh disposable database and applies the complete ordered 31-migration manifest. It verifies final relations/columns/roles, a no-op second run, checksum drift, missing dependency, concurrency lock behavior and failed-migration rollback.
- **DBM-006:** full filename is the immutable migration identity. Only the two existing 0002 and 0005 prefix collisions are explicitly allow-listed; unlisted or new collisions fail manifest validation.

PR #87 final head `e8877e11ee78b5cbd090dfbcf2216aa8cf762afe` passed both required CI jobs in run 52786348207. PR #88 final head `3c5d28051af5b7187fe3517387b5a923c7b7f8a4` passed both required CI jobs, including clean PostgreSQL 16 full-chain application, in run 52788213896.

**DBM-007 is partially implemented but remains open for operational rehearsal.** Each migration and ledger entry are transactional and the CI failure-injection case demonstrates rollback. An institution-approved backup/PITR plan, restore validation, representative lock/duration rehearsal, and operational recovery drill have not been performed. **Institutional database deployment remains blocked.**

## DBM-007 technical remediation addendum — 2026-12-30

The repository now includes:
- a read-only `migrate:verify` command that requires the complete checksum-valid 31-migration ledger, checks core schema relations/columns and enabled lifecycle/receipt triggers, verifies executor-role attributes/memberships/privileges, confirms the OIDC row-format constraint, and checks that P77 authorization binding and the P73 production activation block remain present;
- a disposable PostgreSQL CI assertion that runs the actual verifier CLI after clean-chain application and rejects an incomplete ledger;
- an institution-led migration backup/restore/recovery runbook covering backup/PITR evidence, isolated restore, target preflight, lock/duration review, apply/verify, post-migration checks, failure handling and abort conditions.

PR #89 final head `e0ffc213d10ca46d2268afb87f448eec12b0be29` passed PostgreSQL repository integration and lint/typecheck/unit tests/production build in CI run 52789392681.

**DBM-007 remains open for institution-specific operational rehearsal.** No institutional backup/PITR operation, restore, representative dataset lock/duration assessment or recovery drill was performed. Passing disposable CI verifies the tool and transaction-level rollback path, not the institution's recovery capability. Institutional deployment remains blocked until the designated DBA, security and clinical governance owners approve and complete the external rehearsal.
