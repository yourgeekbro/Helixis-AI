-- P90: SAML provider lifecycle administration, actor attribution and approval separation.
-- Reuses the existing organization.identity_providers.manage permission and
-- the tenant-local helixis.tenant_id isolation contract.

ALTER TABLE public.helixis_saml_provider_registration_events
  ADD COLUMN actor_membership_id TEXT,
  ADD CONSTRAINT helixis_saml_provider_events_actor_membership_fk
    FOREIGN KEY (tenant_id, actor_membership_id)
    REFERENCES public.helixis_organization_memberships (tenant_id, membership_id);

ALTER TABLE public.helixis_organization_roles
  DROP CONSTRAINT helixis_organization_roles_permissions_check;
ALTER TABLE public.helixis_organization_roles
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

UPDATE public.helixis_organization_roles
SET permissions = array_append(permissions, 'organization.identity_providers.manage')
WHERE system_managed = TRUE
  AND system_role IN ('ORGANIZATION_OWNER','ORGANIZATION_ADMIN')
  AND NOT ('organization.identity_providers.manage' = ANY(permissions));

CREATE OR REPLACE FUNCTION public.helixis_validate_saml_provider_admin_write()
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
  actor_mfa_at TEXT;
  actor_mfa_method TEXT;
  requester_membership_id TEXT;
  actor_valid BOOLEAN := FALSE;
  is_superuser BOOLEAN := FALSE;
  event_type TEXT;
  configuration_changed BOOLEAN := FALSE;
BEGIN
  SELECT rolsuper INTO is_superuser FROM pg_roles WHERE rolname = session_user;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DISABLED' OR NEW.version <> 1 THEN
      RAISE EXCEPTION 'SAML provider registrations must start DISABLED at version 1';
    END IF;
    event_type := 'REGISTERED';
  ELSE
    IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'SAML provider identity and creation metadata are immutable';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'SAML provider version must increase exactly once';
    END IF;
    IF NEW.updated_at <= OLD.updated_at THEN
      RAISE EXCEPTION 'SAML provider updated_at must advance on every mutation';
    END IF;

    configuration_changed :=
      ROW(NEW.display_name,NEW.idp_entity_id,NEW.idp_sso_url,NEW.idp_sso_binding,
          NEW.sp_entity_id,NEW.acs_url,NEW.allow_assertion_signature,NEW.allow_response_signature,
          NEW.authn_requests_signed,NEW.allowed_name_id_formats,NEW.max_authentication_age_seconds)
      IS DISTINCT FROM
      ROW(OLD.display_name,OLD.idp_entity_id,OLD.idp_sso_url,OLD.idp_sso_binding,
          OLD.sp_entity_id,OLD.acs_url,OLD.allow_assertion_signature,OLD.allow_response_signature,
          OLD.authn_requests_signed,OLD.allowed_name_id_formats,OLD.max_authentication_age_seconds);

    IF configuration_changed THEN
      IF NEW.status <> 'DISABLED' THEN
        RAISE EXCEPTION 'SAML provider configuration changes must leave provider DISABLED';
      END IF;
      event_type := 'CONFIGURATION_UPDATED';
    ELSIF OLD.status = 'DISABLED' AND NEW.status = 'PENDING_APPROVAL' THEN
      event_type := 'ENABLE_REQUESTED';
    ELSIF OLD.status = 'PENDING_APPROVAL' AND NEW.status = 'ENABLED' THEN
      event_type := 'ENABLED';
      SELECT e.actor_membership_id
        INTO requester_membership_id
      FROM public.helixis_saml_provider_registration_events e
      WHERE e.tenant_id=OLD.tenant_id AND e.provider_id=OLD.provider_id
        AND e.provider_version=OLD.version AND e.event_type='ENABLE_REQUESTED'
      ORDER BY e.occurred_at DESC,e.event_id DESC LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'SAML enable request is missing or stale';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.helixis_saml_provider_signing_certificates c
        WHERE c.tenant_id=OLD.tenant_id AND c.provider_id=OLD.provider_id
          AND c.status IN ('TRUSTED','RETIRING')
          AND c.not_before <= clock_timestamp() AND c.not_after > clock_timestamp()
      ) THEN
        RAISE EXCEPTION 'SAML provider cannot be enabled without a currently valid trusted IdP certificate';
      END IF;
    ELSIF OLD.status IN ('ENABLED','PENDING_APPROVAL') AND NEW.status='DISABLED' THEN
      event_type := 'DISABLED';
    ELSE
      RAISE EXCEPTION 'Invalid SAML provider lifecycle transition';
    END IF;
  END IF;

  rationale := nullif(current_setting('helixis.saml_provider_admin_rationale',true),'');
  actor_membership_id := nullif(current_setting('helixis.saml_provider_admin_actor_membership_id',true),'');
  actor_issuer := nullif(current_setting('helixis.saml_provider_admin_actor_issuer',true),'');
  actor_subject := nullif(current_setting('helixis.saml_provider_admin_actor_subject',true),'');

  IF is_superuser THEN
    actor_membership_id := NULL;
    actor_issuer := 'database:privileged';
    actor_subject := session_user;
    rationale := COALESCE(rationale,'Privileged database administration; application actor context not supplied.');
  ELSE
    actor_mfa_at := nullif(current_setting('helixis.saml_provider_admin_mfa_authenticated_at',true),'');
    actor_mfa_method := nullif(current_setting('helixis.saml_provider_admin_mfa_method',true),'');
    IF current_setting('helixis.tenant_id',true) IS DISTINCT FROM NEW.tenant_id
       OR actor_membership_id IS NULL OR actor_issuer IS NULL OR actor_subject IS NULL
       OR rationale IS NULL OR length(trim(rationale)) < 10 OR length(rationale) > 2000 THEN
      RAISE EXCEPTION 'SAML provider administration actor context is required';
    END IF;
    IF actor_mfa_at IS NULL OR actor_mfa_method IS NULL OR actor_mfa_method NOT IN ('TOTP','WEBAUTHN','PASSKEY')
       OR actor_mfa_at::timestamptz > clock_timestamp()
       OR actor_mfa_at::timestamptz < clock_timestamp() - INTERVAL '10 minutes' THEN
      RAISE EXCEPTION 'SAML provider administration requires recent MFA';
    END IF;
    SELECT EXISTS (
      SELECT 1
      FROM public.helixis_organization_memberships m
      JOIN public.helixis_organizations o ON o.tenant_id=m.tenant_id
      JOIN public.helixis_membership_roles mr
        ON mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id
      JOIN public.helixis_organization_roles r
        ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id
      WHERE m.tenant_id=NEW.tenant_id AND m.membership_id=actor_membership_id
        AND m.issuer=actor_issuer AND m.subject=actor_subject
        AND m.status='ACTIVE' AND o.status='ACTIVE' AND r.status='ACTIVE'
        AND 'organization.identity_providers.manage'=ANY(r.permissions)
    ) INTO actor_valid;
    IF NOT actor_valid THEN
      RAISE EXCEPTION 'SAML provider administration requires an active authorized tenant member';
    END IF;
    IF event_type='ENABLED' AND requester_membership_id IS NOT NULL
       AND requester_membership_id=actor_membership_id THEN
      RAISE EXCEPTION 'SAML provider enable approval must be performed by a different tenant membership';
    END IF;
  END IF;

  PERFORM set_config('helixis.saml_provider_admin_event_type',event_type,true);
  PERFORM set_config('helixis.saml_provider_admin_actor_membership_id',COALESCE(actor_membership_id,''),true);
  PERFORM set_config('helixis.saml_provider_admin_actor_issuer',actor_issuer,true);
  PERFORM set_config('helixis.saml_provider_admin_actor_subject',actor_subject,true);
  PERFORM set_config('helixis.saml_provider_admin_rationale',rationale,true);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.helixis_append_saml_provider_admin_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.helixis_saml_provider_registration_events (
    event_id,tenant_id,provider_id,provider_version,event_type,actor_membership_id,
    actor_issuer,actor_subject,occurred_at,rationale,configuration_snapshot
  ) VALUES (
    gen_random_uuid(),NEW.tenant_id,NEW.provider_id,NEW.version,
    current_setting('helixis.saml_provider_admin_event_type',true),
    nullif(current_setting('helixis.saml_provider_admin_actor_membership_id',true),''),
    current_setting('helixis.saml_provider_admin_actor_issuer',true),
    current_setting('helixis.saml_provider_admin_actor_subject',true),
    clock_timestamp(),
    current_setting('helixis.saml_provider_admin_rationale',true),
    to_jsonb(NEW)
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.helixis_validate_saml_certificate_admin_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  parent_status TEXT;
  actor_membership_id TEXT;
  actor_issuer TEXT;
  actor_subject TEXT;
  rationale TEXT;
  actor_mfa_at TEXT;
  actor_mfa_method TEXT;
  actor_valid BOOLEAN := FALSE;
  is_superuser BOOLEAN := FALSE;
  event_type TEXT;
BEGIN
  SELECT rolsuper INTO is_superuser FROM pg_roles WHERE rolname=session_user;
  IF TG_OP='UPDATE' AND (
      NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
      OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
      OR NEW.certificate_id IS DISTINCT FROM OLD.certificate_id
      OR NEW.certificate_pem IS DISTINCT FROM OLD.certificate_pem
      OR NEW.sha256_fingerprint IS DISTINCT FROM OLD.sha256_fingerprint
      OR NEW.not_before IS DISTINCT FROM OLD.not_before
      OR NEW.not_after IS DISTINCT FROM OLD.not_after
      OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
    RAISE EXCEPTION 'SAML certificate identity and material are immutable; add a new certificate for rollover';
  END IF;
  IF TG_OP='UPDATE' AND NOT (
      OLD.status='TRUSTED' AND NEW.status IN ('RETIRING','REVOKED')
      OR OLD.status='RETIRING' AND NEW.status='REVOKED') THEN
    RAISE EXCEPTION 'Invalid SAML certificate lifecycle transition';
  END IF;
  SELECT status INTO parent_status
  FROM public.helixis_saml_provider_registrations
  WHERE tenant_id=NEW.tenant_id AND provider_id=NEW.provider_id;
  IF parent_status IS NULL OR parent_status <> 'DISABLED' THEN
    RAISE EXCEPTION 'SAML certificate changes require a DISABLED provider';
  END IF;

  rationale := nullif(current_setting('helixis.saml_provider_admin_rationale',true),'');
  actor_membership_id := nullif(current_setting('helixis.saml_provider_admin_actor_membership_id',true),'');
  actor_issuer := nullif(current_setting('helixis.saml_provider_admin_actor_issuer',true),'');
  actor_subject := nullif(current_setting('helixis.saml_provider_admin_actor_subject',true),'');
  IF is_superuser THEN
    actor_membership_id:=NULL;
    actor_issuer:='database:privileged';
    actor_subject:=session_user;
    rationale:=COALESCE(rationale,'Privileged database administration; application actor context not supplied.');
  ELSE
    actor_mfa_at:=nullif(current_setting('helixis.saml_provider_admin_mfa_authenticated_at',true),'');
    actor_mfa_method:=nullif(current_setting('helixis.saml_provider_admin_mfa_method',true),'');
    IF current_setting('helixis.tenant_id',true) IS DISTINCT FROM NEW.tenant_id
       OR actor_membership_id IS NULL OR actor_issuer IS NULL OR actor_subject IS NULL
       OR rationale IS NULL OR length(trim(rationale)) < 10 OR length(rationale)>2000
       OR actor_mfa_at IS NULL OR actor_mfa_method IS NULL OR actor_mfa_method NOT IN ('TOTP','WEBAUTHN','PASSKEY')
       OR actor_mfa_at::timestamptz > clock_timestamp()
       OR actor_mfa_at::timestamptz < clock_timestamp()-INTERVAL '10 minutes' THEN
      RAISE EXCEPTION 'SAML certificate administration requires tenant actor context and recent MFA';
    END IF;
    SELECT EXISTS (
      SELECT 1 FROM public.helixis_organization_memberships m
      JOIN public.helixis_organizations o ON o.tenant_id=m.tenant_id
      JOIN public.helixis_membership_roles mr ON mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id
      JOIN public.helixis_organization_roles r ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id
      WHERE m.tenant_id=NEW.tenant_id AND m.membership_id=actor_membership_id
        AND m.issuer=actor_issuer AND m.subject=actor_subject
        AND m.status='ACTIVE' AND o.status='ACTIVE' AND r.status='ACTIVE'
        AND 'organization.identity_providers.manage'=ANY(r.permissions)
    ) INTO actor_valid;
    IF NOT actor_valid THEN
      RAISE EXCEPTION 'SAML certificate administration requires an active authorized tenant member';
    END IF;
  END IF;

  IF TG_OP='INSERT' THEN
    IF NEW.status <> 'TRUSTED' THEN
      RAISE EXCEPTION 'New SAML signing certificates must start TRUSTED';
    END IF;
    event_type:='CERTIFICATE_ADDED';
  ELSIF NEW.status='RETIRING' THEN event_type:='CERTIFICATE_RETIRING';
  ELSE event_type:='CERTIFICATE_REVOKED';
  END IF;
  PERFORM set_config('helixis.saml_provider_admin_event_type',event_type,true);
  PERFORM set_config('helixis.saml_provider_admin_actor_membership_id',COALESCE(actor_membership_id,''),true);
  PERFORM set_config('helixis.saml_provider_admin_actor_issuer',actor_issuer,true);
  PERFORM set_config('helixis.saml_provider_admin_actor_subject',actor_subject,true);
  PERFORM set_config('helixis.saml_provider_admin_rationale',rationale,true);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.helixis_append_saml_certificate_admin_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  provider_version BIGINT;
BEGIN
  SELECT version INTO provider_version
  FROM public.helixis_saml_provider_registrations
  WHERE tenant_id=NEW.tenant_id AND provider_id=NEW.provider_id;
  INSERT INTO public.helixis_saml_provider_registration_events (
    event_id,tenant_id,provider_id,provider_version,event_type,actor_membership_id,
    actor_issuer,actor_subject,occurred_at,rationale,configuration_snapshot
  ) VALUES (
    gen_random_uuid(),NEW.tenant_id,NEW.provider_id,provider_version,
    current_setting('helixis.saml_provider_admin_event_type',true),
    nullif(current_setting('helixis.saml_provider_admin_actor_membership_id',true),''),
    current_setting('helixis.saml_provider_admin_actor_issuer',true),
    current_setting('helixis.saml_provider_admin_actor_subject',true),
    clock_timestamp(),
    current_setting('helixis.saml_provider_admin_rationale',true),
    jsonb_build_object(
      'certificateId',NEW.certificate_id,
      'sha256Fingerprint',NEW.sha256_fingerprint,
      'notBefore',NEW.not_before,
      'notAfter',NEW.not_after,
      'status',NEW.status
    )
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER helixis_saml_provider_admin_validate
  BEFORE INSERT OR UPDATE ON public.helixis_saml_provider_registrations
  FOR EACH ROW EXECUTE FUNCTION public.helixis_validate_saml_provider_admin_write();
CREATE TRIGGER helixis_saml_provider_admin_audit
  AFTER INSERT OR UPDATE ON public.helixis_saml_provider_registrations
  FOR EACH ROW EXECUTE FUNCTION public.helixis_append_saml_provider_admin_event();
CREATE TRIGGER helixis_saml_certificate_admin_validate
  BEFORE INSERT OR UPDATE ON public.helixis_saml_provider_signing_certificates
  FOR EACH ROW EXECUTE FUNCTION public.helixis_validate_saml_certificate_admin_write();
CREATE TRIGGER helixis_saml_certificate_admin_audit
  AFTER INSERT OR UPDATE ON public.helixis_saml_provider_signing_certificates
  FOR EACH ROW EXECUTE FUNCTION public.helixis_append_saml_certificate_admin_event();

CREATE OR REPLACE FUNCTION public.helixis_reject_saml_provider_delete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'SAML provider registrations and certificate records cannot be deleted';
END;
$$;

CREATE TRIGGER helixis_saml_provider_no_delete
  BEFORE DELETE ON public.helixis_saml_provider_registrations
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_saml_provider_delete();
CREATE TRIGGER helixis_saml_certificate_no_delete
  BEFORE DELETE ON public.helixis_saml_provider_signing_certificates
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_saml_provider_delete();

REVOKE ALL ON FUNCTION public.helixis_reject_saml_provider_delete() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_validate_saml_provider_admin_write() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_append_saml_provider_admin_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_validate_saml_certificate_admin_write() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_append_saml_certificate_admin_event() FROM PUBLIC;

-- Provisioning is intentionally external and role-specific. The runtime must be
-- NOSUPERUSER, NOBYPASSRLS and not own these tables. Grant only SELECT to the
-- SAML authentication process; use a separate controlled admin DB role for writes.
-- Never grant direct INSERT/UPDATE/DELETE on the event ledger.

-- Institution DBA provisioning examples for the separate administration role:
-- GRANT USAGE ON SCHEMA public TO helixis_saml_admin_runtime;
-- GRANT SELECT, INSERT ON helixis_saml_provider_registrations TO helixis_saml_admin_runtime;
-- GRANT UPDATE (display_name,idp_entity_id,idp_sso_url,idp_sso_binding,sp_entity_id,
--   acs_url,allow_assertion_signature,allow_response_signature,authn_requests_signed,
--   allowed_name_id_formats,max_authentication_age_seconds,status,version,updated_at)
--   ON helixis_saml_provider_registrations TO helixis_saml_admin_runtime;
-- GRANT SELECT, INSERT ON helixis_saml_provider_signing_certificates TO helixis_saml_admin_runtime;
-- GRANT UPDATE (status) ON helixis_saml_provider_signing_certificates TO helixis_saml_admin_runtime;
-- Do not grant DELETE, TRUNCATE, table ownership, SUPERUSER or BYPASSRLS.
-- The admin adapter never writes the event ledger directly; triggers append events.
