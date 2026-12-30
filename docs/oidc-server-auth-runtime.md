# P55 — OIDC server authentication and PostgreSQL session runtime

## Scope
P55 turns the P11 OIDC adapter contract into a concrete, provider-neutral server-side sign-in path. It uses OpenID Connect Authorization Code flow with PKCE S256 and the maintained `openid-client` v6 implementation. It does not select a vendor or enable user registration at a provider.

## Runtime path
1. `GET /api/auth/oidc/start` validates deployment configuration, performs OIDC discovery against the configured issuer, generates fresh state/nonce/PKCE material and stores a short-lived one-time transaction in PostgreSQL.
2. The raw nonce and PKCE verifier are encrypted with AES-256-GCM. The state and nonce digests are retained for lookup/integrity validation. The transaction is protected by authenticated additional data bound to its state digest.
3. The identity provider returns to the exact configured callback URI.
4. `GET /api/auth/oidc/callback` consumes the state transaction atomically before token exchange. The OpenID client verifies the authorization response, code exchange, PKCE, state, nonce, ID-token signature/standard claims and configured `max_age`. Helixis additionally checks the configured algorithm allowlist, exact issuer, client audience, timestamps and minimized identity claims.
5. Only the verified identity is persisted into a new opaque web session. The raw OIDC ID/access/refresh tokens are not persisted by this flow.
6. The browser receives a `__Host-helixis_session` cookie with Secure, HttpOnly, SameSite=Lax and Path=/. PostgreSQL stores only a SHA-256 digest of the high-entropy opaque cookie value.
7. Dashboard, organization, Integration Console and Clinical Workspace placeholder pages require a current server-resolved session. Tenant membership, facility scope and product permissions remain separate checks; a session never implies clinical access.

## Required deployment configuration
All values must be environment-specific and secret-managed by the deployment platform. Do not commit values to Git.

| Variable | Requirement |
|---|---|
| `HELIXIS_OIDC_ISSUER_URL` | Exact HTTPS issuer identifier from the institutional IdP |
| `HELIXIS_OIDC_CLIENT_ID` | Client ID registered for Helixis |
| `HELIXIS_OIDC_CLIENT_SECRET` | Required for confidential clients; omit only for explicit public-client `none` authentication |
| `HELIXIS_OIDC_CLIENT_AUTH_METHOD` | `client_secret_basic` (default), `client_secret_post`, or `none`; must match IdP registration |
| `HELIXIS_OIDC_REDIRECT_URI` | Exact HTTPS callback URI `{HELIXIS_APP_ORIGIN}/api/auth/oidc/callback` |
| `HELIXIS_OIDC_ALLOWED_ALGORITHMS` | Comma-separated asymmetric ID-token signature allowlist; default `RS256` |
| `HELIXIS_OIDC_SCOPES` | Space-separated OIDC scopes; default `openid profile email` |
| `HELIXIS_OIDC_MAX_AUTH_AGE_SECONDS` | Required recent-authentication window; default 900 seconds |
| `HELIXIS_APP_ORIGIN` | Canonical HTTPS application origin; no path, query or fragment |
| `HELIXIS_DATABASE_URL` | PostgreSQL connection URL; non-local hosts require `sslmode=require`, `verify-ca` or `verify-full` |
| `HELIXIS_OIDC_TRANSACTION_ENCRYPTION_KEY` | 32-byte AES key, encoded as 64 hex characters or base64; store in a secret manager |
| `HELIXIS_OIDC_TRANSACTION_TTL_SECONDS` | Optional, 60–600 seconds; default 300 |
| `HELIXIS_SESSION_TTL_SECONDS` | Optional, 300–43200 seconds; default 28800, capped by ID-token expiry |
| `HELIXIS_OIDC_MFA_AMR_VALUES` | Optional explicit comma-separated IdP AMR values that Helixis may recognize for MFA evidence |

The session expires no later than the verified ID-token expiry. No refresh-token persistence or refresh flow is implemented in P55. MFA is recognized only for explicitly configured AMR values that map to a supported method (`otp`/`totp` → TOTP, `hwk`/`fido` → WebAuthn, `passkey` → passkey). An IdP claim that does not match the configured mapping does not create MFA evidence.

## Database migration and runtime permissions
Apply `db/migrations/0002_oidc_authorization_transactions.sql`, then `db/migrations/0008_oidc_sessions.sql`, then `db/migrations/0027_oidc_transaction_schema_compatibility.sql`, in that order, with a privileged migration role. The 0008 transaction-table `CREATE TABLE IF NOT EXISTS` does not update the legacy 0002 table; 0027 supplies the shared schema without discarding existing encrypted transaction rows. The application runtime role must be non-owner, NOSUPERUSER and NOBYPASSRLS. Grant only:
- `SELECT, INSERT, DELETE` on `helixis_oidc_authorization_transactions` (single-use transaction consumption is a DELETE ... RETURNING).
- `SELECT, INSERT` on `helixis_web_sessions`.
- Column-level `UPDATE (revoked_at)` on `helixis_web_sessions`.

No session DELETE, transaction UPDATE, TRUNCATE, table ownership, superuser or BYPASSRLS is required. Expired transaction cleanup can be handled through privileged retention operations; the runtime has no broad cleanup privilege.

## Registration, membership and product access boundaries
OIDC is an authentication protocol, not a universal self-registration API. P55 adds institutional sign-in only. Self-registration and email verification behaviour depend on the institution-selected IdP and its account policy; Helixis does not invent a provider-specific signup parameter. Invitation acceptance and tenant membership provisioning still need the durable P50 membership/invitation repository and an administrator workflow.

The personal identity is not an organization membership. Until authoritative membership, role and facility repositories are connected, signed-in users see only a safe onboarding placeholder. No patient, encounter, evidence, integration-credential or connector-management endpoint is exposed.

## Security properties and tests
- HTTPS-only issuer, callback and application origin; exact canonical callback path.
- Authorization Code + PKCE S256; cryptographically random state and nonce.
- Encrypted nonce and verifier; state digest as lookup key; atomic one-time consume.
- ID-token verification delegated to the OIDC client library and narrowed by an explicit asymmetric algorithm allowlist; exact issuer/audience and bounded auth time checked again.
- ID/access/refresh tokens, authorization code, state, nonce and verifier never enter browser storage, session rows or application logs.
- Opaque random browser session token; only its SHA-256 digest is stored.
- Revocation by session reference and by issuer+subject for offboarding.
- Strict Origin check on POST logout; cookies cleared even when server-side revocation fails.
- PostgreSQL integration tests cover concurrent callback consumption, expired/replayed state, encrypted transaction storage, digest-only sessions, session resolution and revocation.

## Not included / activation blockers
No identity provider is selected, no real issuer/client registration exists, and no deployment secrets are configured by this PR. The operator must register the exact callback URI with the chosen IdP and supply the values above through the deployment secret manager. Institutional approval is still required for account provisioning, MFA assurance mapping, session policy, retention, and the production runtime database role.

P55 does not implement provider-specific self-registration, refresh-token rotation, WebAuthn enrolment, MFA recovery, tenant membership persistence, organization provisioning, protected clinical APIs, clinical data integration, chart writes or autonomous clinical decisions.


## Tenant-scoped provider registrations (P80)

Legacy `/api/auth/oidc/start` and `/api/auth/oidc/callback` routes remain for compatibility. Institution-scoped sign-in uses `/api/auth/oidc/start/{tenantId}/{providerId}` and callback `/api/auth/oidc/callback/{tenantId}/{providerId}`. An institution may distribute `/sign-in?tenantId={tenantId}&providerId={providerId}`.

The new routes resolve the exact tenant/provider pair from `helixis_oidc_provider_registrations`, require ENABLED status, resolve the secret reference and build runtime configuration only from the persisted record. Issuer/discovery URLs are never accepted from browser input. The transaction binds callback URI, tenant, provider, nonce and PKCE verifier.

The PostgreSQL registry is forced-RLS and read-only to the authentication runtime. The runtime sets `helixis.oidc_provider_tenant_id` transaction-locally and performs an exact parameterized lookup. Provider rows are provisioned by approved institutional DBA procedures; the application cannot create or change registrations.

Client secrets are never stored in the registry. The current zero-cost resolver supports only `env:HELIXIS_OIDC_PROVIDER_SECRET_{NAME}` references, with the value injected by an approved deployment secret-management process. A managed secret-store adapter may replace it later.

A successful OIDC login creates only a personal session keyed by verified issuer + subject. Tenant membership, facility scope, roles and clinical/integration permissions remain separate Helixis authorization checks. P80 does not implement SAML, provider-admin UI/API or live provider connectivity.
