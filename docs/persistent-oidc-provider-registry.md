# P80 — persistent institution-controlled OIDC provider registry

## Purpose

P80 makes the P79 tenant-scoped OIDC provider registry persistent and connects it to tenant/provider-specific sign-in and callback routes. The registry stores approved OIDC metadata, never client secrets.

## Persistent registration

Migration `0030_oidc_provider_registry.sql` creates `public.helixis_oidc_provider_registrations` with tenant/provider identifiers, display name, ENABLED/DISABLED status, issuer, client ID, callback URI, scopes, allowed signing algorithms, authentication-age policy, client authentication method and a secret reference only.

The table references an existing Helixis organization. Provider IDs and issuers are unique within a tenant. New rows default to DISABLED. Forced row-level security requires a transaction-local tenant lookup setting, and every query also filters by the exact tenant/provider pair.

The authentication runtime receives SELECT only. It cannot register, enable, disable or change a provider. The first operational mechanism is institution-controlled DBA provisioning; no public provider-management endpoint or browser-driven issuer registration exists.

## Provisioning

1. The institution approves its OIDC issuer, client registration, callback URI, scopes, signing algorithms, authentication-age policy and client-authentication method.
2. The institution/operator injects the client secret into the Helixis server environment using its approved secret-management process, for example as `HELIXIS_OIDC_PROVIDER_SECRET_HOSPITAL_A`.
3. Insert the provider record with `client_secret_reference='env:HELIXIS_OIDC_PROVIDER_SECRET_HOSPITAL_A'`. Never put the secret value in SQL, PostgreSQL, Git, browser code or logs.
4. Leave the row DISABLED while validating the issuer and callback. Enable only after institutional approval.

Illustrative SQL only:

```sql
INSERT INTO public.helixis_oidc_provider_registrations (
  tenant_id, provider_id, display_name, status,
  issuer_url, client_id, redirect_uri, scopes,
  allowed_signing_algorithms, max_authentication_age_seconds,
  client_authentication, client_secret_reference
) VALUES (
  'tenant-example', 'hospital-a-entra', 'Hospital A Microsoft Entra', 'DISABLED',
  'https://login.example.test/tenant-id/v2.0', 'helixis-hospital-a',
  'https://helixis.example.test/api/auth/oidc/callback/tenant-example/hospital-a-entra',
  ARRAY['openid','profile','email'], ARRAY['RS256'], 900,
  'client_secret_basic', 'env:HELIXIS_OIDC_PROVIDER_SECRET_HOSPITAL_A'
);
```

The institution's database audit/change controls should capture registration and status changes.

## Runtime grants

Provision only:

```sql
GRANT USAGE ON SCHEMA public TO helixis_auth_runtime;
GRANT SELECT ON public.helixis_oidc_provider_registrations TO helixis_auth_runtime;
```

Do not grant INSERT, UPDATE, DELETE, TRUNCATE, ownership, BYPASSRLS or schema creation for this table. The pre-authentication lookup sets `helixis.oidc_provider_tenant_id` transaction-locally and uses an exact parameterized predicate. A sign-in link's tenant/provider identifiers are untrusted selectors, not proof of membership.

## Sign-in flow

Distribute a link such as `/sign-in?tenantId=tenant-example&providerId=hospital-a-entra`. The sign-in page builds a start link only when server infrastructure configuration is present and both identifiers have safe formats.

The start route reloads the persistent registration, requires ENABLED status, resolves the secret reference and starts the existing OIDC Authorization Code + PKCE flow. The callback is `/api/auth/oidc/callback/{tenantId}/{providerId}`; its path, stored transaction redirect URI, nonce and PKCE verifier must all match.

## Secret resolution

P80 includes an environment-backed resolver for free local development and deployment. The database accepts only `env:HELIXIS_OIDC_PROVIDER_SECRET_{NAME}` references. A managed secret store can implement the same resolver interface later.

## Scope and limitations

- OIDC Authorization Code + PKCE only; SAML is not implemented by P80.
- No self-service provider registration, admin UI or provider audit API.
- Provider registration is performed through approved institutional DBA provisioning.
- No live external provider, institutional database, patient data or production environment is used by CI.
- Legacy single-issuer routes remain for compatibility.

## Validation

The clean PostgreSQL 16 migration-chain test applies migration 0030 and exercises the read-only registry using a restricted runtime role. It verifies tenant-filtered lookup, forced RLS, secret-reference persistence without secret material and denial of application write privileges.
