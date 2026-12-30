-- P67: governance health signals, idempotent alert outbox and DBA-controlled expiry.
-- No scheduler, dispatcher, notification channel or runtime access is provisioned.

ALTER TABLE public.helixis_platform_operator_recovery_events
  DROP CONSTRAINT helixis_platform_operator_recovery_events_event_type_check;
ALTER TABLE public.helixis_platform_operator_recovery_events
  ADD CONSTRAINT helixis_platform_operator_recovery_events_event_type_check
  CHECK (event_type IN ('REQUESTED','APPROVAL_RECORDED','REJECTION_RECORDED','APPLIED','EXPIRED'));
ALTER TABLE public.helixis_platform_operator_recovery_events
  DROP CONSTRAINT helixis_platform_operator_recovery_events_check;
ALTER TABLE public.helixis_platform_operator_recovery_events
  DROP CONSTRAINT IF EXISTS helixis_platform_operator_recovery_events_decision_check;
ALTER TABLE public.helixis_platform_operator_recovery_events
  ADD CONSTRAINT helixis_platform_operator_recovery_events_decision_check
  CHECK ((event_type IN ('REQUESTED','APPLIED','EXPIRED') AND decision IS NULL) OR
    (event_type='APPROVAL_RECORDED' AND decision='APPROVE') OR
    (event_type='REJECTION_RECORDED' AND decision='REJECT'));

CREATE TABLE public.helixis_platform_governance_quorum_policy (
  policy_id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (policy_id=TRUE),
  minimum_active_operators INTEGER NOT NULL CHECK (minimum_active_operators > 0),
  updated_by_issuer TEXT NOT NULL CHECK (length(trim(updated_by_issuer)) BETWEEN 1 AND 512),
  updated_by_subject TEXT NOT NULL CHECK (length(trim(updated_by_subject)) BETWEEN 1 AND 512),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
COMMENT ON TABLE public.helixis_platform_governance_quorum_policy IS
  'Institutionally configured DBA-managed quorum threshold. No universal default is assumed.';

CREATE TABLE public.helixis_platform_governance_alert_outbox (
  alert_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_type TEXT NOT NULL CHECK (alert_type IN (
    'RECERTIFICATION_OVERDUE','RECOVERY_REQUEST_EXPIRING','RECOVERY_REQUEST_EXPIRED',
    'APPROVED_RECOVERY_EXPIRED','OPERATOR_QUORUM_BELOW_POLICY'
  )),
  severity TEXT NOT NULL CHECK (severity IN ('WARNING','CRITICAL')),
  dedupe_key TEXT NOT NULL UNIQUE CHECK (length(trim(dedupe_key)) BETWEEN 1 AND 320),
  subject_reference TEXT NOT NULL CHECK (length(trim(subject_reference)) BETWEEN 1 AND 160),
  summary TEXT NOT NULL CHECK (length(trim(summary)) BETWEEN 1 AND 500),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACKNOWLEDGED','DELIVERY_FAILED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  acknowledged_at TIMESTAMPTZ,
  acknowledged_by TEXT,
  CHECK ((status='ACKNOWLEDGED' AND acknowledged_at IS NOT NULL AND acknowledged_by IS NOT NULL)
      OR (status<>'ACKNOWLEDGED' AND acknowledged_at IS NULL AND acknowledged_by IS NULL))
);
CREATE INDEX helixis_platform_governance_alert_pending_idx
  ON public.helixis_platform_governance_alert_outbox(created_at,alert_type) WHERE status='PENDING';

CREATE VIEW public.helixis_platform_governance_health AS
WITH operator_stats AS (
  SELECT count(*) FILTER (WHERE status='ACTIVE')::INTEGER AS active_operator_count
  FROM public.helixis_platform_operators
), policy AS (
  SELECT minimum_active_operators FROM public.helixis_platform_governance_quorum_policy WHERE policy_id=TRUE
), recert AS (
  SELECT count(*) FILTER (WHERE status IN ('PENDING','ATTESTED') AND due_at < clock_timestamp())::INTEGER AS overdue_recertification_count,
    count(*) FILTER (WHERE status IN ('PENDING','ATTESTED') AND due_at >= clock_timestamp()
      AND due_at <= clock_timestamp()+INTERVAL '7 days')::INTEGER AS due_soon_recertification_count
  FROM public.helixis_platform_operator_recertifications
), recovery AS (
  SELECT count(*) FILTER (WHERE status='PENDING')::INTEGER AS pending_recovery_count,
    count(*) FILTER (WHERE status='PENDING' AND expires_at > clock_timestamp()
      AND expires_at <= clock_timestamp()+INTERVAL '24 hours')::INTEGER AS expiring_recovery_count,
    count(*) FILTER (WHERE status='PENDING' AND expires_at <= clock_timestamp())::INTEGER AS expired_pending_recovery_count,
    count(*) FILTER (WHERE status='APPROVED' AND expires_at <= clock_timestamp())::INTEGER AS approved_expired_recovery_count
  FROM public.helixis_platform_operator_recovery_requests
)
SELECT o.active_operator_count,p.minimum_active_operators,
  CASE WHEN p.minimum_active_operators IS NULL THEN 'NOT_CONFIGURED'
    WHEN o.active_operator_count < p.minimum_active_operators THEN 'BELOW_THRESHOLD'
    ELSE 'AT_OR_ABOVE' END AS quorum_status,
  r.overdue_recertification_count,r.due_soon_recertification_count,
  q.pending_recovery_count,q.expiring_recovery_count,q.expired_pending_recovery_count,
  q.approved_expired_recovery_count
FROM operator_stats o CROSS JOIN recert r CROSS JOIN recovery q LEFT JOIN policy p ON TRUE;

CREATE OR REPLACE FUNCTION public.helixis_record_platform_operator_recovery_event()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    INSERT INTO public.helixis_platform_operator_recovery_events
      (event_id,recovery_request_id,event_type,actor_issuer,actor_subject,rationale)
    VALUES (gen_random_uuid(),NEW.recovery_request_id,'REQUESTED',NEW.requested_by_issuer,NEW.requested_by_subject,NEW.rationale);
  ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('APPLIED','EXPIRED') THEN
    INSERT INTO public.helixis_platform_operator_recovery_events
      (event_id,recovery_request_id,event_type,actor_issuer,actor_subject,rationale)
    VALUES (gen_random_uuid(),NEW.recovery_request_id,NEW.status,'database-session',session_user,
      CASE WHEN NEW.status='EXPIRED' THEN 'Pending recovery request expired through the controlled governance expiry function'
        ELSE 'Applied by institutional DBA-controlled recovery executor' END);
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.helixis_guard_platform_governance_alert()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Governance alert history cannot be deleted'; END IF;
  IF ROW(NEW.alert_id,NEW.alert_type,NEW.severity,NEW.dedupe_key,NEW.subject_reference,NEW.summary,NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.alert_id,OLD.alert_type,OLD.severity,OLD.dedupe_key,OLD.subject_reference,OLD.summary,OLD.created_at) THEN
    RAISE EXCEPTION 'Governance alert identity and content are immutable';
  END IF;
  IF NOT ((OLD.status='PENDING' AND NEW.status IN ('ACKNOWLEDGED','DELIVERY_FAILED'))
       OR (OLD.status='DELIVERY_FAILED' AND NEW.status='ACKNOWLEDGED')) THEN
    RAISE EXCEPTION 'Invalid governance alert lifecycle transition';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER helixis_platform_governance_alert_guard
  BEFORE UPDATE OR DELETE ON public.helixis_platform_governance_alert_outbox
  FOR EACH ROW EXECUTE FUNCTION public.helixis_guard_platform_governance_alert();

CREATE OR REPLACE FUNCTION public.helixis_expire_pending_platform_operator_recovery_requests()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE expired_count INTEGER;
BEGIN
  UPDATE public.helixis_platform_operator_recovery_requests
    SET status='EXPIRED',resolved_at=clock_timestamp()
    WHERE status='PENDING' AND expires_at <= clock_timestamp();
  GET DIAGNOSTICS expired_count = ROW_COUNT;
  RETURN expired_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.helixis_refresh_platform_governance_alerts(
  p_recovery_expiring_within INTERVAL DEFAULT INTERVAL '24 hours'
)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE emitted_count INTEGER := 0;
  inserted_count INTEGER;
BEGIN
  IF p_recovery_expiring_within IS NULL OR p_recovery_expiring_within <= INTERVAL '0'
     OR p_recovery_expiring_within > INTERVAL '30 days' THEN
    RAISE EXCEPTION 'Recovery alert horizon must be greater than zero and no more than 30 days';
  END IF;
  INSERT INTO public.helixis_platform_governance_alert_outbox(alert_type,severity,dedupe_key,subject_reference,summary)
  SELECT 'RECERTIFICATION_OVERDUE','CRITICAL','RECERTIFICATION_OVERDUE:'||r.recertification_id::TEXT,
    r.recertification_id::TEXT,'A platform operator recertification is overdue and requires institutional review.'
  FROM public.helixis_platform_operator_recertifications r
  WHERE r.status IN ('PENDING','ATTESTED') AND r.due_at < clock_timestamp()
  ON CONFLICT (dedupe_key) DO NOTHING;
  GET DIAGNOSTICS inserted_count = ROW_COUNT; emitted_count := emitted_count + inserted_count;
  INSERT INTO public.helixis_platform_governance_alert_outbox(alert_type,severity,dedupe_key,subject_reference,summary)
  SELECT 'RECOVERY_REQUEST_EXPIRING','WARNING','RECOVERY_REQUEST_EXPIRING:'||r.recovery_request_id::TEXT,
    r.recovery_request_id::TEXT,'A pending institutional recovery request is approaching its expiry.'
  FROM public.helixis_platform_operator_recovery_requests r
  WHERE r.status='PENDING' AND r.expires_at > clock_timestamp()
    AND r.expires_at <= clock_timestamp()+p_recovery_expiring_within
  ON CONFLICT (dedupe_key) DO NOTHING;
  GET DIAGNOSTICS inserted_count = ROW_COUNT; emitted_count := emitted_count + inserted_count;
  INSERT INTO public.helixis_platform_governance_alert_outbox(alert_type,severity,dedupe_key,subject_reference,summary)
  SELECT 'RECOVERY_REQUEST_EXPIRED','CRITICAL','RECOVERY_REQUEST_EXPIRED:'||r.recovery_request_id::TEXT,
    r.recovery_request_id::TEXT,'A pending institutional recovery request has passed its expiry and requires controlled closure.'
  FROM public.helixis_platform_operator_recovery_requests r
  WHERE r.status='EXPIRED' OR (r.status='PENDING' AND r.expires_at <= clock_timestamp())
  ON CONFLICT (dedupe_key) DO NOTHING;
  GET DIAGNOSTICS inserted_count = ROW_COUNT; emitted_count := emitted_count + inserted_count;
  INSERT INTO public.helixis_platform_governance_alert_outbox(alert_type,severity,dedupe_key,subject_reference,summary)
  SELECT 'APPROVED_RECOVERY_EXPIRED','CRITICAL','APPROVED_RECOVERY_EXPIRED:'||r.recovery_request_id::TEXT,
    r.recovery_request_id::TEXT,'An approved recovery request has expired before DBA application; it cannot be applied.'
  FROM public.helixis_platform_operator_recovery_requests r
  WHERE r.status='APPROVED' AND r.expires_at <= clock_timestamp()
  ON CONFLICT (dedupe_key) DO NOTHING;
  GET DIAGNOSTICS inserted_count = ROW_COUNT; emitted_count := emitted_count + inserted_count;
  INSERT INTO public.helixis_platform_governance_alert_outbox(alert_type,severity,dedupe_key,subject_reference,summary)
  SELECT 'OPERATOR_QUORUM_BELOW_POLICY','CRITICAL',
    'OPERATOR_QUORUM_BELOW_POLICY:'||o.active_operator_count::TEXT||':'||p.minimum_active_operators::TEXT,
    'platform-operator-quorum','Active platform operator count is below the institution-configured quorum threshold.'
  FROM (SELECT count(*)::INTEGER AS active_operator_count FROM public.helixis_platform_operators WHERE status='ACTIVE') o
  CROSS JOIN public.helixis_platform_governance_quorum_policy p
  WHERE p.policy_id=TRUE AND o.active_operator_count < p.minimum_active_operators
  ON CONFLICT (dedupe_key) DO NOTHING;
  GET DIAGNOSTICS inserted_count = ROW_COUNT; emitted_count := emitted_count + inserted_count;
  RETURN emitted_count;
END;
$$;

DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='helixis_platform_governance_executor') THEN
    CREATE ROLE helixis_platform_governance_executor NOLOGIN NOINHERIT NOBYPASSRLS;
  ELSE
    ALTER ROLE helixis_platform_governance_executor NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;
END;
$role$;
GRANT SELECT ON public.helixis_platform_operators,public.helixis_platform_operator_recertifications,
  public.helixis_platform_operator_recovery_requests,public.helixis_platform_governance_quorum_policy
  TO helixis_platform_governance_executor;
GRANT UPDATE(status,resolved_at) ON public.helixis_platform_operator_recovery_requests TO helixis_platform_governance_executor;
GRANT INSERT ON public.helixis_platform_operator_recovery_events,public.helixis_platform_governance_alert_outbox
  TO helixis_platform_governance_executor;
-- ON CONFLICT (dedupe_key) requires SELECT on the conflict-target column.
GRANT SELECT (dedupe_key) ON public.helixis_platform_governance_alert_outbox TO helixis_platform_governance_executor;
GRANT EXECUTE ON FUNCTION public.helixis_record_platform_operator_recovery_event() TO helixis_platform_governance_executor;
GRANT EXECUTE ON FUNCTION public.helixis_guard_platform_governance_alert() TO helixis_platform_governance_executor;
GRANT CREATE ON SCHEMA public TO helixis_platform_governance_executor;
ALTER FUNCTION public.helixis_expire_pending_platform_operator_recovery_requests() OWNER TO helixis_platform_governance_executor;
ALTER FUNCTION public.helixis_refresh_platform_governance_alerts(INTERVAL) OWNER TO helixis_platform_governance_executor;
REVOKE CREATE ON SCHEMA public FROM helixis_platform_governance_executor;
REVOKE ALL ON FUNCTION public.helixis_expire_pending_platform_operator_recovery_requests() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_refresh_platform_governance_alerts(INTERVAL) FROM PUBLIC;
REVOKE ALL ON TABLE public.helixis_platform_governance_quorum_policy,public.helixis_platform_governance_alert_outbox FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_guard_platform_governance_alert() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_record_platform_operator_recovery_event() FROM PUBLIC;
-- Institutionally approved DBA/operations groups must be granted execution explicitly.
