# Database migration backup, restore and recovery rehearsal

## Status and scope

This runbook defines the minimum controlled rehearsal for applying the
repository's PostgreSQL migrations to an institution-approved,
staging-equivalent environment. It is not evidence that a backup or restore
has been performed.

**No staging, production or institutional database was accessed during this
engineering work.** The complete migration chain and rollback behavior
were validated only against disposable PostgreSQL 16 CI databases. An
institution's DBA, security owner and clinical governance owner must approve
the actual target, change window, backup/PITR method, restore test, role
grants and operational smoke tests.

## Disposable cross-cluster logical recovery (P107)

The permanent browser acceptance job now takes a custom-format logical dump of
the fully exercised synthetic database and a separate roles-only archive
(`pg_dumpall --roles-only --no-role-passwords`) on an ephemeral PostgreSQL 16
CI runner. It creates an independently initialized second cluster on loopback
using a distinct bootstrap administrator, restores globals before restoring
the database with its original name/ownership/ACL, and rejects any restore
error. It does not restore role password hashes. Only a new disposable DBA
credential is created for the verified-TLS read-only checks; the restore is
never attached to the application.

The CI assertions cover exact publication, review, grant and migration-ledger
record digests; complete migration/schema verification; the web and catalogue
operator grant profiles; forced RLS and mutation denial; and the restored
cluster's independent system identifier. The original DBA admission cannot
authorize the restored target, even when its name is identical and its new
target confirmation is supplied. The ordinary DBA web-target planning command
must reject that copied admission. No archive, identifier, password or digest
of underlying data is retained in the aggregate artifact.

This establishes a **logical recovery regression on disposable synthetic
clusters only**, not DBM-007 completion for the future DBA server. In
particular a physical clone/PITR can preserve cluster identity, so the logical
clone's admission failure cannot be treated as a universal restore detector.
Keep every recovered target isolated from service/ingress and operator access.
The DBA and independent reviewer must reconcile actual cluster/endpoint,
roles, admission and secrets; retire stale routes and admissions; revoke or
invalidate sessions as appropriate; and independently approve a new route and
release decision before any restored target may serve traffic. Do not delete
or rewrite the copied admission to bypass the guard. If a new admission or
recovery transition is needed, require a separately reviewed DBA change.
The actual backup method, encryption/retention, WAL/PITR, time objectives,
recovery validation, security review and permission to resume remain pending.

See PostgreSQL 16's [pg_dumpall documentation](https://www.postgresql.org/docs/16/app-pg-dumpall.html)
and [pg_restore documentation](https://www.postgresql.org/docs/16/app-pgrestore.html)
for the logical tools' scope and limitations.

## Required owners and evidence

Before scheduling the rehearsal, record:

| Item | Required evidence / owner |
|---|---|
| Target identity | Database name, cluster/endpoint, PostgreSQL major version, region/environment and owning institution |
| Migration identity | Separately provisioned, institution-approved PostgreSQL superuser migration identity; not an application runtime identity |
| Backup | Backup/snapshot identifier, completion timestamp, storage location, encryption/key policy and retention |
| Point-in-time recovery | Confirmed recovery window and a provider/DBA-visible restore point or WAL/PITR coverage |
| Restore rehearsal | Isolated restore target, recovery timestamp, restore completion result and data-integrity checks |
| Change window | Institution-approved start/end, operator, observer, escalation contact and abort authority |
| Application validation | Application owner-defined smoke tests, with no live patient data or source connection enabled solely for migration validation |

Do not proceed when the institution cannot identify the selected target
unambiguously or cannot demonstrate a usable restore path.

## Phase 1 — preflight on the approved rehearsal target

1. Confirm the rehearsal target is staging-equivalent and not production.
   Capture the target identifier and PostgreSQL server version. The migration
   runner currently expects PostgreSQL 16 behavior; any other major version
   needs separate compatibility validation.
2. Confirm that the connected identity is the approved migration superuser.
   It must not be the Helixis web, OIDC, integration, source-import or clinical
   application runtime role. Supply the connection through the approved
   secret manager; do not commit it or put credentials in shell history,
   terminal transcripts or engineering logs.
3. Inspect database extensions, collation, encoding, schema ownership, role
   memberships, default privileges and any institution-managed objects that
   overlap with Helixis names. Resolve unexpected schema drift before apply.
4. Confirm there are no concurrent deployments, DDL changes, long-running
   transactions or maintenance operations that could conflict with the
   migration window.
5. Capture a baseline for affected tables and indexes, database size, active
   connections and lock activity. Pay particular attention to the organization
   review backfill in migration 0013 and the P73–P77 control-plane objects.
6. Complete the backup and restore checks in Phase 2 before allowing the
   change-window approver to authorize apply.

Example read-only lock/activity inspection for the DBA:

```sql
SELECT pid, usename, application_name, state, wait_event_type, wait_event,
       xact_start, query_start, left(query, 240) AS query
  FROM pg_stat_activity
 WHERE datname = current_database()
   AND pid <> pg_backend_pid()
 ORDER BY xact_start NULLS LAST, query_start NULLS LAST;

SELECT locktype, mode, granted, relation::regclass AS relation,
       transactionid, virtualxid, pid
  FROM pg_locks
 WHERE database = (SELECT oid FROM pg_database WHERE datname = current_database())
 ORDER BY granted, relation, pid;
```

Do not infer production lock duration from CI. Measure it on a representative
staging-equivalent dataset and compare it with the institution-approved
maintenance window.

## Phase 2 — backup and restore rehearsal

1. Use the institution's approved native backup, managed database snapshot,
   or PITR mechanism. The method must cover the target database and any
   required global roles/ownership/grants. A logical database dump may not
   include every cluster-level object needed to reconstruct the migration
   executor and SECURITY DEFINER ownership model.
2. Confirm the backup completed successfully, is encrypted, is retained under
   the approved policy and is accessible to the designated recovery operators.
   Record its immutable backup/snapshot identifier and completion timestamp.
3. Restore that backup to a separate isolated database or cluster. Do not
   overwrite the source environment as part of a rehearsal.
4. Where PITR is used, restore to a documented recovery timestamp within the
   institution's approved recovery objective. Verify the provider's recovery
   point and WAL continuity rather than assuming a successful backup implies
   PITR availability.
5. Validate the restored database before migration: PostgreSQL version,
   required extensions, schemas, roles, ownership, grants and institution-
   selected data-integrity controls. Compare representative row counts and
   approved data checksums with the source snapshot. Keep sensitive or
   patient-related data within the institution's approved protected boundary.
6. Have the DBA and recovery owner sign off that the restore is usable and that
   a production recovery would not depend on an untested manual step.

A failed or incomplete restore rehearsal is an abort condition. Do not proceed
to migration apply to compensate for missing recovery evidence.

## Phase 3 — plan and apply

For the dedicated synthetic closed beta, use the stronger [P103/P104 staging DBA handoff](hosted-staging-acceptance.md#1-dba-acceptance-handoff-no-secrets) and its exact target-bound `staging:database` prepare procedure. The following generic runner instructions document the underlying migration mechanism; neither substitutes for actual DBM-007 recovery approval.

Use the same approved database URL/secret injection for plan, apply and
verification. First run the read-only plan:

```sh
npm run migrate:plan
```

Record the exact target string printed by the runner. It includes database
name, server address, port and executing role in the form
`database@server-address:port#role=executing-role`. The change approver must
confirm that exact target string for the rehearsal.

Only after the backup/restore sign-off and explicit change authorization,
supply:

```sh
HELIXIS_MIGRATION_CONFIRM_TARGET='<exact target printed by migrate:plan>'
HELIXIS_MIGRATION_CONFIRM_APPLY=YES
npm run migrate:apply
```

Inject the variables from the institution's approved secret/configuration
mechanism. The shell snippet shows the required values; do not paste database
credentials into the command or a shell history. Do not run apply against an
unspecified target, a primary/production endpoint, or an existing database
whose migration history has not been independently reconciled and baselined.

The runner serializes invocations with a PostgreSQL session advisory lock. It
applies one migration per transaction and records the migration's full
filename and SHA-256 checksum in the ledger in the same transaction. Previously
committed migrations remain recorded if a later migration fails.

## Phase 4 — post-migration verification

Immediately after a successful apply:

1. Run `npm run migrate:status` and confirm all entries in the exact reviewed manifest appear
   applied with no checksum drift.
2. Run `npm run migrate:verify`. It is read-only and must confirm the complete
   ledger, required OIDC/tenant/governance/source-import relations and columns,
   enabled P73/P74/P77 triggers, hardened executor roles, P77 artifact/lifecycle
   validation and the continued P73 production activation block.
3. Capture the runner output, migration ledger rows, database identity,
   timestamps, operator and approval references in the institution's controlled
   change record. Do not include credentials, patient data or source payloads.
4. Run the institution- and application-owner-approved smoke tests. Confirm
   authentication and non-clinical control-plane behavior only as authorized.
   No connector execution, source endpoint connection, patient-data import,
   clinical API activation, chart write or production activation is implied by
   schema verification.
5. Review database logs, lock waits, constraint failures, role state and
   application errors before closing the change record.

## Phase 5 — failure handling and recovery decision

The runner's CI failure-injection test deliberately creates a table and then
fails a later statement in the same migration. PostgreSQL rolls back that
migration's DDL and the runner does not record its ledger row. That test
demonstrates transaction atomicity for a migration failure; it does not prove
cluster backup/restore capability, hardware-failure recovery or restoration
of a production database.

When an apply fails:

1. Stop further deployment steps and preserve the original error, database
   logs, target confirmation and last known ledger state.
2. Do not edit an applied migration or delete ledger rows to force progress.
3. Reconnect to the same confirmed target and run `migrate:status`. The
   runner accepts only a contiguous, checksum-valid prefix of the manifest.
4. If the connection failed during/after COMMIT and the commit result is
   ambiguous, inspect the ledger and database state before any retry. Do not
   infer rollback from a client-side timeout.
5. Diagnose the failing migration and the actual schema state. Use a reviewed
   forward-only correction when data and schema remain consistent. Do not
   execute destructive down migrations against append-only audit/control data.
6. If the state is uncertain or incompatible, invoke the institution's
   approved restore/PITR procedure to a separate recovery target first.
   Validate the restored data and schema before the institution's DBA decides
   whether to resume, roll forward or replace the target.
7. Re-run status and verification only after the recovery state is understood
   and formally approved.

The session advisory lock is released when the runner releases it or its
database session terminates. Do not bypass a held lock by launching another
migration process or manually applying SQL outside the runner.

## Abort criteria

Abort the rehearsal and escalate to the institution's DBA/change authority if:

- the actual database/cluster identity differs from the approved target;
- the connected role is not the approved migration superuser;
- a usable backup, restore point or successful isolated restore cannot be
  demonstrated;
- the server version, extension set, schema or role state differs from the
  reviewed baseline;
- checksum drift, missing dependencies, unrecognized ledger rows or
  unexpected pre-existing schema objects are detected;
- lock waits, migration duration or data backfill impact exceed the approved
  change window or operational threshold;
- a migration fails, its commit outcome is uncertain, or post-migration
  verification reports any failed invariant;
- the P73 production activation safeguard or any required role/receipt control
  is absent or disabled.

Only the institution's designated authority may authorize a resume, restore,
roll-forward or change-window extension.

## Required rehearsal record

The change record must capture target confirmation, PostgreSQL version,
migration manifest revision, runner commit, backup/snapshot ID, restore
timestamp and outcome, apply start/end timestamps, each migration's recorded
ledger timestamp/checksum, longest observed lock/duration, verification
results, smoke-test results, incident/rollback decisions, operator and
approver sign-offs.

**Current disposition:** the engineering implementation and disposable CI
validation cover transactional application, failure rollback and the cross-cluster
logical rehearsal described above.
The institution-specific backup/PITR, restore and lock/duration rehearsal
remains **not performed** and is a hard blocker to any staging/production
deployment.
