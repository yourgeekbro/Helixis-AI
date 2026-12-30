-- P56: durable tenant, facility, membership, role and invitation authorization.
-- Tenant-owned tables enforce transaction-local tenant scope with forced RLS.
-- This schema contains control-plane metadata only, never clinical records or credentials.

CREATE TABLE IF NOT EXISTS helixis_organizations (
  tenant_id TEXT PRIMARY KEY CHECK (length(trim(tenant_id)) BETWEEN 1 AND 128),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  organization_type TEXT NOT NULL CHECK (organization_type IN ('HOSPITAL','HEALTHCARE_NETWORK','DEVELOPER','PARTNER')),
  status TEXT NOT NULL CHECK (status IN ('PENDING_REVIEW','ACTIVE','SUSPENDED','CLOSED')),
  owner_issuer TEXT NOT NULL CHECK (length(trim(owner_issuer)) BETWEEN 1 AND 512),
  owner_subject TEXT NOT NULL CHECK (length(trim(owner_subject)) BETWEEN 1 AND 512),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS helixis_organization_facilities (
  tenant_id TEXT NOT NULL,
  facility_id TEXT NOT NULL CHECK (length(trim(facility_id)) BETWEEN 1 AND 128),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','SUSPENDED','CLOSED')),
  time_zone TEXT NOT NULL CHECK (length(trim(time_zone)) BETWEEN 1 AND 80),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, facility_id),
  FOREIGN KEY (tenant_id) REFERENCES helixis_organizations (tenant_id)
);
CREATE TABLE IF NOT EXISTS helixis_organization_roles (
  tenant_id TEXT NOT NULL,
  role_id TEXT NOT NULL CHECK (length(trim(role_id)) BETWEEN 1 AND 128),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  permissions TEXT[] NOT NULL CHECK (
    cardinality(permissions) <= 21 AND permissions <@ ARRAY[
      'platform.operations.manage','organization.profile.manage','organization.members.manage',
      'organization.facilities.manage','organization.roles.manage','organization.audit.read',
      'billing.manage','integration.registry.read','integration.registry.manage',
      'integration.connection.authorize','integration.credentials.rotate','integration.sync.read',
      'integration.audit.read','integration.metadata.read','developer.sandbox.manage',
      'clinical.patient_context.read','clinical.encounter.prepare','clinical.evidence.read',
      'clinical.evidence.review','clinical.audit.read'
    ]::TEXT[]
  ),
  system_role TEXT CHECK (system_role IS NULL OR system_role IN (
    'ORGANIZATION_OWNER','ORGANIZATION_ADMIN','INTEGRATION_ADMIN','DEVELOPER',
    'CLINICIAN','CLINICAL_REVIEWER','AUDITOR'
  )),
  system_managed BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','RETIRED')),
  PRIMARY KEY (tenant_id, role_id),
  FOREIGN KEY (tenant_id) REFERENCES helixis_organizations (tenant_id)
);
CREATE TABLE IF NOT EXISTS helixis_organization_memberships (
  tenant_id TEXT NOT NULL,
  membership_id TEXT NOT NULL CHECK (length(trim(membership_id)) BETWEEN 1 AND 128),
  issuer TEXT NOT NULL CHECK (length(trim(issuer)) BETWEEN 1 AND 512),
  subject TEXT NOT NULL CHECK (length(trim(subject)) BETWEEN 1 AND 512),
  status TEXT NOT NULL CHECK (status IN ('INVITED','ACTIVE','SUSPENDED','REVOKED')),
  invited_by_issuer TEXT,
  invited_by_subject TEXT,
  joined_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, membership_id),
  UNIQUE (tenant_id, issuer, subject),
  FOREIGN KEY (tenant_id) REFERENCES helixis_organizations (tenant_id),
  CHECK ((invited_by_issuer IS NULL) = (invited_by_subject IS NULL))
);
CREATE TABLE IF NOT EXISTS helixis_membership_roles (
  tenant_id TEXT NOT NULL,
  membership_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  PRIMARY KEY (tenant_id, membership_id, role_id),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES helixis_organization_memberships (tenant_id, membership_id),
  FOREIGN KEY (tenant_id, role_id) REFERENCES helixis_organization_roles (tenant_id, role_id)
);
CREATE TABLE IF NOT EXISTS helixis_membership_facilities (
  tenant_id TEXT NOT NULL,
  membership_id TEXT NOT NULL,
  facility_id TEXT NOT NULL,
  PRIMARY KEY (tenant_id, membership_id, facility_id),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES helixis_organization_memberships (tenant_id, membership_id),
  FOREIGN KEY (tenant_id, facility_id) REFERENCES helixis_organization_facilities (tenant_id, facility_id)
);
CREATE TABLE IF NOT EXISTS helixis_organization_invitations (
  tenant_id TEXT NOT NULL,
  invitation_id TEXT NOT NULL CHECK (length(trim(invitation_id)) BETWEEN 1 AND 128),
  normalized_email TEXT NOT NULL CHECK (length(trim(normalized_email)) BETWEEN 3 AND 254),
  token_digest TEXT NOT NULL CHECK (token_digest ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL CHECK (status IN ('PENDING','ACCEPTED','REVOKED','EXPIRED')),
  invited_by_issuer TEXT NOT NULL CHECK (length(trim(invited_by_issuer)) BETWEEN 1 AND 512),
  invited_by_subject TEXT NOT NULL CHECK (length(trim(invited_by_subject)) BETWEEN 1 AND 512),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  accepted_issuer TEXT,
  accepted_subject TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, invitation_id),
  UNIQUE (tenant_id, token_digest),
  FOREIGN KEY (tenant_id) REFERENCES helixis_organizations (tenant_id),
  CHECK (
    (status = 'ACCEPTED' AND accepted_at IS NOT NULL AND accepted_issuer IS NOT NULL AND accepted_subject IS NOT NULL)
    OR (status <> 'ACCEPTED' AND accepted_at IS NULL AND accepted_issuer IS NULL AND accepted_subject IS NULL)
  )
);
CREATE TABLE IF NOT EXISTS helixis_invitation_roles (
  tenant_id TEXT NOT NULL,
  invitation_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  PRIMARY KEY (tenant_id, invitation_id, role_id),
  FOREIGN KEY (tenant_id, invitation_id) REFERENCES helixis_organization_invitations (tenant_id, invitation_id),
  FOREIGN KEY (tenant_id, role_id) REFERENCES helixis_organization_roles (tenant_id, role_id)
);
CREATE TABLE IF NOT EXISTS helixis_invitation_facilities (
  tenant_id TEXT NOT NULL,
  invitation_id TEXT NOT NULL,
  facility_id TEXT NOT NULL,
  PRIMARY KEY (tenant_id, invitation_id, facility_id),
  FOREIGN KEY (tenant_id, invitation_id) REFERENCES helixis_organization_invitations (tenant_id, invitation_id),
  FOREIGN KEY (tenant_id, facility_id) REFERENCES helixis_organization_facilities (tenant_id, facility_id)
);

CREATE INDEX IF NOT EXISTS helixis_memberships_identity_idx
  ON helixis_organization_memberships (issuer, subject, tenant_id);
CREATE INDEX IF NOT EXISTS helixis_memberships_tenant_status_idx
  ON helixis_organization_memberships (tenant_id, status);
CREATE INDEX IF NOT EXISTS helixis_facilities_tenant_status_idx
  ON helixis_organization_facilities (tenant_id, status);
CREATE INDEX IF NOT EXISTS helixis_invitations_expiry_idx
  ON helixis_organization_invitations (tenant_id, expires_at) WHERE status = 'PENDING';

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'helixis_organizations','helixis_organization_facilities','helixis_organization_roles',
    'helixis_organization_memberships','helixis_membership_roles','helixis_membership_facilities',
    'helixis_organization_invitations','helixis_invitation_roles','helixis_invitation_facilities'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', table_name || '_tenant_policy', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = current_setting(''helixis.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''helixis.tenant_id'', true))',
      table_name || '_tenant_policy', table_name
    );
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC', table_name);
  END LOOP;
END;
$$;

-- Dedicated identity runtime role: non-owner, NOSUPERUSER, NOBYPASSRLS.
-- Each request transaction must set helixis.tenant_id from verified server context.
-- No UPDATE/DELETE rights on organizations, facilities, roles or memberships.
-- Invitation updates are restricted to the one-time acceptance state fields.
-- Example grants:
-- GRANT USAGE ON SCHEMA public TO helixis_auth_runtime;
-- GRANT SELECT, INSERT ON helixis_organizations, helixis_organization_facilities,
--   helixis_organization_roles, helixis_organization_memberships, helixis_membership_roles,
--   helixis_membership_facilities, helixis_organization_invitations,
--   helixis_invitation_roles, helixis_invitation_facilities TO helixis_auth_runtime;
-- GRANT UPDATE (status, accepted_at, accepted_issuer, accepted_subject)
--   ON helixis_organization_invitations TO helixis_auth_runtime;
