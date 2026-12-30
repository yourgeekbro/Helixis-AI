-- P66: operator recertification and independent institutional emergency recovery.
-- Recovery custodians are a separate, institutionally designated out-of-band trust set.
-- No application grants are added; DBA execution remains an explicit external action.

CREATE TABLE public.helixis_platform_operator_recertification_cycles (
  cycle_id UUID PRIMARY KEY,
  cycle_name TEXT NOT NULL CHECK (length(trim(cycle_name)) BETWEEN 1 AND 160),
  due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  created_by_issuer TEXT NOT NULL,
  created_by_subject TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  closed_at TIMESTAMPTZ,
  CHECK (due_at > created_at),
  CHECK ((status='OPEN' AND closed_at IS NULL) OR (status='CLOSED' AND closed_at IS NOT NULL))
);
CREATE TABLE public.helixis_platform_operator_recertifications (
  recertification_id UUID PRIMARY KEY,
  cycle_id UUID NOT NULL REFERENCES public.helixis_platform_operator_recertification_cycles(cycle_id),
  operator_issuer TEXT NOT NULL,
  operator_subject TEXT NOT NULL,
  due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ATTESTED','CONFIRMED','REJECTED')),
  assigned_by_issuer TEXT NOT NULL,
  assigned_by_subject TEXT NOT NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  attested_by_issuer TEXT,
  attested_by_subject TEXT,
  attested_at TIMESTAMPTZ,
  evidence_reference TEXT,
  evidence_sha256 TEXT,
  reviewed_by_issuer TEXT,
  reviewed_by_subject TEXT,
  reviewed_at TIMESTAMPTZ,
  review_rationale TEXT,
  FOREIGN KEY (operator_issuer,operator_subject) REFERENCES public.helixis_platform_operators(issuer,subject),
  UNIQUE (cycle_id,operator_issuer,operator_subject),
  CHECK (
    (status='PENDING' AND attested_by_issuer IS NULL AND attested_by_subject IS NULL
      AND attested_at IS NULL AND evidence_reference IS NULL AND evidence_sha256 IS NULL
      AND reviewed_by_issuer IS NULL AND reviewed_by_subject IS NULL AND reviewed_at IS NULL AND review_rationale IS NULL)
    OR
    (status='ATTESTED' AND attested_by_issuer=operator_issuer AND attested_by_subject=operator_subject
      AND attested_at IS NOT NULL AND evidence_reference IS NOT NULL AND evidence_sha256 IS NOT NULL
      AND evidence_sha256 ~ '^[0-9a-f]{64}$'
      AND reviewed_by_issuer IS NULL AND reviewed_by_subject IS NULL AND reviewed_at IS NULL AND review_rationale IS NULL)
    OR
    (status IN ('CONFIRMED','REJECTED') AND attested_by_issuer=operator_issuer AND attested_by_subject=operator_subject
      AND attested_at IS NOT NULL AND evidence_reference IS NOT NULL AND evidence_sha256 IS NOT NULL
      AND evidence_sha256 ~ '^[0-9a-f]{64}$' AND reviewed_by_issuer IS NOT NULL AND reviewed_by_subject IS NOT NULL
      AND reviewed_at IS NOT NULL AND review_rationale IS NOT NULL
      AND length(trim(review_rationale)) BETWEEN 1 AND 2000
      AND (reviewed_by_issuer,reviewed_by_subject) IS DISTINCT FROM (operator_issuer,operator_subject))
  )
);
CREATE INDEX helixis_platform_operator_recert_due_idx ON public.helixis_platform_operator_recertifications(due_at,status);
CREATE VIEW public.helixis_platform_operator_recertification_status AS
  SELECT r.recertification_id,r.cycle_id,r.operator_issuer,r.operator_subject,r.due_at,r.status,
    CASE WHEN r.status IN ('PENDING','ATTESTED') AND r.due_at < clock_timestamp() THEN 'OVERDUE' ELSE r.status END AS effective_status,
    r.attested_at,r.reviewed_at FROM public.helixis_platform_operator_recertifications r;
CREATE TABLE public.helixis_platform_operator_recertification_events (
  event_id UUID PRIMARY KEY,
  recertification_id UUID NOT NULL REFERENCES public.helixis_platform_operator_recertifications(recertification_id),
  event_type TEXT NOT NULL CHECK (event_type IN ('ASSIGNED','ATTESTED','CONFIRMED','REJECTED')),
  actor_issuer TEXT NOT NULL, actor_subject TEXT NOT NULL,
  rationale TEXT NOT NULL CHECK (length(trim(rationale)) BETWEEN 1 AND 2000),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE OR REPLACE FUNCTION public.helixis_guard_platform_operator_recertification()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM public.helixis_platform_operator_recertification_cycles c
      WHERE c.cycle_id=NEW.cycle_id AND c.status='OPEN' AND c.due_at >= clock_timestamp()) THEN
      RAISE EXCEPTION 'An open, in-date recertification cycle is required';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.helixis_platform_operators o
      WHERE o.issuer=NEW.operator_issuer AND o.subject=NEW.operator_subject AND o.status='ACTIVE') THEN
      RAISE EXCEPTION 'Only an active platform operator can be assigned for recertification';
    END IF;
    RETURN NEW;
  END IF;
  IF ROW(NEW.recertification_id,NEW.cycle_id,NEW.operator_issuer,NEW.operator_subject,NEW.due_at,
      NEW.assigned_by_issuer,NEW.assigned_by_subject,NEW.assigned_at)
     IS DISTINCT FROM
     ROW(OLD.recertification_id,OLD.cycle_id,OLD.operator_issuer,OLD.operator_subject,OLD.due_at,
      OLD.assigned_by_issuer,OLD.assigned_by_subject,OLD.assigned_at) THEN
    RAISE EXCEPTION 'Recertification assignment details are immutable';
  END IF;
  IF OLD.status='PENDING' AND NEW.status='ATTESTED' THEN
    IF (NEW.attested_by_issuer,NEW.attested_by_subject) IS DISTINCT FROM (NEW.operator_issuer,NEW.operator_subject) THEN
      RAISE EXCEPTION 'Only the assigned operator may submit their recertification attestation';
    END IF;
    IF NEW.evidence_reference IS NULL OR NEW.evidence_reference !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$'
       OR NEW.evidence_sha256 IS NULL OR NEW.evidence_sha256 !~ '^[0-9a-f]{64}$' OR NEW.attested_at IS NULL
       OR NEW.reviewed_by_issuer IS NOT NULL OR NEW.reviewed_by_subject IS NOT NULL
       OR NEW.reviewed_at IS NOT NULL OR NEW.review_rationale IS NOT NULL THEN
      RAISE EXCEPTION 'A valid operator attestation and evidence reference are required; review must be separate';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status='ATTESTED' AND NEW.status IN ('CONFIRMED','REJECTED') THEN
    IF ROW(NEW.attested_by_issuer,NEW.attested_by_subject,NEW.attested_at,NEW.evidence_reference,NEW.evidence_sha256)
       IS DISTINCT FROM ROW(OLD.attested_by_issuer,OLD.attested_by_subject,OLD.attested_at,OLD.evidence_reference,OLD.evidence_sha256) THEN
      RAISE EXCEPTION 'Submitted attestation evidence is immutable';
    END IF;
    IF (NEW.reviewed_by_issuer,NEW.reviewed_by_subject) IS NOT DISTINCT FROM (NEW.operator_issuer,NEW.operator_subject) THEN
      RAISE EXCEPTION 'An operator cannot review their own recertification';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.helixis_platform_operators o
      WHERE o.issuer=NEW.reviewed_by_issuer AND o.subject=NEW.reviewed_by_subject AND o.status='ACTIVE') THEN
      RAISE EXCEPTION 'An independent active platform operator must review recertification';
    END IF;
    IF NEW.reviewed_at IS NULL OR NEW.review_rationale IS NULL OR length(trim(NEW.review_rationale)) NOT BETWEEN 1 AND 2000 THEN
      RAISE EXCEPTION 'Independent review timestamp and rationale are required';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid platform operator recertification transition';
END;
$$;
CREATE TRIGGER helixis_platform_operator_recertification_guard
  BEFORE INSERT OR UPDATE ON public.helixis_platform_operator_recertifications
  FOR EACH ROW EXECUTE FUNCTION public.helixis_guard_platform_operator_recertification();
CREATE OR REPLACE FUNCTION public.helixis_record_platform_operator_recertification_event()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    INSERT INTO public.helixis_platform_operator_recertification_events
      (event_id,recertification_id,event_type,actor_issuer,actor_subject,rationale)
    VALUES (gen_random_uuid(),NEW.recertification_id,'ASSIGNED',NEW.assigned_by_issuer,NEW.assigned_by_subject,'Operator recertification assigned');
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.helixis_platform_operator_recertification_events
      (event_id,recertification_id,event_type,actor_issuer,actor_subject,rationale)
    VALUES (gen_random_uuid(),NEW.recertification_id,NEW.status,
      CASE WHEN NEW.status='ATTESTED' THEN NEW.attested_by_issuer ELSE NEW.reviewed_by_issuer END,
      CASE WHEN NEW.status='ATTESTED' THEN NEW.attested_by_subject ELSE NEW.reviewed_by_subject END,
      CASE WHEN NEW.status='ATTESTED' THEN 'Operator submitted recertification attestation' ELSE NEW.review_rationale END);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER helixis_platform_operator_recertification_event_writer
  AFTER INSERT OR UPDATE ON public.helixis_platform_operator_recertifications
  FOR EACH ROW EXECUTE FUNCTION public.helixis_record_platform_operator_recertification_event();
CREATE OR REPLACE FUNCTION public.helixis_reject_platform_operator_recertification_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Platform operator recertification history is immutable'; END;
$$;
CREATE TRIGGER helixis_platform_operator_recertification_events_immutable
  BEFORE UPDATE OR DELETE ON public.helixis_platform_operator_recertification_events
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_platform_operator_recertification_event_mutation();

-- The recovery-custodian set is institutionally provisioned and maintained out of band.
CREATE TABLE public.helixis_platform_operator_recovery_custodians (
  issuer TEXT NOT NULL CHECK (length(trim(issuer)) BETWEEN 1 AND 512),
  subject TEXT NOT NULL CHECK (length(trim(subject)) BETWEEN 1 AND 512),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','SUSPENDED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY (issuer,subject)
);
CREATE TABLE public.helixis_platform_operator_recovery_requests (
  recovery_request_id UUID PRIMARY KEY,
  action TEXT NOT NULL CHECK (action IN ('ENROLL','REACTIVATE')),
  target_issuer TEXT NOT NULL CHECK (length(trim(target_issuer)) BETWEEN 1 AND 512),
  target_subject TEXT NOT NULL CHECK (length(trim(target_subject)) BETWEEN 1 AND 512),
  requested_by_issuer TEXT NOT NULL, requested_by_subject TEXT NOT NULL,
  rationale TEXT NOT NULL CHECK (length(trim(rationale)) BETWEEN 1 AND 2000),
  institutional_evidence_reference TEXT NOT NULL CHECK (institutional_evidence_reference ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$'),
  institutional_evidence_sha256 TEXT NOT NULL CHECK (institutional_evidence_sha256 ~ '^[0-9a-f]{64}$'),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','CANCELLED','EXPIRED','APPLIED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (clock_timestamp()+INTERVAL '24 hours'),
  resolved_at TIMESTAMPTZ,
  CHECK (expires_at > created_at),
  CHECK ((status='PENDING' AND resolved_at IS NULL) OR (status<>'PENDING' AND resolved_at IS NOT NULL))
);
CREATE UNIQUE INDEX helixis_platform_operator_one_pending_recovery_idx
  ON public.helixis_platform_operator_recovery_requests(target_issuer,target_subject) WHERE status='PENDING';
CREATE TABLE public.helixis_platform_operator_recovery_approvals (
  recovery_request_id UUID NOT NULL REFERENCES public.helixis_platform_operator_recovery_requests(recovery_request_id),
  reviewer_issuer TEXT NOT NULL, reviewer_subject TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('APPROVE','REJECT')),
  rationale TEXT NOT NULL CHECK (length(trim(rationale)) BETWEEN 1 AND 2000),
  decided_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (recovery_request_id,reviewer_issuer,reviewer_subject)
);
CREATE TABLE public.helixis_platform_operator_recovery_events (
  event_id UUID PRIMARY KEY,
  recovery_request_id UUID NOT NULL REFERENCES public.helixis_platform_operator_recovery_requests(recovery_request_id),
  event_type TEXT NOT NULL CHECK (event_type IN ('REQUESTED','APPROVAL_RECORDED','REJECTION_RECORDED','APPLIED')),
  actor_issuer TEXT NOT NULL, actor_subject TEXT NOT NULL,
  decision TEXT CHECK (decision IN ('APPROVE','REJECT')),
  rationale TEXT NOT NULL CHECK (length(trim(rationale)) BETWEEN 1 AND 2000),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK ((event_type IN ('REQUESTED','APPLIED') AND decision IS NULL) OR
    (event_type='APPROVAL_RECORDED' AND decision='APPROVE') OR (event_type='REJECTION_RECORDED' AND decision='REJECT'))
);
CREATE TABLE public.helixis_platform_operator_recovery_provisioning_events (
  event_id UUID PRIMARY KEY,
  recovery_request_id UUID NOT NULL UNIQUE REFERENCES public.helixis_platform_operator_recovery_requests(recovery_request_id),
  action TEXT NOT NULL CHECK (action IN ('ENROLL','REACTIVATE')),
  target_issuer TEXT NOT NULL, target_subject TEXT NOT NULL,
  database_session_user TEXT NOT NULL,
  execution_role TEXT NOT NULL CHECK (execution_role='helixis_platform_operator_recovery_executor'),
  change_reference TEXT NOT NULL CHECK (change_reference ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
  institutional_evidence_sha256 TEXT NOT NULL CHECK (institutional_evidence_sha256 ~ '^[0-9a-f]{64}$'),
  applied_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE OR REPLACE FUNCTION public.helixis_guard_platform_operator_recovery_approval()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE request_row RECORD;
BEGIN
  SELECT requested_by_issuer,requested_by_subject,status,expires_at INTO request_row
    FROM public.helixis_platform_operator_recovery_requests WHERE recovery_request_id=NEW.recovery_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Platform operator recovery request not found'; END IF;
  IF request_row.status <> 'PENDING' THEN RAISE EXCEPTION 'Recovery request is not pending'; END IF;
  IF request_row.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'Recovery request has expired'; END IF;
  IF (NEW.reviewer_issuer,NEW.reviewer_subject) IS NOT DISTINCT FROM (request_row.requested_by_issuer,request_row.requested_by_subject) THEN
    RAISE EXCEPTION 'Recovery requester cannot approve their own request';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.helixis_platform_operator_recovery_custodians c
    WHERE c.issuer=NEW.reviewer_issuer AND c.subject=NEW.reviewer_subject AND c.status='ACTIVE') THEN
    RAISE EXCEPTION 'An active institutional recovery custodian is required';
  END IF;
  IF NEW.decision='APPROVE' AND (SELECT count(*) FROM public.helixis_platform_operator_recovery_approvals a
    WHERE a.recovery_request_id=NEW.recovery_request_id AND a.decision='APPROVE'
      AND (a.reviewer_issuer,a.reviewer_subject) IS DISTINCT FROM (NEW.reviewer_issuer,NEW.reviewer_subject)) >= 2 THEN
    RAISE EXCEPTION 'Recovery request already has sufficient approvals';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER helixis_platform_operator_recovery_approval_guard
  BEFORE INSERT ON public.helixis_platform_operator_recovery_approvals
  FOR EACH ROW EXECUTE FUNCTION public.helixis_guard_platform_operator_recovery_approval();
CREATE OR REPLACE FUNCTION public.helixis_require_two_recovery_custodian_approvals()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status='APPROVED' AND OLD.status IS DISTINCT FROM NEW.status
     AND (SELECT count(*) FROM public.helixis_platform_operator_recovery_approvals WHERE recovery_request_id=NEW.recovery_request_id AND decision='APPROVE') < 2 THEN
    RAISE EXCEPTION 'Two distinct recovery custodian approvals are required';
  END IF;
  IF NEW.status='REJECTED' AND OLD.status IS DISTINCT FROM NEW.status
     AND NOT EXISTS (SELECT 1 FROM public.helixis_platform_operator_recovery_approvals WHERE recovery_request_id=NEW.recovery_request_id AND decision='REJECT') THEN
    RAISE EXCEPTION 'A recorded recovery rejection is required';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER helixis_platform_operator_recovery_two_approvals
  BEFORE UPDATE OF status ON public.helixis_platform_operator_recovery_requests
  FOR EACH ROW EXECUTE FUNCTION public.helixis_require_two_recovery_custodian_approvals();
CREATE OR REPLACE FUNCTION public.helixis_guard_platform_operator_recovery_request()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Platform operator recovery requests cannot be deleted'; END IF;
  IF ROW(NEW.action,NEW.target_issuer,NEW.target_subject,NEW.requested_by_issuer,NEW.requested_by_subject,
      NEW.rationale,NEW.institutional_evidence_reference,NEW.institutional_evidence_sha256,NEW.created_at,NEW.expires_at)
    IS DISTINCT FROM
     ROW(OLD.action,OLD.target_issuer,OLD.target_subject,OLD.requested_by_issuer,OLD.requested_by_subject,
      OLD.rationale,OLD.institutional_evidence_reference,OLD.institutional_evidence_sha256,OLD.created_at,OLD.expires_at) THEN
    RAISE EXCEPTION 'Platform operator recovery request details are immutable';
  END IF;
  IF NOT ((OLD.status='PENDING' AND NEW.status IN ('APPROVED','REJECTED','CANCELLED','EXPIRED'))
       OR (OLD.status='APPROVED' AND NEW.status='APPLIED')) THEN
    RAISE EXCEPTION 'Invalid platform operator recovery request transition';
  END IF;
  IF NEW.status <> 'PENDING' AND NEW.resolved_at IS NULL THEN
    RAISE EXCEPTION 'Resolved platform operator recovery requests require a timestamp';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER helixis_platform_operator_recovery_request_guard
  BEFORE UPDATE OR DELETE ON public.helixis_platform_operator_recovery_requests
  FOR EACH ROW EXECUTE FUNCTION public.helixis_guard_platform_operator_recovery_request();
CREATE OR REPLACE FUNCTION public.helixis_record_platform_operator_recovery_event()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    INSERT INTO public.helixis_platform_operator_recovery_events
      (event_id,recovery_request_id,event_type,actor_issuer,actor_subject,rationale)
    VALUES (gen_random_uuid(),NEW.recovery_request_id,'REQUESTED',NEW.requested_by_issuer,NEW.requested_by_subject,NEW.rationale);
  ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.status='APPLIED' THEN
    INSERT INTO public.helixis_platform_operator_recovery_events
      (event_id,recovery_request_id,event_type,actor_issuer,actor_subject,rationale)
    VALUES (gen_random_uuid(),NEW.recovery_request_id,'APPLIED','database-session',session_user,
      'Applied by institutional DBA-controlled recovery executor');
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER helixis_platform_operator_recovery_request_event_writer
  AFTER INSERT OR UPDATE ON public.helixis_platform_operator_recovery_requests
  FOR EACH ROW EXECUTE FUNCTION public.helixis_record_platform_operator_recovery_event();
CREATE OR REPLACE FUNCTION public.helixis_record_platform_operator_recovery_approval_event()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.helixis_platform_operator_recovery_events
    (event_id,recovery_request_id,event_type,actor_issuer,actor_subject,decision,rationale)
  VALUES (gen_random_uuid(),NEW.recovery_request_id,
    CASE WHEN NEW.decision='APPROVE' THEN 'APPROVAL_RECORDED' ELSE 'REJECTION_RECORDED' END,
    NEW.reviewer_issuer,NEW.reviewer_subject,NEW.decision,NEW.rationale);
  RETURN NEW;
END;
$$;
CREATE TRIGGER helixis_platform_operator_recovery_approval_event_writer
  AFTER INSERT ON public.helixis_platform_operator_recovery_approvals
  FOR EACH ROW EXECUTE FUNCTION public.helixis_record_platform_operator_recovery_approval_event();
CREATE OR REPLACE FUNCTION public.helixis_reject_platform_operator_recovery_history_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Platform operator recovery history is immutable'; END;
$$;
CREATE TRIGGER helixis_platform_operator_recovery_approvals_immutable
  BEFORE UPDATE OR DELETE ON public.helixis_platform_operator_recovery_approvals
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_platform_operator_recovery_history_mutation();
CREATE TRIGGER helixis_platform_operator_recovery_events_immutable
  BEFORE UPDATE OR DELETE ON public.helixis_platform_operator_recovery_events
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_platform_operator_recovery_history_mutation();
CREATE OR REPLACE FUNCTION public.helixis_reject_platform_operator_recovery_provisioning_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Platform operator recovery provisioning history is immutable'; END;
$$;
CREATE TRIGGER helixis_platform_operator_recovery_provisioning_immutable
  BEFORE UPDATE OR DELETE ON public.helixis_platform_operator_recovery_provisioning_events
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_platform_operator_recovery_provisioning_mutation();

DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='helixis_platform_operator_recovery_executor') THEN
    CREATE ROLE helixis_platform_operator_recovery_executor NOLOGIN NOINHERIT NOBYPASSRLS;
  ELSE
    ALTER ROLE helixis_platform_operator_recovery_executor NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;
END;
$role$;
GRANT SELECT ON public.helixis_platform_operator_recovery_custodians,
  public.helixis_platform_operator_recovery_requests,public.helixis_platform_operator_recovery_approvals,
  public.helixis_platform_operators TO helixis_platform_operator_recovery_executor;
GRANT INSERT,UPDATE(status) ON public.helixis_platform_operators TO helixis_platform_operator_recovery_executor;
GRANT UPDATE(status,resolved_at) ON public.helixis_platform_operator_recovery_requests TO helixis_platform_operator_recovery_executor;
GRANT INSERT ON public.helixis_platform_operator_recovery_events,
  public.helixis_platform_operator_recovery_provisioning_events TO helixis_platform_operator_recovery_executor;
GRANT EXECUTE ON FUNCTION public.helixis_reject_platform_operator_recovery_history_mutation() TO helixis_platform_operator_recovery_executor;
GRANT EXECUTE ON FUNCTION public.helixis_reject_platform_operator_recovery_provisioning_mutation() TO helixis_platform_operator_recovery_executor;
GRANT EXECUTE ON FUNCTION public.helixis_record_platform_operator_recovery_event() TO helixis_platform_operator_recovery_executor;

CREATE OR REPLACE FUNCTION public.helixis_apply_institutionally_approved_operator_recovery(
  p_recovery_request_id UUID,p_change_reference TEXT
)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_request public.helixis_platform_operator_recovery_requests%ROWTYPE;
  v_approval_count INTEGER;
  v_target_status TEXT;
  v_applied_at TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF p_change_reference IS NULL OR p_change_reference !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$' THEN
    RAISE EXCEPTION 'A valid non-sensitive DBA change reference is required';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('helixis-platform-operator-allowlist',0));
  SELECT * INTO v_request FROM public.helixis_platform_operator_recovery_requests
    WHERE recovery_request_id=p_recovery_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Platform operator recovery request not found'; END IF;
  IF v_request.status <> 'APPROVED' THEN RAISE EXCEPTION 'Recovery request must be APPROVED before application'; END IF;
  IF v_request.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'Recovery request has expired'; END IF;
  SELECT count(DISTINCT (a.reviewer_issuer,a.reviewer_subject)) INTO v_approval_count
  FROM public.helixis_platform_operator_recovery_approvals a
  JOIN public.helixis_platform_operator_recovery_custodians c ON c.issuer=a.reviewer_issuer AND c.subject=a.reviewer_subject
  WHERE a.recovery_request_id=p_recovery_request_id AND a.decision='APPROVE' AND c.status='ACTIVE';
  IF v_approval_count < 2 THEN RAISE EXCEPTION 'Two currently active distinct recovery custodians are required at application time'; END IF;
  IF v_request.action='ENROLL' THEN
    IF EXISTS (SELECT 1 FROM public.helixis_platform_operators WHERE issuer=v_request.target_issuer AND subject=v_request.target_subject) THEN
      RAISE EXCEPTION 'Recovery target already exists; use REACTIVATE if suspended';
    END IF;
    INSERT INTO public.helixis_platform_operators(issuer,subject,status)
      VALUES (v_request.target_issuer,v_request.target_subject,'ACTIVE');
  ELSIF v_request.action='REACTIVATE' THEN
    SELECT status INTO v_target_status FROM public.helixis_platform_operators
      WHERE issuer=v_request.target_issuer AND subject=v_request.target_subject FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Recovery target does not exist'; END IF;
    IF v_target_status <> 'SUSPENDED' THEN RAISE EXCEPTION 'Only a SUSPENDED recovery target can be reactivated'; END IF;
    UPDATE public.helixis_platform_operators SET status='ACTIVE'
      WHERE issuer=v_request.target_issuer AND subject=v_request.target_subject;
  ELSE RAISE EXCEPTION 'Unsupported platform operator recovery action';
  END IF;
  INSERT INTO public.helixis_platform_operator_recovery_provisioning_events
    (event_id,recovery_request_id,action,target_issuer,target_subject,database_session_user,
      execution_role,change_reference,institutional_evidence_sha256,applied_at)
  VALUES (gen_random_uuid(),p_recovery_request_id,v_request.action,v_request.target_issuer,
    v_request.target_subject,session_user,current_user,p_change_reference,v_request.institutional_evidence_sha256,v_applied_at);
  UPDATE public.helixis_platform_operator_recovery_requests SET status='APPLIED',resolved_at=v_applied_at
    WHERE recovery_request_id=p_recovery_request_id;
  RETURN p_recovery_request_id;
END;
$$;
GRANT CREATE ON SCHEMA public TO helixis_platform_operator_recovery_executor;
ALTER FUNCTION public.helixis_apply_institutionally_approved_operator_recovery(UUID,TEXT)
  OWNER TO helixis_platform_operator_recovery_executor;
REVOKE CREATE ON SCHEMA public FROM helixis_platform_operator_recovery_executor;
REVOKE ALL ON FUNCTION public.helixis_apply_institutionally_approved_operator_recovery(UUID,TEXT) FROM PUBLIC;
REVOKE ALL ON TABLE public.helixis_platform_operator_recertification_cycles,
  public.helixis_platform_operator_recertifications,public.helixis_platform_operator_recertification_events,
  public.helixis_platform_operator_recovery_custodians,public.helixis_platform_operator_recovery_requests,
  public.helixis_platform_operator_recovery_approvals,public.helixis_platform_operator_recovery_events,
  public.helixis_platform_operator_recovery_provisioning_events FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_guard_platform_operator_recertification() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_record_platform_operator_recertification_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_reject_platform_operator_recertification_event_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_guard_platform_operator_recovery_approval() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_require_two_recovery_custodian_approvals() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_guard_platform_operator_recovery_request() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_record_platform_operator_recovery_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_record_platform_operator_recovery_approval_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_reject_platform_operator_recovery_history_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_reject_platform_operator_recovery_provisioning_mutation() FROM PUBLIC;
-- An authorized DBA must explicitly grant function execution to an institution-approved DBA group.
-- Never grant it to the web/auth runtime.
