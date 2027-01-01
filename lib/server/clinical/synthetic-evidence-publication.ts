import { syntheticMedicationAssertions, partialMedicationCoverage } from "../../domain/clinical/fixtures/medication-evidence";
import { proveMedicationStatusClaim, type ClaimProof, type MedicationStatusClaim } from "../../domain/clinical/claim-proof";
import type { PersistedMedicationEvidence } from "../../domain/clinical/postgres-evidence-repository";

export const syntheticProofId = "synthetic-medication-proof-v1";
export const syntheticEvaluationTime = "2026-12-29T08:00:00.000Z";
export const syntheticStaleAfterMs = 30 * 24 * 60 * 60 * 1000;

export interface SyntheticEvidencePublication {
  evidence: PersistedMedicationEvidence;
  claim: MedicationStatusClaim;
  proof: ClaimProof;
}

export function expectedSyntheticPublication(): SyntheticEvidencePublication {
  // Deliberately omit sourceText just as the durable repository does.
  const assertions = syntheticMedicationAssertions.map(({sourceText: _sourceText, ...item}) => item);
  const sources = assertions.map(item => item.source);
  const coverage = [partialMedicationCoverage];
  const claim: MedicationStatusClaim = {
    id: "synthetic-medication-status-v1",
    medication: { ...assertions[0].medication },
    expectedStatus: "ACTIVE",
    asOf: syntheticEvaluationTime,
    evidenceAssertionIds: assertions.map(item => item.id),
    coverageRequirements: [{
      sourceIds: sources.map(item => item.id),
      scope: partialMedicationCoverage.scope,
      periodStart: partialMedicationCoverage.periodStart,
      periodEnd: partialMedicationCoverage.periodEnd,
    }],
  };
  const proof = proveMedicationStatusClaim({claim, assertions, coverage,
    policy: {evaluatedAt: syntheticEvaluationTime, staleAfterMs: syntheticStaleAfterMs}});
  return { evidence: { sources, assertions, coverage }, claim, proof };
}

// JSONB changes object key ordering. Arrays are deliberately order sensitive.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return "{" + Object.keys(record).sort().map(key => JSON.stringify(key) + ":" + canonical(record[key])).join(",") + "}";
  }
  return JSON.stringify(value) ?? "undefined";
}

export function validateSyntheticPublication(value: unknown): SyntheticEvidencePublication {
  if (canonical(value) !== canonical(expectedSyntheticPublication())) {
    throw new Error("Synthetic publication does not match the fixed V1 catalogue.");
  }
  return value as SyntheticEvidencePublication;
}
