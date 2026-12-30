-- P68: attributable, append-only acknowledgement of governance alerts.
-- Acknowledgement is a governance record, not proof of remediation or delivery.

ALTER TABLE public.helixis_platform_governance_alert_outbox
  ADD COLUMN acknowledged_by_issuer TEXT,
  ADD COLUMN acknowledged_by_subject TEXT,
  ADD COLUMN acknowledgement_rationale TEXT;

ALTER TABLE public.helixis_platform_governance_alert_outbox
  DROP CONSTRAINT helixis_platform_governance_alert_outbox_check;
ALTER TABLE public.helixis_platform_governance_alert_outbox
  ADD CONSTRAINT helixis_platform_governance_alert_acknowledgement_check CHECK (
    (status='ACKNOWLEDGED' AND acknowledged_at IS NOT NULL AND acknowledged_by IS NOT NULL
      AND acknowledged_by_issuer IS NOT NULL AND length(trim(acknowledged_by_issuer)) BETWEEN 1 AND 512
      AND acknowledged_by_subject IS NOT NULL AND length(trim(acknowledged_by_subject)) BETWEEN 1 AND 512
      AND acknowledgement_rationale IS NOT NULL AND length(trim(acknowledgement_rationale)) BETWEEN 1 AND 2000)
    OR
    (status<>'ACKNOWLEDGED' AND acknowledged_at IS NULL AND acknowledged_by IS NULL
      AND acknowledged_by_issuer IS NULL AND acknowledged_by_subject IS NULL AND acknowledgement_rationale IS NULL)
  );

CREATE TABLE public.helixis_platform_governance_alert_events (
  event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id UUID NOT NULL REFERENCES public.helixis_platform_governance_alert_outbox(alert_id),
  event_type TEXT NOT NULL CHECK (event_type='ACKNOWLEDGED'),
  actor_issuer TEXT NOT NULL CHECK (length(trim(actor_issuer)) BETWEEN 1 AND 512),
  actor_subject TEXT NOT NULL CHECK (length(trim(actor_subject)) BETWEEN 1 AND 512),
  rationale TEXT NOT NULL CHECK (length(trim(rationale)) BETWEEN 1 AND 2000),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX helixis_platform_governance_alert_events_alert_idx
  ON public.helixis_platform_governance_alert_events(alert_id,occurred_at,event_id);

CREATE OR REPLACE FUNCTION public.helixis_guard_platform_governance_alert()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Governance alert history cannot be deleted'; END IF;
  IF ROW(NEW.alert_id,NEW.alert_type,NEW.severity,NEW.dedupe_key,NEW.subject_reference,NEW.summary,NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.alert_id,OLD.alert_type,OLD.severity,OLD.dedupe_key,OLD.subject_reference,OLD.summary,OLD.created_at) THEN
    RAISE EXCEPTION 'Governance alert identity and content are immutable';
  END IF;
  IF OLD.status='ACKNOWLEDGED' THEN
    RAISE EXCEPTION 'Acknowledged governance alert records are immutable';
  END IF;
  IF NOT ((OLD.status='PENDING' AND NEW.status IN ('ACKNOWLEDGED','DELIVERY_FAILED'))
       OR (OLD.status='DELIVERY_FAILED' AND NEW.status='ACKNOWLEDGED')) THEN
    RAISE EXCEPTION 'Invalid governance alert lifecycle transition';
  END IF;
  IF NEW.status='ACKNOWLEDGED' AND
     (NEW.acknowledged_at IS NULL OR NEW.acknowledged_by IS NULL
      OR NEW.acknowledged_by_issuer IS NULL OR NEW.acknowledged_by_subject IS NULL
      OR NEW.acknowledgement_rationale IS NULL) THEN
    RAISE EXCEPTION 'Alert acknowledgement attribution and rationale are required';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.helixis_reject_platform_governance_alert_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Governance alert acknowledgement history is immutable';
END;
$$;
CREATE TRIGGER helixis_platform_governance_alert_events_immutable
  BEFORE UPDATE OR DELETE ON public.helixis_platform_governance_alert_events
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_platform_governance_alert_event_mutation();

CREATE OR REPLACE FUNCTION public.helixis_acknowledge_platform_governance_alert(
  p_alert_id UUID,p_actor_issuer TEXT,p_actor_subject TEXT,p_rationale TEXT
)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  v_alert public.helixis_platform_governance_alert_outbox%ROWTYPE;
BEGIN
  IF p_actor_issuer IS NULL OR length(trim(p_actor_issuer)) NOT BETWEEN 1 AND 512
     OR p_actor_subject IS NULL OR length(trim(p_actor_subject)) NOT BETWEEN 1 AND 512
     OR p_rationale IS NULL OR length(trim(p_rationale)) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Valid platform operator identity and acknowledgement rationale are required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.helixis_platform_operators
    WHERE issuer=p_actor_issuer AND subject=p_actor_subject AND status='ACTIVE') THEN
    RAISE EXCEPTION 'An active platform operator is required to acknowledge governance alerts';
  END IF;
  SELECT * INTO v_alert FROM public.helixis_platform_governance_alert_outbox
    WHERE alert_id=p_alert_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Governance alert not found'; END IF;
  IF v_alert.status NOT IN ('PENDING','DELIVERY_FAILED') THEN
    RAISE EXCEPTION 'Governance alert is not pending or delivery-failed';
  END IF;
  UPDATE public.helixis_platform_governance_alert_outbox
    SET status='ACKNOWLEDGED',acknowledged_at=clock_timestamp(),
      acknowledged_by=p_actor_issuer||'|'||p_actor_subject,
      acknowledged_by_issuer=p_actor_issuer,acknowledged_by_subject=p_actor_subject,
      acknowledgement_rationale=p_rationale
    WHERE alert_id=p_alert_id;
  INSERT INTO public.helixis_platform_governance_alert_events
    (alert_id,event_type,actor_issuer,actor_subject,rationale)
    VALUES (p_alert_id,'ACKNOWLEDGED',p_actor_issuer,p_actor_subject,p_rationale);
  RETURN p_alert_id;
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
GRANT SELECT ON public.helixis_platform_operators,public.helixis_platform_governance_alert_outbox
  TO helixis_platform_governance_executor;
GRANT UPDATE(status,acknowledged_at,acknowledged_by,acknowledged_by_issuer,
  acknowledged_by_subject,acknowledgement_rationale)
  ON public.helixis_platform_governance_alert_outbox TO helixis_platform_governance_executor;
GRANT INSERT ON public.helixis_platform_governance_alert_events TO helixis_platform_governance_executor;
GRANT EXECUTE ON FUNCTION public.helixis_guard_platform_governance_alert() TO helixis_platform_governance_executor;
GRANT EXECUTE ON FUNCTION public.helixis_reject_platform_governance_alert_event_mutation() TO helixis_platform_governance_executor;
GRANT CREATE ON SCHEMA public TO helixis_platform_governance_executor;
ALTER FUNCTION public.helixis_acknowledge_platform_governance_alert(uuid,text,text,text)
  OWNER TO helixis_platform_governance_executor;
REVOKE CREATE ON SCHEMA public FROM helixis_platform_governance_executor;
REVOKE ALL ON FUNCTION public.helixis_acknowledge_platform_governance_alert(uuid,text,text,text) FROM PUBLIC;
REVOKE ALL ON TABLE public.helixis_platform_governance_alert_events FROM PUBLIC;
