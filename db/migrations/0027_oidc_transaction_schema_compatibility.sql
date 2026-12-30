-- DBM-001: reconcile the P17 and P55 OIDC transaction storage contracts.
--
-- 0002 creates the legacy KMS-envelope representation. 0008 later attempted
-- to create the P55 sealed-transaction representation with IF NOT EXISTS,
-- which silently left the 0002 shape untouched on a sequential install.
--
-- Keep both representations during the forward-compatibility period so that
-- pre-existing short-lived legacy transactions remain decryptable. Each row
-- must use exactly one complete representation; no transaction payload is
-- copied, decrypted, re-encrypted, or discarded by this migration.

ALTER TABLE helixis_oidc_authorization_transactions
  ADD COLUMN IF NOT EXISTS nonce_digest TEXT,
  ADD COLUMN IF NOT EXISTS sealed_transaction TEXT,
  ADD COLUMN IF NOT EXISTS redirect_uri TEXT,
  ADD COLUMN IF NOT EXISTS encryption_key_id TEXT,
  ADD COLUMN IF NOT EXISTS encryption_nonce BYTEA,
  ADD COLUMN IF NOT EXISTS encryption_auth_tag BYTEA,
  ADD COLUMN IF NOT EXISTS encrypted_payload BYTEA;

-- Both repository adapters insert only their own representation.
ALTER TABLE helixis_oidc_authorization_transactions
  ALTER COLUMN encryption_key_id DROP NOT NULL,
  ALTER COLUMN encryption_nonce DROP NOT NULL,
  ALTER COLUMN encryption_auth_tag DROP NOT NULL,
  ALTER COLUMN encrypted_payload DROP NOT NULL,
  ALTER COLUMN nonce_digest DROP NOT NULL,
  ALTER COLUMN sealed_transaction DROP NOT NULL,
  ALTER COLUMN redirect_uri DROP NOT NULL;

ALTER TABLE helixis_oidc_authorization_transactions
  ADD CONSTRAINT helixis_oidc_transaction_representation_check
  CHECK (
    (
      encryption_key_id IS NOT NULL
      AND encryption_nonce IS NOT NULL
      AND encryption_auth_tag IS NOT NULL
      AND encrypted_payload IS NOT NULL
      AND nonce_digest IS NULL
      AND sealed_transaction IS NULL
      AND redirect_uri IS NULL
    )
    OR
    (
      encryption_key_id IS NULL
      AND encryption_nonce IS NULL
      AND encryption_auth_tag IS NULL
      AND encrypted_payload IS NULL
      AND nonce_digest IS NOT NULL
      AND sealed_transaction IS NOT NULL
      AND redirect_uri IS NOT NULL
    )
  ) NOT VALID;

ALTER TABLE helixis_oidc_authorization_transactions
  ADD CONSTRAINT helixis_oidc_transaction_nonce_digest_check
  CHECK (nonce_digest IS NULL OR nonce_digest ~ '^[a-f0-9]{64}$') NOT VALID,
  ADD CONSTRAINT helixis_oidc_transaction_sealed_payload_check
  CHECK (sealed_transaction IS NULL OR length(sealed_transaction) BETWEEN 100 AND 8192) NOT VALID,
  ADD CONSTRAINT helixis_oidc_transaction_redirect_uri_check
  CHECK (redirect_uri IS NULL OR length(trim(redirect_uri)) BETWEEN 1 AND 2048) NOT VALID;

-- Validate existing rows before accepting the compatibility schema.
ALTER TABLE helixis_oidc_authorization_transactions
  VALIDATE CONSTRAINT helixis_oidc_transaction_representation_check,
  VALIDATE CONSTRAINT helixis_oidc_transaction_nonce_digest_check,
  VALIDATE CONSTRAINT helixis_oidc_transaction_sealed_payload_check,
  VALIDATE CONSTRAINT helixis_oidc_transaction_redirect_uri_check;

REVOKE ALL ON TABLE helixis_oidc_authorization_transactions FROM PUBLIC;

-- Runtime grants remain deliberately separate and must be provisioned by the
-- institution's DBA after reviewing the selected authentication adapter.
