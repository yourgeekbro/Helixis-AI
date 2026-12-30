import { createHash, createPublicKey } from "node:crypto";
import {
  SandboxRunnerTrustKey,
  SandboxAttestationExpected,
  SandboxAttestationNonceStore,
  SandboxAttestationVerification,
  verifySandboxAttestation,
} from "./sandbox-runner-attestation";

export interface SandboxTrustQueryResult { rows: Array<Record<string, unknown>>; }
export interface SandboxTrustTransaction {
  query(sql: string, parameters?: unknown[]): Promise<SandboxTrustQueryResult>;
}
export interface SandboxTrustTransactionalDatabase {
  transaction<T>(work: (tx: SandboxTrustTransaction) => Promise<T>): Promise<T>;
}
export interface RegisterSandboxRunnerKeyInput {
  key: SandboxRunnerTrustKey;
  actorRef: string;
  reason: string;
  idempotencyKey: string;
  eventId: string;
  occurredAt: string;
}
export interface RevokeSandboxRunnerKeyInput {
  issuer: string;
  keyId: string;
  actorRef: string;
  reason: string;
  idempotencyKey: string;
  eventId: string;
  occurredAt: string;
}
export type SandboxKeyMutationResult = "APPENDED" | "ALREADY_RECORDED" | "ALREADY_REVOKED";

function digest(value: unknown): string {
  return "sha256:" + createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}
function required(value: string, max: number, field: string): void {
  if (typeof value !== "string" || value.trim().length < 1 || value.length > max) {
    throw new Error("INVALID_" + field.toUpperCase());
  }
}
function canonicalTime(value: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) throw new Error("INVALID_TIMESTAMP");
  return value;
}
function validateKey(key: SandboxRunnerTrustKey): void {
  required(key.issuer, 200, "issuer");
  required(key.keyId, 128, "key_id");
  if (key.status !== "ACTIVE" || key.revokedAt) throw new Error("NEW_KEY_MUST_BE_ACTIVE");
  if (!Array.isArray(key.runnerIds) || !key.runnerIds.length || new Set(key.runnerIds).size !== key.runnerIds.length ||
      key.runnerIds.some((v) => typeof v !== "string" || !v.trim() || v.length > 200)) throw new Error("INVALID_RUNNER_IDS");
  if (!Array.isArray(key.audiences) || !key.audiences.length || new Set(key.audiences).size !== key.audiences.length ||
      key.audiences.some((v) => typeof v !== "string" || !v.trim() || v.length > 200)) throw new Error("INVALID_AUDIENCES");
  if (typeof key.publicKeyPem !== "string" || key.publicKeyPem.length > 4096) throw new Error("INVALID_PUBLIC_KEY");
  let publicKey;
  try { publicKey = createPublicKey(key.publicKeyPem); } catch { throw new Error("INVALID_PUBLIC_KEY"); }
  if (publicKey.asymmetricKeyType !== "ed25519") throw new Error("PUBLIC_KEY_MUST_BE_ED25519");
  const from = canonicalTime(key.validFrom), until = canonicalTime(key.validUntil);
  if (Date.parse(until) <= Date.parse(from)) throw new Error("INVALID_KEY_VALIDITY");
}
function eventFingerprint(input: Record<string, unknown>): string {
  return digest(input);
}

/** Platform-scoped trust repository. It is intentionally not tenant clinical storage. */
export class PostgresSandboxRunnerTrustRepository implements SandboxAttestationNonceStore {
  readonly verificationMode = "TRANSACTIONAL_TRUST_AND_NONCE" as const;

  constructor(private readonly database: SandboxTrustTransactionalDatabase) {}

  async registerKey(input: RegisterSandboxRunnerKeyInput): Promise<SandboxKeyMutationResult> {
    validateKey(input.key);
    required(input.actorRef, 256, "actor_ref");
    required(input.reason, 1000, "reason");
    required(input.idempotencyKey, 200, "idempotency_key");
    required(input.eventId, 256, "event_id");
    canonicalTime(input.occurredAt);
    const key = input.key;
    const keyFingerprint = digest({
      issuer:key.issuer,keyId:key.keyId,publicKeyPem:key.publicKeyPem,
      runnerIds:[...key.runnerIds].sort(),audiences:[...key.audiences].sort(),
      validFrom:key.validFrom,validUntil:key.validUntil,
    });
    const fingerprint = eventFingerprint({
      eventType:"REGISTERED",keyFingerprint,actorRef:input.actorRef,
      reason:input.reason,occurredAt:input.occurredAt,
    });
    return this.database.transaction(async (tx) => {
      const inserted = await tx.query(
        `INSERT INTO helixis_sandbox_runner_keys
         (issuer,key_id,public_key_pem,runner_ids,audiences,valid_from,valid_until,key_fingerprint)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (issuer,key_id) DO NOTHING RETURNING issuer`,
        [key.issuer,key.keyId,key.publicKeyPem,key.runnerIds,key.audiences,key.validFrom,key.validUntil,keyFingerprint],
      );
      if (!inserted.rows.length) {
        const existing = await tx.query(
          "SELECT key_fingerprint FROM helixis_sandbox_runner_keys WHERE issuer=$1 AND key_id=$2",
          [key.issuer,key.keyId],
        );
        if (existing.rows[0]?.key_fingerprint !== keyFingerprint) throw new Error("TRUST_KEY_IDENTITY_CONFLICT");
        const prior = await tx.query(
          `SELECT request_fingerprint FROM helixis_sandbox_runner_key_events
           WHERE issuer=$1 AND key_id=$2 AND idempotency_key=$3`,
          [key.issuer,key.keyId,input.idempotencyKey],
        );
        if (prior.rows[0]?.request_fingerprint === fingerprint) return "ALREADY_RECORDED";
        throw new Error("TRUST_KEY_ALREADY_REGISTERED");
      }
      await tx.query(
        `INSERT INTO helixis_sandbox_runner_key_events
         (event_id,issuer,key_id,event_type,actor_ref,reason,idempotency_key,request_fingerprint,occurred_at)
         VALUES ($1,$2,$3,'REGISTERED',$4,$5,$6,$7,$8)`,
        [input.eventId,key.issuer,key.keyId,input.actorRef,input.reason,input.idempotencyKey,fingerprint,input.occurredAt],
      );
      return "APPENDED";
    });
  }

  async revokeKey(input: RevokeSandboxRunnerKeyInput): Promise<SandboxKeyMutationResult> {
    required(input.issuer,200,"issuer"); required(input.keyId,128,"key_id");
    required(input.actorRef,256,"actor_ref"); required(input.reason,1000,"reason");
    required(input.idempotencyKey,200,"idempotency_key"); required(input.eventId,256,"event_id");
    canonicalTime(input.occurredAt);
    const fingerprint = eventFingerprint({
      eventType:"REVOKED",issuer:input.issuer,keyId:input.keyId,actorRef:input.actorRef,
      reason:input.reason,occurredAt:input.occurredAt,
    });
    return this.database.transaction(async (tx) => {
      await tx.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        ["sandbox-runner-key:" + input.issuer + ":" + input.keyId],
      );
      const key = await tx.query(
        "SELECT issuer FROM helixis_sandbox_runner_keys WHERE issuer=$1 AND key_id=$2",
        [input.issuer,input.keyId],
      );
      if (!key.rows.length) throw new Error("TRUST_KEY_NOT_FOUND");
      const prior = await tx.query(
        `SELECT request_fingerprint FROM helixis_sandbox_runner_key_events
         WHERE issuer=$1 AND key_id=$2 AND idempotency_key=$3`,
        [input.issuer,input.keyId,input.idempotencyKey],
      );
      if (prior.rows.length) {
        if (prior.rows[0].request_fingerprint !== fingerprint) throw new Error("IDEMPOTENCY_CONFLICT");
        return "ALREADY_RECORDED";
      }
      const revoked = await tx.query(
        `SELECT event_id FROM helixis_sandbox_runner_key_events
         WHERE issuer=$1 AND key_id=$2 AND event_type='REVOKED'`,
        [input.issuer,input.keyId],
      );
      if (revoked.rows.length) return "ALREADY_REVOKED";
      const inserted = await tx.query(
        `INSERT INTO helixis_sandbox_runner_key_events
         (event_id,issuer,key_id,event_type,actor_ref,reason,idempotency_key,request_fingerprint,occurred_at)
         VALUES ($1,$2,$3,'REVOKED',$4,$5,$6,$7,$8)
         ON CONFLICT DO NOTHING RETURNING event_id`,
        [input.eventId,input.issuer,input.keyId,input.actorRef,input.reason,input.idempotencyKey,fingerprint,input.occurredAt],
      );
      if (inserted.rows.length) return "APPENDED";
      const existing = await tx.query(
        `SELECT request_fingerprint FROM helixis_sandbox_runner_key_events
         WHERE issuer=$1 AND key_id=$2 AND idempotency_key=$3`,
        [input.issuer,input.keyId,input.idempotencyKey],
      );
      if (existing.rows[0]?.request_fingerprint === fingerprint) return "ALREADY_RECORDED";
      const finalRevocation = await tx.query(
        `SELECT event_id FROM helixis_sandbox_runner_key_events
         WHERE issuer=$1 AND key_id=$2 AND event_type='REVOKED'`,
        [input.issuer,input.keyId],
      );
      if (finalRevocation.rows.length) return "ALREADY_REVOKED";
      throw new Error("TRUST_KEY_REVOCATION_CONFLICT");
    });
  }

  async listTrustedKeys(): Promise<SandboxRunnerTrustKey[]> {
    return this.database.transaction(async (tx) => {
      const result = await tx.query(
        `SELECT k.issuer,k.key_id,k.public_key_pem,k.runner_ids,k.audiences,
                k.valid_from,k.valid_until
         FROM helixis_sandbox_runner_keys k
         WHERE NOT EXISTS (
           SELECT 1 FROM helixis_sandbox_runner_key_events e
           WHERE e.issuer=k.issuer AND e.key_id=k.key_id AND e.event_type='REVOKED'
         )
         ORDER BY k.issuer,k.key_id`,
      );
      return result.rows.map((row) => ({
        issuer:String(row.issuer),keyId:String(row.key_id),publicKeyPem:String(row.public_key_pem),
        runnerIds:row.runner_ids as string[],audiences:row.audiences as string[],
        validFrom:new Date(String(row.valid_from)).toISOString(),
        validUntil:new Date(String(row.valid_until)).toISOString(),status:"ACTIVE" as const,
      }));
    });
  }

  /**
   * Verify against the authoritative key registry and consume the nonce in the
   * same DB transaction. The key advisory lock is also taken by revokeKey().
   */
  async verifyAttestation(input: unknown, expected: SandboxAttestationExpected): Promise<SandboxAttestationVerification> {
    const signed = input && typeof input === "object" && !Array.isArray(input)
      ? input as { payload?: { issuer?: unknown; keyId?: unknown } } : undefined;
    const issuer = signed?.payload?.issuer;
    const keyId = signed?.payload?.keyId;
    if (typeof issuer !== "string" || !issuer.trim() || typeof keyId !== "string" || !keyId.trim())
      return { valid: false, reason: "ATTESTATION_INVALID" };
    try {
      return await this.database.transaction(async (tx) => {
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          ["sandbox-runner-key:" + issuer + ":" + keyId]);
        const result = await tx.query(`SELECT k.issuer,k.key_id,k.public_key_pem,k.runner_ids,k.audiences,
          k.valid_from,k.valid_until,
          EXISTS (SELECT 1 FROM helixis_sandbox_runner_key_events e
            WHERE e.issuer=k.issuer AND e.key_id=k.key_id AND e.event_type='REVOKED') AS is_revoked
          FROM helixis_sandbox_runner_keys k WHERE k.issuer=$1 AND k.key_id=$2`, [issuer,keyId]);
        const row = result.rows[0];
        if (!row) return { valid: false, reason: "TRUST_KEY_UNAVAILABLE" };
        const revoked = row.is_revoked === true || row.is_revoked === "t";
        const key: SandboxRunnerTrustKey = {
          issuer:String(row.issuer), keyId:String(row.key_id), publicKeyPem:String(row.public_key_pem),
          runnerIds:row.runner_ids as string[], audiences:row.audiences as string[],
          validFrom:new Date(String(row.valid_from)).toISOString(),
          validUntil:new Date(String(row.valid_until)).toISOString(),
          status:revoked ? "REVOKED" : "ACTIVE", ...(revoked ? { revokedAt: "revoked" } : {}),
        };
        const nonceStore: SandboxAttestationNonceStore = {
          consume: async (nonce) => {
            const inserted = await tx.query(`INSERT INTO helixis_sandbox_runner_attestation_nonces
              (issuer,key_id,nonce,execution_id,expires_at) VALUES ($1,$2,$3,$4,$5)
              ON CONFLICT (issuer,key_id,nonce) DO NOTHING RETURNING nonce`,
              [nonce.issuer,nonce.keyId,nonce.nonce,nonce.executionId,nonce.expiresAt]);
            return inserted.rows.length ? "CONSUMED" : "REPLAY";
          },
        };
        return verifySandboxAttestation(input,[key],expected,nonceStore);
      });
    } catch {
      return { valid: false, reason: "TRUST_STORE_UNAVAILABLE" };
    }
  }

  async consume(input: { issuer: string; keyId: string; nonce: string; expiresAt: string; executionId: string }): Promise<"CONSUMED" | "REPLAY"> {
    required(input.issuer,200,"issuer"); required(input.keyId,128,"key_id");
    required(input.nonce,128,"nonce"); required(input.executionId,256,"execution_id");
    canonicalTime(input.expiresAt);
    return this.database.transaction(async (tx) => {
      const result = await tx.query(
        `INSERT INTO helixis_sandbox_runner_attestation_nonces
         (issuer,key_id,nonce,execution_id,expires_at)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (issuer,key_id,nonce) DO NOTHING
         RETURNING nonce`,
        [input.issuer,input.keyId,input.nonce,input.executionId,input.expiresAt],
      );
      return result.rows.length ? "CONSUMED" : "REPLAY";
    });
  }
}
