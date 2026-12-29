# Typed clinical evidence repository (P13)

## Purpose
Provide a driver-neutral PostgreSQL adapter over the P12 append-only evidence tables. The adapter accepts only a verified tenant scope and opaque subject reference; it does not resolve patient identity or connect to external systems.

## Behavior
- `append` inserts one source and its associated medication assertions and coverage in one transaction.
- The adapter sets `helixis.tenant_id` transaction-locally before SQL statements. The supplied database transaction wrapper must pin all statements to the same connection.
- Assertion and coverage source references must match the source being appended. Domain validators run before opening a transaction.
- `read` returns sources, assertions, and coverage for one tenant/subject scope. RLS remains the enforcement boundary; explicit tenant/subject predicates also constrain each query.
- `MedicationAssertion.sourceText` is deliberately not persisted or reconstructed. The P12 schema stores metadata only.

## Operational requirements
- Tenant ID must come from verified server-side authorization context, never a request-body selector.
- Subject references must be opaque, tenant-scoped references from an authorized mapping layer. That mapping layer is not implemented here.
- The SQL driver, connection pool, migration runner, database credentials, runtime role provisioning, encryption/key management, and deployment process remain unconfigured.
- The runtime database role must be a non-owner, non-superuser, non-BYPASSRLS role with SELECT/INSERT only.

## Validation boundary
Unit tests verify transaction scoping, preflight validation, omission of raw source text, and row mapping using synthetic fixtures. The P12 PostgreSQL integration suite verifies database controls. The adapter is not approved for live patient data or production deployment by itself.
