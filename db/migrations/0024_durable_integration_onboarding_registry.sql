-- P73: tenant-scoped durable integration registration metadata and append-only lifecycle.
-- No credentials, payloads, patient data, external network access or connector execution are stored/enabled.

CREATE TABLE IF NOT EXISTS public.helixis_integration_registrations (
  tenant_id TEXT NOT NULL CHECK (length(trim(tenant_id)) BETWEEN 1 AND 128),
  registration_id TEXT NOT NULL CHECK (length(trim(registration_id)) BETWEEN 1 AND 128),
  organization_ref TEXT NOT NULL CHECK (length(trim(organization_ref)) BETWEEN 1 AND 128),
  facility_refs TEXT[] NOT NULL CHECK (cardinality(facility_refs) BETWEEN 1 AND 100),
  publisher_ref TEXT NOT NULL CHECK (length(trim(publisher_ref)) BETWEEN 1 AND 200),
  integration_ref TEXT NOT NULL CHECK (length(trim(integration_ref)) BETWEEN 1 AND 200),
  connector_version TEXT NOT NULL CHECK (length(trim(connector_version)) BETWEEN 1 AND 64),
  environment TEXT NOT NULL CHECK (environment IN ('SANDBOX','CERTIFICATION','PRODUCTION')),
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, registration_id)
);

CREATE TABLE IF NOT EXISTS public.helixis_integration_lifecycle_events (
  tenant_id TEXT NOT NULL,
  registration_id TEXT NOT NULL,
  event_id TEXT NOT NULL CHECK (length(trim(event_id)) BETWEEN 1 AND 160),
  event_type TEXT NOT NULL CHECK (event_type IN (
    'REGISTERED','ACTIVATE','SUSPEND','RESUME','REVOKE','RETIRE'
  )),
  from_state TEXT CHECK (from_state IS NULL OR from_state IN (
    'REGISTERED','ACTIVE','SUSPENDED','REVOKED','RETIRED'
  )),
  to_state TEXT NOT NULL CHECK (to_state IN (
    'REGISTERED','ACTIVE','SUSPENDED','REVOKED','RETIRED'
  )),
  state_version INTEGER NOT NULL CHECK (state_version >= 1),
  actor_ref TEXT NOT NULL CHECK (length(trim(actor_ref)) BETWEEN 1 AND 256),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  request_fingerprint TEXT NOT NULL CHECK (request_fingerprint ~ '^[a-f0-9]{64}$'),
  occurred_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, registration_id, event_id),
  UNIQUE (tenant_id, registration_id, state_version),
  UNIQUE (tenant_id, registration_id, idempotency_key),
  FOREIGN KEY (tenant_id, registration_id)
    REFERENCES public.helixis_integration_registrations (tenant_id, registration_id),
  CHECK (
    (event_type = 'REGISTERED' AND from_state IS NULL AND to_state = 'REGISTERED' AND state_version = 1)
    OR
    (event_type <> 'REGISTERED' AND from_state IS NOT NULL AND state_version > 1)
  )
);

CREATE INDEX IF NOT EXISTS helixis_integration_lifecycle_tenant_registration_idx
  ON public.helixis_integration_lifecycle_events
  (tenant_id, registration_id, state_version DESC);

ALTER TABLE public.helixis_integration_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.helixis_integration_registrations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS helixis_integration_registrations_tenant_policy
  ON public.helixis_integration_registrations;
CREATE POLICY helixis_integration_registrations_tenant_policy
  ON public.helixis_integration_registrations
  USING (tenant_id = current_setting('helixis.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true));

ALTER TABLE public.helixis_integration_lifecycle_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.helixis_integration_lifecycle_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS helixis_integration_lifecycle_events_tenant_policy
  ON public.helixis_integration_lifecycle_events;
CREATE POLICY helixis_integration_lifecycle_events_tenant_policy
  ON public.helixis_integration_lifecycle_events
  USING (tenant_id = current_setting('helixis.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true));

CREATE OR REPLACE FUNCTION public.helixis_reject_integration_registry_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'integration registry history is append-only'
    USING ERRCODE = 'P0001';
END;
$$;

DROP TRIGGER IF EXISTS helixis_integration_registrations_immutable
  ON public.helixis_integration_registrations;
CREATE TRIGGER helixis_integration_registrations_immutable
  BEFORE UPDATE OR DELETE ON public.helixis_integration_registrations
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_integration_registry_mutation();

DROP TRIGGER IF EXISTS helixis_integration_lifecycle_events_immutable
  ON public.helixis_integration_lifecycle_events;
CREATE TRIGGER helixis_integration_lifecycle_events_immutable
  BEFORE UPDATE OR DELETE ON public.helixis_integration_lifecycle_events
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_integration_registry_mutation();

CREATE OR REPLACE FUNCTION public.helixis_validate_integration_lifecycle_event()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  previous_version INTEGER;
  previous_state TEXT;
  registration_environment TEXT;
BEGIN
  -- Serialize even direct INSERT attempts made by a runtime role.
  PERFORM pg_advisory_xact_lock(
    hashtextextended(NEW.tenant_id || ':' || NEW.registration_id, 0)
  );

  SELECT environment INTO registration_environment
    FROM public.helixis_integration_registrations
    WHERE tenant_id = NEW.tenant_id AND registration_id = NEW.registration_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'integration registration not found' USING ERRCODE = 'P0001';
  END IF;

  SELECT state_version, to_state INTO previous_version, previous_state
    FROM public.helixis_integration_lifecycle_events
    WHERE tenant_id = NEW.tenant_id AND registration_id = NEW.registration_id
    ORDER BY state_version DESC
    LIMIT 1;

  IF NEW.event_type = 'REGISTERED' THEN
    IF previous_version IS NOT NULL OR NEW.state_version <> 1 OR NEW.from_state IS NOT NULL
       OR NEW.to_state <> 'REGISTERED' THEN
      RAISE EXCEPTION 'invalid initial registration event' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  IF previous_version IS NULL OR NEW.state_version <> previous_version + 1
     OR NEW.from_state <> previous_state THEN
    RAISE EXCEPTION 'integration lifecycle version conflict' USING ERRCODE = 'P0001';
  END IF;

  IF NOT (
    (NEW.event_type = 'ACTIVATE' AND NEW.from_state = 'REGISTERED' AND NEW.to_state = 'ACTIVE')
    OR (NEW.event_type = 'SUSPEND' AND NEW.from_state = 'ACTIVE' AND NEW.to_state = 'SUSPENDED')
    OR (NEW.event_type = 'RESUME' AND NEW.from_state = 'SUSPENDED' AND NEW.to_state = 'ACTIVE')
    OR (NEW.event_type = 'REVOKE' AND NEW.from_state IN ('REGISTERED','ACTIVE','SUSPENDED') AND NEW.to_state = 'REVOKED')
    OR (NEW.event_type = 'RETIRE' AND NEW.from_state IN ('REGISTERED','SUSPENDED','REVOKED') AND NEW.to_state = 'RETIRED')
  ) THEN
    RAISE EXCEPTION 'integration lifecycle transition is not allowed' USING ERRCODE = 'P0001';
  END IF;

  -- P73 intentionally blocks production activation until the later operational
  -- validation milestones establish and verify their complete release evidence.
  IF registration_environment = 'PRODUCTION'
     AND NEW.event_type IN ('ACTIVATE','RESUME') THEN
    RAISE EXCEPTION 'production activation blocked pending P74-P78 operational gates'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS helixis_integration_lifecycle_validate
  ON public.helixis_integration_lifecycle_events;
CREATE TRIGGER helixis_integration_lifecycle_validate
  BEFORE INSERT ON public.helixis_integration_lifecycle_events
  FOR EACH ROW EXECUTE FUNCTION public.helixis_validate_integration_lifecycle_event();

REVOKE ALL ON public.helixis_integration_registrations FROM PUBLIC;
REVOKE ALL ON public.helixis_integration_lifecycle_events FROM PUBLIC;
