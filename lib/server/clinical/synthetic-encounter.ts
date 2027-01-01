import type { SyntheticEvidencePublication } from "./synthetic-evidence-publication";
import type { MedicationReconciliationResult } from "../../domain/clinical/reconciliation";

/** Called only after the workspace validates the selected V1 publication.
 * Keep workflow acknowledgements separate from evidence discrepancies. */
export function prepareEncounter({claim,proof,evidence}:SyntheticEvidencePublication, result:MedicationReconciliationResult) {
  const timeline = result.groups.flatMap(group => group.assertions)
    .sort((a,b) => a.temporal.recordedAt.localeCompare(b.temporal.recordedAt) || a.id.localeCompare(b.id));
  const ids = new Set(timeline.map(item => item.id));
  if (!ids.size || ids.size !== timeline.length || proof.claimId !== claim.id ||
      proof.evaluatedAt !== result.evaluatedAt || proof.evidenceAssertionIds.length !== ids.size ||
      [...ids].some(id => !proof.evidenceAssertionIds.includes(id))) {
    throw Error("Encounter evidence and proof do not match.");
  }
  const coverage = claim.coverageRequirements.flatMap(req => req.sourceIds.map(sourceId => {
    const source = evidence.sources.find(item => item.id === sourceId);
    if (!source) throw Error("Unknown encounter source.");
    const records = evidence.coverage.filter(item => item.sourceId === sourceId && item.scope === req.scope &&
      Date.parse(item.periodStart) <= Date.parse(req.periodStart) && Date.parse(item.periodEnd) >= Date.parse(req.periodEnd));
    return {sourceId, name:source.displayName, from:req.periodStart, to:req.periodEnd,
      complete:records.some(record => record.completeness === "COMPLETE"), records};
  }));
  const conflicts = result.groups.filter(group => group.assessment.signals.conflict).map(group => ({
    medication:group.medication, key:group.groupKey, references:group.assertions.map(item => item.id),
  }));
  const missingCoverage = coverage.filter(item => !item.complete).length;
  return {asOf:claim.asOf,timeline,coverage,conflicts,missingCoverage,
    stale:result.groups.some(group => group.assessment.signals.stale),
    claimSupported:proof.status === "PROVEN", expectedStatus:claim.expectedStatus};
}
