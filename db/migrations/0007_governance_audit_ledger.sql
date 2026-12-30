-- P34: hash-chained, append-only governance audit ledger.
-- Depends on P32 immutable register versions.

CREATE TABLE IF NOT EXISTS helixis_governance_audit_ledger (
  tenant_id TEXT NOT NULL,
  register_id TEXT NOT NULL,
  register_version INTEGER NOT NULL,
  sequence BIGINT NOT NULL CHECK (sequence > 0),
  audit_id TEXT NOT NULL CHECK (length(trim(audit_id)) BETWEEN 1 AND 128),
  event_type TEXT NOT NULL CHECK (event_type IN ('REGISTER_VERSION_APPENDED','APPROVAL_EVENT_APPENDED','APPROVAL_REVOKED','APPROVAL_SUPERSEDED','REVIEW_SUBMITTED','DECISION_COMPUTED')),
  event_payload JSONB NOT NULL CHECK (jsonb_typeof(event_payload)='object'),
  previous_hash CHAR(64) NOT NULL CHECK (previous_hash ~ '^[0-9a-f]{64}$'),
  event_hash CHAR(64) NOT NULL CHECK (event_hash ~ '^[0-9a-f]{64}$'),
  idempotency_key TEXT NOT NULL,
  request_fingerprint CHAR(64) NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT helixis_governance_audit_ledger_pk PRIMARY KEY (tenant_id,register_id,sequence),
  CONSTRAINT helixis_governance_audit_ledger_event_uq UNIQUE (tenant_id,audit_id),
  CONSTRAINT helixis_governance_audit_ledger_idempotency_uq UNIQUE (tenant_id,register_id,idempotency_key),
  CONSTRAINT helixis_governance_audit_ledger_register_fk
    FOREIGN KEY (tenant_id,register_id,register_version)
    REFERENCES helixis_governance_register_versions (tenant_id,register_id,register_version)
);
CREATE INDEX IF NOT EXISTS helixis_governance_audit_ledger_register_idx
  ON helixis_governance_audit_ledger (tenant_id,register_id,sequence ASC);

ALTER TABLE helixis_governance_audit_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE helixis_governance_audit_ledger FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS helixis_governance_audit_ledger_tenant_policy ON helixis_governance_audit_ledger;
CREATE POLICY helixis_governance_audit_ledger_tenant_policy ON helixis_governance_audit_ledger
  USING (tenant_id=current_setting('helixis.tenant_id',true))
  WITH CHECK (tenant_id=current_setting('helixis.tenant_id',true));

CREATE OR REPLACE FUNCTION helixis_reject_governance_audit_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Governance audit ledger is append-only';
END;
$$;
DROP TRIGGER IF EXISTS helixis_governance_audit_ledger_immutable ON helixis_governance_audit_ledger;
CREATE TRIGGER helixis_governance_audit_ledger_immutable
  BEFORE UPDATE OR DELETE ON helixis_governance_audit_ledger
  FOR EACH ROW EXECUTE FUNCTION helixis_reject_governance_audit_mutation();
REVOKE ALL ON TABLE helixis_governance_audit_ledger FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_reject_governance_audit_mutation() FROM PUBLIC;
-- Runtime role: SELECT/INSERT only, non-owner, non-superuser, NOBYPASSRLS.
