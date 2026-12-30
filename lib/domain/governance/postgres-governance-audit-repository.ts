import { createHash } from "node:crypto";
import type {
  GovernanceAuditAppendInput, GovernanceAuditLedgerEntry, GovernanceAuditPayload, GovernanceAuditRepository,
} from "../../server/governance/governance-audit-ledger";
import { computeGovernanceAuditHash } from "../../server/governance/governance-audit-ledger";

export interface GovernanceAuditSqlResult<Row> { rows: Row[]; }
export interface GovernanceAuditSqlTransaction {
  query<Row = Record<string, unknown>>(sql: string, parameters?: unknown[]): Promise<GovernanceAuditSqlResult<Row>>;
}
export interface GovernanceAuditTransactionalDatabase {
  transaction<T>(work: (transaction: GovernanceAuditSqlTransaction) => Promise<T>): Promise<T>;
}

function mapRow(row: Record<string, unknown>): GovernanceAuditLedgerEntry {
  const parse = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
  return { payload: parse(row.event_payload) as GovernanceAuditPayload,
    previousHash: String(row.previous_hash), eventHash: String(row.event_hash) };
}

export class PostgresGovernanceAuditRepository implements GovernanceAuditRepository {
  constructor(private readonly database: GovernanceAuditTransactionalDatabase) {}

  async append(input: GovernanceAuditAppendInput): Promise<GovernanceAuditLedgerEntry> {
    if (!input.tenantId?.trim() || !input.idempotencyKey?.trim() ||
        !input.payload.registerId?.trim() || !input.payload.auditId?.trim() ||
        !input.payload.actorIssuer?.trim() || !input.payload.actorSubject?.trim() ||
        !input.payload.requestId?.trim() || !input.payload.action?.trim() ||
        !input.payload.eventType?.trim() || input.payload.reason && input.payload.reason.length > 1000 ||
        !Number.isSafeInteger(input.payload.registerVersion) || input.payload.registerVersion < 1 ||
        !Number.isFinite(Date.parse(input.payload.occurredAt))) {
      throw new Error("Governance audit event is invalid.");
    }
    const fingerprintInput = JSON.stringify(input.payload, Object.keys(input.payload).sort());
    const fingerprint = createHash("sha256").update(fingerprintInput).digest("hex");
    return this.database.transaction(async tx => {
      await tx.query("SELECT set_config('helixis.tenant_id',$1,true)", [input.tenantId]);
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [input.tenantId + ":" + input.payload.registerId]);
      const prior = await tx.query<Record<string, unknown>>(
        `SELECT event_payload,previous_hash,event_hash,idempotency_key,request_fingerprint
           FROM helixis_governance_audit_ledger
          WHERE tenant_id=$1 AND register_id=$2 AND idempotency_key=$3`,
        [input.tenantId,input.payload.registerId,input.idempotencyKey]);
      if (prior.rows.length) {
        if (prior.rows[0].request_fingerprint !== fingerprint) throw new Error("Audit idempotency key reused with different content.");
        return mapRow(prior.rows[0]);
      }
      const head = await tx.query<{ sequence: number; event_hash: string }>(
        `SELECT sequence,event_hash FROM helixis_governance_audit_ledger
          WHERE tenant_id=$1 AND register_id=$2 ORDER BY sequence DESC LIMIT 1`,
        [input.tenantId,input.payload.registerId]);
      const sequence = head.rows.length ? Number(head.rows[0].sequence) + 1 : 1;
      const previousHash = head.rows.length ? head.rows[0].event_hash : "0".repeat(64);
      const payload = { ...input.payload, sequence } as GovernanceAuditPayload;
      const eventHash = computeGovernanceAuditHash(payload, previousHash);
      const inserted = await tx.query<Record<string, unknown>>(
        `INSERT INTO helixis_governance_audit_ledger
          (tenant_id,register_id,register_version,sequence,audit_id,event_type,event_payload,
           previous_hash,event_hash,idempotency_key,request_fingerprint)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11)
         RETURNING event_payload,previous_hash,event_hash`,
        [input.tenantId,payload.registerId,payload.registerVersion,sequence,payload.auditId,
         payload.eventType,JSON.stringify(payload),previousHash,eventHash,input.idempotencyKey,fingerprint]);
      if (inserted.rows.length !== 1) throw new Error("Governance audit append was not acknowledged.");
      return mapRow(inserted.rows[0]);
    });
  }

  async list(input: { tenantId: string; registerId: string; limit?: number }): Promise<GovernanceAuditLedgerEntry[]> {
    if (!input.tenantId?.trim() || !input.registerId?.trim()) throw new Error("Audit scope is required.");
    const limit = input.limit ?? 10000;
    if (!Number.isInteger(limit) || limit < 1 || limit > 10000) throw new Error("Audit verification limit must be between 1 and 10000.");
    return this.database.transaction(async tx => {
      await tx.query("SELECT set_config('helixis.tenant_id',$1,true)", [input.tenantId]);
      const result = await tx.query<Record<string, unknown>>(
        `SELECT event_payload,previous_hash,event_hash FROM helixis_governance_audit_ledger
          WHERE tenant_id=$1 AND register_id=$2 ORDER BY sequence ASC LIMIT $3`,
        [input.tenantId,input.registerId,limit]);
      return result.rows.map(mapRow);
    });
  }
}
