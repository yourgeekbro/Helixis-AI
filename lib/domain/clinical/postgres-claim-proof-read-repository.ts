import type { ClaimProof, MedicationStatusClaim, ProofStatus } from "./claim-proof";
import type { ClaimProofScope, ClaimProofSqlTransaction, ClaimProofTransactionalDatabase } from "./postgres-claim-proof-repository";

export interface StoredClaimProof extends ClaimProofScope {
  proofId: string;
  claimId: string;
  status: ProofStatus;
  evaluatedAt: string;
  createdAt: string;
  claim: MedicationStatusClaim;
  proof: ClaimProof;
  evidenceAssertionIds: string[];
}

export interface ClaimProofCursor {
  evaluatedAt: string;
  proofId: string;
}

export interface ListClaimProofsInput extends ClaimProofScope {
  limit?: number;
  before?: ClaimProofCursor;
}

interface ClaimProofRow {
  proof_id: string;
  claim_id: string;
  proof_status: ProofStatus;
  evaluated_at: Date | string;
  created_at: Date | string;
  claim_snapshot: unknown;
  proof_snapshot: unknown;
  evidence_assertion_ids: unknown;
}

const PROOF_STATUSES = new Set<ProofStatus>(["PROVEN", "CONFLICTED", "PARTIAL", "STALE", "UNPROVEN"]);

function timestamp(value: Date | string): string {
  const parsed = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(parsed.getTime())) throw new Error("Stored claim proof contains an invalid timestamp.");
  return parsed.toISOString();
}

function jsonObject(value: unknown, label: string): Record<string, unknown> {
  const parsed: unknown = typeof value === "string" ? JSON.parse(value) : value;
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Stored claim proof ${label} must be a JSON object.`);
  }
  return parsed as Record<string, unknown>;
}

function stringArray(value: unknown): string[] {
  const parsed: unknown = typeof value === "string" ? JSON.parse(value) : value;
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) {
    throw new Error("Stored claim proof evidence references must be a string array.");
  }
  return parsed;
}

function mapRow(row: ClaimProofRow, scope: ClaimProofScope): StoredClaimProof {
  if (!PROOF_STATUSES.has(row.proof_status)) throw new Error("Stored claim proof has an unsupported status.");
  const claim = jsonObject(row.claim_snapshot, "claim snapshot") as unknown as MedicationStatusClaim;
  const proof = jsonObject(row.proof_snapshot, "proof snapshot") as unknown as ClaimProof;
  const evidenceAssertionIds = stringArray(row.evidence_assertion_ids);
  if (claim.id !== row.claim_id || proof.claimId !== row.claim_id || proof.status !== row.proof_status) {
    throw new Error("Stored claim proof snapshot metadata does not match its indexed columns.");
  }
  if (new Set(evidenceAssertionIds).size !== evidenceAssertionIds.length ||
      evidenceAssertionIds.length !== proof.evidenceAssertionIds.length ||
      evidenceAssertionIds.some((id) => !proof.evidenceAssertionIds.includes(id))) {
    throw new Error("Stored claim proof evidence links do not match the immutable proof snapshot.");
  }
  return {
    ...scope,
    proofId: row.proof_id,
    claimId: row.claim_id,
    status: row.proof_status,
    evaluatedAt: timestamp(row.evaluated_at),
    createdAt: timestamp(row.created_at),
    claim,
    proof,
    evidenceAssertionIds,
  };
}

/**
 * Read-only access to persisted proof snapshots. It never invokes the proof
 * evaluator: historical results are returned exactly as stored and validated
 * against their indexed metadata and relational assertion references.
 */
export class PostgresClaimProofReadRepository {
  constructor(private readonly database: ClaimProofTransactionalDatabase) {}

  async get(input: ClaimProofScope & { proofId: string }): Promise<StoredClaimProof | null> {
    this.validateScope(input);
    if (!input.proofId?.trim()) throw new Error("Proof ID is required.");
    return this.database.transaction(async (transaction) => {
      await this.setTenant(transaction, input.tenantId);
      const result = await transaction.query<ClaimProofRow>(
        `SELECT p.proof_id, p.claim_id, p.proof_status, p.evaluated_at, p.created_at,
                p.claim_snapshot, p.proof_snapshot,
                COALESCE((
                  SELECT jsonb_agg(link.assertion_id ORDER BY link.assertion_id)
                    FROM helixis_claim_proof_assertions link
                   WHERE link.tenant_id = p.tenant_id
                     AND link.subject_ref = p.subject_ref
                     AND link.proof_id = p.proof_id
                ), '[]'::jsonb) AS evidence_assertion_ids
           FROM helixis_claim_proofs p
          WHERE p.tenant_id = $1 AND p.subject_ref = $2 AND p.proof_id = $3`,
        [input.tenantId, input.subjectRef, input.proofId],
      );
      return result.rows[0] ? mapRow(result.rows[0], input) : null;
    });
  }

  async list(input: ListClaimProofsInput): Promise<StoredClaimProof[]> {
    this.validateScope(input);
    const limit = input.limit ?? 25;
    if (!Number.isInteger(limit) || limit < 1 || limit > 101) {
      throw new Error("Claim proof list limit must be an integer between 1 and 101.");
    }
    if (input.before && (!Number.isFinite(Date.parse(input.before.evaluatedAt)) || !input.before.proofId?.trim())) {
      throw new Error("Claim proof list cursor must contain a valid evaluatedAt date-time and proof ID.");
    }
    return this.database.transaction(async (transaction) => {
      await this.setTenant(transaction, input.tenantId);
      const result = await transaction.query<ClaimProofRow>(
        `SELECT p.proof_id, p.claim_id, p.proof_status, p.evaluated_at, p.created_at,
                p.claim_snapshot, p.proof_snapshot,
                COALESCE((
                  SELECT jsonb_agg(link.assertion_id ORDER BY link.assertion_id)
                    FROM helixis_claim_proof_assertions link
                   WHERE link.tenant_id = p.tenant_id
                     AND link.subject_ref = p.subject_ref
                     AND link.proof_id = p.proof_id
                ), '[]'::jsonb) AS evidence_assertion_ids
           FROM helixis_claim_proofs p
          WHERE p.tenant_id = $1 AND p.subject_ref = $2
            AND ($3::timestamptz IS NULL OR (p.evaluated_at, p.proof_id) < ($3::timestamptz, $4::text))
          ORDER BY p.evaluated_at DESC, p.proof_id DESC
          LIMIT $5`,
        [input.tenantId, input.subjectRef, input.before?.evaluatedAt ?? null, input.before?.proofId ?? null, limit],
      );
      return result.rows.map((row) => mapRow(row, input));
    });
  }

  private async setTenant(transaction: ClaimProofSqlTransaction, tenantId: string): Promise<void> {
    await transaction.query("SELECT set_config('helixis.tenant_id', $1, true)", [tenantId]);
  }

  private validateScope(input: ClaimProofScope): void {
    if (!input.tenantId?.trim()) throw new Error("Tenant scope is required.");
    if (!input.subjectRef?.trim()) throw new Error("Opaque subject reference is required.");
  }
}
