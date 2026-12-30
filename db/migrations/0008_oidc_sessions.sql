-- P55: durable, single-use OIDC callback transactions and revocable web sessions.
-- Platform identity state only; no tenant or clinical data is stored here.
-- Apply with a privileged migration role. Runtime auth role must be a non-owner,
-- NOSUPERUSER, NOBYPASSRLS role with only the exact grants documented below.

CREATE TABLE IF NOT EXISTS helixis_oidc_authorization_transactions (
  state_digest TEXT PRIMARY KEY CHECK (state_digest ~ '^[a-f0-9]{64}$'),
  nonce_digest TEXT NOT NULL CHECK (nonce_digest ~ '^[a-f0-9]{64}$'),
  sealed_transaction TEXT NOT NULL CHECK (length(sealed_transaction) BETWEEN 100 AND 8192),
  redirect_uri TEXT NOT NULL CHECK (length(trim(redirect_uri)) BETWEEN 1 AND 2048),
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS helixis_oidc_transactions_expiry_idx
  ON helixis_oidc_authorization_transactions (expires_at);

CREATE TABLE IF NOT EXISTS helixis_web_sessions (
  session_ref UUID PRIMARY KEY,
  session_token_digest TEXT NOT NULL UNIQUE CHECK (session_token_digest ~ '^[a-f0-9]{64}$'),
  issuer TEXT NOT NULL CHECK (length(trim(issuer)) BETWEEN 1 AND 512),
  subject TEXT NOT NULL CHECK (length(trim(subject)) BETWEEN 1 AND 512),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 160),
  email TEXT CHECK (email IS NULL OR length(email) <= 254),
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  authenticated_at TIMESTAMPTZ NOT NULL,
  token_expires_at TIMESTAMPTZ NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL CHECK (expires_at > issued_at),
  last_authenticated_at TIMESTAMPTZ NOT NULL,
  assurance_level TEXT CHECK (assurance_level IS NULL OR length(assurance_level) <= 256),
  mfa_authenticated_at TIMESTAMPTZ,
  mfa_method TEXT CHECK (mfa_method IS NULL OR mfa_method IN ('TOTP','WEBAUTHN','PASSKEY')),
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((mfa_authenticated_at IS NULL) = (mfa_method IS NULL)),
  CHECK (expires_at <= token_expires_at)
);
CREATE INDEX IF NOT EXISTS helixis_web_sessions_identity_idx
  ON helixis_web_sessions (issuer, subject, expires_at DESC);
CREATE INDEX IF NOT EXISTS helixis_web_sessions_expiry_idx
  ON helixis_web_sessions (expires_at)
  WHERE revoked_at IS NULL;

REVOKE ALL ON TABLE helixis_oidc_authorization_transactions,
  helixis_web_sessions FROM PUBLIC;

-- Grant to a dedicated server-side auth runtime role only.
-- OIDC transactions: INSERT + DELETE for one-time consume; no updates.
-- Sessions: SELECT + INSERT; only revocation timestamp is mutable.
-- Do not grant table ownership, TRUNCATE, DELETE on sessions, superuser or BYPASSRLS.
-- Example:
-- GRANT USAGE ON SCHEMA public TO helixis_auth_runtime;
-- GRANT SELECT, INSERT, DELETE ON helixis_oidc_authorization_transactions TO helixis_auth_runtime;
-- GRANT SELECT, INSERT ON helixis_web_sessions TO helixis_auth_runtime;
-- GRANT UPDATE (revoked_at) ON helixis_web_sessions TO helixis_auth_runtime;
