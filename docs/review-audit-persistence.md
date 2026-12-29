# Review audit persistence foundation (P7)

## Scope

P7 adds a PostgreSQL schema migration and a small SQL-driver-neutral repository adapter for the P6 review workflow. It does not add a database driver, deployment, secrets, API route, identity provider, or live clinical data. The adapter depends on a transaction-capable SQL interface so a future approved driver can be injected without coupling the domain layer to a vendor package.

## Data model

`helixis_review_decisions` stores:
- tenant and decision IDs;
- medication reconciliation group key;
- tenant-scoped idempotency key and stable request fingerprint;
- optional superseded decision ID;
- immutable decision JSON snapshot;
- database creation timestamp.

The composite primary/unique keys scope decision IDs and idempotency to a tenant. A composite self-reference requires a superseded decision to belong to the same tenant and medication group. The schema intentionally does not invent patient, encounter, source assertion, or tenant registry tables; evidence storage and institutional identity are not yet selected.

## Tenant isolation

The migration enables and forces PostgreSQL row-level security. Its policy compares `tenant_id` with the transaction-local `helixis.tenant_id` setting. The repository sets this value using `set_config(..., true)` within the same transaction as the insert/read.

Production deployment requirements:
1. Create a dedicated runtime role that does not own the table and has no `BYPASSRLS`.
2. Grant only SELECT and INSERT; never grant UPDATE, DELETE, TRUNCATE, or table ownership.
3. Use a separate privileged migration role.
4. Resolve tenant membership from a verified server-side identity context; never accept tenant ID from the request body.
5. Ensure the SQL transaction abstraction pins all queries to the same physical connection and runs at READ COMMITTED or a stronger isolation level with appropriate retry handling.
6. Add integration tests against the actual PostgreSQL version and runtime role. Unit tests with a fake SQL client do not prove RLS or transaction semantics.

## Append-only and idempotency

A database trigger rejects UPDATE and DELETE. The runtime role must also lack TRUNCATE and schema/ownership privileges. Inserts use the tenant/idempotency unique constraint with `ON CONFLICT DO NOTHING`; a subsequent read compares the stored fingerprint and either returns the original decision or throws `IdempotencyKeyReuseError`.

This relies on PostgreSQL's unique-index conflict handling and a transaction using READ COMMITTED (or stronger with serialization retry handling). Concurrent requests, connection-pool behavior, and RLS enforcement still require real database integration tests. The trigger is defense in depth, not a substitute for role restrictions, backup controls, or privileged-access auditing.

## Important limitations

- No migration has been applied to a running database.
- No PostgreSQL driver or connection string is installed/configured.
- No actual tenant membership or reviewer authorization provider exists.
- Evidence assertion IDs are validated by P6 against the resolved reconciliation group before repository invocation; the database does not yet have normalized source assertion tables to enforce those references with foreign keys.
- The migration's application-role grants are deliberately documented as a post-role provisioning step rather than assuming role-creation privileges.
- Append-only database rows do not by themselves satisfy legal retention, deletion, correction, export, or audit requirements. Those policies require institutional/legal review.
- JSON decision snapshots preserve the decision payload; future schema evolution needs versioning and compatibility rules.

## Validation

Node tests exercise the adapter with a fake transactional SQL interface and inspect key migration invariants. They do not execute PostgreSQL, prove row-level security, simulate real concurrent transactions, or establish production security.
