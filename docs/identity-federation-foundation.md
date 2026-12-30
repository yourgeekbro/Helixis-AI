# P79 — tenant-scoped OIDC provider registry foundation

## Status

**Implemented foundation; integration into the live sign-in routes is not part of this milestone.** This work is provider-neutral and uses synthetic test configuration only.

## What this milestone establishes

- A server-side `OidcProviderRegistry` contract resolves a provider only by the pair `(tenantId, providerId)`.
- Provider records carry their tenant, display label, enabled/disabled status, OIDC client configuration and client-authentication method. The registered callback path is bound to both identifiers: `/api/auth/oidc/callback/{tenantId}/{providerId}`.
- Confidential clients carry a secret-manager reference. A plaintext client secret is not part of the registry record.
- Registry validation rejects malformed provider identifiers, invalid tenant/display metadata, unsupported client-authentication methods, invalid OIDC configuration, duplicate provider IDs within a tenant and ambiguous duplicate issuer registrations within a tenant.
- The same provider identifier may be used by different tenants; each lookup remains tenant-scoped.
- Resolution fails closed for invalid scopes, unknown/disabled providers, invalid records, registry failures and a registry result that does not match the requested tenant/provider pair.
- The resolver accepts no issuer URL or discovery URL from the caller. Discovery targets must come from a trusted server-side provider registration.

## Trust and authorization boundaries

The registry answers only: **which OIDC configuration is approved for this tenant and provider identifier?**

It does not:
- authenticate the person;
- create or link a Helixis person account;
- grant organization membership, facility scope, roles or permissions;
- make provider claims an authorization source;
- establish that an email address matches an existing Helixis identity;
- activate a clinical or integration capability.

After OIDC verification, the person remains identified by the exact verified `issuer + subject`. Helixis must continue to resolve current membership, facility scope and permissions independently for every protected operation. Matching email addresses must never automatically link two external identities.

Provider registration and secret-reference changes require a trusted administrative/configuration path. This milestone adds no public provider-management endpoint, no self-service issuer registration and no browser-controlled discovery URL.

## Compatibility and future work

- The existing `/api/auth/oidc/start` and callback routes still use the single deployment-configured issuer. This registry contract does not silently change the current sign-in behavior.
- `StaticOidcProviderRegistry` is an immutable in-memory adapter for local development and deterministic tests. A persistent, institution-administered registry and secret-manager resolver remain future work.
- OIDC Authorization Code + PKCE remains the first interactive federation protocol.
- SAML is **not implemented** by P79. A future SAML adapter must produce the same server-verified Helixis identity boundary and must not grant tenant access by itself.
- No identity provider has been selected or connected. No real client registration, secret, external network discovery, production database or institutional system is used by these tests.
- No paid hosting, AWS/Firebase service, managed identity subscription or Keycloak hosting is required.

## Validation scope

Unit tests use synthetic tenant IDs, issuer URLs, client IDs and secret references. They exercise tenant isolation, disabled-provider rejection, malformed identifiers/configuration, callback-to-tenant/provider binding, duplicate registrations, secret handling, registry failure and defensive copies.

Passing these tests validates this registry contract only. It does not certify a live IdP integration, SAML compatibility, provider discovery network policy, institutional identity governance, production secrets management or clinical access readiness.


## P80 follow-on

The persistent tenant-scoped provider registry, read-only PostgreSQL adapter, institution-specific OIDC start/callback routes and environment-backed secret-reference resolver are described in [persistent-oidc-provider-registry.md](persistent-oidc-provider-registry.md). The P79 in-memory registry remains useful for isolated unit tests; application sign-in uses the persistent registry.
