-- P74: durable institution-owned connector authorization and append-only lifecycle.
-- This is a control-plane authorization record, not a connector runtime or source-system connection.

CREATE TABLE IF NOT EXISTS public.helixis_institution_connection_authorizations (
  tenant_id TEXT NOT NULL CHECK (length(trim(tenant_id)) BETWEEN 1 AND 128),
  authorization_id TEXT NOT NULL CHECK (length(trim(authorization_id)) BETWEEN 1 AND 128),
  registration_id TEXT NOT NULL CHECK (length(trim(registration_id)) BETWEEN 1 AND 128),
  organization_ref TEXT NOT NULL CHECK (length(trim(organization_ref)) BETWEEN 1 AND 128),
  facility_refs TEXT[] NOT NULL CHECK (cardinality(facility_refs) BETWEEN 1 AND 100),
  publisher_ref TEXT NOT NULL CHECK (length(trim(publisher_ref)) BETWEEN 1 AND 200),
  integration_ref TEXT NOT NULL CHECK (length(trim(integration_ref)) BETWEEN 1 AND 200),
  connector_version TEXT NOT NULL CHECK (length(trim(connector_version)) BETWEEN 1 AND 64),
  artifact_digest TEXT NOT NULL CHECK (artifact_digest ~ '^sha256:[a-f0-9]{64}$'),
  credential_provider TEXT NOT NULL CHECK (credential_provider IN (
    'SECRET_MANAGER','KMS','HSM','INSTITUTION_MANAGED'
  )),
  credential_reference TEXT NOT NULL CHECK (
    length(trim(credential_reference)) BETWEEN 1 AND 512
    AND credential_reference !~ '[[:space:]?#]'
    AND credential_reference !~ '://[^/]*@'
    AND credential_reference !~* '^(password|token|secret|api[_-]?key)='
  ),
  credential_version_ref TEXT NOT NULL CHECK (length(trim(credential_version_ref)) BETWEEN 1 AND 128),
  effective_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  evidence_ref TEXT NOT NULL CHECK (length(trim(evidence_ref)) BETWEEN 1 AND 512),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  authorized_by TEXT NOT NULL CHECK (length(trim(authorized_by)) BETWEEN 1 AND 256),
  decided_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, authorization_id),
  UNIQUE (tenant_id, registration_id, authorization_id),
  FOREIGN KEY (tenant_id, registration_id)
    REFERENCES public.helixis_integration_registrations (tenant_id, registration_id),
  CHECK (effective_at <= decided_at),
  CHECK (expires_at > effective_at)
);

CREATE INDEX IF NOT EXISTS helixis_institution_connection_authorizations_registration_idx
  ON public.helixis_institution_connection_authorizations (tenant_id, registration_id, decided_at DESC);

CREATE TABLE IF NOT EXISTS public.helixis_institution_connection_authorization_capabilities (
  tenant_id TEXT NOT NULL,
  authorization_id TEXT NOT NULL,
  capability_id TEXT NOT NULL CHECK (length(trim(capability_id)) BETWEEN 1 AND 128),
  scopes TEXT[] NOT NULL CHECK (cardinality(scopes) BETWEEN 1 AND 100),
  resource_types TEXT[] NOT NULL CHECK (cardinality(resource_types) BETWEEN 1 AND 100),
  auth_methods TEXT[] NOT NULL CHECK (cardinality(auth_methods) BETWEEN 1 AND 20),
  PRIMARY KEY (tenant_id, authorization_id, capability_id),
  FOREIGN KEY (tenant_id, authorization_id)
    REFERENCES public.helixis_institution_connection_authorizations (tenant_id, authorization_id)
);

CREATE TABLE IF NOT EXISTS public.helixis_institution_connection_authorization_events (
  tenant_id TEXT NOT NULL,
  authorization_id TEXT NOT NULL,
  event_id TEXT NOT NULL CHECK (length(trim(event_id)) BETWEEN 1 AND 160),
  event_type TEXT NOT NULL CHECK (event_type IN ('AUTHORIZED','SUSPENDED','RESUMED','REVOKED')),
  from_status TEXT CHECK (from_status IS NULL OR from_status IN ('AUTHORIZED','SUSPENDED')),
  to_status TEXT NOT NULL CHECK (to_status IN ('AUTHORIZED','SUSPENDED','REVOKED')),
  state_version INTEGER NOT NULL CHECK (state_version >= 1),
  actor_ref TEXT NOT NULL CHECK (length(trim(actor_ref)) BETWEEN 1 AND 256),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  request_fingerprint TEXT NOT NULL CHECK (request_fingerprint ~ '^[a-f0-9]{64}$'),
  occurred_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, authorization_id, event_id),
  UNIQUE (tenant_id, authorization_id, state_version),
  UNIQUE (tenant_id, authorization_id, idempotency_key),
  FOREIGN KEY (tenant_id, authorization_id)
    REFERENCES public.helixis_institution_connection_authorizations (tenant_id, authorization_id),
  CHECK (
    (event_type = 'AUTHORIZED' AND from_status IS NULL AND to_status = 'AUTHORIZED' AND state_version = 1)
    OR
    (event_type <> 'AUTHORIZED' AND from_status IS NOT NULL AND state_version > 1)
  )
);

CREATE INDEX IF NOT EXISTS helixis_institution_connection_authorization_events_history_idx
  ON public.helixis_institution_connection_authorization_events
  (tenant_id, authorization_id, state_version DESC);

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'helixis_institution_connection_authorizations',
    'helixis_institution_connection_authorization_capabilities',
    'helixis_institution_connection_authorization_events'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',
      table_name || '_tenant_policy', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I USING (tenant_id = current_setting(''helixis.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''helixis.tenant_id'', true))',
      table_name || '_tenant_policy', table_name
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', table_name);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.helixis_reject_institution_connection_authorization_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'institutional connection authorization history is append-only'
    USING ERRCODE = 'P0001';
END;
$$;

DROP TRIGGER IF EXISTS helixis_institution_connection_authorizations_immutable
  ON public.helixis_institution_connection_authorizations;
CREATE TRIGGER helixis_institution_connection_authorizations_immutable
  BEFORE UPDATE OR DELETE ON public.helixis_institution_connection_authorizations
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_institution_connection_authorization_mutation();

DROP TRIGGER IF EXISTS helixis_institution_connection_authorization_capabilities_immutable
  ON public.helixis_institution_connection_authorization_capabilities;
CREATE TRIGGER helixis_institution_connection_authorization_capabilities_immutable
  BEFORE UPDATE OR DELETE ON public.helixis_institution_connection_authorization_capabilities
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_institution_connection_authorization_mutation();

DROP TRIGGER IF EXISTS helixis_institution_connection_authorization_events_immutable
  ON public.helixis_institution_connection_authorization_events;
CREATE TRIGGER helixis_institution_connection_authorization_events_immutable
  BEFORE UPDATE OR DELETE ON public.helixis_institution_connection_authorization_events
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_institution_connection_authorization_mutation();

CREATE OR REPLACE FUNCTION public.helixis_validate_institution_connection_authorization()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  registration RECORD;
BEGIN
  -- Serialize authorization creation per tenant registration.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('institution-connection:' || NEW.tenant_id || ':' || NEW.registration_id, 0)
  );

  SELECT r.organization_ref, r.facility_refs, r.publisher_ref, r.integration_ref,
         r.connector_version, latest.to_state AS registration_state
    INTO registration
    FROM public.helixis_integration_registrations r
    JOIN LATERAL (
      SELECT e.to_state
        FROM public.helixis_integration_lifecycle_events e
       WHERE e.tenant_id = r.tenant_id AND e.registration_id = r.registration_id
       ORDER BY e.state_version DESC
       LIMIT 1
    ) latest ON TRUE
   WHERE r.tenant_id = NEW.tenant_id AND r.registration_id = NEW.registration_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'integration registration not found' USING ERRCODE = 'P0001';
  END IF;

  IF registration.registration_state IN ('SUSPENDED','REVOKED','RETIRED') THEN
    RAISE EXCEPTION 'integration registration is not eligible for authorization'
      USING ERRCODE = 'P0001';
  END IF;

  IF NEW.organization_ref <> registration.organization_ref
     OR cardinality(NEW.facility_refs) <> cardinality(registration.facility_refs)
     OR NOT (NEW.facility_refs @> registration.facility_refs)
     OR NOT (registration.facility_refs @> NEW.facility_refs)
     OR NEW.publisher_ref <> registration.publisher_ref
     OR NEW.integration_ref <> registration.integration_ref
     OR NEW.connector_version <> registration.connector_version THEN
    RAISE EXCEPTION 'institutional authorization does not match integration registration scope'
      USING ERRCODE = 'P0001';
  END IF;

  -- One unexpired, non-revoked authorization at a time for a registration.
  -- A new authorization may be created after explicit revocation or expiry.
  IF EXISTS (
    SELECT 1
      FROM public.helixis_institution_connection_authorizations a
      JOIN LATERAL (
        SELECT e.to_status
          FROM public.helixis_institution_connection_authorization_events e
         WHERE e.tenant_id = a.tenant_id AND e.authorization_id = a.authorization_id
         ORDER BY e.state_version DESC
         LIMIT 1
      ) latest ON TRUE
     WHERE a.tenant_id = NEW.tenant_id
       AND a.registration_id = NEW.registration_id
       AND latest.to_status IN ('AUTHORIZED','SUSPENDED')
       AND a.expires_at > NEW.decided_at
  ) THEN
    RAISE EXCEPTION 'an unexpired institutional authorization already exists for this registration'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS helixis_institution_connection_authorization_validate
  ON public.helixis_institution_connection_authorizations;
CREATE TRIGGER helixis_institution_connection_authorization_validate
  BEFORE INSERT ON public.helixis_institution_connection_authorizations
  FOR EACH ROW EXECUTE FUNCTION public.helixis_validate_institution_connection_authorization();

CREATE OR REPLACE FUNCTION public.helixis_validate_institution_connection_authorization_capability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtextextended('institution-authorization-event:' || NEW.tenant_id || ':' || NEW.authorization_id, 0)
  );
  IF EXISTS (
    SELECT 1 FROM public.helixis_institution_connection_authorization_events e
     WHERE e.tenant_id = NEW.tenant_id AND e.authorization_id = NEW.authorization_id
  ) THEN
    RAISE EXCEPTION 'authorization capability grants are sealed after initial authorization'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS helixis_institution_connection_authorization_capability_validate
  ON public.helixis_institution_connection_authorization_capabilities;
CREATE TRIGGER helixis_institution_connection_authorization_capability_validate
  BEFORE INSERT ON public.helixis_institution_connection_authorization_capabilities
  FOR EACH ROW EXECUTE FUNCTION public.helixis_validate_institution_connection_authorization_capability();

CREATE OR REPLACE FUNCTION public.helixis_validate_institution_connection_authorization_event()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  previous_version INTEGER;
  previous_status TEXT;
  authorization_expiry TIMESTAMPTZ;
  authorization_decider TEXT;
  authorization_decided_at TIMESTAMPTZ;
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtextextended('institution-authorization-event:' || NEW.tenant_id || ':' || NEW.authorization_id, 0)
  );

  SELECT expires_at, authorized_by, decided_at
    INTO authorization_expiry, authorization_decider, authorization_decided_at
    FROM public.helixis_institution_connection_authorizations
   WHERE tenant_id = NEW.tenant_id AND authorization_id = NEW.authorization_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'institutional connection authorization not found'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT state_version, to_status INTO previous_version, previous_status
    FROM public.helixis_institution_connection_authorization_events
   WHERE tenant_id = NEW.tenant_id AND authorization_id = NEW.authorization_id
   ORDER BY state_version DESC
   LIMIT 1;

  IF NEW.event_type = 'AUTHORIZED' THEN
    IF previous_version IS NOT NULL OR NEW.state_version <> 1
       OR NEW.from_status IS NOT NULL OR NEW.to_status <> 'AUTHORIZED' THEN
      RAISE EXCEPTION 'invalid initial institutional authorization event'
        USING ERRCODE = 'P0001';
    END IF;
    IF NEW.actor_ref <> authorization_decider OR NEW.occurred_at <> authorization_decided_at THEN
      RAISE EXCEPTION 'initial authorization event actor must match the institutional authorizer'
        USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.helixis_institution_connection_authorization_capabilities c
       WHERE c.tenant_id = NEW.tenant_id AND c.authorization_id = NEW.authorization_id
    ) THEN
      RAISE EXCEPTION 'institutional authorization requires at least one capability grant'
        USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  IF previous_version IS NULL OR NEW.state_version <> previous_version + 1
     OR NEW.from_status <> previous_status THEN
    RAISE EXCEPTION 'institutional authorization lifecycle version conflict'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT (
    (NEW.event_type = 'SUSPENDED' AND NEW.from_status = 'AUTHORIZED' AND NEW.to_status = 'SUSPENDED')
    OR (NEW.event_type = 'RESUMED' AND NEW.from_status = 'SUSPENDED' AND NEW.to_status = 'AUTHORIZED')
    OR (NEW.event_type = 'REVOKED' AND NEW.from_status IN ('AUTHORIZED','SUSPENDED') AND NEW.to_status = 'REVOKED')
  ) THEN
    RAISE EXCEPTION 'institutional authorization lifecycle transition is not allowed'
      USING ERRCODE = 'P0001';
  END IF;

  IF NEW.event_type IN ('SUSPENDED','RESUMED') AND authorization_expiry <= NEW.occurred_at THEN
    RAISE EXCEPTION 'expired institutional authorization cannot be suspended or resumed'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS helixis_institution_connection_authorization_event_validate
  ON public.helixis_institution_connection_authorization_events;
CREATE TRIGGER helixis_institution_connection_authorization_event_validate
  BEFORE INSERT ON public.helixis_institution_connection_authorization_events
  FOR EACH ROW EXECUTE FUNCTION public.helixis_validate_institution_connection_authorization_event();

REVOKE ALL ON public.helixis_institution_connection_authorizations FROM PUBLIC;
REVOKE ALL ON public.helixis_institution_connection_authorization_capabilities FROM PUBLIC;
REVOKE ALL ON public.helixis_institution_connection_authorization_events FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_reject_institution_connection_authorization_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_validate_institution_connection_authorization() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_validate_institution_connection_authorization_capability() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.helixis_validate_institution_connection_authorization_event() FROM PUBLIC;


-- The integration service role is provisioned separately as a non-owner,
-- non-superuser, NOBYPASSRLS identity. It needs SELECT/INSERT only on these
-- three tables and SELECT on the P73 registration tables. No UPDATE/DELETE grant.
