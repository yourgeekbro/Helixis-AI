# OIDC integration seam (P11)

## Purpose

P11 defines the vendor-neutral server-side interface between Helixis and an institution-selected OpenID Connect provider. It deliberately does not select a provider or implement login. It creates a reviewable boundary so the future adapter can be implemented and tested without allowing request data to manufacture an authenticated principal.

## Added contract

- `OidcClientConfiguration`: issuer, client ID, exact callback URI, scopes, explicit asymmetric signing-algorithm allowlist, and maximum authentication age.
- `validateOidcClientConfiguration`: pure validation of configuration shape and basic URL/scope/algorithm constraints. It is not OIDC discovery or token validation.
- `OidcAuthorizationTransaction`: server-side state, nonce, and PKCE transaction material. Store state/nonce digests, protect the PKCE verifier, and apply a short transaction expiry.
- `OidcAuthorizationTransactionStore`: persistence interface whose `consume` operation must be atomic and one-time.
- `OidcAuthenticationAdapter`: provider implementation boundary for creating an authorization URL and completing a callback into a server-verified `VerifiedIdentity`.

## Required adapter behavior

A production adapter must, at minimum:

1. Use OIDC Authorization Code flow with PKCE (S256); never accept implicit or password grants.
2. Generate cryptographically secure, unpredictable state, nonce, and PKCE verifier/challenge values.
3. Persist the transaction server-side; compare digests in constant time where applicable; consume state exactly once and reject expired/replayed callbacks.
4. Validate the authorization response and exchange the code only on the server.
5. Validate ID-token signature using issuer metadata/JWKS and an explicit asymmetric algorithm allowlist; reject `none`, unexpected algorithms, unknown issuers, and invalid key use.
6. Validate exact issuer, client audience (and `azp` when applicable), expiry, issued-at/not-before, nonce, and required authentication context/age.
7. Handle key rotation safely, with bounded metadata/JWKS caching and refresh on unknown key ID without accepting an unverified token.
8. Return only a minimized `VerifiedIdentity`; do not pass raw tokens or unnecessary claims into UI/domain services.
9. Keep tokens, authorization codes, state, nonce, and PKCE verifier out of logs and browser storage.
10. Fail closed on any protocol, storage, discovery, signature, claim, or assurance error.

## Configuration validation

The helper rejects malformed/non-HTTPS issuer and redirect URLs, URL credentials/fragments, missing client ID, missing `openid` scope, malformed scopes, unsupported signing algorithms, and invalid authentication-age values. The current policy requires HTTPS for all configured endpoints; any local development exception must be an explicit, separately reviewed decision rather than an implicit production fallback.

## Test obligations for the future adapter

- Provider metadata issuer mismatch and malformed metadata.
- Valid/invalid signatures, unknown `kid`, key rotation, and algorithm confusion/none rejection.
- Wrong issuer, audience, `azp`, nonce, expiry, `iat`, `nbf`, and missing/weak assurance.
- State mismatch, expired transaction, duplicate callback, concurrent callback race, and PKCE mismatch.
- Discovery/JWKS outage, transaction-store outage, callback error, and replay must all fail closed.
- Verify tokens, codes, state, nonce, verifier, and sensitive claims never appear in logs.

## Explicit non-implementation

No provider SDK, OIDC discovery, JWT/JWKS verification, token exchange, callback route, login UI, session cookie, transaction-store implementation, membership directory, or production authentication has been added. The interface and configuration validator are not security controls sufficient to authenticate a user.

The pilot institution must still select its IdP, issuer/client model, authoritative membership source, MFA/assurance policy, session policy, deployment topology, and operational owner. Institutional security review and protocol-level integration tests remain mandatory.


## P55 implementation update — concrete OIDC server runtime

P55 adds a concrete adapter based on `openid-client` v6: Authorization Code + PKCE S256, issuer discovery, nonce/state validation, callback code exchange and ID-token validation. It also adds encrypted PostgreSQL transaction storage, a digest-only opaque web-session store and Next.js start/callback/logout handlers. See `docs/oidc-server-auth-runtime.md` for deployment configuration and database role grants.

The P11 adapter interface remains vendor-neutral. No identity vendor has been selected and no issuer/client secrets are committed. The runtime does not turn a personal session into organization membership or clinical permission. P55 does not implement provider-specific self-registration or refresh-token rotation.
