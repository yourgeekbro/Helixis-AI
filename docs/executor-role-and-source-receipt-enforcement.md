# Database executor-role and source-receipt enforcement

## DBM-003 — platform executor-role hardening

Migration `0028_harden_platform_executor_roles.sql` applies the approved
non-login executor profile to all three platform SECURITY DEFINER executor
roles:

- `helixis_platform_operator_executor`
- `helixis_platform_operator_recovery_executor`
- `helixis_platform_governance_executor`

It explicitly enforces NOLOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE,
NOINHERIT, NOREPLICATION and NOBYPASSRLS. It clears role-level settings,
removes role memberships both granted to and granted by the executor, and
revokes direct CREATE/TEMPORARY database grants and CREATE on non-system
schemas. The migration fails closed if a prerequisite executor role is
missing or any unsafe attribute, membership or broad creation privilege
remains.

The migrations' narrowly scoped object grants and SECURITY DEFINER function
ownership are preserved. This migration does not grant function execution to
any DBA or application group; institution-approved DBA groups must still
receive explicit reviewed EXECUTE grants. Role membership is not a substitute
for those grants.

The PostgreSQL regression starts with all three roles deliberately created
with elevated attributes and membership in `pg_read_all_data`, adds an
external role as a member of each executor, and grants database/schema
creation powers. It then verifies the resulting attributes, memberships,
role settings and effective/direct creation privileges after 0028.

## DBM-004 — receipt binding to current P73/P74 state

Migration `0029_enforce_source_receipt_authorization_binding.sql` replaces
the P77 receipt-validation trigger. A receipt is accepted only when:

1. The exact tenant-scoped P73 registration exists and its latest lifecycle
   state is REGISTERED or ACTIVE.
2. The exact tenant/registration/authorization P74 record exists and its
   latest lifecycle state is AUTHORIZED.
3. The authorization is effective and unexpired at the receipt's recorded
   `received_at`.
4. The receipt artifact digest exactly equals the artifact digest recorded
   in the P74 authorization.
5. Publisher, integration and connector version match the immutable P73
   registration identity.

The trigger takes the same PostgreSQL transaction advisory lock used by P73
registration lifecycle events (`tenant:registration`) and the same
authorization-scoped lock used by P74 lifecycle events
(`institution-authorization-event:tenant:authorization`). This serializes
receipt validation against a concurrent registration suspension/revocation
and against a concurrent authorization suspension/revocation. The trigger
re-reads the latest committed lifecycle states after it acquires the locks.

The regression coverage includes an incorrect artifact digest, SUSPENDED,
REVOKED and RETIRED registrations, and a concurrent P74 revocation held behind
the shared advisory lock while a receipt insert waits. The blocked receipt
must fail after revocation commits.

## Scope and deployment boundary

All integration test identities and records are synthetic. These changes
validate the SQL controls in disposable PostgreSQL CI only. They do not grant
institutional DBA execution, deploy migrations, activate connectors, contact
source endpoints, ingest clinical payloads or enable patient-data/chart access.
Migration deployment remains blocked until the checksummed migration runner,
full-chain validation, recovery rehearsal and institutional approvals are
complete.
