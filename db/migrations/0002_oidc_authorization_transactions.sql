-- Helixis P17: short-lived, pre-authentication OIDC transaction storage.
-- Apply with a privileged migration role. This table contains no tenant ID:
-- the user has not authenticated or selected an authorized tenant yet.
--
-- Raw OIDC nonce, its digest, PKCE verifier and redirect URI are encrypted
-- together by the deployment-supplied OidcTransactionCipher before storage.
-- state_digest is a one-way digest, never the raw browser state value.

CREATE TABLE IF NOT EXISTS helixis_oidc_authorization_transactions (
  state_digest TEXT PRIMARY KEY CHECK (length(trim(state_digest)) > 0),
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL CHECK (expires_at > created_at),
  encryption_key_id TEXT NOT NULL CHECK (length(trim(encryption_key_id)) > 0),
  encryption_nonce BYTEA NOT NULL,
  encryption_auth_tag BYTEA NOT NULL,
  encrypted_payload BYTEA NOT NULL,
  CHECK (octet_length(encryption_nonce) > 0),
  CHECK (octet_length(encryption_auth_tag) > 0),
  CHECK (octet_length(encrypted_payload) > 0)
);

CREATE INDEX IF NOT EXISTS helixis_oidc_transactions_expiry_idx
  ON helixis_oidc_authorization_transactions (expires_at);

REVOKE ALL ON TABLE helixis_oidc_authorization_transactions FROM PUBLIC;

-- Provision a dedicated non-owner, non-superuser, non-BYPASSRLS runtime role.
-- Grant only SELECT, INSERT and DELETE. DELETE is required for atomic
-- DELETE .. RETURNING consumption; UPDATE and TRUNCATE must remain denied.
-- GRANT SELECT, INSERT, DELETE ON helixis_oidc_authorization_transactions TO helixis_auth_app;
