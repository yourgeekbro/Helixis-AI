-- P69: append-only operational follow-up evidence for acknowledged governance alerts.
-- Follow-up records describe reported actions; they do not certify remediation.

CREATE TABLE public.helixis_platform_governance_alert_followups (
  followup_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id UUID NOT NULL REFERENCES public.helixis_platform_governance_alert_outbox(alert_id),
  followup_type TEXT NOT NULL CHECK (followup_type IN (
    'INVESTIGATION_STARTED','REMEDIATION_REPORTED','FALSE_POSITIVE_REPORTED','ESCALATED'
  )),
  actor_issuer TEXT NOT NULL CHECK (length(trim(actor_issuer)) BETWEEN 1 AND 512),
  actor_subject TEXT NOT NULL CHECK (length(trim(actor_subject)) BETWEEN 1 AND 512),
  rationale TEXT NOT NULL CHECK (length(trim(rationale)) BETWEEN 1 AND 2000),
  evidence_reference TEXT CHECK (evidence_reference IS NULL OR length(trim(evidence_reference)) BETWEEN 1 AND 1024),
  evidence_sha256 TEXT CHECK (evidence_sha256 IS NULL OR evidence_sha256 ~ '^[a-fA-F0-9]{64}$'),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK ((evidence_reference IS NULL) = (evidence_sha256 IS NULL))
);
CREATE INDEX helixis_platform_governance_alert_followups_alert_idx
  ON public.helixis_platform_governance_alert_followups(alert_id,occurred_at,followup_id);

COMMENT ON TABLE public.helixis_platform_governance_alert_followups IS
  'Append-only operator-reported follow-up metadata. A report is not independent verification or proof of remediation.';

CREATE OR REPLACE FUNCTION public.helixis_reject_platform_governance_alert_followup_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Governance alert follow-up history is immutable';
END;
$$;
CREATE TRIGGER helixis_platform_governance_alert_followups_immutable
  BEFORE UPDATE OR DELETE ON public.helixis_platform_governance_alert_followups
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_platform_governance_alert_followup_mutation();

CREATE OR REPLACE FUNCTION public.helixis_record_platform_governance_alert_followup(
  p_alert_id UUID,p_followup_type TEXT,p_actor_issuer TEXT,p_actor_subject TEXT,
  p_rationale TEXT,p_evidence_reference TEXT DEFAULT NULL,p_evidence_sha256 TEXT DEFAULT NULL
)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  v_alert public.helixis_platform_governance_alert_outbox%ROWTYPE;
  v_followup_id UUID;
BEGIN
  IF p_followup_type NOT IN ('INVESTIGATION_STARTED','REMEDIATION_REPORTED','FALSE_POSITIVE_REPORTED','ESCALATED')
     OR p_actor_issuer IS NULL OR length(trim(p_actor_issuer)) NOT BETWEEN 1 AND 512
     OR p_actor_subject IS NULL OR length(trim(p_actor_subject)) NOT BETWEEN 1 AND 512
     OR p_rationale IS NULL OR length(trim(p_rationale)) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Valid follow-up type, active operator identity and rationale are required';
  END IF;
  IF (p_evidence_reference IS NULL) <> (p_evidence_sha256 IS NULL)
     OR (p_evidence_reference IS NOT NULL AND
       (length(trim(p_evidence_reference)) NOT BETWEEN 1 AND 1024
        OR p_evidence_sha256 !~ '^[a-fA-F0-9]{64}$')) THEN
    RAISE EXCEPTION 'Evidence reference and SHA-256 digest must be supplied together and valid';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.helixis_platform_operators
    WHERE issuer=p_actor_issuer AND subject=p_actor_subject AND status='ACTIVE') THEN
    RAISE EXCEPTION 'An active platform operator is required to record alert follow-up';
  END IF;
  SELECT * INTO v_alert FROM public.helixis_platform_governance_alert_outbox
    WHERE alert_id=p_alert_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Governance alert not found'; END IF;
  IF v_alert.status <> 'ACKNOWLEDGED' THEN
    RAISE EXCEPTION 'Alert follow-up can be recorded only after acknowledgement';
  END IF;
  INSERT INTO public.helixis_platform_governance_alert_followups
    (alert_id,followup_type,actor_issuer,actor_subject,rationale,evidence_reference,evidence_sha256)
  VALUES (p_alert_id,p_followup_type,p_actor_issuer,p_actor_subject,p_rationale,p_evidence_reference,p_evidence_sha256)
  RETURNING followup_id INTO v_followup_id;
  RETURN v_followup_id;
END;
$$;

GRANT SELECT ON public.helixis_platform_operators,public.helixis_platform_governance_alert_outbox
  TO helixis_platform_governance_executor;
GRANT INSERT ON public.helixis_platform_governance_alert_followups
  TO helixis_platform_governance_executor;
GRANT SELECT (followup_id) ON public.helixis_platform_governance_alert_followups
  TO helixis_platform_governance_executor;
GRANT EXECUTE ON FUNCTION public.helixis_reject_platform_governance_alert_followup_mutation()
  TO helixis_platform_governance_executor;
GRANT CREATE ON SCHEMA public TO helixis_platform_governance_executor;
ALTER FUNCTION public.helixis_record_platform_governance_alert_followup(uuid,text,text,text,text,text,text)
  OWNER TO helixis_platform_governance_executor;
REVOKE CREATE ON SCHEMA public FROM helixis_platform_governance_executor;
REVOKE ALL ON FUNCTION public.helixis_record_platform_governance_alert_followup(uuid,text,text,text,text,text,text)
  FROM PUBLIC;
REVOKE ALL ON TABLE public.helixis_platform_governance_alert_followups FROM PUBLIC;
