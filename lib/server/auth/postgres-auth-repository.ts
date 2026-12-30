import {
  createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID,
} from "node:crypto";
import type { VerifiedIdentity } from "./contracts";
import type { OidcAuthorizationTransaction, OidcAuthorizationTransactionStore } from "./oidc-contracts";
import type { VerifiedWebSession, WebSessionProvider } from "./session-security";

export interface AuthSqlResult<Row = Record<string, unknown>> { rows: Row[]; }
export interface AuthSqlTransaction {
  query<Row = Record<string, unknown>>(sql: string, parameters?: unknown[]): Promise<AuthSqlResult<Row>>;
}
export interface AuthTransactionalDatabase {
  transaction<T>(work: (tx: AuthSqlTransaction) => Promise<T>): Promise<T>;
  query<Row = Record<string, unknown>>(sql: string, parameters?: unknown[]): Promise<AuthSqlResult<Row>>;
}
const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const time = (value: unknown): string => {
  const date = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(date.getTime())) throw new Error("AUTH_TIMESTAMP_INVALID");
  return date.toISOString();
};

export class Aes256GcmTransactionProtector {
  private readonly key: Buffer;
  constructor(encodedKey: string) {
    this.key = /^[a-f0-9]{64}$/i.test(encodedKey)
      ? Buffer.from(encodedKey, "hex")
      : Buffer.from(encodedKey, "base64");
    if (this.key.length !== 32) throw new Error("AUTH_TRANSACTION_KEY_MUST_BE_256_BIT");
  }
  seal(value: { nonce: string; pkceVerifier: string }, stateDigest: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(stateDigest, "utf8"));
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(value), "utf8"), cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return ["v1", iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
  }
  open(sealed: string, stateDigest: string): { nonce: string; pkceVerifier: string } {
    try {
      const [version, ivText, tagText, cipherText, extra] = sealed.split(".");
      if (version !== "v1" || !ivText || !tagText || !cipherText || extra !== undefined) throw new Error("sealed format invalid");
      const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(ivText, "base64url"));
      decipher.setAAD(Buffer.from(stateDigest, "utf8"));
      decipher.setAuthTag(Buffer.from(tagText, "base64url"));
      const plaintext = Buffer.concat([
        decipher.update(Buffer.from(cipherText, "base64url")), decipher.final(),
      ]).toString("utf8");
      const value = JSON.parse(plaintext) as Record<string, unknown>;
      if (typeof value.nonce !== "string" || typeof value.pkceVerifier !== "string") throw new Error("sealed fields invalid");
      return { nonce: value.nonce, pkceVerifier: value.pkceVerifier };
    } catch {
      throw new Error("AUTH_TRANSACTION_DECRYPTION_FAILED");
    }
  }
}

export interface CreateWebSessionResult {
  cookieValue: string;
  session: VerifiedWebSession;
}

/** PostgreSQL-backed one-time OIDC transactions and opaque, revocable web sessions. */
export class PostgresAuthRepository implements OidcAuthorizationTransactionStore, WebSessionProvider {
  constructor(
    private readonly database: AuthTransactionalDatabase,
    private readonly protector: Aes256GcmTransactionProtector,
  ) {}

  async save(transaction: OidcAuthorizationTransaction): Promise<void> {
    const stateDigestValid = /^[a-f0-9]{64}$/.test(transaction.stateDigest);
    const nonceDigestValid = /^[a-f0-9]{64}$/.test(transaction.nonceDigest);
    const created = Date.parse(transaction.createdAt), expires = Date.parse(transaction.expiresAt);
    if (!stateDigestValid || !nonceDigestValid || !transaction.nonce || !transaction.pkceVerifier ||
        sha256(transaction.nonce) !== transaction.nonceDigest ||
        !Number.isFinite(created) || !Number.isFinite(expires) || expires <= created ||
        transaction.redirectUri.length > 2048) throw new Error("OIDC_TRANSACTION_INVALID");
    const sealed = this.protector.seal(
      { nonce: transaction.nonce, pkceVerifier: transaction.pkceVerifier },
      transaction.stateDigest,
    );
    await this.database.query(
      `INSERT INTO helixis_oidc_authorization_transactions
       (state_digest,nonce_digest,sealed_transaction,redirect_uri,created_at,expires_at)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [transaction.stateDigest, transaction.nonceDigest, sealed, transaction.redirectUri,
        transaction.createdAt, transaction.expiresAt],
    );
  }

  async consume(stateDigest: string, now: string): Promise<OidcAuthorizationTransaction | null> {
    if (!/^[a-f0-9]{64}$/.test(stateDigest) || !Number.isFinite(Date.parse(now))) return null;
    return this.database.transaction(async (tx) => {
      // DELETE ... RETURNING is atomic: simultaneous callbacks can have only one winner.
      const result = await tx.query<{
        nonce_digest: string; sealed_transaction: string; redirect_uri: string;
        created_at: string | Date; expires_at: string | Date;
      }>(
        `DELETE FROM helixis_oidc_authorization_transactions
          WHERE state_digest=$1
          RETURNING nonce_digest,sealed_transaction,redirect_uri,created_at,expires_at`,
        [stateDigest],
      );
      const row = result.rows[0];
      if (!row || Date.parse(time(row.expires_at)) <= Date.parse(now)) return null;
      const secrets = this.protector.open(row.sealed_transaction, stateDigest);
      if (sha256(secrets.nonce) !== row.nonce_digest) throw new Error("OIDC_NONCE_DIGEST_MISMATCH");
      return {
        stateDigest, nonceDigest: row.nonce_digest, nonce: secrets.nonce,
        pkceVerifier: secrets.pkceVerifier, redirectUri: row.redirect_uri,
        createdAt: time(row.created_at), expiresAt: time(row.expires_at),
      };
    });
  }

  async createSession(
    principal: VerifiedIdentity,
    sessionTtlSeconds: number,
  ): Promise<CreateWebSessionResult> {
    const now = new Date();
    const issuedAt = now.toISOString();
    const tokenExpiry = Date.parse(principal.expiresAt);
    const sessionExpiry = Math.min(now.getTime() + sessionTtlSeconds * 1000, tokenExpiry);
    if (!principal.issuer?.trim() || !principal.subject?.trim() || !principal.displayName?.trim() ||
        !Number.isFinite(Date.parse(principal.authenticatedAt)) || !Number.isFinite(tokenExpiry) ||
        tokenExpiry <= now.getTime() || !Number.isInteger(sessionTtlSeconds) ||
        sessionTtlSeconds < 300 || sessionTtlSeconds > 43200 || sessionExpiry <= now.getTime()) {
      throw new Error("WEB_SESSION_IDENTITY_INVALID");
    }
    const cookieValue = randomBytes(32).toString("base64url");
    const sessionRef = randomUUID();
    const expiresAt = new Date(sessionExpiry).toISOString();
    const mfaAt = principal.mfaAuthenticatedAt;
    const mfaMethod = principal.mfaMethod;
    if ((mfaAt && !mfaMethod) || (!mfaAt && mfaMethod) ||
        (mfaAt && (!Number.isFinite(Date.parse(mfaAt)) || Date.parse(mfaAt) > now.getTime() ||
          Date.parse(mfaAt) < Date.parse(principal.authenticatedAt)))) {
      throw new Error("WEB_SESSION_MFA_EVIDENCE_INVALID");
    }
    await this.database.query(
      `INSERT INTO helixis_web_sessions
       (session_ref,session_token_digest,issuer,subject,display_name,email,email_verified,
        authenticated_at,token_expires_at,issued_at,expires_at,last_authenticated_at,
        assurance_level,mfa_authenticated_at,mfa_method)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$10,$12,$13,$14)`,
      [sessionRef, sha256(cookieValue), principal.issuer, principal.subject, principal.displayName.slice(0,160),
        principal.email ?? null, principal.emailVerified === true, principal.authenticatedAt,
        principal.expiresAt, issuedAt, expiresAt, principal.assuranceLevel ?? null, mfaAt ?? null, mfaMethod ?? null],
    );
    const session: VerifiedWebSession = {
      sessionRef, principal, issuedAt, expiresAt, lastAuthenticatedAt: issuedAt, revoked: false,
      ...(mfaAt && mfaMethod ? { mfaAuthenticatedAt: mfaAt, mfaMethod } : {}),
    };
    return { cookieValue, session };
  }

  async resolveSession(opaqueCookie: string): Promise<VerifiedWebSession | null> {
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(opaqueCookie)) return null;
    const result = await this.database.query<{
      session_ref: string; issuer: string; subject: string; display_name: string;
      email: string | null; email_verified: boolean; authenticated_at: string | Date;
      token_expires_at: string | Date; issued_at: string | Date; expires_at: string | Date;
      last_authenticated_at: string | Date; assurance_level: string | null;
      mfa_authenticated_at: string | Date | null; mfa_method: "TOTP" | "WEBAUTHN" | "PASSKEY" | null;
      revoked_at: string | Date | null;
    }>(
      `SELECT session_ref,issuer,subject,display_name,email,email_verified,authenticated_at,
              token_expires_at,issued_at,expires_at,last_authenticated_at,assurance_level,
              mfa_authenticated_at,mfa_method,revoked_at
         FROM helixis_web_sessions
        WHERE session_token_digest=$1 AND expires_at > now() AND revoked_at IS NULL`,
      [sha256(opaqueCookie)],
    );
    const row = result.rows[0];
    if (!row) return null;
    const principal: VerifiedIdentity = {
      issuer: row.issuer, subject: row.subject, displayName: row.display_name,
      authenticatedAt: time(row.authenticated_at), expiresAt: time(row.token_expires_at),
      email: row.email ?? undefined, emailVerified: row.email_verified,
      assuranceLevel: row.assurance_level ?? undefined,
      ...(row.mfa_authenticated_at && row.mfa_method
        ? { mfaAuthenticatedAt: time(row.mfa_authenticated_at), mfaMethod: row.mfa_method } : {}),
    };
    return {
      sessionRef: row.session_ref, principal,
      issuedAt: time(row.issued_at), expiresAt: time(row.expires_at),
      lastAuthenticatedAt: time(row.last_authenticated_at), revoked: Boolean(row.revoked_at),
      ...(row.mfa_authenticated_at && row.mfa_method
        ? { mfaAuthenticatedAt: time(row.mfa_authenticated_at), mfaMethod: row.mfa_method } : {}),
    };
  }

  async revokeSession(sessionRef: string): Promise<void> {
    await this.database.query(
      "UPDATE helixis_web_sessions SET revoked_at=now() WHERE session_ref=$1 AND revoked_at IS NULL",
      [sessionRef],
    );
  }

  async revokeIdentitySessions(identity: { issuer: string; subject: string }): Promise<void> {
    await this.database.query(
      "UPDATE helixis_web_sessions SET revoked_at=now() WHERE issuer=$1 AND subject=$2 AND revoked_at IS NULL",
      [identity.issuer, identity.subject],
    );
  }
}
