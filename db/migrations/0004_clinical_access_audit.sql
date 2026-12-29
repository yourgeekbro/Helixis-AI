-- Helixis P20: tenant-scoped, metadata-only clinical access audit.
-- Apply with a privileged migration role. Runtime role must be non-owner,
-- non-superuser, NOINHERIT, and NOBYPASSRLS.

CREATE TABLE IF NOT EXISTS helixis_clinical_access_audit (
  tenant_id TEXT NOT NULL CHECK (length(trim(tenant_id)) BETWEEN 1 AND 128),
  request_id TEXT NOT NULL CHECK (length(trim(request_id)) BETWEEN 1 AND 128),
  actor_issuer TEXT NOT NULL CHECK (length(trim(actor_issuer)) BETWEEN 1 AND 512),
  actor_subject TEXT NOT NULL CHECK (length(trim(actor_subject)) BETWEEN 1 AND 256),
  action TEXT NOT NULL CHECK (action IN ('READ_ONE', 'READ_LIST')),
  outcome TEXT NOT NULL CHECK (outcome IN ('SUCCESS', 'DENIED', 'FAILURE')),
  reason TEXT NULL CHECK (reason IS NULL OR reason IN (
    'INVALID_REQUEST', 'IDENTITY_INVALID', 'MEMBERSHIP_DENIED',
    'CAPABILITY_DENIED', 'SUBJECT_ACCESS_DENIED', 'CURSOR_INVALID', 'INTERNAL_ERROR'
  )),
  occurred_at TIMESTAMPTZ NOT NULL,
  event_fingerprint TEXT NOT NULL CHECK (length(event_fingerprint) = 64),
  event_data JSONB NOT NULL CHECK (jsonb_typeof(event_data) = 'object'),
  CONSTRAINT helixis_clinical_access_audit_pk PRIMARY KEY (tenant_id, request_id),
  CONSTRAINT helixis_clinical_access_audit_outcome_reason_ck CHECK (
    (outcome = 'SUCCESS' AND reason IS NULL) OR
    (outcome IN ('DENIED', 'FAILURE') AND reason IS NOT NULL)
  ),
  CONSTRAINT helixis_clinical_access_audit_event_data_ck CHECK (
    event_data->>'eventType' = 'CLINICAL_CLAIM_PROOF_READ' AND
    event_data->>'requestId' = request_id AND
    event_data->>'tenantId' = tenant_id AND
    event_data->>'action' = action AND
    event_data->>'outcome' = outcome AND
    event_data->'actor'->>'issuer' = actor_issuer AND
    event_data->'actor'->>'subject' = actor_subject AND
    event_data - ARRAY['schemaVersion','eventType','occurredAt','requestId','actor','tenantId','action','outcome','reason'] = '{}'::jsonb AND
    event_data->'actor' - ARRAY['issuer','subject'] = '{}'::jsonb
  )
);

CREATE INDEX IF NOT EXISTS helixis_clinical_access_audit_tenant_time_idx
  ON helixis_clinical_access_audit (tenant_id, occurred_at DESC, request_id DESC);

ALTER TABLE helixis_clinical_access_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE helixis_clinical_access_audit FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS helixis_clinical_access_audit_tenant_policy ON helixis_clinical_access_audit;
CREATE POLICY helixis_clinical_access_audit_tenant_policy
  ON helixis_clinical_access_audit
  USING (tenant_id = current_setting('helixis.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true));

CREATE OR REPLACE FUNCTION helixis_reject_clinical_access_audit_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Clinical access audit records are append-only';
END;
$$;

DROP TRIGGER IF EXISTS helixis_clinical_access_audit_immutable ON helixis_clinical_access_audit;
CREATE TRIGGER helixis_clinical_access_audit_immutable
  BEFORE UPDATE OR DELETE ON helixis_clinical_access_audit
  FOR EACH ROW EXECUTE FUNCTION helixis_reject_clinical_access_audit_mutation();

REVOKE ALL ON TABLE helixis_clinical_access_audit FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_reject_clinical_access_audit_mutation() FROM PUBLIC;

-- Grant the runtime role only SELECT, INSERT. Never grant UPDATE, DELETE,
-- TRUNCATE, TRIGGER, REFERENCES, or ownership. Audit access is separately
-- permissioned and monitored by the institution.
