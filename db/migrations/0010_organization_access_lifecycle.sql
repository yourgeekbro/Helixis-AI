-- P57: append-only organization access lifecycle events and restricted status transitions.
-- Depends on 0008_oidc_sessions.sql and 0009_tenant_authorization.sql.
-- Membership changes and web-session revocation are performed atomically by the server repository.

CREATE TABLE IF NOT EXISTS helixis_organization_access_events (
  tenant_id TEXT NOT NULL,
  event_id UUID NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'INVITATION_CREATED','INVITATION_ACCEPTED','INVITATION_REVOKED',
    'MEMBERSHIP_SUSPENDED','MEMBERSHIP_REVOKED'
  )),
  actor_membership_id TEXT NOT NULL,
  actor_issuer TEXT NOT NULL CHECK (length(trim(actor_issuer)) BETWEEN 1 AND 512),
  actor_subject TEXT NOT NULL CHECK (length(trim(actor_subject)) BETWEEN 1 AND 512),
  target_membership_id TEXT,
  target_invitation_id TEXT,
  occurred_at TIMESTAMPTZ NOT NULL,
  event_data JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(event_data) = 'object'),
  PRIMARY KEY (tenant_id, event_id),
  FOREIGN KEY (tenant_id, actor_membership_id)
    REFERENCES helixis_organization_memberships (tenant_id, membership_id),
  FOREIGN KEY (tenant_id, target_membership_id)
    REFERENCES helixis_organization_memberships (tenant_id, membership_id),
  FOREIGN KEY (tenant_id, target_invitation_id)
    REFERENCES helixis_organization_invitations (tenant_id, invitation_id),
  CHECK (
    (event_type IN ('INVITATION_CREATED','INVITATION_ACCEPTED','INVITATION_REVOKED')
      AND target_invitation_id IS NOT NULL)
    OR
    (event_type IN ('MEMBERSHIP_SUSPENDED','MEMBERSHIP_REVOKED')
      AND target_membership_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS helixis_org_access_events_history_idx
  ON helixis_organization_access_events (tenant_id, occurred_at DESC, event_id DESC);

ALTER TABLE helixis_organization_access_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE helixis_organization_access_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS helixis_organization_access_events_tenant_policy
  ON helixis_organization_access_events;
CREATE POLICY helixis_organization_access_events_tenant_policy
  ON helixis_organization_access_events
  USING (tenant_id = current_setting('helixis.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true));

CREATE OR REPLACE FUNCTION helixis_reject_organization_access_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Organization access audit events are append-only';
END;
$$;
DROP TRIGGER IF EXISTS helixis_organization_access_events_immutable
  ON helixis_organization_access_events;
CREATE TRIGGER helixis_organization_access_events_immutable
  BEFORE UPDATE OR DELETE ON helixis_organization_access_events
  FOR EACH ROW EXECUTE FUNCTION helixis_reject_organization_access_event_mutation();

REVOKE ALL ON TABLE helixis_organization_access_events FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_reject_organization_access_event_mutation() FROM PUBLIC;

-- Extend the dedicated P55/P56 identity runtime role only as follows:
-- GRANT UPDATE (status, updated_at) ON helixis_organization_memberships TO helixis_auth_runtime;
-- GRANT UPDATE (status) ON helixis_organization_invitations TO helixis_auth_runtime;
-- GRANT SELECT, INSERT ON helixis_organization_access_events TO helixis_auth_runtime;
-- Existing P55 grant UPDATE (revoked_at) on helixis_web_sessions is used to revoke
-- all active sessions for an identity in the same transaction as membership offboarding.
-- Never grant broad table UPDATE, DELETE, TRUNCATE, ownership, superuser or BYPASSRLS.
