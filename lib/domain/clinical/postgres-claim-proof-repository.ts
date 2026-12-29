import type { ClaimProof, MedicationStatusClaim } from "./claim-proof";

export interface ClaimProofSqlResult<Row> { rows: Row[]; }
export interface ClaimProofSqlTransaction {
  query<Row = Record<string, unknown>>(sql: string, parameters?: unknown[]): Promise<ClaimProofSqlResult<Row>>;
}
export interface ClaimProofTransactionalDatabase {
  transaction<T>(work: (transaction: ClaimProofSqlTransaction) => Promise<T>): Promise<T>;
}
export interface ClaimProofScope { tenantId: string; subjectRef: string; }
export interface AppendClaimProofInput extends ClaimProofScope {
  proofId: string;
  claim: MedicationStatusClaim;
  proof: ClaimProof;
}

/**
 * Persists an immutable proof snapshot and its relational evidence references.
 * The proof is an explanation of a deterministic evaluation, not clinical truth.
 * Callers must pass tenantId from verified server authorization context.
 */
export class PostgresClaimProofRepository {
  constructor(private readonly database: ClaimProofTransactionalDatabase) {}

  async append(input: AppendClaimProofInput): Promise<void> {
    this.validate(input);
    await this.database.transaction(async (transaction) => {
      await transaction.query(
        "SELECT set_config('helixis.tenant_id', $1, true)",
        [input.tenantId],
      );

      const evidence = await transaction.query<{ assertion_id: string }>(
        `SELECT assertion_id
           FROM helixis_medication_assertions
          WHERE tenant_id = $1 AND subject_ref = $2
            AND assertion_id = ANY($3::text[])`,
        [input.tenantId, input.subjectRef, input.proof.evidenceAssertionIds],
      );
      const found = new Set(evidence.rows.map((row) => row.assertion_id));
      if (found.size !== input.proof.evidenceAssertionIds.length ||
          input.proof.evidenceAssertionIds.some((id) => !found.has(id))) {
        throw new Error("Every proof evidence reference must exist in the same tenant and subject scope.");
      }

      await transaction.query(
        `INSERT INTO helixis_claim_proofs
          (tenant_id, subject_ref, proof_id, claim_id, proof_status,
           evaluated_at, claim_snapshot, proof_snapshot)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`,
        [input.tenantId, input.subjectRef, input.proofId, input.claim.id,
         input.proof.status, input.proof.evaluatedAt,
         JSON.stringify(input.claim), JSON.stringify(input.proof)],
      );

      for (const assertionId of input.proof.evidenceAssertionIds) {
        await transaction.query(
          `INSERT INTO helixis_claim_proof_assertions
            (tenant_id, subject_ref, proof_id, claim_id, assertion_id)
           VALUES ($1,$2,$3,$4,$5)`,
          [input.tenantId, input.subjectRef, input.proofId, input.claim.id, assertionId],
        );
      }
    });
  }

  private validate(input: AppendClaimProofInput): void {
    if (!input.tenantId?.trim()) throw new Error("Tenant scope is required.");
    if (!input.subjectRef?.trim()) throw new Error("Opaque subject reference is required.");
    if (!input.proofId?.trim()) throw new Error("Proof ID is required.");
    if (!input.claim.id?.trim() || input.proof.claimId !== input.claim.id) {
      throw new Error("Claim and proof identifiers must match.");
    }
    if (!Number.isFinite(Date.parse(input.proof.evaluatedAt))) {
      throw new Error("Proof evaluatedAt must be a valid date-time.");
    }
    if (new Set(input.proof.evidenceAssertionIds).size !== input.proof.evidenceAssertionIds.length) {
      throw new Error("Proof evidence assertion references must be unique.");
    }
    if (input.proof.evidenceAssertionIds.length !== input.claim.evidenceAssertionIds.length ||
        input.proof.evidenceAssertionIds.some((id) => !input.claim.evidenceAssertionIds.includes(id))) {
      throw new Error("Proof evidence references must exactly match the claim evidence references.");
    }
  }
}
