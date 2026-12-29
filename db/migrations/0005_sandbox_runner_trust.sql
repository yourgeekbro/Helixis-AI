-- P45: platform-scoped trusted sandbox runner public keys, append-only lifecycle events and replay nonces.
-- This is a platform control-plane trust store, not tenant clinical data.
-- Apply with a privileged migration role. Runtime trust service must not own these tables,
-- must not be superuser/BYPASSRLS, and receives only SELECT/INSERT.

CREATE TABLE IF NOT EXISTS helixis_sandbox_runner_keys (
  issuer TEXT NOT NULL CHECK (length(trim(issuer)) BETWEEN 1 AND 200),
  key_id TEXT NOT NULL CHECK (length(trim(key_id)) BETWEEN 1 AND 128),
  public_key_pem TEXT NOT NULL CHECK (length(public_key_pem) BETWEEN 80 AND 4096),
  runner_ids TEXT[] NOT NULL CHECK (cardinality(runner_ids) > 0),
  audiences TEXT[] NOT NULL CHECK (cardinality(audiences) > 0),
  valid_from TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ NOT NULL CHECK (valid_until > valid_from),
  key_fingerprint TEXT NOT NULL CHECK (key_fingerprint ~ '^sha256:[a-f0-9]{64}$'),
  registered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (issuer, key_id)
);

CREATE TABLE IF NOT EXISTS helixis_sandbox_runner_key_events (
  event_id TEXT PRIMARY KEY CHECK (length(trim(event_id)) > 0),
  issuer TEXT NOT NULL,
  key_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('REGISTERED', 'REVOKED')),
  actor_ref TEXT NOT NULL CHECK (length(trim(actor_ref)) BETWEEN 1 AND 256),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 1000),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 200),
  request_fingerprint TEXT NOT NULL CHECK (request_fingerprint ~ '^sha256:[a-f0-9]{64}$'),
  occurred_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT helixis_sandbox_runner_key_events_key_fk
    FOREIGN KEY (issuer, key_id) REFERENCES helixis_sandbox_runner_keys (issuer, key_id),
  CONSTRAINT helixis_sandbox_runner_key_events_idempotency_uq
    UNIQUE (issuer, key_id, idempotency_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS helixis_sandbox_runner_key_events_single_revocation_uq
  ON helixis_sandbox_runner_key_events (issuer, key_id)
  WHERE event_type = 'REVOKED';

CREATE INDEX IF NOT EXISTS helixis_sandbox_runner_key_events_history_idx
  ON helixis_sandbox_runner_key_events (issuer, key_id, occurred_at DESC, event_id DESC);

CREATE TABLE IF NOT EXISTS helixis_sandbox_runner_attestation_nonces (
  issuer TEXT NOT NULL,
  key_id TEXT NOT NULL,
  nonce TEXT NOT NULL CHECK (length(nonce) BETWEEN 22 AND 128),
  execution_id TEXT NOT NULL CHECK (length(trim(execution_id)) BETWEEN 1 AND 256),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (issuer, key_id, nonce),
  CONSTRAINT helixis_sandbox_runner_attestation_nonce_key_fk
    FOREIGN KEY (issuer, key_id) REFERENCES helixis_sandbox_runner_keys (issuer, key_id)
);

CREATE INDEX IF NOT EXISTS helixis_sandbox_runner_attestation_nonces_expiry_idx
  ON helixis_sandbox_runner_attestation_nonces (expires_at);

CREATE OR REPLACE FUNCTION helixis_reject_sandbox_trust_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Sandbox trust records are append-only';
END;
$$;

DROP TRIGGER IF EXISTS helixis_sandbox_runner_keys_immutable ON helixis_sandbox_runner_keys;
CREATE TRIGGER helixis_sandbox_runner_keys_immutable
  BEFORE UPDATE OR DELETE ON helixis_sandbox_runner_keys
  FOR EACH ROW EXECUTE FUNCTION helixis_reject_sandbox_trust_mutation();

DROP TRIGGER IF EXISTS helixis_sandbox_runner_key_events_immutable ON helixis_sandbox_runner_key_events;
CREATE TRIGGER helixis_sandbox_runner_key_events_immutable
  BEFORE UPDATE OR DELETE ON helixis_sandbox_runner_key_events
  FOR EACH ROW EXECUTE FUNCTION helixis_reject_sandbox_trust_mutation();

DROP TRIGGER IF EXISTS helixis_sandbox_runner_nonces_immutable ON helixis_sandbox_runner_attestation_nonces;
CREATE TRIGGER helixis_sandbox_runner_nonces_immutable
  BEFORE UPDATE OR DELETE ON helixis_sandbox_runner_attestation_nonces
  FOR EACH ROW EXECUTE FUNCTION helixis_reject_sandbox_trust_mutation();

REVOKE ALL ON TABLE helixis_sandbox_runner_keys,
  helixis_sandbox_runner_key_events,
  helixis_sandbox_runner_attestation_nonces FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_reject_sandbox_trust_mutation() FROM PUBLIC;

-- Grant only SELECT, INSERT on the three tables to the dedicated platform trust-service role.
-- Do not grant UPDATE, DELETE, TRUNCATE, ownership, superuser or BYPASSRLS.
-- Expired nonce cleanup is an offline privileged retention operation, never a runtime permission.
