-- P80: institution-controlled, tenant-scoped OIDC provider registrations.
-- Provider configuration is control-plane metadata only. Client secrets are
-- resolved from an approved deployment secret source and are never stored here.
-- The authentication runtime receives SELECT only.

CREATE TABLE helixis_oidc_provider_registrations (
  tenant_id TEXT NOT NULL,
  provider_id TEXT NOT NULL CHECK (provider_id ~ '^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$'),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 120),
  status TEXT NOT NULL DEFAULT 'DISABLED' CHECK (status IN ('ENABLED','DISABLED')),
  issuer_url TEXT NOT NULL CHECK (length(issuer_url) BETWEEN 9 AND 2048)
    CHECK (issuer_url ~ '^https://') CHECK (position('#' IN issuer_url) = 0),
  client_id TEXT NOT NULL CHECK (length(trim(client_id)) BETWEEN 1 AND 512),
  redirect_uri TEXT NOT NULL CHECK (length(redirect_uri) BETWEEN 1 AND 2048)
    CHECK (redirect_uri ~ '^https://')
    CHECK (redirect_uri ~ '/api/auth/oidc/callback/[^/]+/[^/]+$')
    CHECK (position('?' IN redirect_uri) = 0)
    CHECK (position('#' IN redirect_uri) = 0),
  scopes TEXT[] NOT NULL DEFAULT ARRAY['openid','profile','email']::TEXT[]
    CHECK (cardinality(scopes) BETWEEN 1 AND 20) CHECK ('openid' = ANY(scopes)),
  allowed_signing_algorithms TEXT[] NOT NULL DEFAULT ARRAY['RS256']::TEXT[]
    CHECK (cardinality(allowed_signing_algorithms) BETWEEN 1 AND 4)
    CHECK (allowed_signing_algorithms <@ ARRAY['RS256','PS256','ES256','EdDSA']::TEXT[]),
  max_authentication_age_seconds INTEGER NOT NULL DEFAULT 900
    CHECK (max_authentication_age_seconds BETWEEN 60 AND 86400),
  client_authentication TEXT NOT NULL DEFAULT 'client_secret_basic'
    CHECK (client_authentication IN ('client_secret_basic','client_secret_post','none')),
  client_secret_reference TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, provider_id),
  UNIQUE (tenant_id, issuer_url),
  FOREIGN KEY (tenant_id) REFERENCES helixis_organizations (tenant_id),
  CHECK (
    (client_authentication = 'none' AND client_secret_reference IS NULL)
    OR
    (client_authentication IN ('client_secret_basic','client_secret_post')
      AND client_secret_reference IS NOT NULL
      AND client_secret_reference ~ '^env:HELIXIS_OIDC_PROVIDER_SECRET_[A-Z0-9_]{1,100}$')
  ),
  CHECK (updated_at >= created_at)
);

CREATE INDEX helixis_oidc_provider_registrations_status_idx
  ON helixis_oidc_provider_registrations (tenant_id, status, provider_id);

ALTER TABLE helixis_oidc_provider_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE helixis_oidc_provider_registrations FORCE ROW LEVEL SECURITY;

CREATE POLICY helixis_oidc_provider_registrations_lookup_policy
  ON helixis_oidc_provider_registrations
  FOR SELECT
  USING (tenant_id = current_setting('helixis.oidc_provider_tenant_id', true));

REVOKE ALL ON TABLE helixis_oidc_provider_registrations FROM PUBLIC;

-- The institution grants only SELECT to its approved authentication runtime.
