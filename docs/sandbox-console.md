# Facility sandbox console

Open an assigned facility from the dashboard. The console lists up to 50 built-in medication-fixture 1.0.0 SANDBOX registrations whose organization matches the tenant and whose sole facility matches the selection. It accepts registration IDs of 1–128 letters, digits, periods, underscores or hyphens beginning with a letter or digit.

Registry read is required. Add integration.sync.read for the latest receipt state, and integration.audit.read as well for up to ten receipt IDs and states. Import events report historical offline activity. No synchronization is scheduled. Connection authorization reports the current lifecycle, time window and artifact match. The importer still enforces capability and credential-reference checks.

With integration.registry.manage, a manager may suspend an active registration or resume a suspended one with a current matching authorization. The bounded same-origin POST rechecks the session, identity, membership, roles and facility. A transaction lock serializes registration changes. Version checks reject stale requests. Replaying a successful command returns success without another event. Suspension leaves historical receipts intact. Registration creation, credential operations, institutional approvals and production activation are outside this page.

## Isolated staging setup

Set HELIXIS_INTEGRATION_CONSOLE_DATABASE_URL on the server for a separate non-owner, non-superuser, NOBYPASSRLS role on the same database. Use a trusted TLS configuration and a restricted search path. Keep the existing auth and clinical role grants unchanged. Missing configuration disables the console. Grant schema usage and the following privileges to the dedicated role only, substituting its approved name.

```sql
GRANT USAGE ON SCHEMA public TO helixis_console;
GRANT SELECT (tenant_id,status) ON helixis_organizations TO helixis_console;
GRANT SELECT (tenant_id,facility_id,status) ON helixis_organization_facilities TO helixis_console;
GRANT SELECT (tenant_id,membership_id,issuer,subject,status) ON helixis_organization_memberships TO helixis_console;
GRANT SELECT ON helixis_membership_facilities,helixis_membership_roles TO helixis_console;
GRANT SELECT (tenant_id,role_id,permissions,status) ON helixis_organization_roles TO helixis_console;
GRANT SELECT (session_ref,issuer,subject,session_token_digest,revoked_at,expires_at,token_expires_at) ON helixis_web_sessions TO helixis_console;
GRANT SELECT ON helixis_integration_registrations,helixis_integration_lifecycle_events TO helixis_console;
GRANT SELECT (tenant_id,authorization_id,to_status,state_version) ON helixis_institution_connection_authorization_events TO helixis_console;
GRANT SELECT (tenant_id,registration_id,authorization_id,artifact_digest,effective_at,expires_at) ON helixis_institution_connection_authorizations TO helixis_console;
GRANT SELECT (tenant_id,integration_registration_id,import_id,receipt_id,received_at,artifact_digest) ON helixis_source_receipts TO helixis_console;
GRANT SELECT (tenant_id,import_id,receipt_id,sequence,event_type) ON helixis_import_events TO helixis_console;
GRANT INSERT ON helixis_integration_lifecycle_events TO helixis_console;
```

The trusted server enforces the sandbox restriction. The INSERT privilege covers the lifecycle table, so keep this role confined to an isolated synthetic database. No clinical records, credentials or raw payload grants are needed. No migration, automated role provisioning or production deployment is performed.
