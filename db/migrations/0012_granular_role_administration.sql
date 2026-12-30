-- P60: tenant custom-role lifecycle and membership role assignment audit.
-- Depends on P56 tenant authorization and P57-P59 append-only access events.

ALTER TABLE helixis_organization_access_events
  ADD COLUMN IF NOT EXISTS target_role_id TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname='helixis_org_access_events_role_fk'
      AND conrelid='helixis_organization_access_events'::regclass
  ) THEN
    ALTER TABLE helixis_organization_access_events
      ADD CONSTRAINT helixis_org_access_events_role_fk
      FOREIGN KEY (tenant_id,target_role_id)
      REFERENCES helixis_organization_roles (tenant_id,role_id);
  END IF;
END;
$$;

ALTER TABLE helixis_organization_access_events
  DROP CONSTRAINT IF EXISTS helixis_org_access_event_type_check;
ALTER TABLE helixis_organization_access_events
  ADD CONSTRAINT helixis_org_access_event_type_check CHECK (event_type IN (
    'INVITATION_CREATED','INVITATION_ACCEPTED','INVITATION_REVOKED',
    'MEMBERSHIP_SUSPENDED','MEMBERSHIP_REVOKED',
    'FACILITY_CREATED','FACILITY_SUSPENDED','FACILITY_REACTIVATED',
    'MEMBERSHIP_FACILITIES_CHANGED',
    'ROLE_CREATED','ROLE_UPDATED','ROLE_RETIRED','MEMBERSHIP_ROLES_CHANGED'
  ));

ALTER TABLE helixis_organization_access_events
  DROP CONSTRAINT IF EXISTS helixis_org_access_event_target_check;
ALTER TABLE helixis_organization_access_events
  ADD CONSTRAINT helixis_org_access_event_target_check CHECK (
    (event_type IN ('INVITATION_CREATED','INVITATION_REVOKED')
      AND target_invitation_id IS NOT NULL AND target_membership_id IS NULL AND target_facility_id IS NULL AND target_role_id IS NULL)
    OR (event_type='INVITATION_ACCEPTED'
      AND target_invitation_id IS NOT NULL AND target_facility_id IS NULL AND target_role_id IS NULL)
    OR (event_type IN ('MEMBERSHIP_SUSPENDED','MEMBERSHIP_REVOKED','MEMBERSHIP_FACILITIES_CHANGED','MEMBERSHIP_ROLES_CHANGED')
      AND target_membership_id IS NOT NULL AND target_invitation_id IS NULL AND target_facility_id IS NULL AND target_role_id IS NULL)
    OR (event_type IN ('FACILITY_CREATED','FACILITY_SUSPENDED','FACILITY_REACTIVATED')
      AND target_facility_id IS NOT NULL AND target_membership_id IS NULL AND target_invitation_id IS NULL AND target_role_id IS NULL)
    OR (event_type IN ('ROLE_CREATED','ROLE_UPDATED','ROLE_RETIRED')
      AND target_role_id IS NOT NULL AND target_membership_id IS NULL AND target_invitation_id IS NULL AND target_facility_id IS NULL)
  );

CREATE INDEX IF NOT EXISTS helixis_org_access_events_role_history_idx
  ON helixis_organization_access_events (tenant_id,target_role_id,occurred_at DESC)
  WHERE target_role_id IS NOT NULL;

-- Role records remain tenant-RLS protected. Custom role updates are restricted
-- to the specific mutable columns; system-managed roles cannot be changed.
-- GRANT UPDATE (name,permissions,status) ON helixis_organization_roles TO helixis_auth_runtime;
-- No DELETE grant: role retirement is an audited status transition.

-- Dedicated runtime role additions (apply only after institution-approved role provisioning):
-- GRANT UPDATE (name,permissions,status) ON helixis_organization_roles TO helixis_auth_runtime;
-- GRANT DELETE ON helixis_membership_roles TO helixis_auth_runtime;
-- Existing SELECT/INSERT grants on role tables remain tenant-RLS constrained.
