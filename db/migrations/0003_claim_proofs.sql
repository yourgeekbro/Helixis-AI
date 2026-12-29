-- Helixis P14: immutable, tenant-scoped snapshots of deterministic claim proofs.
-- Apply with a privileged migration role; grant runtime SELECT/INSERT separately.
-- A proof records what the checker concluded from a specific evidence snapshot.
-- It does not establish clinical truth or replace source evidence.

CREATE TABLE IF NOT EXISTS helixis_claim_proofs (
  tenant_id TEXT NOT NULL CHECK (length(trim(tenant_id)) > 0),
  subject_ref TEXT NOT NULL CHECK (length(trim(subject_ref)) > 0),
  proof_id TEXT NOT NULL CHECK (length(trim(proof_id)) > 0),
  claim_id TEXT NOT NULL CHECK (length(trim(claim_id)) > 0),
  proof_status TEXT NOT NULL CHECK (proof_status IN ('PROVEN','CONFLICTED','PARTIAL','STALE','UNPROVEN')),
  evaluated_at TIMESTAMPTZ NOT NULL,
  claim_snapshot JSONB NOT NULL CHECK (jsonb_typeof(claim_snapshot) = 'object'),
  proof_snapshot JSONB NOT NULL CHECK (jsonb_typeof(proof_snapshot) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, subject_ref, proof_id),
  UNIQUE (tenant_id, subject_ref, proof_id, claim_id)
);

CREATE INDEX IF NOT EXISTS helixis_claim_proofs_subject_time_idx
  ON helixis_claim_proofs (tenant_id, subject_ref, evaluated_at DESC);

CREATE TABLE IF NOT EXISTS helixis_claim_proof_assertions (
  tenant_id TEXT NOT NULL,
  subject_ref TEXT NOT NULL,
  proof_id TEXT NOT NULL,
  claim_id TEXT NOT NULL,
  assertion_id TEXT NOT NULL,
  PRIMARY KEY (tenant_id, subject_ref, proof_id, assertion_id),
  FOREIGN KEY (tenant_id, subject_ref, proof_id, claim_id)
    REFERENCES helixis_claim_proofs (tenant_id, subject_ref, proof_id, claim_id),
  FOREIGN KEY (tenant_id, subject_ref, assertion_id)
    REFERENCES helixis_medication_assertions (tenant_id, subject_ref, assertion_id)
);

CREATE INDEX IF NOT EXISTS helixis_claim_proof_assertions_evidence_idx
  ON helixis_claim_proof_assertions (tenant_id, subject_ref, assertion_id);

CREATE OR REPLACE FUNCTION helixis_reject_claim_proof_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Clinical claim proof records are append-only';
END;
$$;

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['helixis_claim_proofs','helixis_claim_proof_assertions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', table_name || '_tenant_policy', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = current_setting(''helixis.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''helixis.tenant_id'', true))',
      table_name || '_tenant_policy', table_name
    );
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', table_name || '_immutable', table_name);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION helixis_reject_claim_proof_mutation()',
      table_name || '_immutable', table_name
    );
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC', table_name);
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION helixis_reject_claim_proof_mutation() FROM PUBLIC;

-- Provision a non-owner, non-superuser, NOLOGIN/BYPASSRLS runtime role as appropriate.
-- Grant SELECT, INSERT only. Never grant UPDATE, DELETE, TRUNCATE, ownership or BYPASSRLS.
-- Set helixis.tenant_id transaction-locally from verified server authorization context.
