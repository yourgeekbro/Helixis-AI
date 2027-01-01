import type { SyntheticEvidencePublication } from "./synthetic-evidence-publication";
import { isStoredClaimSupportCurrent, type MedicationReconciliationResult } from "../../domain/clinical/reconciliation";

function scopedCoverage(result:MedicationReconciliationResult,evidence:SyntheticEvidencePublication["evidence"]) {
  return result.groups.flatMap(group=>group.evidenceInspection.coverageChecks.map(check=>({
    sourceId:check.sourceId, name:evidence.sources.find(item=>item.id===check.sourceId)?.displayName??check.sourceId,
    medication:group.medication.display,scope:check.scope,from:check.periodStart,to:check.periodEnd,
    complete:check.state==="COMPLETE",state:check.state,reasons:check.reasons,records:check.records,
  })));
}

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
  const coverage = scopedCoverage(result,evidence);
  const conflicts = result.groups.filter(group => group.assessment.signals.conflict).map(group => ({
    medication:group.medication, key:group.groupKey, references:group.assertions.map(item => item.id),currentConflict:group.evidenceInspection.currentConflict,historicalConflict:group.evidenceInspection.historicalConflict,
  }));
  const missingCoverage = coverage.filter(item => !item.complete).length;
  return {asOf:claim.asOf,timeline,coverage,conflicts,missingCoverage,
    stale:result.groups.some(group => group.assessment.signals.stale),
    claimSupported:isStoredClaimSupportCurrent(proof,result), expectedStatus:claim.expectedStatus};
}

/** Multi-medication brief preserves each distinct proof and does not collapse
 * statuses into a single prescribing recommendation. Validated V2 only. */
export function prepareCatalogueEncounter(
  publication:import("./synthetic-catalogue-publication").SyntheticCataloguePublication,
  result:MedicationReconciliationResult,
) {
  const timeline=result.groups.flatMap(group=>group.assertions)
    .sort((a,b)=>a.temporal.recordedAt.localeCompare(b.temporal.recordedAt)||a.id.localeCompare(b.id));
  const ids=new Set(timeline.map(item=>item.id));
  const cited=publication.claims.flatMap(item=>item.proof.evidenceAssertionIds);
  if (!ids.size||ids.size!==timeline.length||cited.length!==ids.size||new Set(cited).size!==ids.size||
      cited.some(id=>!ids.has(id))||result.evaluatedAt!==publication.evaluatedAt) throw Error("Catalogue encounter proof mismatch.");
  const coverage=scopedCoverage(result,publication.evidence);
  const conflicts=result.groups.filter(group=>group.assessment.signals.conflict).map(group=>({
    medication:group.medication,key:group.groupKey,references:group.assertions.map(item=>item.id),currentConflict:group.evidenceInspection.currentConflict,historicalConflict:group.evidenceInspection.historicalConflict,
  }));
  return {asOf:publication.evaluatedAt,timeline,coverage,conflicts,
    missingCoverage:coverage.filter(item=>!item.complete).length,stale:result.groups.some(group=>group.assessment.signals.stale),
    claimSupported:publication.claims.every(item=>isStoredClaimSupportCurrent(item.proof,result)),expectedStatus:null,
  };
}
