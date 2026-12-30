-- P64: enforce the platform-operator governance request lifecycle.
-- This migration adds no application grants and never mutates the operator allowlist.
ALTER TABLE helixis_platform_operator_change_requests
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NOT NULL DEFAULT (clock_timestamp() + INTERVAL '7 days');
CREATE INDEX IF NOT EXISTS helixis_platform_operator_change_expiry_idx
  ON helixis_platform_operator_change_requests(status, expires_at);
CREATE TABLE IF NOT EXISTS helixis_platform_operator_change_events (
  event_id UUID PRIMARY KEY,
  request_id UUID NOT NULL REFERENCES helixis_platform_operator_change_requests(request_id),
  event_type TEXT NOT NULL CHECK (event_type IN ('REQUESTED','APPROVAL_RECORDED','REJECTION_RECORDED')),
  actor_issuer TEXT NOT NULL CHECK (length(trim(actor_issuer)) BETWEEN 1 AND 512),
  actor_subject TEXT NOT NULL CHECK (length(trim(actor_subject)) BETWEEN 1 AND 512),
  decision TEXT CHECK (decision IN ('APPROVE','REJECT')),
  rationale TEXT NOT NULL CHECK (length(trim(rationale)) BETWEEN 1 AND 2000),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK ((event_type='REQUESTED' AND decision IS NULL) OR
         (event_type='APPROVAL_RECORDED' AND decision='APPROVE') OR
         (event_type='REJECTION_RECORDED' AND decision='REJECT'))
);
CREATE INDEX IF NOT EXISTS helixis_platform_operator_change_events_idx
  ON helixis_platform_operator_change_events(request_id, occurred_at, event_id);
CREATE OR REPLACE FUNCTION helixis_reject_platform_operator_governance_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Platform operator governance history is immutable'; END;
$$;
DROP TRIGGER IF EXISTS helixis_platform_operator_change_approvals_immutable ON helixis_platform_operator_change_approvals;
CREATE TRIGGER helixis_platform_operator_change_approvals_immutable
  BEFORE UPDATE OR DELETE ON helixis_platform_operator_change_approvals
  FOR EACH ROW EXECUTE FUNCTION helixis_reject_platform_operator_governance_mutation();
DROP TRIGGER IF EXISTS helixis_platform_operator_change_events_immutable ON helixis_platform_operator_change_events;
CREATE TRIGGER helixis_platform_operator_change_events_immutable
  BEFORE UPDATE OR DELETE ON helixis_platform_operator_change_events
  FOR EACH ROW EXECUTE FUNCTION helixis_reject_platform_operator_governance_mutation();
CREATE OR REPLACE FUNCTION helixis_record_platform_operator_change_request()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Platform operator change requests cannot be deleted'; END IF;
  IF TG_OP='INSERT' THEN
    INSERT INTO helixis_platform_operator_change_events
      (event_id,request_id,event_type,actor_issuer,actor_subject,rationale)
    VALUES (gen_random_uuid(),NEW.request_id,'REQUESTED',NEW.requested_by_issuer,NEW.requested_by_subject,NEW.rationale);
    RETURN NEW;
  END IF;
  IF ROW(NEW.action,NEW.target_issuer,NEW.target_subject,NEW.requested_by_issuer,
         NEW.requested_by_subject,NEW.rationale,NEW.created_at,NEW.expires_at)
     IS DISTINCT FROM
     ROW(OLD.action,OLD.target_issuer,OLD.target_subject,OLD.requested_by_issuer,
         OLD.requested_by_subject,OLD.rationale,OLD.created_at,OLD.expires_at) THEN
    RAISE EXCEPTION 'Platform operator change request details are immutable';
  END IF;
  IF NEW.status=OLD.status THEN
    IF NEW.resolved_at IS DISTINCT FROM OLD.resolved_at THEN
      RAISE EXCEPTION 'Platform operator change resolution is immutable';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status='PENDING' AND NEW.status IN ('APPROVED','REJECTED','CANCELLED','EXPIRED') THEN
    IF NEW.resolved_at IS NULL THEN RAISE EXCEPTION 'A terminal request requires resolved_at'; END IF;
    IF NEW.status='EXPIRED' AND clock_timestamp() < OLD.expires_at THEN
      RAISE EXCEPTION 'Operator change request has not expired';
    END IF;
    IF NEW.status='APPROVED' AND
       (SELECT count(*) FROM helixis_platform_operator_change_approvals
        WHERE request_id=OLD.request_id AND decision='APPROVE') < 2 THEN
      RAISE EXCEPTION 'Two distinct active platform operator approvals are required';
    END IF;
    IF NEW.status='REJECTED' AND NOT EXISTS (
      SELECT 1 FROM helixis_platform_operator_change_approvals
      WHERE request_id=OLD.request_id AND decision='REJECT') THEN
      RAISE EXCEPTION 'A recorded rejection is required';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status='APPROVED' AND NEW.status='APPLIED' AND NEW.resolved_at IS NOT NULL THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Invalid platform operator change request transition';
END;
$$;
DROP TRIGGER IF EXISTS helixis_platform_operator_change_lifecycle ON helixis_platform_operator_change_requests;
CREATE TRIGGER helixis_platform_operator_change_lifecycle
  BEFORE UPDATE OR DELETE ON helixis_platform_operator_change_requests
  FOR EACH ROW EXECUTE FUNCTION helixis_record_platform_operator_change_request();
CREATE OR REPLACE FUNCTION helixis_record_platform_operator_change_submission()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO helixis_platform_operator_change_events
    (event_id,request_id,event_type,actor_issuer,actor_subject,rationale)
  VALUES (gen_random_uuid(),NEW.request_id,'REQUESTED',
    NEW.requested_by_issuer,NEW.requested_by_subject,NEW.rationale);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS helixis_platform_operator_change_submission_event
  ON helixis_platform_operator_change_requests;
CREATE TRIGGER helixis_platform_operator_change_submission_event
  AFTER INSERT ON helixis_platform_operator_change_requests
  FOR EACH ROW EXECUTE FUNCTION helixis_record_platform_operator_change_submission();
CREATE OR REPLACE FUNCTION helixis_validate_platform_operator_change_approval()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE request_row helixis_platform_operator_change_requests%ROWTYPE;
BEGIN
  SELECT * INTO request_row FROM helixis_platform_operator_change_requests
  WHERE request_id=NEW.request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Operator change request not found'; END IF;
  IF request_row.status <> 'PENDING' THEN RAISE EXCEPTION 'Operator change request is not pending'; END IF;
  IF request_row.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'Operator change request has expired'; END IF;
  IF (NEW.reviewer_issuer,NEW.reviewer_subject) IS NOT DISTINCT FROM
     (request_row.requested_by_issuer,request_row.requested_by_subject) THEN
    RAISE EXCEPTION 'Operator change requester cannot approve their own request';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM helixis_platform_operators
    WHERE issuer=NEW.reviewer_issuer AND subject=NEW.reviewer_subject AND status='ACTIVE') THEN
    RAISE EXCEPTION 'Active platform operator approval required';
  END IF;
  IF NEW.decision='APPROVE' AND (
    SELECT count(*) FROM helixis_platform_operator_change_approvals
    WHERE request_id=NEW.request_id AND decision='APPROVE') >= 2 THEN
    RAISE EXCEPTION 'Operator change request already has sufficient approvals';
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION helixis_record_platform_operator_change_approval()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO helixis_platform_operator_change_events
    (event_id,request_id,event_type,actor_issuer,actor_subject,decision,rationale)
  VALUES (gen_random_uuid(),NEW.request_id,
    CASE WHEN NEW.decision='APPROVE' THEN 'APPROVAL_RECORDED' ELSE 'REJECTION_RECORDED' END,
    NEW.reviewer_issuer,NEW.reviewer_subject,NEW.decision,NEW.rationale);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS helixis_platform_operator_change_approval_event ON helixis_platform_operator_change_approvals;
CREATE TRIGGER helixis_platform_operator_change_approval_event
  AFTER INSERT ON helixis_platform_operator_change_approvals
  FOR EACH ROW EXECUTE FUNCTION helixis_record_platform_operator_change_approval();
REVOKE ALL ON TABLE helixis_platform_operator_change_events FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_reject_platform_operator_governance_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_record_platform_operator_change_request() FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_record_platform_operator_change_submission() FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_validate_platform_operator_change_approval() FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_record_platform_operator_change_approval() FROM PUBLIC;
-- No runtime grants or operator allowlist mutations are introduced.
