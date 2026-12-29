import { createHash } from "node:crypto";

export interface GovernanceRegisterSqlResult<Row> { rows: Row[]; }
export interface GovernanceRegisterSqlTransaction {
  query<Row = Record<string, unknown>>(sql: string, parameters?: unknown[]): Promise<GovernanceRegisterSqlResult<Row>>;
}
export interface GovernanceRegisterTransactionalDatabase {
  transaction<T>(work: (transaction: GovernanceRegisterSqlTransaction) => Promise<T>): Promise<T>;
}
export interface GovernanceRegisterActor { issuer: string; subject: string; }
export interface AppendGovernanceRegisterVersionInput {
  tenantId: string;
  registerId: string;
  version: number;
  previousVersion: number | null;
  idempotencyKey: string;
  actor: GovernanceRegisterActor;
  snapshot: unknown;
}
export interface StoredGovernanceRegisterVersion {
  tenantId: string;
  registerId: string;
  version: number;
  previousVersion: number | null;
  profileVersion: string;
  decision: string;
  snapshot: unknown;
  snapshotSha256: string;
  createdAt: string;
  actor: GovernanceRegisterActor;
}
export type GovernanceRegisterAppendResult =
  | { status: "APPENDED"; record: StoredGovernanceRegisterVersion }
  | { status: "ALREADY_RECORDED"; record: StoredGovernanceRegisterVersion };

function canonicalJson(value: unknown): string | null {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : null;
  if (Array.isArray(value)) {
    const parts = value.map(canonicalJson);
    return parts.some(part => part === null) ? null : "[" + parts.join(",") + "]";
  }
  if (typeof value !== "object") return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const parts: string[] = [];
  for (const [key, item] of entries) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") return null;
    const normalized = canonicalJson(item);
    if (normalized === null) return null;
    parts.push(JSON.stringify(key) + ":" + normalized);
  }
  return "{" + parts.join(",") + "}";
}

function required(value: unknown, label: string, max = 256): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) {
    throw new Error(label + " is required and must be bounded.");
  }
}

function mapRow(row: Record<string, unknown>): StoredGovernanceRegisterVersion {
  const snapshot = typeof row.register_snapshot === "string"
    ? JSON.parse(row.register_snapshot) : row.register_snapshot;
  const canonical = canonicalJson(snapshot);
  const digest = canonical === null ? null : createHash("sha256").update(canonical).digest("hex");
  if (!digest || digest !== String(row.snapshot_sha256).trim()) {
    throw new Error("Stored governance register snapshot digest mismatch.");
  }
  return {
    tenantId: String(row.tenant_id),
    registerId: String(row.register_id),
    version: Number(row.register_version),
    previousVersion: row.previous_version === null ? null : Number(row.previous_version),
    profileVersion: String(row.profile_version),
    decision: String(row.decision),
    snapshot,
    snapshotSha256: String(row.snapshot_sha256),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    actor: { issuer: String(row.actor_issuer), subject: String(row.actor_subject) },
  };
}

/**
 * Append-only, tenant-scoped version store. The caller must supply tenant and
 * actor values from verified server-side authorization context and validate
 * the snapshot against the controlled register schema before calling append.
 */
export class PostgresGovernanceRegisterRepository {
  constructor(private readonly database: GovernanceRegisterTransactionalDatabase) {}

  async append(input: AppendGovernanceRegisterVersionInput): Promise<GovernanceRegisterAppendResult> {
    required(input.tenantId, "Tenant ID");
    required(input.registerId, "Register ID");
    required(input.idempotencyKey, "Idempotency key", 128);
    required(input.actor?.issuer, "Verified actor issuer");
    required(input.actor?.subject, "Verified actor subject");
    if (!Number.isSafeInteger(input.version) || input.version < 1 ||
        (input.version === 1 && input.previousVersion !== null) ||
        (input.version > 1 && input.previousVersion !== input.version - 1)) {
      throw new Error("Register version must be sequential and reference its immediate predecessor.");
    }
    if (typeof input.snapshot !== "object" || input.snapshot === null || Array.isArray(input.snapshot)) {
      throw new Error("Register snapshot must be a JSON object.");
    }
    const snapshot = input.snapshot as Record<string, unknown>;
    if (snapshot.registerId !== input.registerId ||
        typeof snapshot.profileVersion !== "string" ||
        typeof snapshot.decision !== "string") {
      throw new Error("Snapshot identity, profile version, and decision must match the append metadata.");
    }
    const canonicalSnapshot = canonicalJson(input.snapshot);
    if (canonicalSnapshot === null || canonicalSnapshot.length > 2_000_000) {
      throw new Error("Register snapshot must be bounded canonical JSON.");
    }
    const snapshotSha256 = createHash("sha256").update(canonicalSnapshot).digest("hex");
    const fingerprintInput = canonicalJson({
      tenantId: input.tenantId, registerId: input.registerId, version: input.version,
      previousVersion: input.previousVersion, idempotencyKey: input.idempotencyKey,
      actorIssuer: input.actor.issuer, actorSubject: input.actor.subject,
      snapshotSha256,
    });
    if (fingerprintInput === null) throw new Error("Register append fingerprint could not be computed.");
    const fingerprint = createHash("sha256").update(fingerprintInput).digest("hex");

    return this.database.transaction(async transaction => {
      await transaction.query("SELECT set_config('helixis.tenant_id', $1, true)", [input.tenantId]);
      const inserted = await transaction.query<Record<string, unknown>>(
        `INSERT INTO helixis_governance_register_versions
          (tenant_id, register_id, register_version, previous_version, idempotency_key,
           profile_version, decision, register_snapshot, snapshot_sha256,
           request_fingerprint, actor_issuer, actor_subject)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12)
         ON CONFLICT DO NOTHING
         RETURNING tenant_id, register_id, register_version, previous_version,
                   profile_version, decision, register_snapshot, snapshot_sha256,
                   created_at, actor_issuer, actor_subject`,
        [input.tenantId, input.registerId, input.version, input.previousVersion,
         input.idempotencyKey, snapshot.profileVersion, snapshot.decision,
         canonicalSnapshot, snapshotSha256, fingerprint, input.actor.issuer, input.actor.subject],
      );
      if (inserted.rows.length === 1) return { status: "APPENDED", record: mapRow(inserted.rows[0]) };

      const existing = await transaction.query<Record<string, unknown>>(
        `SELECT tenant_id, register_id, register_version, previous_version,
                profile_version, decision, register_snapshot, snapshot_sha256,
                created_at, actor_issuer, actor_subject, request_fingerprint
           FROM helixis_governance_register_versions
          WHERE tenant_id = $1 AND register_id = $2 AND idempotency_key = $3`,
        [input.tenantId, input.registerId, input.idempotencyKey],
      );
      if (existing.rows.length !== 1 || existing.rows[0].request_fingerprint !== fingerprint) {
        throw new Error("Register version conflict or idempotency-key reuse with different content.");
      }
      return { status: "ALREADY_RECORDED", record: mapRow(existing.rows[0]) };
    });
  }

  async get(input: { tenantId: string; registerId: string; version: number }): Promise<StoredGovernanceRegisterVersion | null> {
    required(input.tenantId, "Tenant ID");
    required(input.registerId, "Register ID");
    if (!Number.isSafeInteger(input.version) || input.version < 1) throw new Error("Version must be a positive integer.");
    return this.database.transaction(async transaction => {
      await transaction.query("SELECT set_config('helixis.tenant_id', $1, true)", [input.tenantId]);
      const result = await transaction.query<Record<string, unknown>>(
        `SELECT tenant_id, register_id, register_version, previous_version,
                profile_version, decision, register_snapshot, snapshot_sha256,
                created_at, actor_issuer, actor_subject
           FROM helixis_governance_register_versions
          WHERE tenant_id = $1 AND register_id = $2 AND register_version = $3`,
        [input.tenantId, input.registerId, input.version],
      );
      return result.rows.length ? mapRow(result.rows[0]) : null;
    });
  }

  async list(input: { tenantId: string; registerId: string; limit?: number; beforeVersion?: number }): Promise<StoredGovernanceRegisterVersion[]> {
    required(input.tenantId, "Tenant ID");
    required(input.registerId, "Register ID");
    const limit = input.limit ?? 20;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Limit must be between 1 and 100.");
    if (input.beforeVersion !== undefined &&
        (!Number.isSafeInteger(input.beforeVersion) || input.beforeVersion < 1)) {
      throw new Error("beforeVersion must be a positive integer.");
    }
    return this.database.transaction(async transaction => {
      await transaction.query("SELECT set_config('helixis.tenant_id', $1, true)", [input.tenantId]);
      const result = await transaction.query<Record<string, unknown>>(
        `SELECT tenant_id, register_id, register_version, previous_version,
                profile_version, decision, register_snapshot, snapshot_sha256,
                created_at, actor_issuer, actor_subject
           FROM helixis_governance_register_versions
          WHERE tenant_id = $1 AND register_id = $2
            AND ($3::integer IS NULL OR register_version < $3)
          ORDER BY register_version DESC LIMIT $4`,
        [input.tenantId, input.registerId, input.beforeVersion ?? null, limit],
      );
      return result.rows.map(mapRow);
    });
  }
}
