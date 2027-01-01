-- Bounded per-identity/action counters for authenticated beta mutations.
-- No raw identifiers, credentials, IP addresses or payload are stored here.
CREATE TABLE public.helixis_beta_mutation_limits (
 identity_digest text NOT NULL CHECK (identity_digest ~ '^[a-f0-9]{64}$'),
 action text NOT NULL CHECK(action IN ('ONBOARDING_REQUEST','INVITATION_ACCEPT','ORGANIZATION_MUTATION','CLINICAL_REVIEW')),
 window_bucket bigint NOT NULL CHECK(window_bucket>=0),
 hits integer NOT NULL CHECK(hits BETWEEN 1 AND 60),
 updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(identity_digest,action)
);
ALTER TABLE public.helixis_beta_mutation_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.helixis_beta_mutation_limits FORCE ROW LEVEL SECURITY;
CREATE POLICY helixis_beta_mutation_identity ON public.helixis_beta_mutation_limits
 USING(identity_digest=current_setting('helixis.beta_identity_digest',true))
 WITH CHECK(identity_digest=current_setting('helixis.beta_identity_digest',true));
REVOKE ALL ON public.helixis_beta_mutation_limits FROM PUBLIC;
-- Approved authenticated server role: SELECT, INSERT, UPDATE only.
-- Public auth ingress, network protection and retention/recovery are separate
-- deployment controls. No user-controlled action or identity key.

-- Reserve an opaque organization ID for a normalized owner/request fingerprint in
-- the same transaction as creation. No public directory or cross-owner lookup.
CREATE TABLE public.helixis_beta_onboarding_keys (
 identity_digest text NOT NULL CHECK(identity_digest ~ '^[a-f0-9]{64}$'),
 request_digest text NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),
 tenant_id text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(identity_digest,request_digest),
 FOREIGN KEY(tenant_id) REFERENCES public.helixis_organizations(tenant_id) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE public.helixis_beta_onboarding_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.helixis_beta_onboarding_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY helixis_beta_onboarding_identity ON public.helixis_beta_onboarding_keys
 USING(identity_digest=current_setting('helixis.beta_identity_digest',true))
 WITH CHECK(identity_digest=current_setting('helixis.beta_identity_digest',true));
CREATE FUNCTION public.helixis_reject_beta_onboarding_key_mutation()
 RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  RAISE EXCEPTION 'Beta onboarding request keys are append-only';
 END; $$;
CREATE TRIGGER helixis_beta_onboarding_key_immutable BEFORE UPDATE OR DELETE
 ON public.helixis_beta_onboarding_keys FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_beta_onboarding_key_mutation();
REVOKE ALL ON public.helixis_beta_onboarding_keys FROM PUBLIC;
-- Approved authenticated server role: SELECT, INSERT only.
-- Prior randomly issued organization IDs are not guessed or backfilled.
