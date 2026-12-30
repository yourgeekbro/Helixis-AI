-- P59: facility lifecycle and membership facility-scope administration.
-- Depends on 0009_tenant_authorization.sql and 0010_organization_access_lifecycle.sql.
-- Access events remain append-only and tenant-RLS protected.

ALTER TABLE helixis_organization_access_events
  ADD COLUMN IF NOT EXISTS target_facility_id TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'helixis_org_access_events_facility_fk'
      AND conrelid = 'helixis_organization_access_events'::regclass
  ) THEN
    ALTER TABLE helixis_organization_access_events
      ADD CONSTRAINT helixis_org_access_events_facility_fk
      FOREIGN KEY (tenant_id, target_facility_id)
      REFERENCES helixis_organization_facilities (tenant_id, facility_id);
  END IF;
END;
$$;

-- Replace the P57 event-shape checks while preserving every existing event.
DO $$
DECLARE item RECORD;
BEGIN
  FOR item IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'helixis_organization_access_events'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) LIKE '%INVITATION_CREATED%'
        OR (
          pg_get_constraintdef(oid) LIKE '%target_invitation_id%'
          AND pg_get_constraintdef(oid) LIKE '%target_membership_id%'
        )
      )
  LOOP
    EXECUTE format(
      'ALTER TABLE helixis_organization_access_events DROP CONSTRAINT %I',
      item.conname
    );
  END LOOP;
END;
$$;

ALTER TABLE helixis_organization_access_events
  ADD CONSTRAINT helixis_org_access_event_type_check CHECK (event_type IN (
    'INVITATION_CREATED','INVITATION_ACCEPTED','INVITATION_REVOKED',
    'MEMBERSHIP_SUSPENDED','MEMBERSHIP_REVOKED',
    'FACILITY_CREATED','FACILITY_SUSPENDED','FACILITY_REACTIVATED',
    'MEMBERSHIP_FACILITIES_CHANGED'
  ));

ALTER TABLE helixis_organization_access_events
  ADD CONSTRAINT helixis_org_access_event_target_check CHECK (
    (
      event_type IN ('INVITATION_CREATED','INVITATION_REVOKED')
      AND target_invitation_id IS NOT NULL
      AND target_membership_id IS NULL
      AND target_facility_id IS NULL
    )
    OR
    (
      event_type = 'INVITATION_ACCEPTED'
      AND target_invitation_id IS NOT NULL
      AND target_facility_id IS NULL
    )
    OR
    (
      event_type IN ('MEMBERSHIP_SUSPENDED','MEMBERSHIP_REVOKED','MEMBERSHIP_FACILITIES_CHANGED')
      AND target_membership_id IS NOT NULL
      AND target_invitation_id IS NULL
      AND target_facility_id IS NULL
    )
    OR
    (
      event_type IN ('FACILITY_CREATED','FACILITY_SUSPENDED','FACILITY_REACTIVATED')
      AND target_facility_id IS NOT NULL
      AND target_membership_id IS NULL
      AND target_invitation_id IS NULL
    )
  );

CREATE INDEX IF NOT EXISTS helixis_org_access_events_facility_history_idx
  ON helixis_organization_access_events (tenant_id, target_facility_id, occurred_at DESC)
  WHERE target_facility_id IS NOT NULL;

-- Provision only these additional capabilities on the dedicated runtime role:
-- GRANT UPDATE (status, updated_at) ON helixis_organization_facilities TO helixis_auth_runtime;
-- GRANT DELETE ON helixis_membership_facilities TO helixis_auth_runtime;
-- Do not grant broad facility UPDATE, membership UPDATE, audit mutation, TRUNCATE,
-- ownership, superuser or BYPASSRLS. Facility and grant tables retain forced tenant RLS.
