-- P33: signed, append-only approval lifecycle events.
-- Depends on migration 0005_governance_register_versions.sql.

CREATE TABLE IF NOT EXISTS helixis_governance_approval_events (
  tenant_id TEXT NOT NULL,
  register_id TEXT NOT NULL,
  register_version INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('SERVICE_OWNER','SECURITY','PRIVACY','CLINICAL_GOVERNANCE','INFRASTRUCTURE','INSTITUTIONAL_AUTHORITY')),
  event_sequence INTEGER NOT NULL CHECK (event_sequence > 0),
  event_id TEXT NOT NULL CHECK (length(trim(event_id)) BETWEEN 1 AND 128),
  event_type TEXT NOT NULL CHECK (event_type IN ('REQUESTED','APPROVED','REVOKED','SUPERSEDED')),
  event_payload JSONB NOT NULL CHECK (jsonb_typeof(event_payload) = 'object'),
  signature_envelope JSONB NOT NULL CHECK (jsonb_typeof(signature_envelope) = 'object'),
  verified_key_id TEXT NOT NULL,
  verified_signer_ref TEXT NOT NULL,
  signature_verified_at TIMESTAMPTZ NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_fingerprint CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT helixis_governance_approval_events_pk
    PRIMARY KEY (tenant_id, register_id, register_version, role, event_sequence),
  CONSTRAINT helixis_governance_approval_events_id_uq UNIQUE (tenant_id, event_id),
  CONSTRAINT helixis_governance_approval_events_idempotency_uq
    UNIQUE (tenant_id, register_id, register_version, role, idempotency_key),
  CONSTRAINT helixis_governance_approval_events_register_fk
    FOREIGN KEY (tenant_id, register_id, register_version)
    REFERENCES helixis_governance_register_versions (tenant_id, register_id, register_version)
);

CREATE INDEX IF NOT EXISTS helixis_governance_approval_events_history_idx
  ON helixis_governance_approval_events (tenant_id, register_id, register_version, role, event_sequence);

ALTER TABLE helixis_governance_approval_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE helixis_governance_approval_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS helixis_governance_approval_events_tenant_policy
  ON helixis_governance_approval_events;
CREATE POLICY helixis_governance_approval_events_tenant_policy
  ON helixis_governance_approval_events
  USING (tenant_id = current_setting('helixis.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true));

CREATE OR REPLACE FUNCTION helixis_reject_governance_approval_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Governance approval events are append-only';
END;
$$;
DROP TRIGGER IF EXISTS helixis_governance_approval_events_immutable
  ON helixis_governance_approval_events;
CREATE TRIGGER helixis_governance_approval_events_immutable
  BEFORE UPDATE OR DELETE ON helixis_governance_approval_events
  FOR EACH ROW EXECUTE FUNCTION helixis_reject_governance_approval_event_mutation();

REVOKE ALL ON TABLE helixis_governance_approval_events FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_reject_governance_approval_event_mutation() FROM PUBLIC;
-- Runtime role: GRANT SELECT, INSERT only; never UPDATE, DELETE, TRUNCATE, or ownership.
