-- P91: durable SP-initiated SAML transaction, replay and one-time handoff state.
-- No raw SAML XML, browser correlation value or raw handoff code is stored.

CREATE TABLE public.helixis_saml_authentication_transactions (
  state_digest TEXT PRIMARY KEY CHECK (state_digest ~ '^[a-f0-9]{64}$'),
  tenant_id TEXT NOT NULL CHECK (length(trim(tenant_id)) BETWEEN 1 AND 128),
  provider_id TEXT NOT NULL,
  provider_version BIGINT NOT NULL CHECK (provider_version > 0),
  request_id TEXT NOT NULL CHECK (length(trim(request_id)) BETWEEN 1 AND 256),
  sp_entity_id TEXT NOT NULL CHECK (length(trim(sp_entity_id)) BETWEEN 1 AND 2048),
  acs_url TEXT NOT NULL CHECK (length(trim(acs_url)) BETWEEN 9 AND 2048)
    CHECK (acs_url ~ '^https://') CHECK (position('#' IN acs_url) = 0),
  browser_correlation_digest TEXT NOT NULL CHECK (browser_correlation_digest ~ '^[a-f0-9]{64}$'),
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  UNIQUE (tenant_id, provider_id, request_id),
  FOREIGN KEY (tenant_id, provider_id)
    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id),
  CHECK (expires_at > created_at),
  CHECK (expires_at <= created_at + INTERVAL '10 minutes')
);

CREATE INDEX helixis_saml_auth_transactions_expiry_idx
  ON public.helixis_saml_authentication_transactions (expires_at);

CREATE TABLE public.helixis_saml_replay_identifiers (
  tenant_id TEXT NOT NULL CHECK (length(trim(tenant_id)) BETWEEN 1 AND 128),
  provider_id TEXT NOT NULL,
  provider_version BIGINT NOT NULL CHECK (provider_version > 0),
  identifier_type TEXT NOT NULL CHECK (identifier_type IN ('RESPONSE','ASSERTION')),
  identifier_digest TEXT NOT NULL CHECK (identifier_digest ~ '^[a-f0-9]{64}$'),
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (identifier_type, identifier_digest),
  FOREIGN KEY (tenant_id, provider_id)
    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id),
  CHECK (expires_at > created_at),
  CHECK (expires_at <= created_at + INTERVAL '48 hours')
);

CREATE INDEX helixis_saml_replay_expiry_idx
  ON public.helixis_saml_replay_identifiers (expires_at);

CREATE TABLE public.helixis_saml_identity_handoffs (
  handoff_code_digest TEXT PRIMARY KEY CHECK (handoff_code_digest ~ '^[a-f0-9]{64}$'),
  tenant_id TEXT NOT NULL CHECK (length(trim(tenant_id)) BETWEEN 1 AND 128),
  provider_id TEXT NOT NULL,
  provider_version BIGINT NOT NULL CHECK (provider_version > 0),
  authn_request_id TEXT NOT NULL CHECK (length(trim(authn_request_id)) BETWEEN 1 AND 256),
  sp_entity_id TEXT NOT NULL CHECK (length(trim(sp_entity_id)) BETWEEN 1 AND 2048),
  acs_url TEXT NOT NULL CHECK (length(trim(acs_url)) BETWEEN 9 AND 2048)
    CHECK (acs_url ~ '^https://') CHECK (position('#' IN acs_url) = 0),
  browser_correlation_digest TEXT NOT NULL CHECK (browser_correlation_digest ~ '^[a-f0-9]{64}$'),
  encryption_key_id TEXT NOT NULL CHECK (length(trim(encryption_key_id)) BETWEEN 1 AND 128),
  wrapped_data_key BYTEA NOT NULL CHECK (octet_length(wrapped_data_key) BETWEEN 32 AND 4096),
  encryption_nonce BYTEA NOT NULL CHECK (octet_length(encryption_nonce) = 12),
  encryption_auth_tag BYTEA NOT NULL CHECK (octet_length(encryption_auth_tag) = 16),
  encrypted_identity BYTEA NOT NULL CHECK (octet_length(encrypted_identity) BETWEEN 32 AND 16384),
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (tenant_id, provider_id)
    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id),
  CHECK (expires_at > created_at),
  CHECK (expires_at <= created_at + INTERVAL '2 minutes')
);

CREATE INDEX helixis_saml_identity_handoffs_expiry_idx
  ON public.helixis_saml_identity_handoffs (expires_at);

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'helixis_saml_authentication_transactions',
    'helixis_saml_replay_identifiers',
    'helixis_saml_identity_handoffs'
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

CREATE OR REPLACE FUNCTION public.helixis_reject_saml_protocol_state_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'SAML protocol state records are immutable; consume or expire them instead';
END;
$$;

CREATE TRIGGER helixis_saml_auth_transactions_immutable
  BEFORE UPDATE ON public.helixis_saml_authentication_transactions
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_saml_protocol_state_update();
CREATE TRIGGER helixis_saml_replay_identifiers_immutable
  BEFORE UPDATE ON public.helixis_saml_replay_identifiers
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_saml_protocol_state_update();
CREATE TRIGGER helixis_saml_identity_handoffs_immutable
  BEFORE UPDATE ON public.helixis_saml_identity_handoffs
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_saml_protocol_state_update();

REVOKE ALL ON FUNCTION public.helixis_reject_saml_protocol_state_update() FROM PUBLIC;

-- The private Java protocol-state role must be non-owner, NOSUPERUSER and
-- NOBYPASSRLS. Provision only:
--   SELECT on helixis_saml_provider_registrations
--     (RLS-scoped live ENABLED/version checks; no provider or certificate writes);
--   SELECT, INSERT, DELETE on helixis_saml_authentication_transactions
--     (DELETE .. RETURNING is the atomic one-time consume operation);
--   INSERT on helixis_saml_replay_identifiers
--     (unique keys are the replay rejection primitive; no UPDATE or DELETE);
--   SELECT, INSERT, DELETE on helixis_saml_identity_handoffs
--     (DELETE .. RETURNING is the atomic one-time handoff consume operation).
-- It receives no provider administration, membership, session or clinical grants.
-- Expired replay rows are removed by a separately controlled maintenance job.
--
-- A validated response must consume its transaction and insert both Response
-- and Assertion replay digests in ONE database transaction. A duplicate digest
-- must abort/roll back the whole operation, restoring the unconsumed transaction.
-- Handoff creation occurs only after that atomic operation succeeds.
),
  encryption_key_id TEXT NOT NULL CHECK (length(trim(encryption_key_id)) BETWEEN 1 AND 128),
  wrapped_data_key BYTEA NOT NULL CHECK (octet_length(wrapped_data_key) BETWEEN 32 AND 4096),
  encryption_nonce BYTEA NOT NULL CHECK (octet_length(encryption_nonce) = 12),
  encryption_auth_tag BYTEA NOT NULL CHECK (octet_length(encryption_auth_tag) = 16),
  encrypted_identity BYTEA NOT NULL CHECK (octet_length(encrypted_identity) BETWEEN 32 AND 16384),
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (tenant_id, provider_id)
    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id),
  CHECK (expires_at > created_at),
  CHECK (expires_at <= created_at + INTERVAL '2 minutes')
);

CREATE INDEX helixis_saml_identity_handoffs_expiry_idx
  ON public.helixis_saml_identity_handoffs (expires_at);

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'helixis_saml_authentication_transactions',
    'helixis_saml_replay_identifiers',
    'helixis_saml_identity_handoffs'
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

CREATE OR REPLACE FUNCTION public.helixis_reject_saml_protocol_state_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'SAML protocol state records are immutable; consume or expire them instead';
END;
$$;

CREATE TRIGGER helixis_saml_auth_transactions_immutable
  BEFORE UPDATE ON public.helixis_saml_authentication_transactions
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_saml_protocol_state_update();
CREATE TRIGGER helixis_saml_replay_identifiers_immutable
  BEFORE UPDATE ON public.helixis_saml_replay_identifiers
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_saml_protocol_state_update();
CREATE TRIGGER helixis_saml_identity_handoffs_immutable
  BEFORE UPDATE ON public.helixis_saml_identity_handoffs
  FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_saml_protocol_state_update();

REVOKE ALL ON FUNCTION public.helixis_reject_saml_protocol_state_update() FROM PUBLIC;

-- The private Java protocol-state role must be non-owner, NOSUPERUSER and
-- NOBYPASSRLS. Provision only:
--   SELECT, INSERT, DELETE on helixis_saml_authentication_transactions
--     (DELETE .. RETURNING is the atomic one-time consume operation);
--   INSERT on helixis_saml_replay_identifiers
--     (unique keys are the replay rejection primitive; no UPDATE or DELETE);
--   SELECT, INSERT, DELETE on helixis_saml_identity_handoffs
--     (DELETE .. RETURNING is the atomic one-time handoff consume operation).
-- It receives no provider administration, membership, session or clinical grants.
-- Expired replay rows are removed by a separately controlled maintenance job.
--
-- A validated response must consume its transaction and insert both Response
-- and Assertion replay digests in ONE database transaction. A duplicate digest
-- must abort/roll back the whole operation, restoring the unconsumed transaction.
-- Handoff creation occurs only after that atomic operation succeeds.
