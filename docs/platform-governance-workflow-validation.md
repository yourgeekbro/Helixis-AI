# P63 — Platform Governance Workflow Validation

## Scope

P63 closes a validation gap discovered after P62: the P62 PostgreSQL integration test was not part of the CI PostgreSQL test command. The P62 migration also contained a malformed PL/pgSQL dollar-quote delimiter and a literal escaped newline in its final revoke statements.

## Changes

- Corrected the P62 migration's dual-approval trigger function delimiter.
- Made evidence review rationale explicitly non-null when a record is reviewed.
- Corrected the final function revoke statements.
- Added `tests/postgres-organization-access.integration.test.cjs` to `npm run test:postgres`, so the CI PostgreSQL service now executes tenant authorization and P62 governance schema assertions.
- Expanded CI pull-request branch filtering for this milestone.

## Validation expectations

The PostgreSQL integration suite applies migrations 0008 through 0014 in sequence and exercises:
- tenant RLS and organization onboarding;
- evidence metadata review and submitter/reviewer separation;
- append-only evidence review events;
- operator request self-approval rejection;
- the two-distinct-active-operator approval threshold.

Any failures must be fixed before P63 is considered validated. This milestone does not implement a platform operator self-service API or evidence document upload. Operator allowlist bootstrap remains DBA-controlled. No clinical data or clinical endpoint is enabled.
