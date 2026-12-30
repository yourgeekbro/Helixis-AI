# PostgreSQL OIDC authorization transaction store

## Scope

P17 adds a PostgreSQL adapter for the existing one-time OIDC transaction-store contract. It does not add an OIDC provider, login/callback route, token exchange, session, or production cipher.

## Storage and concurrency

- Raw browser state is never stored. The lookup key is the state digest.
- The raw OIDC nonce, its SHA-256 digest, PKCE verifier, and redirect URI are encrypted before persistence through an injected `OidcTransactionCipher`. The raw nonce must be restored for the OIDC library's ID-token nonce validation; the adapter also checks the restored nonce against its digest.
- Ciphertext, nonce, authentication tag, and key identifier are stored separately. The key identifier allows a deployment's key manager to retain decrypt capability across key rotation.
- The cipher receives authenticated associated data binding the ciphertext to its state digest and canonical creation/expiry timestamps, preventing ciphertext or row-metadata substitution without authentication failure.
- `consume` uses one PostgreSQL `DELETE .. RETURNING` statement. A successful consume removes the row before returning its payload; concurrent callbacks across processes can have at most one winner.
- Expired matching rows are deleted and rejected. The expiry index supports a separately scheduled cleanup operation for abandoned rows.
- The pre-authentication table has no tenant key because no authenticated tenant context exists at login initiation. Use a dedicated, narrowly privileged runtime database role.

## Deployment requirements (not implemented here)

The deployment must provide a vetted authenticated-encryption implementation backed by an approved KMS/secret-management system. It must enforce unique nonces per key as required by its selected AEAD algorithm, authenticate the envelope, retain old decryption keys for the maximum transaction lifetime, and fail closed on unknown key IDs or authentication-tag failures. Do not commit key material or use a static development key in production.

The runtime role must be non-owner, non-superuser and have no BYPASSRLS. Grant only SELECT, INSERT and DELETE on this table; do not grant UPDATE, TRUNCATE, ownership, or schema mutation. Restrict network/database access to the authentication service. Add operational expiry cleanup, rate limits, monitoring, and retention policy before deployment.

## Validation and limitations

The PostgreSQL integration suite runs the shared OIDC transaction-store conformance harness against PostgreSQL 16 and a deliberately test-only cipher. It checks unknown state, one-time consumption, concurrent consumption, expiry, duplicate state digests, ciphertext-at-rest behavior, and restricted role permissions. The test cipher authenticates the row metadata as associated data. The test cipher is not cryptographically secure and is never application code.

This milestone does not prove a production cipher, KMS configuration, state/nonce entropy, PKCE exchange, ID-token verification, issuer/audience checks, session security, CSRF/origin protection, tenant membership, or institutional readiness. No live patient data or EHR/HIS integration is involved.
