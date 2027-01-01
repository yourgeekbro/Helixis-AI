-- V2 per-claim, append-only synthetic reviewer assessments. No chart writes.
CREATE TABLE public.helixis_synthetic_catalogue_review_events (
 tenant_id text NOT NULL,
 subject_ref text NOT NULL,
 proof_id text NOT NULL,
 facility_id text NOT NULL,
 membership_id text NOT NULL,
 actor_issuer text NOT NULL CHECK(length(trim(actor_issuer)) BETWEEN 1 AND 512),
 actor_subject text NOT NULL CHECK(length(trim(actor_subject)) BETWEEN 1 AND 512),
 actor_display_name text NOT NULL CHECK(length(trim(actor_display_name)) BETWEEN 1 AND 160),
 request_id uuid NOT NULL,
 review_sequence integer NOT NULL CHECK(review_sequence>0),
 supersedes_request_id uuid,
 outcome text NOT NULL CHECK(outcome IN ('ACKNOWLEDGED','DEFERRED','CORRECTION_PROPOSED','ESCALATED')),
 rationale_code text NOT NULL CHECK(rationale_code IN ('REVIEW_COMPLETED','CONFLICTING_SOURCES','INCOMPLETE_COVERAGE','STALE_EVIDENCE','PROVENANCE_CONCERN','SOURCE_ASSERTION_DISPUTED')),
 correction_assertion_id text,
 proposed_status text CHECK(proposed_status IN ('ACTIVE','STOPPED','ON_HOLD','UNKNOWN')),
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(tenant_id,subject_ref,request_id),
 UNIQUE(tenant_id,subject_ref,proof_id,actor_issuer,actor_subject,request_id),
 UNIQUE(tenant_id,subject_ref,proof_id,actor_issuer,actor_subject,review_sequence),
 UNIQUE(tenant_id,subject_ref,proof_id,actor_issuer,actor_subject,supersedes_request_id),
 CHECK((review_sequence=1)=(supersedes_request_id IS NULL)),
 CHECK(supersedes_request_id IS DISTINCT FROM request_id),
 CHECK((outcome='CORRECTION_PROPOSED')=(correction_assertion_id IS NOT NULL)),
 CHECK((outcome='CORRECTION_PROPOSED')=(proposed_status IS NOT NULL)),
 CHECK((outcome='CORRECTION_PROPOSED')=(rationale_code='SOURCE_ASSERTION_DISPUTED')),
 CHECK(outcome='ACKNOWLEDGED' OR rationale_code<>'REVIEW_COMPLETED'),
 FOREIGN KEY(tenant_id,subject_ref,proof_id)
   REFERENCES public.helixis_synthetic_catalogue_proof_links(tenant_id,subject_ref,proof_id),
 FOREIGN KEY(tenant_id,subject_ref,facility_id)
   REFERENCES public.helixis_synthetic_clinical_subjects(tenant_id,subject_ref,facility_id),
 FOREIGN KEY(tenant_id,subject_ref,proof_id,actor_issuer,actor_subject,supersedes_request_id)
   REFERENCES public.helixis_synthetic_catalogue_review_events(tenant_id,subject_ref,proof_id,actor_issuer,actor_subject,request_id),
 FOREIGN KEY(tenant_id,subject_ref,proof_id,correction_assertion_id)
   REFERENCES public.helixis_claim_proof_assertions(tenant_id,subject_ref,proof_id,assertion_id)
);
CREATE INDEX helixis_catalogue_review_history_idx
 ON public.helixis_synthetic_catalogue_review_events(tenant_id,subject_ref,recorded_at DESC,request_id);
ALTER TABLE public.helixis_synthetic_catalogue_review_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.helixis_synthetic_catalogue_review_events FORCE ROW LEVEL SECURITY;
CREATE POLICY helixis_synthetic_catalogue_review_tenant ON public.helixis_synthetic_catalogue_review_events
 USING(tenant_id=current_setting('helixis.tenant_id',true))
 WITH CHECK(tenant_id=current_setting('helixis.tenant_id',true));
CREATE TRIGGER helixis_synthetic_catalogue_review_immutable BEFORE UPDATE OR DELETE
 ON public.helixis_synthetic_catalogue_review_events FOR EACH ROW
 EXECUTE FUNCTION public.helixis_reject_review_decision_mutation();
REVOKE ALL ON public.helixis_synthetic_catalogue_review_events FROM PUBLIC;
-- Explicit approved staging role SELECT/INSERT only; no raw proof or evidence access.
