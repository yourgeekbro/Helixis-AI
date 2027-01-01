-- Immutable synthetic-only publication; no web access to underlying clinical tables.
CREATE TABLE public.helixis_synthetic_evidence_publications (
  tenant_id text NOT NULL,
  subject_ref text NOT NULL,
  proof_id text NOT NULL CHECK (proof_id='synthetic-medication-proof-v1'),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot)='object'),
  published_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,subject_ref),
  FOREIGN KEY (tenant_id,subject_ref)
    REFERENCES public.helixis_synthetic_clinical_subjects(tenant_id,subject_ref),
  FOREIGN KEY (tenant_id,subject_ref,proof_id)
    REFERENCES public.helixis_claim_proofs(tenant_id,subject_ref,proof_id)
);
ALTER TABLE public.helixis_synthetic_evidence_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.helixis_synthetic_evidence_publications FORCE ROW LEVEL SECURITY;
CREATE POLICY helixis_synthetic_publication_tenant ON public.helixis_synthetic_evidence_publications
  USING (tenant_id=current_setting('helixis.tenant_id',true))
  WITH CHECK (tenant_id=current_setting('helixis.tenant_id',true));
CREATE TRIGGER helixis_synthetic_publication_immutable
  BEFORE UPDATE OR DELETE ON public.helixis_synthetic_evidence_publications
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_claim_proof_mutation();
REVOKE ALL ON public.helixis_synthetic_evidence_publications FROM PUBLIC;
-- Approved isolated synthetic staging only: grant SELECT to the non-owner web role.
-- No web grants on raw evidence/proof tables are needed.
