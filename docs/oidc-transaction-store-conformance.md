# OIDC transaction-store conformance harness

## Purpose

This milestone adds reusable tests for the server-side `OidcAuthorizationTransactionStore` contract. It does not add a runtime store, OIDC provider, login route, or authentication behavior. A future provider/infrastructure adapter should import the conformance helper and run it against its actual persistence implementation.

## Contract checks

The reusable suite verifies that an implementation:

- returns `null` for an unknown state digest;
- returns a saved transaction only once;
- permits at most one successful consumer during concurrent callback races;
- rejects transactions whose expiry is at or before the supplied server time.

A separate duplicate-key check documents the reference fixture's expected behavior. The production store must enforce unique state-digest lookup keys and atomic consume semantics at the persistence layer, not rely on process-local memory or locks.

## Test fixture boundary

`tests/oidc-transaction-store-contract.test.cjs` includes a deliberately test-only in-memory fixture to prove the reusable suite executes. It is not imported by application code, is not durable, is not shared across processes, and provides no production security guarantee. Do not use it as an authentication transaction store.

## Applying the suite to a future adapter

Import `defineOidcTransactionStoreContract` from `tests/helpers/oidc-transaction-store-contract.cjs` in the adapter's test file and supply a test registration function, an isolated real-store factory against an ephemeral test database, and a transaction factory with unique digests and controlled timestamps.

Run the suite against the actual database implementation in CI. Add adapter-specific tests for transaction confidentiality/encryption, tenant isolation where applicable, database failure behavior, retention/cleanup, and process-level concurrency. Never place raw state, nonce, authorization codes, or PKCE verifiers in logs.

## Not covered

This harness does not prove OIDC state generation entropy, nonce verification, PKCE exchange correctness, cryptographic ID-token verification, issuer/audience validation, session security, membership authorization, or provider interoperability. Those remain mandatory adapter-level tests before deployment.
