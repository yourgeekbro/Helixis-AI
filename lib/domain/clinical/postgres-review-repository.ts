import type { ReconciliationDecision } from "./medication";
import type { ReviewDecisionRepository } from "./review-workflow";

export interface SqlQueryResult<Row> {
  rows: Row[];
}

export interface SqlTransaction {
  query<Row = Record<string, unknown>>(
    sql: string,
    parameters?: unknown[],
  ): Promise<SqlQueryResult<Row>>;
}

export interface TransactionalSqlDatabase {
  transaction<T>(work: (transaction: SqlTransaction) => Promise<T>): Promise<T>;
}

interface StoredDecisionRow {
  decision_data: ReconciliationDecision | string;
  request_fingerprint: string;
}

export class IdempotencyKeyReuseError extends Error {
  constructor() {
    super("Idempotency key was already used for a different review request.");
    this.name = "IdempotencyKeyReuseError";
  }
}

/**
 * PostgreSQL adapter for the append-only review decision table.
 *
 * The database role must be subject to RLS and must not own the table or have
 * BYPASSRLS. The transaction wrapper must use one connection for every query.
 */
export class PostgresReviewDecisionRepository implements ReviewDecisionRepository {
  constructor(private readonly database: TransactionalSqlDatabase) {}

  async appendIfAbsent(input: {
    tenantId: string;
    idempotencyKey: string;
    requestFingerprint: string;
    decision: ReconciliationDecision;
  }): Promise<{ created: boolean; decision: ReconciliationDecision }> {
    return this.database.transaction(async (transaction) => {
      // Transaction-local setting prevents tenant context leaking across pooled connections.
      await transaction.query(
        "SELECT set_config('helixis.tenant_id', $1, true)",
        [input.tenantId],
      );

      const inserted = await transaction.query<StoredDecisionRow>(
        `INSERT INTO helixis_review_decisions
          (tenant_id, decision_id, medication_group_key, idempotency_key,
           request_fingerprint, supersedes_decision_id, decision_data)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
         ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
         RETURNING decision_data, request_fingerprint`,
        [
          input.tenantId,
          input.decision.id,
          // Group key is not part of ReconciliationDecision; it is carried
          // as a persistence attribute by the request fingerprint envelope below.
          this.groupKeyFromFingerprint(input.requestFingerprint),
          input.idempotencyKey,
          input.requestFingerprint,
          input.decision.supersedesDecisionId ?? null,
          JSON.stringify(input.decision),
        ],
      );

      if (inserted.rows.length > 0) {
        return { created: true, decision: this.decodeDecision(inserted.rows[0].decision_data) };
      }

      // Under READ COMMITTED, the unique-index conflict waits for a concurrent
      // insert to finish; this subsequent statement sees its committed row.
      const existing = await transaction.query<StoredDecisionRow>(
        `SELECT decision_data, request_fingerprint
           FROM helixis_review_decisions
          WHERE tenant_id = $1 AND idempotency_key = $2`,
        [input.tenantId, input.idempotencyKey],
      );
      const row = existing.rows[0];
      if (!row) throw new Error("Idempotency conflict row was not visible in the transaction.");
      if (row.request_fingerprint !== input.requestFingerprint) {
        throw new IdempotencyKeyReuseError();
      }
      return { created: false, decision: this.decodeDecision(row.decision_data) };
    });
  }

  private decodeDecision(value: ReconciliationDecision | string): ReconciliationDecision {
    return (typeof value === "string" ? JSON.parse(value) : value) as ReconciliationDecision;
  }

  private groupKeyFromFingerprint(fingerprint: string): string {
    // The service fingerprint is stable JSON. Extract its medicationGroupKey
    // instead of duplicating a potentially divergent value in repository input.
    const parsed = JSON.parse(fingerprint) as { medicationGroupKey?: unknown };
    if (typeof parsed.medicationGroupKey !== "string" || !parsed.medicationGroupKey) {
      throw new Error("Review request fingerprint must include medicationGroupKey.");
    }
    return parsed.medicationGroupKey;
  }
}
