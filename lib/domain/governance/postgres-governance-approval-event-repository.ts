import type {
  ApprovalLifecycleRepository, StoredApprovalLifecycleEvent,
} from "../../server/governance/approval-lifecycle";

export interface ApprovalEventSqlResult<Row> { rows: Row[]; }
export interface ApprovalEventSqlTransaction {
  query<Row = Record<string, unknown>>(sql: string, parameters?: unknown[]): Promise<ApprovalEventSqlResult<Row>>;
}
export interface ApprovalEventTransactionalDatabase {
  transaction<T>(work: (transaction: ApprovalEventSqlTransaction) => Promise<T>): Promise<T>;
}

function mapEvent(row: Record<string, unknown>): StoredApprovalLifecycleEvent {
  const parse = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
  return {
    tenantId: String(row.tenant_id),
    payload: parse(row.event_payload) as StoredApprovalLifecycleEvent["payload"],
    signature: parse(row.signature_envelope) as StoredApprovalLifecycleEvent["signature"],
    verifiedKeyId: String(row.verified_key_id),
    verifiedSignerRef: String(row.verified_signer_ref),
    signatureVerifiedAt: row.signature_verified_at instanceof Date
      ? row.signature_verified_at.toISOString() : String(row.signature_verified_at),
    idempotencyKey: String(row.idempotency_key),
    requestFingerprint: String(row.request_fingerprint),
  };
}

export class PostgresGovernanceApprovalEventRepository implements ApprovalLifecycleRepository {
  constructor(private readonly database: ApprovalEventTransactionalDatabase) {}

  async append(event: StoredApprovalLifecycleEvent): Promise<"APPENDED" | "ALREADY_RECORDED"> {
    await this.database.transaction(async tx => {
      await tx.query("SELECT set_config('helixis.tenant_id', $1, true)", [event.tenantId]);
      const inserted = await tx.query(
        `INSERT INTO helixis_governance_approval_events
          (tenant_id,register_id,register_version,role,event_sequence,event_id,event_type,
           event_payload,signature_envelope,verified_key_id,verified_signer_ref,
           signature_verified_at,idempotency_key,request_fingerprint)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11,$12,$13,$14)
         ON CONFLICT DO NOTHING RETURNING event_id`,
        [event.tenantId,event.payload.registerId,event.payload.registerVersion,event.payload.role,
         event.payload.sequence,event.payload.eventId,event.payload.eventType,
         JSON.stringify(event.payload),JSON.stringify(event.signature),event.verifiedKeyId,
         event.verifiedSignerRef,event.signatureVerifiedAt,event.idempotencyKey,event.requestFingerprint],
      );
      if (inserted.rows.length === 1) return "APPENDED";
      const existing = await tx.query<Record<string, unknown>>(
        `SELECT request_fingerprint FROM helixis_governance_approval_events
          WHERE tenant_id=$1 AND register_id=$2 AND register_version=$3 AND role=$4 AND idempotency_key=$5`,
        [event.tenantId,event.payload.registerId,event.payload.registerVersion,event.payload.role,event.idempotencyKey],
      );
      if (existing.rows.length !== 1 || existing.rows[0].request_fingerprint !== event.requestFingerprint) {
        throw new Error("Approval event sequence conflict or idempotency-key reuse with different content.");
      }
      return "ALREADY_RECORDED";
    });
    // A retry result is resolved below using a scoped read to distinguish insert from idempotent replay.
    const history = await this.list({ tenantId:event.tenantId,registerId:event.payload.registerId,
      registerVersion:event.payload.registerVersion,role:event.payload.role });
    const same = history.find(item => item.idempotencyKey === event.idempotencyKey);
    if (!same || same.requestFingerprint !== event.requestFingerprint) {
      throw new Error("Approval event was not durably recorded.");
    }
    return same.payload.eventId === event.payload.eventId ? "ALREADY_RECORDED" : "APPENDED";
  }

  async list(input: { tenantId: string; registerId: string; registerVersion: number; role: string }): Promise<StoredApprovalLifecycleEvent[]> {
    if (!input.tenantId?.trim() || !input.registerId?.trim() ||
        !Number.isSafeInteger(input.registerVersion) || input.registerVersion < 1) {
      throw new Error("Approval event scope is invalid.");
    }
    return this.database.transaction(async tx => {
      await tx.query("SELECT set_config('helixis.tenant_id', $1, true)", [input.tenantId]);
      const result = await tx.query<Record<string, unknown>>(
        `SELECT tenant_id,event_payload,signature_envelope,verified_key_id,verified_signer_ref,
                signature_verified_at,idempotency_key,request_fingerprint
           FROM helixis_governance_approval_events
          WHERE tenant_id=$1 AND register_id=$2 AND register_version=$3 AND role=$4
          ORDER BY event_sequence ASC`,
        [input.tenantId,input.registerId,input.registerVersion,input.role],
      );
      return result.rows.map(mapEvent);
    });
  }
}
