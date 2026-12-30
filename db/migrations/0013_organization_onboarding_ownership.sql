-- P61: organization verification, platform review and two-party ownership transfer.
-- Platform operator rows are provisioned only by an out-of-band database administrator.
-- The application runtime receives SELECT only on the operator allowlist.

ALTER TABLE helixis_organizations
  ADD COLUMN IF NOT EXISTS review_decision TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (review_decision IN ('PENDING','APPROVED','REJECTED','NOT_REQUIRED')),
  ADD COLUMN IF NOT EXISTS review_reason TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewed_by_issuer TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_by_subject TEXT;

UPDATE helixis_organizations SET review_decision=CASE
  WHEN status IN ('ACTIVE','SUSPENDED') THEN 'APPROVED' WHEN status='CLOSED' THEN 'NOT_REQUIRED' ELSE 'PENDING' END
WHERE review_decision='PENDING';

CREATE TABLE IF NOT EXISTS helixis_platform_operators (
  issuer TEXT NOT NULL CHECK (length(trim(issuer)) BETWEEN 1 AND 512),
  subject TEXT NOT NULL CHECK (length(trim(subject)) BETWEEN 1 AND 512),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','SUSPENDED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (issuer,subject)
);


-- A small platform-only queue mirrors pending organization metadata because tenant
-- RLS intentionally prevents a global platform query against helixis_organizations.
CREATE TABLE IF NOT EXISTS helixis_platform_organization_review_queue (
  tenant_id TEXT PRIMARY KEY REFERENCES helixis_organizations(tenant_id),
  name TEXT NOT NULL,
  organization_type TEXT NOT NULL,
  owner_issuer TEXT NOT NULL,
  owner_subject TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);
INSERT INTO helixis_platform_organization_review_queue(tenant_id,name,organization_type,owner_issuer,owner_subject,created_at)
SELECT tenant_id,name,organization_type,owner_issuer,owner_subject,created_at
FROM helixis_organizations WHERE status='PENDING_REVIEW'
ON CONFLICT (tenant_id) DO NOTHING;
REVOKE ALL ON TABLE helixis_platform_organization_review_queue FROM PUBLIC;

CREATE TABLE IF NOT EXISTS helixis_platform_organization_review_events (
  event_id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES helixis_organizations(tenant_id),
  event_type TEXT NOT NULL CHECK (event_type IN ('ORGANIZATION_APPROVED','ORGANIZATION_REJECTED')),
  actor_issuer TEXT NOT NULL,
  actor_subject TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 2000),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS helixis_platform_org_review_history_idx
  ON helixis_platform_organization_review_events (tenant_id,occurred_at DESC,event_id DESC);

CREATE OR REPLACE FUNCTION helixis_reject_platform_review_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Platform organization review events are append-only';
END;
$$;
DROP TRIGGER IF EXISTS helixis_platform_review_events_immutable
  ON helixis_platform_organization_review_events;
CREATE TRIGGER helixis_platform_review_events_immutable
  BEFORE UPDATE OR DELETE ON helixis_platform_organization_review_events
  FOR EACH ROW EXECUTE FUNCTION helixis_reject_platform_review_event_mutation();

REVOKE ALL ON TABLE helixis_platform_operators FROM PUBLIC;
REVOKE ALL ON TABLE helixis_platform_organization_review_events FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_reject_platform_review_event_mutation() FROM PUBLIC;

-- Provision active platform operators only through a controlled DBA change:
-- INSERT INTO helixis_platform_operators (issuer,subject,status)
-- VALUES ('https://institution-approved-idp.example','platform-operator-subject','ACTIVE');
-- Runtime access is intentionally narrow and global-platform scoped:
-- GRANT SELECT ON helixis_platform_operators TO helixis_auth_runtime;
-- GRANT SELECT,INSERT,DELETE ON helixis_platform_organization_review_queue TO helixis_auth_runtime;
-- GRANT SELECT,INSERT ON helixis_platform_organization_review_events TO helixis_auth_runtime;
-- GRANT UPDATE (status,review_decision,review_reason,reviewed_at,reviewed_by_issuer,reviewed_by_subject)
--   ON helixis_organizations TO helixis_auth_runtime;

CREATE TABLE IF NOT EXISTS helixis_organization_ownership_transfers (
  tenant_id TEXT NOT NULL,
  transfer_id UUID NOT NULL,
  requested_by_membership_id TEXT NOT NULL,
  target_membership_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING','ACCEPTED','CANCELLED','EXPIRED')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  resolved_at TIMESTAMPTZ,
  PRIMARY KEY (tenant_id,transfer_id),
  FOREIGN KEY (tenant_id) REFERENCES helixis_organizations(tenant_id),
  FOREIGN KEY (tenant_id,requested_by_membership_id)
    REFERENCES helixis_organization_memberships(tenant_id,membership_id),
  FOREIGN KEY (tenant_id,target_membership_id)
    REFERENCES helixis_organization_memberships(tenant_id,membership_id),
  CHECK (requested_by_membership_id <> target_membership_id),
  CHECK ((status='PENDING' AND resolved_at IS NULL) OR (status<>'PENDING' AND resolved_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS helixis_org_one_pending_owner_transfer_idx
  ON helixis_organization_ownership_transfers(tenant_id) WHERE status='PENDING';

ALTER TABLE helixis_organization_ownership_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE helixis_organization_ownership_transfers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS helixis_org_ownership_transfers_tenant_policy
  ON helixis_organization_ownership_transfers;
CREATE POLICY helixis_org_ownership_transfers_tenant_policy
  ON helixis_organization_ownership_transfers
  USING (tenant_id=current_setting('helixis.tenant_id',true))
  WITH CHECK (tenant_id=current_setting('helixis.tenant_id',true));

ALTER TABLE helixis_organization_access_events
  DROP CONSTRAINT IF EXISTS helixis_org_access_event_type_check;
ALTER TABLE helixis_organization_access_events
  ADD CONSTRAINT helixis_org_access_event_type_check CHECK (event_type IN (
    'INVITATION_CREATED','INVITATION_ACCEPTED','INVITATION_REVOKED',
    'MEMBERSHIP_SUSPENDED','MEMBERSHIP_REVOKED',
    'FACILITY_CREATED','FACILITY_SUSPENDED','FACILITY_REACTIVATED',
    'MEMBERSHIP_FACILITIES_CHANGED',
    'ROLE_CREATED','ROLE_UPDATED','ROLE_RETIRED','MEMBERSHIP_ROLES_CHANGED',
    'OWNERSHIP_TRANSFER_REQUESTED','OWNERSHIP_TRANSFER_ACCEPTED','OWNERSHIP_TRANSFER_CANCELLED'
  ));
ALTER TABLE helixis_organization_access_events
  DROP CONSTRAINT IF EXISTS helixis_org_access_event_target_check;
ALTER TABLE helixis_organization_access_events
  ADD CONSTRAINT helixis_org_access_event_target_check CHECK (
    (event_type IN ('INVITATION_CREATED','INVITATION_REVOKED')
      AND target_invitation_id IS NOT NULL AND target_membership_id IS NULL AND target_facility_id IS NULL AND target_role_id IS NULL)
    OR (event_type='INVITATION_ACCEPTED'
      AND target_invitation_id IS NOT NULL AND target_facility_id IS NULL AND target_role_id IS NULL)
    OR (event_type IN ('MEMBERSHIP_SUSPENDED','MEMBERSHIP_REVOKED','MEMBERSHIP_FACILITIES_CHANGED','MEMBERSHIP_ROLES_CHANGED',
      'OWNERSHIP_TRANSFER_REQUESTED','OWNERSHIP_TRANSFER_ACCEPTED','OWNERSHIP_TRANSFER_CANCELLED')
      AND target_membership_id IS NOT NULL AND target_invitation_id IS NULL AND target_facility_id IS NULL AND target_role_id IS NULL)
    OR (event_type IN ('FACILITY_CREATED','FACILITY_SUSPENDED','FACILITY_REACTIVATED')
      AND target_facility_id IS NOT NULL AND target_membership_id IS NULL AND target_invitation_id IS NULL AND target_role_id IS NULL)
    OR (event_type IN ('ROLE_CREATED','ROLE_UPDATED','ROLE_RETIRED')
      AND target_role_id IS NOT NULL AND target_membership_id IS NULL AND target_invitation_id IS NULL AND target_facility_id IS NULL)
  );

-- Tenant runtime additions. Ownership transfer writes are tenant-RLS scoped.
-- GRANT SELECT,INSERT,UPDATE (status,resolved_at) ON helixis_organization_ownership_transfers TO helixis_auth_runtime;
-- Existing membership-role INSERT/DELETE and organization owner-column UPDATE grants
-- must be provisioned narrowly by an institution-approved DBA after reviewing this migration.
