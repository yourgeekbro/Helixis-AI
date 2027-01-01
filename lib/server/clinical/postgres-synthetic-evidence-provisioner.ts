import type { AuthTransactionalDatabase } from "../auth/postgres-auth-repository";
import { PostgresMedicationEvidenceRepository } from "../../domain/clinical/postgres-evidence-repository";
import { PostgresClaimProofRepository } from "../../domain/clinical/postgres-claim-proof-repository";
import { PostgresClaimProofReadRepository } from "../../domain/clinical/postgres-claim-proof-read-repository";
import { expectedSyntheticPublication, syntheticProofId, validateSyntheticPublication, type SyntheticEvidencePublication } from "./synthetic-evidence-publication";
import { syntheticCaseCode, syntheticSubjectRef } from "./synthetic-subject-access";

/** Trusted synthetic staging operator only; never expose as a web handler.
 * Database adapter must commit/rollback the entire callback on one connection.
 * A subject row lock serializes concurrent publications for the same case. */
export async function provisionSyntheticEvidence(
  database: AuthTransactionalDatabase,
  input: { tenantId: string; subjectRef: string; confirmation: "SYNTHETIC_ONLY" },
  importedPublication?: SyntheticEvidencePublication,
): Promise<"PUBLISHED" | "ALREADY_PUBLISHED"> {
  if (input.confirmation !== "SYNTHETIC_ONLY" || !syntheticSubjectRef(input.subjectRef) ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(input.tenantId)) {
    throw new Error("Explicit synthetic scope and confirmation are required.");
  }
  const expected = validateSyntheticPublication(importedPublication ?? expectedSyntheticPublication());
  const scope = {tenantId: input.tenantId, subjectRef: input.subjectRef};
  return database.transaction(async tx => {
    await tx.query("SELECT set_config('helixis.tenant_id',$1,true)", [scope.tenantId]);
    const subject = await tx.query<{case_code: string; status: string}>(
      "SELECT case_code,status FROM public.helixis_synthetic_clinical_subjects WHERE tenant_id=$1 AND subject_ref=$2 FOR UPDATE",
      [scope.tenantId,scope.subjectRef]);
    if (subject.rows[0]?.case_code !== syntheticCaseCode || subject.rows[0].status !== "ACTIVE") {
      throw new Error("Active synthetic subject is required.");
    }
    const existing = await tx.query<{snapshot: unknown}>(
      "SELECT snapshot FROM public.helixis_synthetic_evidence_publications WHERE tenant_id=$1 AND subject_ref=$2",
      [scope.tenantId,scope.subjectRef]);
    if (existing.rows.length) {
      validateSyntheticPublication(existing.rows[0].snapshot);
      return "ALREADY_PUBLISHED";
    }
    // Reuse the domain adapters without opening nested transactions.
    const pinned = { transaction: <T>(work: (transaction: typeof tx) => Promise<T>) => work(tx) };
    const evidenceRepo = new PostgresMedicationEvidenceRepository(pinned);
    const proofRepo = new PostgresClaimProofRepository(pinned);
    const proofRead = new PostgresClaimProofReadRepository(pinned);
    const prior = await evidenceRepo.read(scope);
    if (prior.sources.length || prior.assertions.length || prior.coverage.length ||
        (await proofRead.list({...scope, limit: 1})).length) {
      throw new Error("Unpublished case contains existing clinical data.");
    }
    for (const source of expected.evidence.sources) {
      await evidenceRepo.append({...scope,source,
        assertions: expected.evidence.assertions.filter(item => item.source.id === source.id),
        coverage: expected.evidence.coverage.filter(item => item.sourceId === source.id),
      });
    }
    await proofRepo.append({...scope,proofId:syntheticProofId,claim:expected.claim,proof:expected.proof});
    const evidence = await evidenceRepo.read(scope);
    const stored = await proofRead.get({...scope,proofId:syntheticProofId});
    if (!stored || stored.evaluatedAt !== expected.proof.evaluatedAt) throw new Error("Synthetic proof was not persisted.");
    const snapshot = validateSyntheticPublication({evidence,claim:stored.claim,proof:stored.proof});
    await tx.query(
      "INSERT INTO public.helixis_synthetic_evidence_publications(tenant_id,subject_ref,proof_id,snapshot) VALUES($1,$2,$3,$4::jsonb)",
      [scope.tenantId,scope.subjectRef,syntheticProofId,JSON.stringify(snapshot)]);
    return "PUBLISHED";
  });
}
