-- P71: controlled, append-only resolution of acknowledged governance alerts.
-- Only the latest VERIFIED assessment may support resolution. The alert row itself remains immutable.

CREATE TABLE public.helixis_platform_governance_alert_resolutions (
  resolution_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id UUID NOT NULL UNIQUE REFERENCES public.helixis_platform_governance_alert_outbox(alert_id),
  followup_id UUID NOT NULL REFERENCES public.helixis_platform_governance_alert_followups(followup_id),
  verification_id UUID NOT NULL UNIQUE REFERENCES public.helixis_platform_governance_alert_verifications(verification_id),
  resolution_type TEXT NOT NULL CHECK (resolution_type='REMEDIATION_VERIFIED'),
  resolver_issuer TEXT NOT NULL CHECK (length(trim(resolver_issuer)) BETWEEN 1 AND 512),
  resolver_subject TEXT NOT NULL CHECK (length(trim(resolver_subject)) BETWEEN 1 AND 512),
  rationale TEXT NOT NULL CHECK (length(trim(rationale)) BETWEEN 1 AND 2000),
  evidence_reference TEXT CHECK (evidence_reference IS NULL OR length(trim(evidence_reference)) BETWEEN 1 AND 1024),
  evidence_sha256 TEXT CHECK (evidence_sha256 IS NULL OR evidence_sha256 ~ '^[a-fA-F0-9]{64}$'),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK ((evidence_reference IS NULL) = (evidence_sha256 IS NULL))
);
CREATE INDEX helixis_platform_governance_alert_resolutions_followup_idx
  ON public.helixis_platform_governance_alert_resolutions(followup_id,occurred_at,resolution_id);
COMMENT ON TABLE public.helixis_platform_governance_alert_resolutions IS
  'Append-only formal resolution record requiring the latest independent VERIFIED remediation assessment. Does not mutate the source alert.';

CREATE OR REPLACE FUNCTION public.helixis_reject_platform_governance_alert_resolution_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Governance alert resolution history is immutable';
END;
$$;
CREATE TRIGGER helixis_platform_governance_alert_resolutions_immutable
  BEFORE UPDATE OR DELETE ON public.helixis_platform_governance_alert_resolutions
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_platform_governance_alert_resolution_mutation();

CREATE OR REPLACE FUNCTION public.helixis_reject_platform_governance_alert_verification_after_resolution()
RETURNS trigger LANGUAGE plpgsql AS $
BEGIN
  IF EXISTS (SELECT 1 FROM public.helixis_platform_governance_alert_resolutions
    WHERE followup_id=NEW.followup_id) THEN
    RAISE EXCEPTION 'Remediation verification cannot be appended after alert resolution';
  END IF;
  RETURN NEW;
END;
$;
CREATE TRIGGER helixis_platform_governance_alert_verification_before_resolution_guard
  BEFORE INSERT ON public.helixis_platform_governance_alert_verifications
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_platform_governance_alert_verification_after_resolution();

CREATE OR REPLACE FUNCTION public.helixis_resolve_platform_governance_alert(
  p_verification_id UUID,p_resolver_issuer TEXT,p_resolver_subject TEXT,
  p_rationale TEXT,p_evidence_reference TEXT DEFAULT NULL,p_evidence_sha256 TEXT DEFAULT NULL
)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  v_verification RECORD;
  v_followup RECORD;
  v_alert RECORD;
  v_resolution_id UUID;
BEGIN
  IF p_resolver_issuer IS NULL OR length(trim(p_resolver_issuer)) NOT BETWEEN 1 AND 512
     OR p_resolver_subject IS NULL OR length(trim(p_resolver_subject)) NOT BETWEEN 1 AND 512
     OR p_rationale IS NULL OR length(trim(p_rationale)) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Valid active resolver identity and resolution rationale are required';
  END IF;
  IF (p_evidence_reference IS NULL) <> (p_evidence_sha256 IS NULL)
     OR (p_evidence_reference IS NOT NULL AND
       (length(trim(p_evidence_reference)) NOT BETWEEN 1 AND 1024
        OR p_evidence_sha256 !~ '^[a-fA-F0-9]{64}$')) THEN
    RAISE EXCEPTION 'Evidence reference and SHA-256 digest must be supplied together and valid';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.helixis_platform_operators
    WHERE issuer=p_resolver_issuer AND subject=p_resolver_subject AND status='ACTIVE') THEN
    RAISE EXCEPTION 'An active platform operator is required to resolve governance alerts';
  END IF;

  SELECT followup_id INTO v_verification
  FROM public.helixis_platform_governance_alert_verifications
  WHERE verification_id=p_verification_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Governance remediation verification not found'; END IF;

  -- Serialize resolution with P70's follow-up-locked assessment writes. The
  -- subsequent statement gets a fresh READ COMMITTED snapshot after any wait.
  SELECT followup_id,alert_id,actor_issuer AS reporter_issuer,actor_subject AS reporter_subject
  INTO v_followup
  FROM public.helixis_platform_governance_alert_followups
  WHERE followup_id=v_verification.followup_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Governance remediation follow-up not found'; END IF;

  SELECT verification_id,followup_id,verification_result,verifier_issuer,
    verifier_subject,occurred_at
  INTO v_verification
  FROM public.helixis_platform_governance_alert_verifications
  WHERE verification_id=p_verification_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Governance remediation verification not found'; END IF;
  v_verification.alert_id := v_followup.alert_id;
  v_verification.reporter_issuer := v_followup.reporter_issuer;
  v_verification.reporter_subject := v_followup.reporter_subject;
  IF v_verification.verification_result <> 'VERIFIED' THEN
    RAISE EXCEPTION 'Only a VERIFIED remediation assessment can resolve a governance alert';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.helixis_platform_governance_alert_verifications newer
    WHERE newer.followup_id=v_verification.followup_id
      AND (newer.occurred_at,newer.verification_id) >
          (v_verification.occurred_at,v_verification.verification_id)
  ) THEN
    RAISE EXCEPTION 'The latest remediation assessment must be VERIFIED before resolution';
  END IF;
  IF p_resolver_issuer=v_verification.reporter_issuer
     AND p_resolver_subject=v_verification.reporter_subject THEN
    RAISE EXCEPTION 'The remediation reporter cannot resolve their own report';
  END IF;
  IF p_resolver_issuer=v_verification.verifier_issuer
     AND p_resolver_subject=v_verification.verifier_subject THEN
    RAISE EXCEPTION 'The independent verifier cannot also resolve the remediation';
  END IF;

  SELECT status INTO v_alert
  FROM public.helixis_platform_governance_alert_outbox
  WHERE alert_id=v_verification.alert_id
  FOR UPDATE;
  IF NOT FOUND OR v_alert.status <> 'ACKNOWLEDGED' THEN
    RAISE EXCEPTION 'Only an acknowledged governance alert can be resolved';
  END IF;
  IF EXISTS (SELECT 1 FROM public.helixis_platform_governance_alert_resolutions
    WHERE alert_id=v_verification.alert_id) THEN
    RAISE EXCEPTION 'Governance alert already has a resolution record';
  END IF;

  INSERT INTO public.helixis_platform_governance_alert_resolutions
    (alert_id,followup_id,verification_id,resolution_type,resolver_issuer,
     resolver_subject,rationale,evidence_reference,evidence_sha256)
  VALUES (v_verification.alert_id,v_verification.followup_id,p_verification_id,
    'REMEDIATION_VERIFIED',p_resolver_issuer,p_resolver_subject,p_rationale,
    p_evidence_reference,p_evidence_sha256)
  RETURNING resolution_id INTO v_resolution_id;
  RETURN v_resolution_id;
END;
$$;

GRANT SELECT ON public.helixis_platform_operators,
  public.helixis_platform_governance_alert_outbox,
  public.helixis_platform_governance_alert_followups,
  public.helixis_platform_governance_alert_verifications
  TO helixis_platform_governance_executor;
-- FOR UPDATE requires UPDATE privilege on a column; no row mutation is permitted.
GRANT UPDATE (verification_id) ON public.helixis_platform_governance_alert_verifications
  TO helixis_platform_governance_executor;
GRANT INSERT,SELECT ON public.helixis_platform_governance_alert_resolutions
  TO helixis_platform_governance_executor;
GRANT EXECUTE ON FUNCTION public.helixis_reject_platform_governance_alert_resolution_mutation()
  TO helixis_platform_governance_executor;
GRANT EXECUTE ON FUNCTION public.helixis_reject_platform_governance_alert_verification_after_resolution()
  TO helixis_platform_governance_executor;
GRANT CREATE ON SCHEMA public TO helixis_platform_governance_executor;
ALTER FUNCTION public.helixis_resolve_platform_governance_alert(uuid,text,text,text,text,text)
  OWNER TO helixis_platform_governance_executor;
REVOKE CREATE ON SCHEMA public FROM helixis_platform_governance_executor;
REVOKE ALL ON FUNCTION public.helixis_resolve_platform_governance_alert(uuid,text,text,text,text,text)
  FROM PUBLIC;
REVOKE ALL ON TABLE public.helixis_platform_governance_alert_resolutions FROM PUBLIC;
