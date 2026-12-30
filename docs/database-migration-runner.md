# PostgreSQL migration runner

## Scope

The migration runner is the single repository-owned entry point for schema
status, read-only planning and controlled forward application. It is intended
for an explicitly selected, privileged migration connection. Application
runtime identities must not run migrations.

Commands:

- `npm run migrate:status` — read the migration ledger and show applied and
  pending migrations.
- `npm run migrate:plan` — read the ledger and print the pending ordered
  migration names and SHA-256 checksums. It does not execute migration SQL.
- `npm run migrate:apply` — apply pending migrations only after explicit
  database-target confirmation.
- `npm run migrate:verify` — read-only verification that the complete
  manifest is applied and core schema, trigger and executor-role invariants
  are present.

All commands require `HELIXIS_MIGRATION_DATABASE_URL`. The runner reads the
manifest and SQL files from the checked-out repository; it does not download
or dynamically discover migration SQL.

## Identity, order and dependencies

The immutable migration identity is the complete filename, not the four-digit
numeric prefix. The manifest assigns each migration a contiguous sequence and
declares its prerequisites. The two historical duplicate prefixes remain
explicitly listed exceptions:

- `0002_clinical_evidence.sql` and
  `0002_oidc_authorization_transactions.sql`;
- `0005_governance_register_versions.sql` and
  `0005_sandbox_runner_trust.sql`.

The manifest validator compares the exact set of SQL files on disk with the
manifest, rejects missing or unlisted files, duplicate filenames/IDs/sequences,
invalid dependency references, non-topological dependencies, and any prefix
collision that differs from the two legacy exceptions above. New migrations
must use a new, unique prefix; do not rename already-applied migration files.

Each migration's SHA-256 is computed from its exact UTF-8 file content. An
applied migration must remain a contiguous prefix of the manifest and its
stored checksum must match the current file. Unknown ledger rows, sequence
drift, missing dependencies or checksum changes fail closed. Do not edit an
applied migration; add a new forward migration instead.

## Ledger, locking and transactions

The runner records successful migrations in
`public.helixis_schema_migrations`. The ledger key is the complete migration
filename; it records sequence, SHA-256, application timestamp, executing
database role and the confirmed database target. PUBLIC has no ledger
privileges.

A PostgreSQL session-level advisory lock serializes concurrent runner
processes. The runner holds the same lock across ledger inspection and
application. Every migration runs in its own transaction, and its ledger row
is inserted in that same transaction. If DDL or ledger insertion fails, that
migration rolls back and receives no success record; previously committed
migrations remain recorded and are not replayed. SQL files must not contain
their own top-level transaction-control statements because the runner owns
transaction boundaries.

The runner does not perform destructive down migrations. Corrections must be
forward-only. Append-only/audit records must not be discarded to reverse a
schema release.

## Explicit apply confirmation

The runner always connects to the URL selected by
`HELIXIS_MIGRATION_DATABASE_URL`, then obtains the database name, server
address, port and effective PostgreSQL role from the live connection. It
prints an exact target confirmation string in the form
`database@server-address:port#role=executing-role`. The confirmation therefore
binds both the database endpoint and the role whose privileges will execute
the migration.

For the current migration set, application requires a separately approved
PostgreSQL **superuser migration identity**. Several historical migrations
transfer SECURITY DEFINER function ownership and the hardening migration
changes global executor-role attributes; CREATEROLE alone does not guarantee
those operations. A normal application runtime role is rejected even when it
can connect to the target database. Application also requires both of these
environment values:

```sh
HELIXIS_MIGRATION_CONFIRM_TARGET='<exact target printed by migrate:plan>'
HELIXIS_MIGRATION_CONFIRM_APPLY=YES
```

Without both confirmations, or when the server reports it is in recovery, the
runner refuses to apply SQL. The target string must be copied from the actual
plan output; do not guess it. The selected superuser identity must be explicitly provisioned and approved
for database change execution. Do not reuse the web/auth/integration runtime
identity. Status, plan and verify are read-only commands and do
not require apply confirmation.

The connection URL must belong to a separately approved migration identity
with the grants needed by the selected SQL. Do not use a web/auth/integration
application runtime URL. Secrets must be supplied by the deployment's
approved secret manager and must not be committed, placed in shell history or
copied into engineering logs.

## Post-migration verification

After a complete apply, run `npm run migrate:verify` against the same
explicitly selected database. Verification checks that the ledger is a
complete checksum-valid manifest prefix with no pending migrations; required
OIDC transaction and provider-registry, tenant, governance and source-import relations/columns exist; the provider registry has forced row-level security enabled; the
P73/P74/P77 lifecycle and receipt triggers are enabled; platform executor
roles retain the approved non-login, non-superuser, non-BYPASSRLS profile
with no schema/database CREATE rights or memberships; the OIDC row-format
constraint is validated; the P77 trigger still checks authorization artifact
and lifecycle binding;
and the P73 production activation/resumption database block remains present.
The verification command is read-only and reports a failed invariant instead
of attempting to repair or modify it.

## Existing database adoption

A database that predates this ledger is not silently marked as migrated.
Before using `migrate:apply` against an existing database, an authorized DBA
must independently reconcile its exact schema and migration history, confirm
the checksums for every already-applied file, and approve a separately
reviewed baseline-adoption procedure. This initial runner deliberately fails
rather than guessing which SQL files an existing database has already run.

## PostgreSQL CI validation

The CI migration test creates disposable PostgreSQL databases and applies the
complete manifest from an empty database. It verifies the final schema and
security controls, full ledger/checksum ordering, a no-op second run,
checksum-drift failure, missing-dependency failure, concurrent advisory-lock
serialization, explicit target confirmation, and rollback/ledger behavior
when a migration fails after issuing DDL.

CI uses synthetic data and a disposable PostgreSQL 16 service. A successful
test does not authorize application to staging or production and does not
demonstrate a backup/restore or institutional recovery rehearsal.

## Deployment status and remaining work

No staging, production or institutional database has been accessed by this
work. This runner and the full-chain test are repository/CI controls only.

DBM-007 remains open: rehearse backup/PITR readiness, restore validation,
lock/duration assessment, controlled failure recovery and post-migration
verification on an institution-approved staging-equivalent environment.
Institutional DBA, security and clinical governance approval remains required
before any deployment. The existing P73 production activation block remains
in effect.
