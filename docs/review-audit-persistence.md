# Review audit persistence foundation (P7/P8)

## Scope

P7 adds a PostgreSQL schema migration and a SQL-driver-neutral repository adapter for the P6 review workflow. P8 adds an actual PostgreSQL 16 integration test suite and a dedicated GitHub Actions service-container job. The pg package is a development dependency used only by the integration test; the application still has no configured database connection or runtime driver wiring.

No database deployment, secrets, API route, identity provider, or live clinical data is introduced.

## Data model

helixis_review_decisions stores:
- tenant and decision IDs;
- medication reconciliation group key;
- tenant-scoped idempotency key and stable request fingerprint;
- optional superseded decision ID;
- immutable decision JSON snapshot;
- database creation timestamp.

The composite primary/unique keys scope decision IDs and idempotency to a tenant. A composite self-reference requires a superseded decision to belong to the same tenant and medication group. The schema intentionally does not invent patient, encounter, source assertion, or tenant registry tables; evidence storage and institutional identity are not yet selected.

## Tenant isolation

The migration enables and forces PostgreSQL row-level security. Its policy compares tenant_id with the transaction-local helixis.tenant_id setting. The repository sets this value using set_config(..., true) within the same transaction as the insert/read.

Production deployment requirements:
1. Create a dedicated runtime role that does not own the table and has no BYPASSRLS.
2. Grant only SELECT and INSERT; never grant UPDATE, DELETE, TRUNCATE, or table ownership.
3. Use a separate privileged migration role.
4. Resolve tenant membership from a verified server-side identity context; never accept tenant ID from the request body.
5. Ensure the SQL transaction abstraction pins all queries to the same physical connection and runs at READ COMMITTED or a stronger isolation level with appropriate retry handling.
6. Run integration tests against the actual PostgreSQL major version and restricted runtime role.

## Append-only and idempotency

A database trigger rejects UPDATE and DELETE. The runtime role must also lack TRUNCATE and schema/ownership privileges. Inserts use the tenant/idempotency unique constraint with ON CONFLICT DO NOTHING; a subsequent read compares the stored fingerprint and either returns the original decision or throws IdempotencyKeyReuseError.

The integration suite exercises two concurrent calls with the same idempotency key, a matching retry, a mismatching fingerprint, cross-tenant read/write isolation, the restricted role's denied UPDATE/DELETE/TRUNCATE privileges, the database mutation trigger, and same-group supersession enforcement.

## Running integration tests

The test suite expects a disposable PostgreSQL database and a privileged connection string in HELIXIS_TEST_DATABASE_URL. It applies the migration, creates a temporary non-owner/non-superuser/non-BYPASSRLS role with SELECT/INSERT only, runs the assertions, and removes the test table/function/role.

    HELIXIS_TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/helixis_test npm run test:postgres

GitHub Actions provisions PostgreSQL 16 as an ephemeral service container for this job. The ordinary unit-test command skips the integration suite when the environment variable is absent.

## Important limitations

- The CI database is disposable and synthetic; no production or institutional database is connected.
- Integration tests exercise PostgreSQL 16 behavior in CI, not the target deployment's managed PostgreSQL version, network, pooler, backup, or operational configuration.
- The test harness uses a privileged connection to provision the test role and apply the migration; production provisioning and secret management remain unimplemented.
- No actual tenant membership or reviewer authorization provider exists.
- Evidence assertion IDs are validated by P6 against the resolved reconciliation group before repository invocation; the database does not yet have normalized source assertion tables to enforce those references with foreign keys.
- Append-only database rows do not by themselves satisfy legal retention, correction, deletion, export, or audit requirements. Those policies require institutional/legal review.
- JSON decision snapshots need an explicit schema-versioning and compatibility policy before long-term production use.
- Passing integration tests are evidence for these tested database invariants only; they do not establish production security, clinical safety, regulatory compliance, or institutional readiness.
