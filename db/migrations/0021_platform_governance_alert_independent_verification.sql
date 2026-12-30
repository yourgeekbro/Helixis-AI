-- P70: independent, append-only verification of operator-reported remediation.
-- Verification records are assessments, not automatic alert closure or clinical safety determinations.

CREATE TABLE public.helixis_platform_governance_alert_verifications (
  verification_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  followup_id UUID NOT NULL REFERENCES public.helixis_platform_governance_alert_followups(followup_id),
  verification_result TEXT NOT NULL CHECK (verification_result IN ('VERIFIED','NOT_VERIFIED','INCONCLUSIVE')),
  verifier_issuer TEXT NOT NULL CHECK (length(trim(verifier_issuer)) BETWEEN 1 AND 512),
  verifier_subject TEXT NOT NULL CHECK (length(trim(verifier_subject)) BETWEEN 1 AND 512),
  rationale TEXT NOT NULL CHECK (length(trim(rationale)) BETWEEN 1 AND 2000),
  evidence_reference TEXT CHECK (evidence_reference IS NULL OR length(trim(evidence_reference)) BETWEEN 1 AND 1024),
  evidence_sha256 TEXT CHECK (evidence_sha256 IS NULL OR evidence_sha256 ~ '^[a-fA-F0-9]{64}$'),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK ((evidence_reference IS NULL) = (evidence_sha256 IS NULL))
);
CREATE INDEX helixis_platform_governance_alert_verifications_followup_idx
  ON public.helixis_platform_governance_alert_verifications(followup_id,occurred_at,verification_id);
COMMENT ON TABLE public.helixis_platform_governance_alert_verifications IS
  'Append-only independent operator assessment of reported remediation. Does not close alerts or establish clinical safety.';

CREATE OR REPLACE FUNCTION public.helixis_reject_platform_governance_alert_verification_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Governance alert verification history is immutable';
END;
$$;
CREATE TRIGGER helixis_platform_governance_alert_verifications_immutable
  BEFORE UPDATE OR DELETE ON public.helixis_platform_governance_alert_verifications
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_platform_governance_alert_verification_mutation();

CREATE OR REPLACE FUNCTION public.helixis_record_platform_governance_alert_verification(
  p_followup_id UUID,p_verification_result TEXT,p_verifier_issuer TEXT,p_verifier_subject TEXT,
  p_rationale TEXT,p_evidence_reference TEXT DEFAULT NULL,p_evidence_sha256 TEXT DEFAULT NULL
)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  v_followup public.helixis_platform_governance_alert_followups%ROWTYPE;
  v_verification_id UUID;
BEGIN
  IF p_verification_result NOT IN ('VERIFIED','NOT_VERIFIED','INCONCLUSIVE')
     OR p_verifier_issuer IS NULL OR length(trim(p_verifier_issuer)) NOT BETWEEN 1 AND 512
     OR p_verifier_subject IS NULL OR length(trim(p_verifier_subject)) NOT BETWEEN 1 AND 512
     OR p_rationale IS NULL OR length(trim(p_rationale)) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Valid verification result, verifier identity and rationale are required';
  END IF;
  IF (p_evidence_reference IS NULL) <> (p_evidence_sha256 IS NULL)
     OR (p_evidence_reference IS NOT NULL AND
       (length(trim(p_evidence_reference)) NOT BETWEEN 1 AND 1024
        OR p_evidence_sha256 !~ '^[a-fA-F0-9]{64}$')) THEN
    RAISE EXCEPTION 'Evidence reference and SHA-256 digest must be supplied together and valid';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.helixis_platform_operators
    WHERE issuer=p_verifier_issuer AND subject=p_verifier_subject AND status='ACTIVE') THEN
    RAISE EXCEPTION 'An active platform operator is required to verify reported remediation';
  END IF;
  SELECT * INTO v_followup FROM public.helixis_platform_governance_alert_followups
    WHERE followup_id=p_followup_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Governance alert follow-up not found'; END IF;
  IF v_followup.followup_type <> 'REMEDIATION_REPORTED' THEN
    RAISE EXCEPTION 'Only reported remediation can receive independent verification';
  END IF;
  IF v_followup.actor_issuer=p_verifier_issuer AND v_followup.actor_subject=p_verifier_subject THEN
    RAISE EXCEPTION 'The remediation reporter cannot verify their own report';
  END IF;
  INSERT INTO public.helixis_platform_governance_alert_verifications
    (followup_id,verification_result,verifier_issuer,verifier_subject,rationale,evidence_reference,evidence_sha256)
  VALUES (p_followup_id,p_verification_result,p_verifier_issuer,p_verifier_subject,p_rationale,p_evidence_reference,p_evidence_sha256)
  RETURNING verification_id INTO v_verification_id;
  RETURN v_verification_id;
END;
$$;

GRANT SELECT ON public.helixis_platform_operators,public.helixis_platform_governance_alert_followups
  TO helixis_platform_governance_executor;
-- PostgreSQL requires UPDATE privilege on a column for SELECT ... FOR UPDATE.
-- Keep this column-scoped; the existing immutable-history trigger rejects any row update.
GRANT UPDATE (followup_id) ON public.helixis_platform_governance_alert_followups
  TO helixis_platform_governance_executor;
GRANT INSERT ON public.helixis_platform_governance_alert_verifications
  TO helixis_platform_governance_executor;
GRANT SELECT (verification_id) ON public.helixis_platform_governance_alert_verifications
  TO helixis_platform_governance_executor;
GRANT EXECUTE ON FUNCTION public.helixis_reject_platform_governance_alert_verification_mutation()
  TO helixis_platform_governance_executor;
GRANT CREATE ON SCHEMA public TO helixis_platform_governance_executor;
ALTER FUNCTION public.helixis_record_platform_governance_alert_verification(uuid,text,text,text,text,text,text)
  OWNER TO helixis_platform_governance_executor;
REVOKE CREATE ON SCHEMA public FROM helixis_platform_governance_executor;
REVOKE ALL ON FUNCTION public.helixis_record_platform_governance_alert_verification(uuid,text,text,text,text,text,text)
  FROM PUBLIC;
REVOKE ALL ON TABLE public.helixis_platform_governance_alert_verifications FROM PUBLIC;
