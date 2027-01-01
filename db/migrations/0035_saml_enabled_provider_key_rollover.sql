-- P89.7: permit audited enabled-provider IdP signing-key overlap and rollover.
-- Every trust-set mutation increments the provider version in the same
-- transaction. The read-side registry uses REPEATABLE READ so provider
-- configuration and its certificate set are observed from one snapshot.

ALTER TABLE public.helixis_saml_provider_registration_events
  DROP CONSTRAINT IF EXISTS helixis_saml_provider_registration_events_event_type_check;

ALTER TABLE public.helixis_saml_provider_registration_events
  ADD CONSTRAINT helixis_saml_provider_registration_events_event_type_check
  CHECK (event_type IN (
    'REGISTERED',
    'CONFIGURATION_UPDATED',
    'CERTIFICATE_SET_UPDATED',
    'CERTIFICATE_ADDED',
    'CERTIFICATE_RETIRING',
    'CERTIFICATE_REVOKED',
    'ENABLE_REQUESTED',
    'ENABLED',
    'DISABLED'
  ));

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
    ELSIF OLD.status = NEW.status
       AND OLD.status IN ('DISABLED','ENABLED')
       AND current_setting('helixis.saml_provider_admin_keyset_change',true) = 'true' THEN
      -- Certificate material/status changes are separately audited below.
      -- This parent event versions the complete trust set atomically.
      event_type := 'CERTIFICATE_SET_UPDATED';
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
  previous_keyset_change TEXT;
  changed_rows INTEGER;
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
  IF parent_status IS NULL OR parent_status NOT IN ('DISABLED','ENABLED') THEN
    RAISE EXCEPTION 'SAML certificate changes are blocked while provider is pending approval';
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

  -- Bump the provider version before the certificate row is committed. The
  -- nested provider trigger appends CERTIFICATE_SET_UPDATED under the same
  -- tenant actor and transaction. This binds the accepted key set to a fresh
  -- version and invalidates transactions created against the previous set.
  previous_keyset_change := current_setting('helixis.saml_provider_admin_keyset_change',true);
  PERFORM set_config('helixis.saml_provider_admin_keyset_change','true',true);
  UPDATE public.helixis_saml_provider_registrations
     SET version=version+1,
         updated_at=GREATEST(clock_timestamp(),updated_at + INTERVAL '1 microsecond')
   WHERE tenant_id=NEW.tenant_id AND provider_id=NEW.provider_id;
  GET DIAGNOSTICS changed_rows = ROW_COUNT;
  PERFORM set_config('helixis.saml_provider_admin_keyset_change',COALESCE(previous_keyset_change,''),true);
  IF changed_rows <> 1 THEN
    RAISE EXCEPTION 'SAML provider version could not be advanced with certificate mutation';
  END IF;

  -- Restore the certificate-specific audit event context after the nested
  -- provider registration version/audit trigger has completed.
  PERFORM set_config('helixis.saml_provider_admin_event_type',event_type,true);
  PERFORM set_config('helixis.saml_provider_admin_actor_membership_id',COALESCE(actor_membership_id,''),true);
  PERFORM set_config('helixis.saml_provider_admin_actor_issuer',actor_issuer,true);
  PERFORM set_config('helixis.saml_provider_admin_actor_subject',actor_subject,true);
  PERFORM set_config('helixis.saml_provider_admin_rationale',rationale,true);
  RETURN NEW;
END;
$$;

-- Certificate rows are still read by the SAML authentication role only.
-- TRUSTED and RETIRING remain accepted during the overlap window; REVOKED is
-- removed immediately. If every current key is revoked or expires, the
-- registry/verifier fail closed and authentication is unavailable until a
-- valid key is installed and the provider is re-enabled as needed.
