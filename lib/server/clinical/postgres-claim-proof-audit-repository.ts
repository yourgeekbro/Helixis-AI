import { createHash } from "node:crypto";
import type { ClaimProofAuditEvent } from "./claim-proof-http-contracts";

export interface ClaimProofAuditSqlTransaction {
  query<Row = Record<string, unknown>>(sql: string, parameters?: unknown[]): Promise<{ rows: Row[] }>;
}
export interface ClaimProofAuditTransactionalDatabase {
  transaction<T>(work: (transaction: ClaimProofAuditSqlTransaction) => Promise<T>): Promise<T>;
}
export type AppendClaimProofAuditResult = "APPENDED" | "ALREADY_RECORDED";

/**
 * Tenant-scoped append-only audit writer. The caller must supply an event
 * created from verified server identity and a tenant resolved by authorization.
 * It intentionally offers no update/delete/list API.
 */
export class PostgresClaimProofAuditRepository {
  constructor(private readonly database: ClaimProofAuditTransactionalDatabase) {}

  async append(event: ClaimProofAuditEvent): Promise<AppendClaimProofAuditResult> {
    this.validate(event);
    const fingerprint = createHash("sha256").update(JSON.stringify(event)).digest("hex");
    return this.database.transaction(async (transaction) => {
      await transaction.query("SELECT set_config('helixis.tenant_id', $1, true)", [event.tenantId]);
      const inserted = await transaction.query<{ request_id: string }>(
        `INSERT INTO helixis_clinical_access_audit
          (tenant_id, request_id, actor_issuer, actor_subject, action, outcome,
           reason, occurred_at, event_fingerprint, schema_version, event_type)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT DO NOTHING
         RETURNING request_id`,
        [event.tenantId, event.requestId, event.actor.issuer, event.actor.subject,
          event.action, event.outcome, event.reason ?? null, event.occurredAt,
          fingerprint, event.schemaVersion, event.eventType],
      );
      if (inserted.rows.length === 1) return "APPENDED";
      const existing = await transaction.query<{ event_fingerprint: string }>(
        `SELECT event_fingerprint FROM helixis_clinical_access_audit
          WHERE tenant_id = $1 AND request_id = $2`,
        [event.tenantId, event.requestId],
      );
      if (existing.rows.length !== 1 || existing.rows[0].event_fingerprint !== fingerprint) {
        throw new Error("Audit request ID was already used for a different event.");
      }
      return "ALREADY_RECORDED";
    });
  }

  private validate(event: ClaimProofAuditEvent): void {
    if (!event || event.schemaVersion !== 1 || event.eventType !== "CLINICAL_CLAIM_PROOF_READ" ||
        !event.tenantId?.trim() || event.tenantId.length > 128 ||
        !event.requestId?.trim() || event.requestId.length > 128 ||
        !event.actor?.issuer?.trim() || event.actor.issuer.length > 512 ||
        !event.actor?.subject?.trim() || event.actor.subject.length > 256 ||
        !Number.isFinite(Date.parse(event.occurredAt)) || new Date(event.occurredAt).toISOString() !== event.occurredAt ||
        !["READ_ONE", "READ_LIST"].includes(event.action) ||
        !["SUCCESS", "DENIED", "FAILURE"].includes(event.outcome) ||
        (event.outcome === "SUCCESS" && event.reason !== undefined) ||
        (event.outcome !== "SUCCESS" && event.reason === undefined) ||
        (event.reason !== undefined && !["INVALID_REQUEST", "IDENTITY_INVALID", "MEMBERSHIP_DENIED", "CAPABILITY_DENIED", "SUBJECT_ACCESS_DENIED", "CURSOR_INVALID", "INTERNAL_ERROR"].includes(event.reason))) {
      throw new Error("Claim-proof audit event failed persistence validation.");
    }
    const allowed = new Set(["schemaVersion", "eventType", "occurredAt", "requestId", "actor", "tenantId", "action", "outcome", "reason"]);
    if (Object.keys(event).some((key) => !allowed.has(key)) ||
        Object.keys(event.actor).some((key) => key !== "issuer" && key !== "subject")) {
      throw new Error("Claim-proof audit event contains unsupported fields.");
    }
  }
}
