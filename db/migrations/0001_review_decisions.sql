-- Helixis P7: append-only clinician review decisions.
-- Apply with a privileged migration role. The runtime application role must
-- not own this table and must not have BYPASSRLS.

CREATE TABLE IF NOT EXISTS helixis_review_decisions (
  tenant_id TEXT NOT NULL CHECK (length(trim(tenant_id)) > 0),
  decision_id TEXT NOT NULL CHECK (length(trim(decision_id)) > 0),
  medication_group_key TEXT NOT NULL CHECK (length(trim(medication_group_key)) > 0),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) > 0),
  request_fingerprint TEXT NOT NULL,
  supersedes_decision_id TEXT NULL,
  decision_data JSONB NOT NULL CHECK (jsonb_typeof(decision_data) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT helixis_review_decisions_pk PRIMARY KEY (tenant_id, decision_id),
  CONSTRAINT helixis_review_decisions_idempotency_uq UNIQUE (tenant_id, idempotency_key),
  CONSTRAINT helixis_review_decisions_group_identity_uq
    UNIQUE (tenant_id, decision_id, medication_group_key),
  CONSTRAINT helixis_review_decisions_supersedes_fk
    FOREIGN KEY (tenant_id, supersedes_decision_id, medication_group_key)
    REFERENCES helixis_review_decisions (tenant_id, decision_id, medication_group_key)
);

CREATE INDEX IF NOT EXISTS helixis_review_decisions_group_created_idx
  ON helixis_review_decisions (tenant_id, medication_group_key, created_at DESC);

ALTER TABLE helixis_review_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE helixis_review_decisions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS helixis_review_decisions_tenant_policy ON helixis_review_decisions;
CREATE POLICY helixis_review_decisions_tenant_policy
  ON helixis_review_decisions
  USING (tenant_id = current_setting('helixis.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true));

CREATE OR REPLACE FUNCTION helixis_reject_review_decision_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Clinician review decisions are append-only';
END;
$$;

DROP TRIGGER IF EXISTS helixis_review_decisions_immutable ON helixis_review_decisions;
CREATE TRIGGER helixis_review_decisions_immutable
  BEFORE UPDATE OR DELETE ON helixis_review_decisions
  FOR EACH ROW EXECUTE FUNCTION helixis_reject_review_decision_mutation();

REVOKE ALL ON TABLE helixis_review_decisions FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_reject_review_decision_mutation() FROM PUBLIC;

-- After creating the non-owner runtime role, grant only:
-- GRANT SELECT, INSERT ON helixis_review_decisions TO helixis_app;
-- Do not grant UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, or ownership.
-- The role must not have BYPASSRLS. Set helixis.tenant_id transaction-locally
-- from verified server context on every transaction that touches this table.
