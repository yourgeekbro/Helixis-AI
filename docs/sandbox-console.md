# Facility sandbox console

Open an assigned facility from the dashboard. The console lists up to 50 built-in medication-fixture 1.0.0 SANDBOX registrations whose organization matches the tenant and whose sole facility matches the selection. It accepts registration IDs of 1–128 letters, digits, periods, underscores or hyphens beginning with a letter or digit.

Registry read is required. Add integration.sync.read for the latest receipt state, and integration.audit.read as well for up to ten receipt IDs and states. Import events report historical offline activity. No synchronization is scheduled. Connection authorization reports the current lifecycle, time window and artifact match. The importer still enforces capability and credential-reference checks.

With integration.registry.manage, a manager may suspend an active registration or resume a suspended one with a current matching authorization. The bounded same-origin POST rechecks the session, identity, membership, roles and facility. A transaction lock serializes registration changes. Version checks reject stale requests. Replaying a successful command returns success without another event. Suspension leaves historical receipts intact. Registration creation, credential operations, institutional approvals and production activation are outside this page.

## Isolated staging setup

Set HELIXIS_INTEGRATION_CONSOLE_DATABASE_URL on the server for a separate non-owner, non-superuser, NOBYPASSRLS role on the same database. Use a trusted TLS configuration and a restricted search path. Keep the existing auth and clinical role grants unchanged. Missing configuration disables the console. After migrations, run the [staging role script](../db/staging/sandbox-console.sql) once as an authorized administrator in an isolated synthetic database.

```sh
psql -X --set=ON_ERROR_STOP=1 --single-transaction --file=db/staging/sandbox-console.sql
```

Confirm the target database before running. The script creates a NOLOGIN group and stops if that name exists. For a dedicated, otherwise unprivileged INHERIT login managed by your staging secret provider, grant membership with `GRANT helixis_console TO your_staging_login`. Restrict the login search path to pg_catalog and a trusted public schema. Check inherited and PUBLIC privileges before enabling the URL. To disable access, remove the URL, restart the service and revoke the membership. No passwords are stored in this script.

The trusted server enforces the sandbox restriction. The INSERT privilege covers the lifecycle table, so keep this role confined to an isolated synthetic database. No clinical records, credentials or raw payload grants are needed. Application startup and migrations do not run this script.


## Browser regression test

On Linux with matching Chrome and ChromeDriver installed, run `HELIXIS_BROWSER_TEST=1 node --test tests/sandbox-console-browser.test.cjs` after npm ci. GitHub Actions runs this during npm test. Keep loopback ports 39471 and 39472 available. The disposable Next.js app copies the console page, controls, POST route and bounded parser. Session and persistence modules use synthetic fixtures. PostgreSQL tests independently cover real grants and transitions. A deployed staging check still requires an authorized staging account and isolated database.
