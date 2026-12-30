# OIDC transaction schema compatibility

## Problem

The P17 and P55 PostgreSQL adapters share
`helixis_oidc_authorization_transactions` but use different row layouts.

- P17 stores its complete protected payload using an injected authenticated
  encryption adapter: `encryption_key_id`, `encryption_nonce`,
  `encryption_auth_tag`, and `encrypted_payload`.
- P55 stores `nonce_digest`, `sealed_transaction`, and `redirect_uri`
  alongside the state digest and timestamps.

Migration 0008 used `CREATE TABLE IF NOT EXISTS` for its transaction table.
When migration 0002 had already created that relation, 0008 left the earlier
layout unchanged even though it created the separate web-session table.

## Forward compatibility contract

Migration `0027_oidc_transaction_schema_compatibility.sql` is the forward
correction. It adds whichever representation columns are absent, makes the
representation-specific columns nullable, and adds a validated row-shape
constraint. Every row must use exactly one complete format:

1. the full P17 KMS-backed envelope, with all P55 fields null; or
2. the full P55 sealed payload, digest and redirect URI, with all P17 fields
   null.

Partial envelopes, partial P55 rows, and mixed-format rows are rejected.
Existing P17 rows are retained unchanged. No transaction ciphertext is
decrypted or rewritten and no rows are discarded.

This is a compatibility schema, not a claim that the two encryption/key
management approaches are interchangeable. P17 still depends on an injected
deployment-approved cipher. P55 still depends on its configured transaction
key and its own sealed-envelope format.

## Required migration order

On a fresh database, apply:

1. `0002_oidc_authorization_transactions.sql`
2. `0008_oidc_sessions.sql`
3. `0027_oidc_transaction_schema_compatibility.sql`

The full migration runner and checksummed manifest are separate DBM-002 work.
Until that runner exists, apply only in disposable CI/test databases; do not
interpret this document as an institutional deployment instruction.

## Regression coverage

The P55 PostgreSQL integration test applies the three migrations in order,
inserts a synthetic P17-format row after 0002, then confirms that 0008 and
0027 retain all ciphertext and key metadata exactly. It then saves and consumes
a P55-format transaction and exercises web-session creation, resolution and
revocation.

The P17 PostgreSQL integration test applies 0002 and 0027 and runs the legacy
one-time-consume contract against the unified table. Both tests use synthetic
credentials and test-only encryption keys.
