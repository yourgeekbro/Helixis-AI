-- Helixis P12: tenant-scoped, append-only clinical evidence metadata.
-- Apply with a privileged migration role. Runtime access is granted separately.
-- No raw source text or document content is stored by this migration.

CREATE TABLE IF NOT EXISTS helixis_evidence_sources (
  tenant_id TEXT NOT NULL CHECK (length(trim(tenant_id)) > 0),
  subject_ref TEXT NOT NULL CHECK (length(trim(subject_ref)) > 0),
  source_id TEXT NOT NULL CHECK (length(trim(source_id)) > 0),
  source_kind TEXT NOT NULL CHECK (source_kind IN ('EHR_MEDICATION_LIST','DISCHARGE_NOTE','PRESCRIPTION','PHARMACY_DISPENSE','MAR','PATIENT_OR_CAREGIVER_REPORT','EXTERNAL_RECORD','OTHER')),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
  organization_label TEXT NULL,
  source_record_ref TEXT NOT NULL CHECK (length(trim(source_record_ref)) > 0),
  captured_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, subject_ref, source_id)
);

CREATE TABLE IF NOT EXISTS helixis_medication_assertions (
  tenant_id TEXT NOT NULL,
  subject_ref TEXT NOT NULL,
  assertion_id TEXT NOT NULL CHECK (length(trim(assertion_id)) > 0),
  source_id TEXT NOT NULL,
  medication_concept_ref TEXT NULL,
  medication_display TEXT NOT NULL CHECK (length(trim(medication_display)) > 0),
  strength_text TEXT NULL,
  form_text TEXT NULL,
  asserted_status TEXT NOT NULL CHECK (asserted_status IN ('ACTIVE','STOPPED','ON_HOLD','UNKNOWN')),
  effective_from TIMESTAMPTZ NOT NULL,
  effective_to TIMESTAMPTZ NULL,
  recorded_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, subject_ref, assertion_id),
  CHECK (effective_to IS NULL OR effective_to > effective_from),
  FOREIGN KEY (tenant_id, subject_ref, source_id)
    REFERENCES helixis_evidence_sources (tenant_id, subject_ref, source_id)
);

CREATE INDEX IF NOT EXISTS helixis_medication_assertions_subject_time_idx
  ON helixis_medication_assertions (tenant_id, subject_ref, recorded_at DESC);
CREATE INDEX IF NOT EXISTS helixis_medication_assertions_concept_time_idx
  ON helixis_medication_assertions (tenant_id, subject_ref, medication_concept_ref, effective_from DESC);

CREATE TABLE IF NOT EXISTS helixis_evidence_coverage (
  tenant_id TEXT NOT NULL,
  subject_ref TEXT NOT NULL,
  coverage_id TEXT NOT NULL CHECK (length(trim(coverage_id)) > 0),
  source_id TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('MEDICATION_HISTORY','PRESCRIPTIONS','DISPENSES','ADMINISTRATIONS')),
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  completeness TEXT NOT NULL CHECK (completeness IN ('COMPLETE','PARTIAL','UNAVAILABLE','NOT_QUERIED')),
  queried_at TIMESTAMPTZ NOT NULL,
  limitations JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(limitations) = 'array'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, subject_ref, coverage_id),
  CHECK (period_end > period_start),
  CHECK (completeness = 'COMPLETE' OR jsonb_array_length(limitations) > 0),
  FOREIGN KEY (tenant_id, subject_ref, source_id)
    REFERENCES helixis_evidence_sources (tenant_id, subject_ref, source_id)
);

CREATE INDEX IF NOT EXISTS helixis_evidence_coverage_subject_period_idx
  ON helixis_evidence_coverage (tenant_id, subject_ref, period_start, period_end);

CREATE OR REPLACE FUNCTION helixis_reject_clinical_evidence_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Clinical evidence records are append-only';
END;
$$;

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['helixis_evidence_sources','helixis_medication_assertions','helixis_evidence_coverage'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', table_name || '_tenant_policy', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = current_setting(''helixis.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''helixis.tenant_id'', true))',
      table_name || '_tenant_policy', table_name
    );
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', table_name || '_immutable', table_name);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION helixis_reject_clinical_evidence_mutation()',
      table_name || '_immutable', table_name
    );
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC', table_name);
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION helixis_reject_clinical_evidence_mutation() FROM PUBLIC;

-- Provision a non-owner runtime role separately. Grant SELECT, INSERT only.
-- Never grant UPDATE, DELETE, TRUNCATE, ownership, or BYPASSRLS.
-- Set helixis.tenant_id transaction-locally from verified server context.
