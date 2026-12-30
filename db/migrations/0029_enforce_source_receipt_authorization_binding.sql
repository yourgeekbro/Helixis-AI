-- DBM-004: bind durable source receipts to the exact current P73/P74 state.
--
-- P77's original trigger checked that an authorization was currently AUTHORIZED
-- but did not compare the receipt artifact digest with the authorization,
-- did not check the current registration lifecycle state, and used a lock key
-- distinct from the P74 event trigger. This forward replacement checks all
-- three conditions and shares the exact advisory-lock keys used by the P73
-- registration lifecycle and P74 authorization lifecycle triggers.

CREATE OR REPLACE FUNCTION public.helixis_validate_source_receipt()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  registration RECORD;
  authorization_artifact_digest TEXT;
  authorization_effective_at TIMESTAMPTZ;
  authorization_expires_at TIMESTAMPTZ;
  authorization_status TEXT;
BEGIN
  -- Match the P73 lifecycle-event trigger's exact registration lock key so a
  -- suspend/revoke/retire transition cannot race this receipt's state check.
  PERFORM pg_advisory_xact_lock(
    hashtextextended(NEW.tenant_id || ':' || NEW.integration_registration_id, 0)
  );

  -- Match the P74 authorization-event trigger's exact lock key so suspension,
  -- resumption or revocation is serialized with receipt persistence.
  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      'institution-authorization-event:' || NEW.tenant_id || ':' || NEW.connection_authorization_id,
      0
    )
  );

  SELECT r.publisher_ref, r.integration_ref, r.connector_version,
         latest.to_state AS registration_state
    INTO registration
    FROM public.helixis_integration_registrations r
    JOIN LATERAL (
      SELECT e.to_state
        FROM public.helixis_integration_lifecycle_events e
       WHERE e.tenant_id = r.tenant_id
         AND e.registration_id = r.registration_id
       ORDER BY e.state_version DESC
       LIMIT 1
    ) latest ON TRUE
   WHERE r.tenant_id = NEW.tenant_id
     AND r.registration_id = NEW.integration_registration_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'source receipt registration or lifecycle state not found'
      USING ERRCODE = 'P0001';
  END IF;

  IF registration.registration_state NOT IN ('REGISTERED', 'ACTIVE') THEN
    RAISE EXCEPTION 'source receipt requires an eligible current integration registration state'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT a.artifact_digest, a.effective_at, a.expires_at,
         latest.to_status AS authorization_status
    INTO authorization_artifact_digest, authorization_effective_at,
         authorization_expires_at, authorization_status
    FROM public.helixis_institution_connection_authorizations a
    JOIN LATERAL (
      SELECT e.to_status
        FROM public.helixis_institution_connection_authorization_events e
       WHERE e.tenant_id = a.tenant_id
         AND e.authorization_id = a.authorization_id
       ORDER BY e.state_version DESC
       LIMIT 1
    ) latest ON TRUE
   WHERE a.tenant_id = NEW.tenant_id
     AND a.registration_id = NEW.integration_registration_id
     AND a.authorization_id = NEW.connection_authorization_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'source receipt requires a current authorized institutional connection'
      USING ERRCODE = 'P0001';
  END IF;

  IF authorization_status <> 'AUTHORIZED'
     OR authorization_effective_at > NEW.received_at
     OR authorization_expires_at <= NEW.received_at THEN
    RAISE EXCEPTION 'source receipt requires a current authorized institutional connection'
      USING ERRCODE = 'P0001';
  END IF;

  IF authorization_artifact_digest IS DISTINCT FROM NEW.artifact_digest THEN
    RAISE EXCEPTION 'source receipt artifact digest does not match institutional authorization'
      USING ERRCODE = 'P0001';
  END IF;

  IF NEW.publisher_ref <> registration.publisher_ref
     OR NEW.integration_ref <> registration.integration_ref
     OR NEW.connector_version <> registration.connector_version THEN
    RAISE EXCEPTION 'source receipt connector scope mismatch'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.helixis_validate_source_receipt() FROM PUBLIC;
