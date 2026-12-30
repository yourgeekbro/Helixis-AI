-- P81: controlled, tenant-authorized and independently approved OIDC provider lifecycle.
-- Provider credentials remain outside PostgreSQL. Only secret references are audited.

ALTER TABLE helixis_oidc_provider_registrations
  ADD COLUMN version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0);

ALTER TABLE helixis_oidc_provider_registrations
  DROP CONSTRAINT helixis_oidc_provider_registrations_status_check;
ALTER TABLE helixis_oidc_provider_registrations
  ADD CONSTRAINT helixis_oidc_provider_registrations_status_check
  CHECK (status IN ('DISABLED','PENDING_APPROVAL','ENABLED'));

ALTER TABLE helixis_organization_roles
  DROP CONSTRAINT helixis_organization_roles_permissions_check;
ALTER TABLE helixis_organization_roles
  ADD CONSTRAINT helixis_organization_roles_permissions_check CHECK (
    cardinality(permissions) <= 22 AND permissions <@ ARRAY[
      'platform.operations.manage','organization.profile.manage','organization.members.manage',
      'organization.facilities.manage','organization.roles.manage','organization.identity_providers.manage',
      'organization.audit.read','billing.manage','integration.registry.read','integration.registry.manage',
      'integration.connection.authorize','integration.credentials.rotate','integration.sync.read',
      'integration.audit.read','integration.metadata.read','developer.sandbox.manage',
      'clinical.patient_context.read','clinical.encounter.prepare','clinical.evidence.read',
      'clinical.evidence.review','clinical.audit.read'
    ]::TEXT[]
  );

UPDATE helixis_organization_roles
SET permissions = array_append(permissions, 'organization.identity_providers.manage')
WHERE system_managed = TRUE
  AND system_role IN ('ORGANIZATION_OWNER','ORGANIZATION_ADMIN')
  AND NOT ('organization.identity_providers.manage' = ANY(permissions));

CREATE TABLE helixis_oidc_provider_registration_events (
  event_id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  provider_version BIGINT NOT NULL CHECK (provider_version > 0),
  event_type TEXT NOT NULL CHECK (event_type IN (
    'MIGRATION_BASELINED','REGISTERED','CONFIGURATION_UPDATED','SECRET_REFERENCE_ROTATED',
    'ENABLE_REQUESTED','ENABLED','DISABLED'
  )),
  actor_membership_id TEXT,
  actor_issuer TEXT NOT NULL CHECK (length(trim(actor_issuer)) BETWEEN 1 AND 512),
  actor_subject TEXT NOT NULL CHECK (length(trim(actor_subject)) BETWEEN 1 AND 512),
  occurred_at TIMESTAMPTZ NOT NULL,
  rationale TEXT NOT NULL CHECK (length(trim(rationale)) BETWEEN 1 AND 2000),
  configuration_snapshot JSONB NOT NULL CHECK (jsonb_typeof(configuration_snapshot) = 'object'),
  FOREIGN KEY (tenant_id, provider_id)
    REFERENCES helixis_oidc_provider_registrations (tenant_id, provider_id),
  FOREIGN KEY (tenant_id, actor_membership_id)
    REFERENCES helixis_organization_memberships (tenant_id, membership_id)
);

CREATE INDEX helixis_oidc_provider_registration_events_history_idx
  ON helixis_oidc_provider_registration_events (tenant_id, provider_id, occurred_at DESC, event_id DESC);

-- Preserve the existence/configuration of pre-P81 registrations without inventing
-- a historical human actor. Such rows are explicitly marked as migration baselines.
INSERT INTO helixis_oidc_provider_registration_events (
  event_id, tenant_id, provider_id, provider_version, event_type,
  actor_issuer, actor_subject, occurred_at, rationale, configuration_snapshot
)
SELECT gen_random_uuid(), tenant_id, provider_id, version, 'MIGRATION_BASELINED',
       'system:migration', '0031_oidc_provider_admin_lifecycle', clock_timestamp(),
       'Existing provider record baselined; original provisioning actor was not recorded.',
       jsonb_build_object(
         'tenantId', tenant_id, 'providerId', provider_id, 'displayName', display_name,
         'status', status, 'version', version, 'issuerUrl', issuer_url, 'clientId', client_id,
         'redirectUri', redirect_uri, 'scopes', scopes,
         'allowedSigningAlgorithms', allowed_signing_algorithms,
         'maxAuthenticationAgeSeconds', max_authentication_age_seconds,
         'clientAuthentication', client_authentication,
         'clientSecretReference', client_secret_reference
       )
FROM helixis_oidc_provider_registrations;

ALTER TABLE helixis_oidc_provider_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE helixis_oidc_provider_registrations FORCE ROW LEVEL SECURITY;
CREATE POLICY helixis_oidc_provider_registrations_admin_tenant_policy
  ON helixis_oidc_provider_registrations
  FOR ALL
  USING (tenant_id = current_setting('helixis.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true));

ALTER TABLE helixis_oidc_provider_registration_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE helixis_oidc_provider_registration_events FORCE ROW LEVEL SECURITY;
CREATE POLICY helixis_oidc_provider_registration_events_tenant_policy
  ON helixis_oidc_provider_registration_events
  FOR ALL
  USING (tenant_id = current_setting('helixis.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true));

CREATE OR REPLACE FUNCTION helixis_validate_oidc_provider_admin_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  actor_membership_id TEXT;
  actor_issuer TEXT;
  actor_subject TEXT;
  rationale TEXT;
  actor_valid BOOLEAN := FALSE;
  session_is_superuser BOOLEAN := FALSE;
  configuration_changed BOOLEAN := FALSE;
  event_type TEXT;
  requester_issuer TEXT;
  requester_subject TEXT;
  actor_mfa_authenticated_at TEXT;
  actor_mfa_method TEXT;
BEGIN
  SELECT rolsuper INTO session_is_superuser
  FROM pg_roles WHERE rolname = session_user;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DISABLED' OR NEW.version <> 1 THEN
      RAISE EXCEPTION 'OIDC provider registrations must start DISABLED at version 1';
    END IF;
    event_type := 'REGISTERED';
  ELSE
    IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR
       NEW.provider_id IS DISTINCT FROM OLD.provider_id OR
       NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'OIDC provider identity and creation metadata are immutable';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'OIDC provider version must increase exactly once';
    END IF;

    configuration_changed :=
      ROW(NEW.display_name,NEW.issuer_url,NEW.client_id,NEW.redirect_uri,NEW.scopes,
          NEW.allowed_signing_algorithms,NEW.max_authentication_age_seconds,
          NEW.client_authentication,NEW.client_secret_reference)
      IS DISTINCT FROM
      ROW(OLD.display_name,OLD.issuer_url,OLD.client_id,OLD.redirect_uri,OLD.scopes,
          OLD.allowed_signing_algorithms,OLD.max_authentication_age_seconds,
          OLD.client_authentication,OLD.client_secret_reference);

    IF configuration_changed THEN
      IF NEW.status <> 'DISABLED' THEN
        RAISE EXCEPTION 'OIDC provider configuration changes must leave the provider DISABLED';
      END IF;
      IF NEW.client_secret_reference IS DISTINCT FROM OLD.client_secret_reference THEN
        event_type := 'SECRET_REFERENCE_ROTATED';
      ELSE
        event_type := 'CONFIGURATION_UPDATED';
      END IF;
    ELSIF OLD.status = 'DISABLED' AND NEW.status = 'PENDING_APPROVAL' THEN
      event_type := 'ENABLE_REQUESTED';
    ELSIF OLD.status = 'PENDING_APPROVAL' AND NEW.status = 'ENABLED' THEN
      event_type := 'ENABLED';
      SELECT e.actor_issuer,e.actor_subject INTO requester_issuer,requester_subject
      FROM helixis_oidc_provider_registration_events AS e
      WHERE e.tenant_id = OLD.tenant_id AND e.provider_id = OLD.provider_id
        AND e.provider_version = OLD.version AND e.event_type = 'ENABLE_REQUESTED'
      ORDER BY e.occurred_at DESC,e.event_id DESC LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'OIDC provider enable request is missing or stale';
      END IF;
    ELSIF OLD.status IN ('ENABLED','PENDING_APPROVAL') AND NEW.status = 'DISABLED' THEN
      event_type := 'DISABLED';
    ELSE
      RAISE EXCEPTION 'Invalid OIDC provider status transition';
    END IF;
  END IF;

  rationale := nullif(current_setting('helixis.oidc_provider_admin_rationale', true), '');
  actor_membership_id := nullif(current_setting('helixis.oidc_provider_admin_actor_membership_id', true), '');
  actor_issuer := nullif(current_setting('helixis.oidc_provider_admin_actor_issuer', true), '');
  actor_subject := nullif(current_setting('helixis.oidc_provider_admin_actor_subject', true), '');

  IF session_is_superuser THEN
    actor_membership_id := NULL;
    actor_issuer := 'database:privileged';
    actor_subject := session_user;
    rationale := COALESCE(rationale, 'Privileged database administration; application actor context not supplied.');
  ELSE
    actor_mfa_authenticated_at := nullif(current_setting('helixis.oidc_provider_admin_mfa_authenticated_at', true), '');
    actor_mfa_method := nullif(current_setting('helixis.oidc_provider_admin_mfa_method', true), '');
    IF current_setting('helixis.tenant_id', true) IS DISTINCT FROM NEW.tenant_id OR
       actor_membership_id IS NULL OR actor_issuer IS NULL OR actor_subject IS NULL OR
       rationale IS NULL OR length(trim(rationale)) < 10 OR length(rationale) > 2000 THEN
      RAISE EXCEPTION 'OIDC provider administration actor context is required';
    END IF;
    IF actor_mfa_authenticated_at IS NULL OR actor_mfa_method IS NULL OR
       actor_mfa_method NOT IN ('TOTP','WEBAUTHN','PASSKEY') OR
       actor_mfa_authenticated_at::timestamptz > clock_timestamp() OR
       actor_mfa_authenticated_at::timestamptz < clock_timestamp() - INTERVAL '10 minutes' THEN
      RAISE EXCEPTION 'OIDC provider administration requires recent MFA';
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM helixis_organization_memberships m
      JOIN helixis_organizations o ON o.tenant_id=m.tenant_id
      JOIN helixis_membership_roles mr ON mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id
      JOIN helixis_organization_roles r ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id
      WHERE m.tenant_id=NEW.tenant_id AND m.membership_id=actor_membership_id
        AND m.issuer=actor_issuer AND m.subject=actor_subject
        AND m.status='ACTIVE' AND o.status='ACTIVE' AND r.status='ACTIVE'
        AND 'organization.identity_providers.manage' = ANY(r.permissions)
    ) INTO actor_valid;
    IF NOT actor_valid THEN
      RAISE EXCEPTION 'OIDC provider administration requires an active tenant member with organization.identity_providers.manage';
    END IF;

    IF event_type = 'ENABLED' AND
       requester_issuer = actor_issuer AND requester_subject = actor_subject THEN
      RAISE EXCEPTION 'OIDC provider enable approval must be performed by a different identity';
    END IF;
  END IF;

  PERFORM set_config('helixis.oidc_provider_admin_event_type', event_type, true);
  PERFORM set_config('helixis.oidc_provider_admin_actor_membership_id', COALESCE(actor_membership_id,''), true);
  PERFORM set_config('helixis.oidc_provider_admin_actor_issuer', actor_issuer, true);
  PERFORM set_config('helixis.oidc_provider_admin_actor_subject', actor_subject, true);
  PERFORM set_config('helixis.oidc_provider_admin_rationale', rationale, true);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION helixis_append_oidc_provider_admin_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO helixis_oidc_provider_registration_events (
    event_id, tenant_id, provider_id, provider_version, event_type,
    actor_membership_id, actor_issuer, actor_subject, occurred_at, rationale,
    configuration_snapshot
  ) VALUES (
    gen_random_uuid(), NEW.tenant_id, NEW.provider_id, NEW.version,
    current_setting('helixis.oidc_provider_admin_event_type', true),
    nullif(current_setting('helixis.oidc_provider_admin_actor_membership_id', true),''),
    current_setting('helixis.oidc_provider_admin_actor_issuer', true),
    current_setting('helixis.oidc_provider_admin_actor_subject', true),
    clock_timestamp(),
    current_setting('helixis.oidc_provider_admin_rationale', true),
    to_jsonb(NEW)
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION helixis_reject_oidc_provider_admin_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'OIDC provider administration events are append-only';
END;
$$;

CREATE TRIGGER helixis_oidc_provider_admin_validate
  BEFORE INSERT OR UPDATE ON helixis_oidc_provider_registrations
  FOR EACH ROW EXECUTE FUNCTION helixis_validate_oidc_provider_admin_write();
CREATE TRIGGER helixis_oidc_provider_admin_audit
  AFTER INSERT OR UPDATE ON helixis_oidc_provider_registrations
  FOR EACH ROW EXECUTE FUNCTION helixis_append_oidc_provider_admin_event();
CREATE TRIGGER helixis_oidc_provider_admin_events_immutable
  BEFORE UPDATE OR DELETE ON helixis_oidc_provider_registration_events
  FOR EACH ROW EXECUTE FUNCTION helixis_reject_oidc_provider_admin_event_mutation();

REVOKE ALL ON TABLE helixis_oidc_provider_registration_events FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_validate_oidc_provider_admin_write() FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_append_oidc_provider_admin_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_reject_oidc_provider_admin_event_mutation() FROM PUBLIC;

-- Institution DBA grants for the controlled administration runtime, applied only
-- after reviewing the application role and deployment boundary:
-- GRANT SELECT,INSERT ON helixis_oidc_provider_registrations TO helixis_auth_runtime;
-- GRANT UPDATE (display_name,issuer_url,client_id,redirect_uri,scopes,
--   allowed_signing_algorithms,max_authentication_age_seconds,client_authentication,
--   client_secret_reference,status,version,updated_at)
--   ON helixis_oidc_provider_registrations TO helixis_auth_runtime;
-- GRANT SELECT ON helixis_oidc_provider_registration_events TO helixis_auth_runtime;
-- Do not grant INSERT/UPDATE/DELETE on the event ledger. Its SECURITY DEFINER trigger
-- writes immutable snapshots after validating the actor's live tenant permission.
