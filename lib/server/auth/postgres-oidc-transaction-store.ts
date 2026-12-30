import type { OidcAuthorizationTransaction, OidcAuthorizationTransactionStore } from "./oidc-contracts";

/** Ciphertext envelope returned by the deployment's approved key-management adapter. */
export interface EncryptedOidcPayload {
  keyId: string;
  nonce: Uint8Array;
  authenticationTag: Uint8Array;
  ciphertext: Uint8Array;
}

/**
 * The application supplies a vetted, deployment-managed implementation.
 * This repository deliberately does not invent a master key or provide a
 * home-grown production cipher. Implementations must use authenticated
 * encryption and support decrypting envelopes created by still-valid keys.
 */
export interface OidcTransactionCipher {
  encrypt(plaintext: string, associatedData: string): Promise<EncryptedOidcPayload>;
  decrypt(envelope: EncryptedOidcPayload, associatedData: string): Promise<string>;
}

export interface OidcTransactionSqlExecutor {
  query<Row = Record<string, unknown>>(
    sql: string,
    parameters?: unknown[],
  ): Promise<{ rows: Row[] }>;
}

interface StoredTransactionRow {
  created_at: Date | string;
  expires_at: Date | string;
  encryption_key_id: string;
  encryption_nonce: Uint8Array;
  encryption_auth_tag: Uint8Array;
  encrypted_payload: Uint8Array;
}

interface ProtectedTransactionPayload {
  nonce: string;
  nonceDigest: string;
  pkceVerifier: string;
  redirectUri: string;
}

/**
 * PostgreSQL-backed, one-time OIDC authorization transaction store.
 *
 * save() encrypts all transaction values except the state digest used as the
 * one-time lookup key and the expiry timestamp needed for cleanup. consume()
 * uses one atomic DELETE .. RETURNING statement, so concurrent callbacks
 * across processes cannot both obtain the same transaction.
 *
 * The supplied SQL role needs SELECT, INSERT and DELETE on the table, and
 * must not be able to UPDATE or TRUNCATE it. No tenant exists yet at login
 * initiation; this pre-authentication table is isolated by a dedicated,
 * narrowly privileged database role rather than tenant RLS.
 */
export class PostgresOidcAuthorizationTransactionStore implements OidcAuthorizationTransactionStore {
  constructor(
    private readonly database: OidcTransactionSqlExecutor,
    private readonly cipher: OidcTransactionCipher,
  ) {}

  async save(transaction: OidcAuthorizationTransaction): Promise<void> {
    const createdAt = Date.parse(transaction.createdAt);
    const expiresAt = Date.parse(transaction.expiresAt);
    if (
      !transaction.stateDigest.trim() ||
      !Number.isFinite(createdAt) ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= createdAt ||
      !transaction.nonce ||
      !transaction.pkceVerifier ||
      !transaction.nonceDigest ||
      !transaction.redirectUri
    ) {
      throw new Error("OIDC authorization transaction is invalid.");
    }

    const createdAtIso = new Date(createdAt).toISOString();
    const expiresAtIso = new Date(expiresAt).toISOString();
    const aad = transactionAssociatedData(transaction.stateDigest, createdAtIso, expiresAtIso);
    const protectedPayload: ProtectedTransactionPayload = {
      nonce: transaction.nonce,
      nonceDigest: transaction.nonceDigest,
      pkceVerifier: transaction.pkceVerifier,
      redirectUri: transaction.redirectUri,
    };
    const envelope = await this.cipher.encrypt(JSON.stringify(protectedPayload), aad);

    await this.database.query(
      `INSERT INTO helixis_oidc_authorization_transactions
        (state_digest, created_at, expires_at, encryption_key_id,
         encryption_nonce, encryption_auth_tag, encrypted_payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        transaction.stateDigest,
        createdAtIso,
        expiresAtIso,
        envelope.keyId,
        Buffer.from(envelope.nonce),
        Buffer.from(envelope.authenticationTag),
        Buffer.from(envelope.ciphertext),
      ],
    );
  }

  async consume(stateDigest: string, now: string): Promise<OidcAuthorizationTransaction | null> {
    if (!stateDigest.trim() || !Number.isFinite(Date.parse(now))) {
      throw new Error("OIDC transaction lookup input is invalid.");
    }

    // DELETE RETURNING is a single atomic consume operation under concurrency.
    // Even an expired matching row is removed, but never returned to the caller.
    const result = await this.database.query<StoredTransactionRow>(
      `DELETE FROM helixis_oidc_authorization_transactions
        WHERE state_digest = $1
        RETURNING created_at, expires_at, encryption_key_id, encryption_nonce,
                  encryption_auth_tag, encrypted_payload`,
      [stateDigest],
    );
    const row = result.rows[0];
    if (!row || Date.parse(String(row.expires_at)) <= Date.parse(now)) return null;

    const createdAt = toIsoString(row.created_at);
    const expiresAt = toIsoString(row.expires_at);
    const plaintext = await this.cipher.decrypt(
      {
        keyId: row.encryption_key_id,
        nonce: row.encryption_nonce,
        authenticationTag: row.encryption_auth_tag,
        ciphertext: row.encrypted_payload,
      },
      transactionAssociatedData(stateDigest, createdAt, expiresAt),
    );

    let payload: ProtectedTransactionPayload;
    try {
      payload = JSON.parse(plaintext) as ProtectedTransactionPayload;
    } catch {
      throw new Error("Stored OIDC transaction payload is invalid.");
    }
    if (
      typeof payload.nonce !== "string" ||
      typeof payload.nonceDigest !== "string" ||
      typeof payload.pkceVerifier !== "string" ||
      typeof payload.redirectUri !== "string" ||
      !payload.nonce ||
      !payload.nonceDigest ||
      !payload.pkceVerifier ||
      !payload.redirectUri
    ) {
      throw new Error("Stored OIDC transaction payload is invalid.");
    }

    return {
      stateDigest,
      nonce: payload.nonce,
      nonceDigest: payload.nonceDigest,
      pkceVerifier: payload.pkceVerifier,
      redirectUri: payload.redirectUri,
      createdAt,
      expiresAt,
    };
  }
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function transactionAssociatedData(stateDigest: string, createdAt: string, expiresAt: string): string {
  return JSON.stringify({ stateDigest, createdAt, expiresAt });
}
