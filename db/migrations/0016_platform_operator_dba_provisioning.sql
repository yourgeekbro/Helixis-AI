-- P65: DBA-only, replay-safe application of dual-approved platform operator changes.
-- The application runtime receives no execute or table privileges from this migration.

DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='helixis_platform_operator_executor') THEN
    CREATE ROLE helixis_platform_operator_executor NOLOGIN NOINHERIT NOBYPASSRLS;
  ELSE
    ALTER ROLE helixis_platform_operator_executor NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;
END;
$role$;

CREATE TABLE IF NOT EXISTS public.helixis_platform_operator_provisioning_events (
  event_id UUID PRIMARY KEY,
  request_id UUID NOT NULL UNIQUE REFERENCES public.helixis_platform_operator_change_requests(request_id),
  action TEXT NOT NULL CHECK (action IN ('ENROLL','SUSPEND','REACTIVATE')),
  target_issuer TEXT NOT NULL CHECK (length(trim(target_issuer)) BETWEEN 1 AND 512),
  target_subject TEXT NOT NULL CHECK (length(trim(target_subject)) BETWEEN 1 AND 512),
  database_session_user TEXT NOT NULL CHECK (length(trim(database_session_user)) BETWEEN 1 AND 128),
  execution_role TEXT NOT NULL CHECK (execution_role='helixis_platform_operator_executor'),
  change_reference TEXT NOT NULL CHECK (change_reference ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
  applied_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS helixis_platform_operator_provisioning_events_time_idx
  ON public.helixis_platform_operator_provisioning_events(applied_at DESC,event_id DESC);

CREATE OR REPLACE FUNCTION public.helixis_reject_platform_operator_provisioning_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Platform operator provisioning events are immutable';
END;
$$;
DROP TRIGGER IF EXISTS helixis_platform_operator_provisioning_events_immutable
  ON public.helixis_platform_operator_provisioning_events;
CREATE TRIGGER helixis_platform_operator_provisioning_events_immutable
  BEFORE UPDATE OR DELETE ON public.helixis_platform_operator_provisioning_events
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_platform_operator_provisioning_event_mutation();

GRANT SELECT ON public.helixis_platform_operator_change_requests,
  public.helixis_platform_operator_change_approvals,
  public.helixis_platform_operators
  TO helixis_platform_operator_executor;
GRANT INSERT, UPDATE (status) ON public.helixis_platform_operators
  TO helixis_platform_operator_executor;
GRANT UPDATE (status,resolved_at) ON public.helixis_platform_operator_change_requests
  TO helixis_platform_operator_executor;
GRANT INSERT ON public.helixis_platform_operator_provisioning_events
  TO helixis_platform_operator_executor;
GRANT EXECUTE ON FUNCTION public.helixis_reject_platform_operator_provisioning_event_mutation()
  TO helixis_platform_operator_executor;

CREATE OR REPLACE FUNCTION public.helixis_apply_approved_platform_operator_change(
  p_request_id UUID,
  p_change_reference TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_request public.helixis_platform_operator_change_requests%ROWTYPE;
  v_approval_count INTEGER;
  v_active_count INTEGER;
  v_target_status TEXT;
  v_applied_at TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF p_change_reference IS NULL OR
     p_change_reference !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$' THEN
    RAISE EXCEPTION 'A valid non-sensitive DBA change reference is required';
  END IF;

  -- Serialize all allowlist mutations, including different approved requests.
  PERFORM pg_advisory_xact_lock(hashtextextended('helixis-platform-operator-allowlist', 0));

  SELECT * INTO v_request
  FROM public.helixis_platform_operator_change_requests
  WHERE request_id=p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Platform operator change request not found'; END IF;
  IF v_request.status <> 'APPROVED' THEN
    RAISE EXCEPTION 'Platform operator change request must be APPROVED before application';
  END IF;

  -- Revalidate the two reviewers at application time; a subsequently suspended
  -- reviewer cannot authorize a delayed provisioning operation.
  SELECT count(DISTINCT (a.reviewer_issuer,a.reviewer_subject))
    INTO v_approval_count
  FROM public.helixis_platform_operator_change_approvals a
  JOIN public.helixis_platform_operators o
    ON o.issuer=a.reviewer_issuer AND o.subject=a.reviewer_subject
  WHERE a.request_id=p_request_id AND a.decision='APPROVE' AND o.status='ACTIVE';
  IF v_approval_count < 2 THEN
    RAISE EXCEPTION 'Two currently active distinct operator approvals are required at application time';
  END IF;

  IF v_request.action='ENROLL' THEN
    IF EXISTS (SELECT 1 FROM public.helixis_platform_operators
      WHERE issuer=v_request.target_issuer AND subject=v_request.target_subject) THEN
      RAISE EXCEPTION 'Target platform operator already exists; use REACTIVATE if suspended';
    END IF;
    INSERT INTO public.helixis_platform_operators(issuer,subject,status)
      VALUES (v_request.target_issuer,v_request.target_subject,'ACTIVE');

  ELSIF v_request.action='SUSPEND' THEN
    SELECT status INTO v_target_status
    FROM public.helixis_platform_operators
    WHERE issuer=v_request.target_issuer AND subject=v_request.target_subject
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Target platform operator does not exist'; END IF;
    IF v_target_status <> 'ACTIVE' THEN RAISE EXCEPTION 'Only an ACTIVE platform operator can be suspended'; END IF;
    SELECT count(*) INTO v_active_count
    FROM public.helixis_platform_operators WHERE status='ACTIVE';
    IF v_active_count <= 2 THEN
      RAISE EXCEPTION 'Suspension would leave fewer than two active platform operators';
    END IF;
    UPDATE public.helixis_platform_operators SET status='SUSPENDED'
    WHERE issuer=v_request.target_issuer AND subject=v_request.target_subject;

  ELSIF v_request.action='REACTIVATE' THEN
    SELECT status INTO v_target_status
    FROM public.helixis_platform_operators
    WHERE issuer=v_request.target_issuer AND subject=v_request.target_subject
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Target platform operator does not exist'; END IF;
    IF v_target_status <> 'SUSPENDED' THEN
      RAISE EXCEPTION 'Only a SUSPENDED platform operator can be reactivated';
    END IF;
    UPDATE public.helixis_platform_operators SET status='ACTIVE'
    WHERE issuer=v_request.target_issuer AND subject=v_request.target_subject;
  ELSE
    RAISE EXCEPTION 'Unsupported platform operator change action';
  END IF;

  INSERT INTO public.helixis_platform_operator_provisioning_events
    (event_id,request_id,action,target_issuer,target_subject,database_session_user,
     execution_role,change_reference,applied_at)
  VALUES
    (gen_random_uuid(),p_request_id,v_request.action,v_request.target_issuer,
     v_request.target_subject,session_user,current_user,p_change_reference,v_applied_at);

  UPDATE public.helixis_platform_operator_change_requests
  SET status='APPLIED',resolved_at=v_applied_at
  WHERE request_id=p_request_id;

  RETURN p_request_id;
END;
$$;

-- The non-login executor owns only this narrowly scoped function. A DBA must
-- explicitly grant EXECUTE to an institution-approved DBA group after review.
GRANT CREATE ON SCHEMA public TO helixis_platform_operator_executor;
ALTER FUNCTION public.helixis_apply_approved_platform_operator_change(UUID,TEXT)
  OWNER TO helixis_platform_operator_executor;
REVOKE CREATE ON SCHEMA public FROM helixis_platform_operator_executor;
REVOKE ALL ON FUNCTION public.helixis_apply_approved_platform_operator_change(UUID,TEXT) FROM PUBLIC;
REVOKE ALL ON TABLE public.helixis_platform_operator_provisioning_events FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_reject_platform_operator_provisioning_event_mutation() FROM PUBLIC;

-- Intentionally no GRANT EXECUTE to helixis_auth_runtime or any application role.
-- No DBA role is guessed or provisioned by this migration.
