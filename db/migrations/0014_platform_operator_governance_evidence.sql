-- P62: institutional verification evidence metadata and dual-control operator governance.
-- This migration stores no document bytes and grants no runtime write access.
-- Evidence artifacts must be held in an institution-approved document store; only
-- opaque references and SHA-256 integrity digests belong in this database.

CREATE TABLE IF NOT EXISTS helixis_platform_organization_evidence (
  evidence_id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES helixis_organizations(tenant_id),
  evidence_type TEXT NOT NULL CHECK (evidence_type IN (
    'LEGAL_REGISTRATION','HEALTHCARE_LICENSE','AUTHORIZED_REPRESENTATIVE',
    'SECURITY_ATTESTATION','DATA_PROCESSING_AGREEMENT','INSTITUTIONAL_AUTHORIZATION',
    'OTHER'
  )),
  issuer_name TEXT NOT NULL CHECK (length(trim(issuer_name)) BETWEEN 1 AND 256),
  evidence_reference TEXT NOT NULL CHECK (length(trim(evidence_reference)) BETWEEN 1 AND 1024),
  sha256_digest TEXT NOT NULL CHECK (sha256_digest ~ '^[0-9a-f]{64}$'),
  submitted_by_issuer TEXT NOT NULL,
  submitted_by_subject TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  expires_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'SUBMITTED'
    CHECK (status IN ('SUBMITTED','VERIFIED','REJECTED','SUPERSEDED')),
  reviewed_by_issuer TEXT,
  reviewed_by_subject TEXT,
  reviewed_at TIMESTAMPTZ,
  review_rationale TEXT,
  CHECK (
    (status='SUBMITTED' AND reviewed_by_issuer IS NULL AND reviewed_by_subject IS NULL
      AND reviewed_at IS NULL AND review_rationale IS NULL)
    OR
    (status IN ('VERIFIED','REJECTED','SUPERSEDED') AND reviewed_by_issuer IS NOT NULL
      AND reviewed_by_subject IS NOT NULL AND reviewed_at IS NOT NULL AND review_rationale IS NOT NULL
      AND length(trim(review_rationale)) BETWEEN 1 AND 2000)
  ),
  CHECK (status='SUBMITTED' OR
    (reviewed_by_issuer,reviewed_by_subject) IS DISTINCT FROM
    (submitted_by_issuer,submitted_by_subject))
);
CREATE INDEX IF NOT EXISTS helixis_platform_org_evidence_tenant_idx
  ON helixis_platform_organization_evidence(tenant_id,submitted_at DESC,evidence_id DESC);

CREATE TABLE IF NOT EXISTS helixis_platform_organization_evidence_events (
  event_id UUID PRIMARY KEY,
  evidence_id UUID NOT NULL REFERENCES helixis_platform_organization_evidence(evidence_id),
  tenant_id TEXT NOT NULL REFERENCES helixis_organizations(tenant_id),
  event_type TEXT NOT NULL CHECK (event_type IN (
    'EVIDENCE_SUBMITTED','EVIDENCE_VERIFIED','EVIDENCE_REJECTED','EVIDENCE_SUPERSEDED'
  )),
  actor_issuer TEXT NOT NULL,
  actor_subject TEXT NOT NULL,
  rationale TEXT NOT NULL CHECK (length(trim(rationale)) BETWEEN 1 AND 2000),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS helixis_platform_org_evidence_events_idx
  ON helixis_platform_organization_evidence_events(tenant_id,occurred_at DESC,event_id DESC);

CREATE OR REPLACE FUNCTION helixis_reject_platform_evidence_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Platform organization evidence events are append-only';
END;
$$;
DROP TRIGGER IF EXISTS helixis_platform_evidence_events_immutable
  ON helixis_platform_organization_evidence_events;
CREATE TRIGGER helixis_platform_evidence_events_immutable
  BEFORE UPDATE OR DELETE ON helixis_platform_organization_evidence_events
  FOR EACH ROW EXECUTE FUNCTION helixis_reject_platform_evidence_event_mutation();

-- Operator changes remain DBA-provisioned. These tables define a reviewable request
-- record and two-person approval evidence, but do not grant an application path to
-- change the allowlist. A later milestone must implement the controlled workflow.
CREATE TABLE IF NOT EXISTS helixis_platform_operator_change_requests (
  request_id UUID PRIMARY KEY,
  action TEXT NOT NULL CHECK (action IN ('ENROLL','SUSPEND','REACTIVATE')),
  target_issuer TEXT NOT NULL CHECK (length(trim(target_issuer)) BETWEEN 1 AND 512),
  target_subject TEXT NOT NULL CHECK (length(trim(target_subject)) BETWEEN 1 AND 512),
  requested_by_issuer TEXT NOT NULL,
  requested_by_subject TEXT NOT NULL,
  rationale TEXT NOT NULL CHECK (length(trim(rationale)) BETWEEN 1 AND 2000),
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','APPROVED','REJECTED','CANCELLED','EXPIRED','APPLIED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  resolved_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS helixis_platform_one_pending_operator_change_idx
  ON helixis_platform_operator_change_requests(target_issuer,target_subject)
  WHERE status='PENDING';

CREATE TABLE IF NOT EXISTS helixis_platform_operator_change_approvals (
  request_id UUID NOT NULL REFERENCES helixis_platform_operator_change_requests(request_id),
  reviewer_issuer TEXT NOT NULL,
  reviewer_subject TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('APPROVE','REJECT')),
  rationale TEXT NOT NULL CHECK (length(trim(rationale)) BETWEEN 1 AND 2000),
  decided_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (request_id,reviewer_issuer,reviewer_subject)
);
-- Requesters cannot approve their own request. A request needs two distinct active
-- platform operators to approve before any out-of-band DBA application is eligible.
CREATE OR REPLACE FUNCTION helixis_validate_platform_operator_change_approval()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE requester record;
BEGIN
  SELECT requested_by_issuer,requested_by_subject INTO requester
  FROM helixis_platform_operator_change_requests WHERE request_id=NEW.request_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Operator change request not found'; END IF;
  IF (NEW.reviewer_issuer,NEW.reviewer_subject) IS NOT DISTINCT FROM
     (requester.requested_by_issuer,requester.requested_by_subject) THEN
    RAISE EXCEPTION 'Operator change requester cannot approve their own request';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM helixis_platform_operators
    WHERE issuer=NEW.reviewer_issuer AND subject=NEW.reviewer_subject AND status='ACTIVE') THEN
    RAISE EXCEPTION 'Active platform operator approval required';
  END IF;
  IF NEW.decision='APPROVE' AND (
    SELECT count(*) FROM helixis_platform_operator_change_approvals
    WHERE request_id=NEW.request_id AND decision='APPROVE'
      AND (reviewer_issuer,reviewer_subject) IS DISTINCT FROM
          (NEW.reviewer_issuer,NEW.reviewer_subject)
  ) >= 2 THEN
    RAISE EXCEPTION 'Operator change request already has sufficient approvals';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS helixis_platform_operator_change_approval_guard
  ON helixis_platform_operator_change_approvals;
CREATE TRIGGER helixis_platform_operator_change_approval_guard
  BEFORE INSERT ON helixis_platform_operator_change_approvals
  FOR EACH ROW EXECUTE FUNCTION helixis_validate_platform_operator_change_approval();

CREATE OR REPLACE FUNCTION helixis_require_two_operator_change_approvals()
RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW.status='APPROVED' AND OLD.status IS DISTINCT FROM NEW.status
     AND (SELECT count(*) FROM helixis_platform_operator_change_approvals
          WHERE request_id=NEW.request_id AND decision='APPROVE') < 2 THEN
    RAISE EXCEPTION 'Two distinct active platform operator approvals are required';
  END IF;
  RETURN NEW;
END;
$fn$;
DROP TRIGGER IF EXISTS helixis_platform_operator_change_two_approvals
  ON helixis_platform_operator_change_requests;
CREATE TRIGGER helixis_platform_operator_change_two_approvals
  BEFORE UPDATE OF status ON helixis_platform_operator_change_requests
  FOR EACH ROW EXECUTE FUNCTION helixis_require_two_operator_change_approvals();

REVOKE ALL ON TABLE helixis_platform_organization_evidence FROM PUBLIC;
REVOKE ALL ON TABLE helixis_platform_organization_evidence_events FROM PUBLIC;
REVOKE ALL ON TABLE helixis_platform_operator_change_requests FROM PUBLIC;
REVOKE ALL ON TABLE helixis_platform_operator_change_approvals FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_reject_platform_evidence_event_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_validate_platform_operator_change_approval() FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_require_two_operator_change_approvals() FROM PUBLIC;
-- No application grants are added by this migration. DBA provisioning remains the
-- only way to mutate helixis_platform_operators until the separately reviewed API
-- workflow, deployment secrets, and operational controls are implemented.
