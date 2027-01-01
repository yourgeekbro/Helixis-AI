-- P89: tenant-owned SAML provider registrations and IdP signing trust material.
-- Only public IdP certificates are stored here. SP private keys and workload
-- credentials remain in the deployment secret manager / workload identity system.

CREATE TABLE public.helixis_saml_provider_registrations (
  tenant_id TEXT NOT NULL CHECK (length(trim(tenant_id)) BETWEEN 1 AND 128),
  provider_id TEXT NOT NULL CHECK (provider_id ~ '^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$'),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 120),
  status TEXT NOT NULL DEFAULT 'DISABLED'
    CHECK (status IN ('DISABLED','PENDING_APPROVAL','ENABLED')),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  idp_entity_id TEXT NOT NULL CHECK (
    length(trim(idp_entity_id)) BETWEEN 1 AND 512
    AND idp_entity_id ~ '^[A-Za-z][A-Za-z0-9+.-]*:'
  ),
  idp_sso_url TEXT NOT NULL CHECK (length(trim(idp_sso_url)) BETWEEN 9 AND 2048)
    CHECK (idp_sso_url ~ '^https://') CHECK (position('#' IN idp_sso_url) = 0),
  idp_sso_binding TEXT NOT NULL DEFAULT 'HTTP-Redirect'
    CHECK (idp_sso_binding = 'HTTP-Redirect'),
  sp_entity_id TEXT NOT NULL CHECK (
    length(trim(sp_entity_id)) BETWEEN 1 AND 2048
    AND sp_entity_id ~ '^[A-Za-z][A-Za-z0-9+.-]*:'
  ),
  acs_url TEXT NOT NULL CHECK (length(trim(acs_url)) BETWEEN 9 AND 2048)
    CHECK (acs_url ~ '^https://') CHECK (position('#' IN acs_url) = 0),
  allow_assertion_signature BOOLEAN NOT NULL DEFAULT TRUE,
  allow_response_signature BOOLEAN NOT NULL DEFAULT TRUE,
  authn_requests_signed BOOLEAN NOT NULL DEFAULT TRUE,
  allowed_name_id_formats TEXT[] NOT NULL DEFAULT ARRAY[
    'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified'
  ]::TEXT[] CHECK (cardinality(allowed_name_id_formats) BETWEEN 1 AND 2)
    CHECK (allowed_name_id_formats <@ ARRAY[
      'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified',
      'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent'
    ]::TEXT[]),
  max_authentication_age_seconds INTEGER NOT NULL DEFAULT 300
    CHECK (max_authentication_age_seconds BETWEEN 60 AND 3600),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, provider_id),
  UNIQUE (tenant_id, idp_entity_id),
  UNIQUE (tenant_id, sp_entity_id),
  FOREIGN KEY (tenant_id) REFERENCES public.helixis_organizations (tenant_id),
  CHECK (allow_assertion_signature OR allow_response_signature),
  CHECK (updated_at >= created_at)
);

CREATE INDEX helixis_saml_provider_registrations_status_idx
  ON public.helixis_saml_provider_registrations (tenant_id, status, provider_id);

CREATE TABLE public.helixis_saml_provider_signing_certificates (
  tenant_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  certificate_id TEXT NOT NULL CHECK (length(trim(certificate_id)) BETWEEN 1 AND 128),
  certificate_pem TEXT NOT NULL CHECK (
    length(certificate_pem) BETWEEN 100 AND 32768
    AND certificate_pem LIKE '-----BEGIN CERTIFICATE-----%'
    AND certificate_pem LIKE '%-----END CERTIFICATE-----'
  ),
  sha256_fingerprint TEXT NOT NULL CHECK (sha256_fingerprint ~ '^[a-f0-9]{64}$'),
  not_before TIMESTAMPTZ NOT NULL,
  not_after TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'TRUSTED'
    CHECK (status IN ('TRUSTED','RETIRING','REVOKED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, provider_id, certificate_id),
  UNIQUE (tenant_id, provider_id, sha256_fingerprint),
  FOREIGN KEY (tenant_id, provider_id)
    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id),
  CHECK (not_after > not_before)
);

CREATE INDEX helixis_saml_provider_certificates_validation_idx
  ON public.helixis_saml_provider_signing_certificates
  (tenant_id, provider_id, status, not_before, not_after);

CREATE TABLE public.helixis_saml_provider_registration_events (
  event_id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  provider_version BIGINT NOT NULL CHECK (provider_version > 0),
  event_type TEXT NOT NULL CHECK (event_type IN (
    'REGISTERED','CONFIGURATION_UPDATED','CERTIFICATE_ADDED',
    'CERTIFICATE_RETIRING','CERTIFICATE_REVOKED',
    'ENABLE_REQUESTED','ENABLED','DISABLED'
  )),
  actor_issuer TEXT NOT NULL CHECK (length(trim(actor_issuer)) BETWEEN 1 AND 512),
  actor_subject TEXT NOT NULL CHECK (length(trim(actor_subject)) BETWEEN 1 AND 512),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  rationale TEXT NOT NULL CHECK (length(trim(rationale)) BETWEEN 10 AND 2000),
  configuration_snapshot JSONB NOT NULL
    CHECK (jsonb_typeof(configuration_snapshot) = 'object'),
  FOREIGN KEY (tenant_id, provider_id)
    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id)
);

CREATE INDEX helixis_saml_provider_registration_events_history_idx
  ON public.helixis_saml_provider_registration_events
  (tenant_id, provider_id, occurred_at DESC, event_id DESC);

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'helixis_saml_provider_registrations',
    'helixis_saml_provider_signing_certificates',
    'helixis_saml_provider_registration_events'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL USING (tenant_id = current_setting(''helixis.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''helixis.tenant_id'', true))',
      table_name || '_tenant_policy', table_name
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', table_name);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.helixis_reject_saml_provider_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'SAML provider registration events are append-only'
    USING ERRCODE = 'P0001';
END;
$$;

CREATE TRIGGER helixis_saml_provider_events_immutable
  BEFORE UPDATE OR DELETE ON public.helixis_saml_provider_registration_events
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_saml_provider_event_mutation();

REVOKE ALL ON FUNCTION public.helixis_reject_saml_provider_event_mutation() FROM PUBLIC;

-- Provisioning grants are intentionally not applied by this migration.
-- The SAML runtime should receive SELECT only on the provider and certificate
-- tables. It receives no access to the administration event ledger.
-- A separately authorized administration runtime owns controlled writes.

-- Institution DBA provisioning examples (apply only after creating reviewed roles):
-- GRANT USAGE ON SCHEMA public TO helixis_saml_runtime;
-- GRANT SELECT ON helixis_saml_provider_registrations,
--   helixis_saml_provider_signing_certificates TO helixis_saml_runtime;
-- The authentication runtime must not receive provider or certificate writes.
