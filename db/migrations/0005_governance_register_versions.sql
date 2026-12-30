-- P32: immutable, tenant-scoped institutional governance register versions.
-- Apply with a privileged migration role. Runtime role must be a non-owner,
-- non-superuser, NOBYPASSRLS role with SELECT/INSERT only.

CREATE TABLE IF NOT EXISTS helixis_governance_register_versions (
  tenant_id TEXT NOT NULL CHECK (length(trim(tenant_id)) BETWEEN 1 AND 256),
  register_id TEXT NOT NULL CHECK (length(trim(register_id)) BETWEEN 1 AND 128),
  register_version INTEGER NOT NULL CHECK (register_version >= 1),
  previous_version INTEGER NULL,
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  profile_version TEXT NOT NULL CHECK (length(trim(profile_version)) BETWEEN 1 AND 64),
  decision TEXT NOT NULL CHECK (decision IN ('BLOCKED','CONDITIONAL','READY_FOR_INSTITUTIONAL_REVIEW','INSTITUTIONALLY_APPROVED')),
  register_snapshot JSONB NOT NULL CHECK (jsonb_typeof(register_snapshot) = 'object'),
  snapshot_sha256 CHAR(64) NOT NULL CHECK (snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  request_fingerprint CHAR(64) NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  actor_issuer TEXT NOT NULL CHECK (length(trim(actor_issuer)) BETWEEN 1 AND 512),
  actor_subject TEXT NOT NULL CHECK (length(trim(actor_subject)) BETWEEN 1 AND 512),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT helixis_governance_register_versions_pk
    PRIMARY KEY (tenant_id, register_id, register_version),
  CONSTRAINT helixis_governance_register_versions_idempotency_uq
    UNIQUE (tenant_id, register_id, idempotency_key),
  CONSTRAINT helixis_governance_register_versions_previous_fk
    FOREIGN KEY (tenant_id, register_id, previous_version)
    REFERENCES helixis_governance_register_versions (tenant_id, register_id, register_version),
  CONSTRAINT helixis_governance_register_versions_sequence_ck
    CHECK ((register_version = 1 AND previous_version IS NULL) OR
           (register_version > 1 AND previous_version = register_version - 1))
);

CREATE INDEX IF NOT EXISTS helixis_governance_register_versions_history_idx
  ON helixis_governance_register_versions (tenant_id, register_id, register_version DESC);

ALTER TABLE helixis_governance_register_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE helixis_governance_register_versions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS helixis_governance_register_versions_tenant_policy
  ON helixis_governance_register_versions;
CREATE POLICY helixis_governance_register_versions_tenant_policy
  ON helixis_governance_register_versions
  USING (tenant_id = current_setting('helixis.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true));

CREATE OR REPLACE FUNCTION helixis_reject_governance_register_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Governance register versions are append-only';
END;
$$;

DROP TRIGGER IF EXISTS helixis_governance_register_versions_immutable
  ON helixis_governance_register_versions;
CREATE TRIGGER helixis_governance_register_versions_immutable
  BEFORE UPDATE OR DELETE ON helixis_governance_register_versions
  FOR EACH ROW EXECUTE FUNCTION helixis_reject_governance_register_mutation();

REVOKE ALL ON TABLE helixis_governance_register_versions FROM PUBLIC;
REVOKE ALL ON FUNCTION helixis_reject_governance_register_mutation() FROM PUBLIC;

-- After creating the restricted runtime role:
-- GRANT SELECT, INSERT ON helixis_governance_register_versions TO helixis_app;
-- Never grant UPDATE, DELETE, TRUNCATE, TRIGGER, or ownership.
