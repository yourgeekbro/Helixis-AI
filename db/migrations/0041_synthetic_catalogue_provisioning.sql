-- V2 fabricated catalogue only. No seeding, live data, or runtime grants.
ALTER TABLE public.helixis_synthetic_clinical_subjects
 DROP CONSTRAINT helixis_synthetic_clinical_subjects_case_code_check,
 ADD CONSTRAINT helixis_synthetic_case_code_check CHECK (
   case_code='MEDICATION_RECONCILIATION_V1' OR
   case_code ~ '^MEDICATION_CATALOGUE_V2:CAT-(0[1-9]|[12][0-9]|30)$'
 ),
 ADD CONSTRAINT helixis_synthetic_case_code_unique UNIQUE (tenant_id,subject_ref,case_code);

-- Preserve the original publication's V1 identity even after broadening the
-- subject catalogue. A published subject cannot be reclassified.
ALTER TABLE public.helixis_synthetic_evidence_publications
 ADD COLUMN case_code text NOT NULL DEFAULT 'MEDICATION_RECONCILIATION_V1'
   CHECK (case_code='MEDICATION_RECONCILIATION_V1'),
 ADD CONSTRAINT helixis_synthetic_v1_case_binding
   FOREIGN KEY (tenant_id,subject_ref,case_code)
   REFERENCES public.helixis_synthetic_clinical_subjects(tenant_id,subject_ref,case_code);

CREATE TABLE public.helixis_synthetic_catalogue_publications (
 tenant_id text NOT NULL,
 subject_ref text NOT NULL,
 case_code text NOT NULL CHECK (case_code ~ '^MEDICATION_CATALOGUE_V2:CAT-(0[1-9]|[12][0-9]|30)$'),
 snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot)='object'
   AND (snapshot->>'caseCode'=case_code) IS TRUE
   AND (snapshot->>'catalogueVersion'='MEDICATION_CATALOGUE_V2') IS TRUE),
 operator_ref text NOT NULL CHECK (operator_ref ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
 published_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY (tenant_id,subject_ref),
 FOREIGN KEY (tenant_id,subject_ref,case_code)
   REFERENCES public.helixis_synthetic_clinical_subjects(tenant_id,subject_ref,case_code)
);
CREATE TABLE public.helixis_synthetic_catalogue_proof_links (
 tenant_id text NOT NULL,
 subject_ref text NOT NULL,
 proof_id text NOT NULL,
 claim_id text NOT NULL,
 PRIMARY KEY (tenant_id,subject_ref,proof_id),
 UNIQUE (tenant_id,subject_ref,claim_id),
 FOREIGN KEY (tenant_id,subject_ref)
   REFERENCES public.helixis_synthetic_catalogue_publications(tenant_id,subject_ref),
 FOREIGN KEY (tenant_id,subject_ref,proof_id,claim_id)
   REFERENCES public.helixis_claim_proofs(tenant_id,subject_ref,proof_id,claim_id)
);
-- Durable operator grant actions survive removal of a membership/facility
-- assignment. They intentionally do not FK to the mutable grant row.
CREATE TABLE public.helixis_synthetic_catalogue_grant_events (
 tenant_id text NOT NULL,
 subject_ref text NOT NULL,
 case_code text NOT NULL,
 facility_id text NOT NULL,
 membership_id text NOT NULL,
 event_id uuid NOT NULL,
 event_type text NOT NULL CHECK (event_type IN ('ASSIGNED','REVOKED')),
 operator_ref text NOT NULL CHECK (operator_ref ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
 valid_from timestamptz NOT NULL,
 expires_at timestamptz NOT NULL CHECK (expires_at > valid_from AND expires_at <= valid_from + interval '30 days'),
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY (tenant_id,event_id),
 FOREIGN KEY (tenant_id,subject_ref,case_code)
   REFERENCES public.helixis_synthetic_clinical_subjects(tenant_id,subject_ref,case_code),
 FOREIGN KEY (tenant_id,subject_ref,facility_id)
   REFERENCES public.helixis_synthetic_clinical_subjects(tenant_id,subject_ref,facility_id)
);

DO $$
DECLARE rel text;
BEGIN
 FOREACH rel IN ARRAY ARRAY['helixis_synthetic_catalogue_publications','helixis_synthetic_catalogue_proof_links','helixis_synthetic_catalogue_grant_events']
 LOOP
   EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',rel);
   EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',rel);
   EXECUTE format('CREATE POLICY helixis_synthetic_catalogue_tenant ON public.%I USING (tenant_id=current_setting(''helixis.tenant_id'',true)) WITH CHECK (tenant_id=current_setting(''helixis.tenant_id'',true))',rel);
   EXECUTE format('CREATE TRIGGER helixis_synthetic_catalogue_immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_claim_proof_mutation()',rel);
   EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',rel);
 END LOOP;
END $$;
-- The approved staging web role needs SELECT only on catalogue publications.
-- It must not receive raw evidence, proof links, operator event, or write grants.
