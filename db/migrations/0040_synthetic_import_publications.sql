-- Operator-only linkage from a committed local synthetic source import to the
-- exact immutable clinical publication. No payload bytes or patient details.
CREATE TABLE public.helixis_synthetic_import_publications (
  tenant_id text NOT NULL,
  subject_ref text NOT NULL,
  receipt_id text NOT NULL CHECK(receipt_id ~ '^synthetic-receipt-[0-9a-f]{64}$'),
  import_id text NOT NULL CHECK(import_id='synthetic-import-'||substring(receipt_id from 19)),
  event_id text NOT NULL CHECK(event_id='synthetic-event-'||substring(receipt_id from 19)||'-3'),
  payload_digest text NOT NULL CHECK(payload_digest='sha256:5803cb6e2cf2f515fa6cb7ba212dd94f0951515ecbca3bef7a571efb847275fe'),
  PRIMARY KEY(tenant_id,subject_ref),
  UNIQUE(tenant_id,receipt_id),
  UNIQUE(tenant_id,import_id),
  FOREIGN KEY(tenant_id,subject_ref)
    REFERENCES public.helixis_synthetic_evidence_publications(tenant_id,subject_ref),
  FOREIGN KEY(tenant_id,receipt_id) REFERENCES public.helixis_source_receipts(tenant_id,receipt_id),
  FOREIGN KEY(tenant_id,import_id,event_id) REFERENCES public.helixis_import_events(tenant_id,import_id,event_id)
);
ALTER TABLE public.helixis_synthetic_import_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.helixis_synthetic_import_publications FORCE ROW LEVEL SECURITY;
CREATE POLICY helixis_synthetic_import_tenant ON public.helixis_synthetic_import_publications
  USING(tenant_id=current_setting('helixis.tenant_id',true))
  WITH CHECK(tenant_id=current_setting('helixis.tenant_id',true));
CREATE TRIGGER helixis_synthetic_import_immutable BEFORE UPDATE OR DELETE
  ON public.helixis_synthetic_import_publications FOR EACH ROW
  EXECUTE FUNCTION public.helixis_reject_source_import_mutation();

CREATE FUNCTION public.helixis_validate_synthetic_import_publication()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.helixis_source_receipts r
    JOIN public.helixis_import_events e ON e.tenant_id=r.tenant_id AND e.import_id=r.import_id AND e.receipt_id=r.receipt_id
    JOIN public.helixis_integration_registrations i ON i.tenant_id=r.tenant_id AND i.registration_id=r.integration_registration_id
    JOIN public.helixis_synthetic_clinical_subjects s ON s.tenant_id=NEW.tenant_id AND s.subject_ref=NEW.subject_ref
    WHERE r.tenant_id=NEW.tenant_id AND r.receipt_id=NEW.receipt_id AND r.import_id=NEW.import_id
      AND e.event_id=NEW.event_id AND e.event_type='IMPORT_COMMITTED' AND e.sequence=3
      AND r.payload_digest=NEW.payload_digest AND i.environment='SANDBOX'
      AND i.organization_ref=NEW.tenant_id AND i.facility_refs=ARRAY[s.facility_id]
      AND r.publisher_ref='helixis-builtin-synthetic' AND r.integration_ref='medication-fixture'
      AND r.connector_version='1.0.0' AND r.artifact_digest='sha256:cc0a7f93af01a121fb9573672fdd5cb306cb4522679bdf543c1445f316658712'
      AND r.payload_media_type='application/vnd.helixis.synthetic-medication+json'
  ) THEN RAISE EXCEPTION 'synthetic import publication scope mismatch' USING ERRCODE='P0001'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER helixis_synthetic_import_validate BEFORE INSERT ON public.helixis_synthetic_import_publications
  FOR EACH ROW EXECUTE FUNCTION public.helixis_validate_synthetic_import_publication();
REVOKE ALL ON FUNCTION public.helixis_validate_synthetic_import_publication() FROM PUBLIC;
REVOKE ALL ON public.helixis_synthetic_import_publications FROM PUBLIC;
-- Approved isolated synthetic staging: operator SELECT/INSERT, web SELECT only.
-- Web runtime needs no receipt/import/registry/authorization privileges.
