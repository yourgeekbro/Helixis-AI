-- One immutable synthetic evidence assessment per reviewer and publication.
-- No free-text clinical content, prescribing decision, or proof mutation.
CREATE TABLE public.helixis_synthetic_review_events (
  tenant_id text NOT NULL,
  subject_ref text NOT NULL,
  proof_id text NOT NULL CHECK(proof_id='synthetic-medication-proof-v1'),
  facility_id text NOT NULL,
  membership_id text NOT NULL,
  actor_issuer text NOT NULL CHECK(length(trim(actor_issuer)) BETWEEN 1 AND 512),
  actor_subject text NOT NULL CHECK(length(trim(actor_subject)) BETWEEN 1 AND 512),
  actor_display_name text NOT NULL CHECK(length(trim(actor_display_name)) BETWEEN 1 AND 160),
  request_id uuid NOT NULL,
  outcome text NOT NULL CHECK(outcome IN ('ACKNOWLEDGED','DEFERRED')),
  rationale_code text NOT NULL CHECK(rationale_code IN ('CONFLICTING_SOURCES','INCOMPLETE_COVERAGE')),
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY(tenant_id,subject_ref,actor_issuer,actor_subject),
  UNIQUE(tenant_id,subject_ref,request_id),
  FOREIGN KEY(tenant_id,subject_ref)
    REFERENCES public.helixis_synthetic_evidence_publications(tenant_id,subject_ref),
  FOREIGN KEY(tenant_id,subject_ref,facility_id)
    REFERENCES public.helixis_synthetic_clinical_subjects(tenant_id,subject_ref,facility_id),
  FOREIGN KEY(tenant_id,subject_ref,proof_id)
    REFERENCES public.helixis_claim_proofs(tenant_id,subject_ref,proof_id)
);
CREATE INDEX helixis_synthetic_review_history_idx
  ON public.helixis_synthetic_review_events(tenant_id,subject_ref,recorded_at DESC,request_id);
ALTER TABLE public.helixis_synthetic_review_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.helixis_synthetic_review_events FORCE ROW LEVEL SECURITY;
CREATE POLICY helixis_synthetic_review_tenant ON public.helixis_synthetic_review_events
  USING(tenant_id=current_setting('helixis.tenant_id',true))
  WITH CHECK(tenant_id=current_setting('helixis.tenant_id',true));
CREATE TRIGGER helixis_synthetic_review_immutable BEFORE UPDATE OR DELETE
  ON public.helixis_synthetic_review_events FOR EACH ROW
  EXECUTE FUNCTION public.helixis_reject_review_decision_mutation();
REVOKE ALL ON public.helixis_synthetic_review_events FROM PUBLIC;
-- Explicitly approved isolated synthetic staging only: SELECT, INSERT to the
-- non-owner trusted server role; no UPDATE, DELETE, TRUNCATE or raw clinical grants.
