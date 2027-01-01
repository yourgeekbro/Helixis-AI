# Synthetic clinician regression

Run `npm ci` then `npm run test:journey` from the root on a disposable Linux runner as a non-root user. Install Node 20, OpenSSL, PostgreSQL server tools discoverable through pg_config, matching Chrome and ChromeDriver, and keep loopback ports 39470–39474 free. Use no real data, IdP or deployment secrets.

The CI quality job builds the production app normally. The separate regression builds a private copy from application sources and installed dependencies. Only the copy uses the existing resolver test seam to restrict OIDC to idp.test on loopback. A temporary certificate authenticates the HTTPS proxy, provider and database. Tests never publish this build. Cleanup stops the browser, services and database and removes the temporary directory. A terminated runner must be discarded.

## What passes through the system

- Signed global and institution-specific login, PKCE, session flags, logout, untrusted-key denial and independent provider enablement.
- Hospital request through the browser, platform approval, facility creation, invitation, wrong-email rejection and single-use acceptance through authenticated HTTP requests.
- Explicitly assigned synthetic subject and a separate publisher. Chrome follows the dashboard, case, reconciliation and encounter links.
- Review requires both reviewer permission and a synthetic recent MFA claim. The UI submission records one assessment. Retrying the same request is idempotent. A different request conflicts. Revocation denies further access.

The test injects synthetic MFA claims and transfers the invitation in memory. It does not exercise actual devices, email, external SSO, EHRs or the offline importer. The latter has separate PostgreSQL coverage. A passing run is engineering evidence only.
