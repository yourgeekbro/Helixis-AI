import {
  createSyntheticCaseCatalogue,
  syntheticCatalogueAsOf,
  syntheticCatalogueStaleAfterMs,
  syntheticCatalogueVersion,
} from "../../domain/clinical/fixtures/synthetic-case-catalogue";
import { proveMedicationStatusClaim, type ClaimProof, type MedicationStatusClaim } from "../../domain/clinical/claim-proof";
import type { PersistedMedicationEvidence } from "../../domain/clinical/postgres-evidence-repository";
import { medicationIdentityKey, reconcileMedicationEvidence } from "../../domain/clinical/reconciliation";

export type SyntheticCatalogueCaseCode = `${typeof syntheticCatalogueVersion}:CAT-${string}`;

export function isSyntheticCatalogueCaseCode(value:unknown):value is SyntheticCatalogueCaseCode {
  return typeof value==="string" && /^MEDICATION_CATALOGUE_V2:CAT-(0[1-9]|[12][0-9]|30)$/.test(value) &&
    value.length===syntheticCatalogueVersion.length+7;
}
export const catalogueProofId = (claimId:string)=>claimId+"-proof-v2";

export interface SyntheticCataloguePublication {
  catalogueVersion: typeof syntheticCatalogueVersion;
  caseCode: SyntheticCatalogueCaseCode;
  evaluatedAt: string;
  evidence: PersistedMedicationEvidence;
  claims: Array<{claim: MedicationStatusClaim; proof: ClaimProof}>;
}

// Compare JSON structurally, independent of JSONB's object-key ordering.
// Array order is part of the fixed catalogue representation. Inputs from
// outside the catalogue are never normalized into acceptable evidence.
function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length) throw Error("Non-JSON array.");
    return "[" + value.map(canonical).join(",") + "]";
  }
  if (value !== null && typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if ((prototype !== Object.prototype && prototype !== null) || Object.getOwnPropertySymbols(value).length) {
      throw Error("Non-JSON object.");
    }
    const object = value as Record<string, unknown>;
    return "{" + Object.keys(object).sort()
      .map(key => JSON.stringify(key) + ":" + canonical(object[key])).join(",") + "}";
  }
  if (value === null || typeof value === "string" || typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value))) return JSON.stringify(value);
  throw Error("Non-JSON value.");
}

/** Build the exact immutable snapshot for a known fabricated catalogue case.
 * The code must come from trusted subject configuration, never from a proposed
 * snapshot. No database, I/O, automatic provisioning or real-data path. */
export function expectedSyntheticCataloguePublication(caseCode: string): SyntheticCataloguePublication {
  if (!isSyntheticCatalogueCaseCode(caseCode)) {
    throw Error("Unknown synthetic catalogue case code.");
  }
  const caseId = caseCode.slice(syntheticCatalogueVersion.length + 1);
  const fixture = createSyntheticCaseCatalogue().find(item => item.id === caseId);
  if (!fixture) throw Error("Unknown synthetic catalogue case code.");

  // Source IDs are case-scoped. Multiple assertions can refer to one original
  // source record; the immutable evidence representation lists it only once.
  const sources = new Map<string, PersistedMedicationEvidence["sources"][number]>();
  const assertions = fixture.assertions.map(({sourceText: _sourceText, ...item}) => item);
  for (const assertion of assertions) {
    const previouslySeen = sources.get(assertion.source.id);
    if (previouslySeen && canonical(previouslySeen) !== canonical(assertion.source)) {
      throw Error("Inconsistent synthetic source identity.");
    }
    sources.set(assertion.source.id, assertion.source);
  }
  const evidence: PersistedMedicationEvidence = {
    sources: [...sources.values()], assertions, coverage: fixture.coverage,
  };

  const reconciliation = reconcileMedicationEvidence({
    assertions: evidence.assertions, coverage: evidence.coverage,
    coveragePlans:fixture.expectations.map(item=>({medication:item.claim.medication,requirements:item.claim.coverageRequirements})),
    policy: {asOf: syntheticCatalogueAsOf, staleAfterMs: syntheticCatalogueStaleAfterMs},
  });
  if (reconciliation.groups.length !== fixture.expectations.length) {
    throw Error("Synthetic catalogue reconciliation does not meet its expected shape.");
  }
  const claimKeys = new Set<string>();
  const claims = fixture.expectations.map(expectation => {
    const key = medicationIdentityKey(expectation.claim.medication);
    if (claimKeys.has(key)) throw Error("Duplicate synthetic catalogue claim.");
    claimKeys.add(key);
    const group = reconciliation.groups.find(item => item.groupKey === key);
    if (!group || group.assessment.state !== expectation.assessment ||
        group.duplicateClusters.length !== expectation.duplicateClusters) {
      throw Error("Synthetic catalogue reconciliation does not meet its expected outcome.");
    }
    const claim = expectation.claim;
    const proof = proveMedicationStatusClaim({
      claim, assertions: evidence.assertions, coverage: evidence.coverage,
      policy: {evaluatedAt: syntheticCatalogueAsOf, staleAfterMs: syntheticCatalogueStaleAfterMs},
    });
    if (proof.status !== expectation.proof ||
        !proof.checks.evidenceComplete || !proof.checks.provenanceValid || !proof.checks.temporalContextValid) {
      throw Error("Synthetic catalogue claim proof does not meet its expected outcome.");
    }
    return {claim, proof};
  });
  return {
    catalogueVersion: syntheticCatalogueVersion,
    caseCode: caseCode as SyntheticCatalogueCaseCode,
    evaluatedAt: syntheticCatalogueAsOf,
    evidence, claims,
  };
}

/** Validate exact content *and* independently supplied case identity. Return a
 * freshly generated typed snapshot, not an untrusted value cast to our type.
 * This V2 contract is intentionally not accepted by the live V1 read path. */
export function validateSyntheticCataloguePublication(
  value: unknown,
  expectedCaseCode: string,
): SyntheticCataloguePublication {
  const expected = expectedSyntheticCataloguePublication(expectedCaseCode);
  try {
    if (canonical(value) === canonical(expected)) return expected;
  } catch {
    // Invalid inputs (including non-JSON circular structures) fail closed.
  }
  throw Error("Synthetic publication does not match the expected versioned case.");
}
