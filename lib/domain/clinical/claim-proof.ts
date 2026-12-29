import {
  validateMedicationAssertion,
  type CoverageRecord,
  type MedicationAssertion,
  type MedicationStatusAssertion,
} from "./medication";
import { medicationIdentityKey, type MedicationIdentity } from "./reconciliation";

export type ProofStatus = "PROVEN" | "CONFLICTED" | "PARTIAL" | "STALE" | "UNPROVEN";

export interface CoverageRequirement {
  sourceIds: string[];
  scope: CoverageRecord["scope"];
  periodStart: string;
  periodEnd: string;
}

export interface MedicationStatusClaim {
  id: string;
  medication: MedicationIdentity;
  expectedStatus: Exclude<MedicationStatusAssertion, "UNKNOWN">;
  /** Clinical time at which the statement is intended to apply. */
  asOf: string;
  /** Must include every supplied assertion for this medication identity. */
  evidenceAssertionIds: string[];
  /** Explicit source/scope/time coverage that must be present to prove this claim. */
  coverageRequirements: CoverageRequirement[];
}

export interface ClaimProof {
  claimId: string;
  statement: string;
  status: ProofStatus;
  evaluatedAt: string;
  checks: {
    evidenceComplete: boolean;
    provenanceValid: boolean;
    temporalContextValid: boolean;
    sourceCoverageComplete: boolean;
    evidenceFresh: boolean;
    assertionsAgree: boolean;
    expectedStatusSupported: boolean;
  };
  evidenceAssertionIds: string[];
  evidenceSources: Array<{
    assertionId: string;
    sourceId: string;
    sourceKind: MedicationAssertion["source"]["kind"];
    sourceDisplayName: string;
    sourceRecordId: string;
    capturedAt: string;
    assertedStatus: MedicationStatusAssertion;
    effectiveFrom: string;
    effectiveTo: string | null;
    recordedAt: string;
  }>;
  reasons: string[];
}

export interface ClaimProofPolicy {
  evaluatedAt: string;
  staleAfterMs: number;
}

const validDate = (value: string) => Number.isFinite(Date.parse(value));

function effectiveAt(assertion: MedicationAssertion, asOf: number): boolean {
  const start = Date.parse(assertion.temporal.effectiveFrom);
  const end = assertion.temporal.effectiveTo === null
    ? Number.POSITIVE_INFINITY
    : Date.parse(assertion.temporal.effectiveTo);
  return start <= asOf && asOf < end;
}

function coverageRequirementIssues(requirement: CoverageRequirement): string[] {
  const issues: string[] = [];
  if (requirement.sourceIds.length === 0) issues.push("Coverage requirement must name at least one source.");
  if (new Set(requirement.sourceIds).size !== requirement.sourceIds.length) {
    issues.push("Coverage requirement source IDs must be unique.");
  }
  if (!validDate(requirement.periodStart)) issues.push("Coverage periodStart must be a valid date-time.");
  if (!validDate(requirement.periodEnd)) issues.push("Coverage periodEnd must be a valid date-time.");
  if (
    validDate(requirement.periodStart) &&
    validDate(requirement.periodEnd) &&
    Date.parse(requirement.periodEnd) <= Date.parse(requirement.periodStart)
  ) {
    issues.push("Coverage periodEnd must be later than periodStart.");
  }
  return issues;
}

/**
 * Deterministic proof checker for a narrow claim type: medication status at an
 * explicit clinical time. This is a proof of consistency with supplied
 * evidence and declared coverage, not proof of adherence or clinical truth.
 */
export function proveMedicationStatusClaim(args: {
  claim: MedicationStatusClaim;
  assertions: MedicationAssertion[];
  coverage: CoverageRecord[];
  policy: ClaimProofPolicy;
}): ClaimProof {
  const { claim, assertions, coverage, policy } = args;
  if (!validDate(policy.evaluatedAt)) throw new Error("Proof evaluatedAt must be a valid date-time.");
  if (!Number.isFinite(policy.staleAfterMs) || policy.staleAfterMs < 0) {
    throw new Error("staleAfterMs must be a non-negative finite number.");
  }

  const reasons: string[] = [];
  const asOf = Date.parse(claim.asOf);
  const evaluatedAt = Date.parse(policy.evaluatedAt);
  const claimIssues: string[] = [];
  if (!claim.id.trim()) claimIssues.push("Claim id is required.");
  if (!validDate(claim.asOf)) claimIssues.push("Claim asOf must be a valid date-time.");
  if (claim.evidenceAssertionIds.length === 0) claimIssues.push("Claim must cite at least one evidence assertion.");
  if (new Set(claim.evidenceAssertionIds).size !== claim.evidenceAssertionIds.length) {
    claimIssues.push("Claim evidence assertion IDs must be unique.");
  }
  claim.coverageRequirements.forEach((requirement) => {
    claimIssues.push(...coverageRequirementIssues(requirement));
  });

  let medicationKey: string | null = null;
  try {
    medicationKey = medicationIdentityKey(claim.medication);
  } catch (error) {
    claimIssues.push(error instanceof Error ? error.message : "Medication identity is invalid.");
  }
  reasons.push(...claimIssues);

  const relevantAssertions = medicationKey === null
    ? []
    : assertions.filter((assertion) => {
        try {
          return medicationIdentityKey({
            conceptId: assertion.medication.conceptId,
            display: assertion.medication.display,
            strength: assertion.medication.strength,
            form: assertion.medication.form,
          }) === medicationKey;
        } catch {
          return false;
        }
      });

  const suppliedIds = new Set(claim.evidenceAssertionIds);
  const relevantIds = new Set(relevantAssertions.map((item) => item.id));
  const evidenceComplete =
    relevantAssertions.length > 0 &&
    relevantIds.size === relevantAssertions.length &&
    suppliedIds.size === relevantIds.size &&
    [...relevantIds].every((id) => suppliedIds.has(id)) &&
    [...suppliedIds].every((id) => relevantIds.has(id));

  if (!evidenceComplete) {
    reasons.push("Claim evidence references must include every supplied assertion for this medication identity and no unrelated assertion.");
  }

  const referencedAssertions = claim.evidenceAssertionIds
    .map((id) => assertions.find((assertion) => assertion.id === id))
    .filter((item): item is MedicationAssertion => item !== undefined);
  const provenanceIssues = referencedAssertions.flatMap((item) =>
    validateMedicationAssertion(item).map((issue) => `${item.id}: ${issue}`),
  );
  const provenanceValid =
    referencedAssertions.length === claim.evidenceAssertionIds.length &&
    provenanceIssues.length === 0;
  if (referencedAssertions.length !== claim.evidenceAssertionIds.length) {
    reasons.push("One or more cited assertion IDs do not exist in the supplied evidence.");
  }
  reasons.push(...provenanceIssues);

  const temporalContextValid =
    validDate(claim.asOf) &&
    asOf <= evaluatedAt &&
    referencedAssertions.every((item) =>
      validDate(item.temporal.effectiveFrom) &&
      (item.temporal.effectiveTo === null || validDate(item.temporal.effectiveTo)) &&
      validDate(item.temporal.recordedAt) &&
      Date.parse(item.temporal.recordedAt) <= evaluatedAt &&
      validDate(item.source.capturedAt) &&
      Date.parse(item.source.capturedAt) <= evaluatedAt,
    );
  if (!temporalContextValid) {
    reasons.push("Claim time and cited evidence timestamps must be valid and cannot be in the future relative to proof evaluation.");
  }

  const activeAssertions = relevantAssertions.filter((item) => effectiveAt(item, asOf));
  const activeDeterminate = activeAssertions.filter((item) => item.assertedStatus !== "UNKNOWN");
  const activeStatuses = new Set(activeDeterminate.map((item) => item.assertedStatus));
  const assertionsAgree = activeStatuses.size <= 1 && activeAssertions.every(
    (item) => item.assertedStatus === "UNKNOWN" || activeStatuses.has(item.assertedStatus),
  );
  if (activeAssertions.length === 0) reasons.push("No cited medication assertion is effective at the claim's as-of time.");
  if (!assertionsAgree) reasons.push("Effective source assertions disagree at the claim's as-of time.");
  if (activeAssertions.some((item) => item.assertedStatus === "UNKNOWN")) {
    reasons.push("At least one effective source assertion has an unknown status.");
  }

  const expectedStatusSupported =
    activeDeterminate.length > 0 &&
    activeStatuses.size === 1 &&
    activeStatuses.has(claim.expectedStatus);
  if (activeDeterminate.length > 0 && !expectedStatusSupported && assertionsAgree) {
    reasons.push("The effective source assertions do not support the claim's expected status.");
  }

  const requiredSourceIds = new Set(claim.coverageRequirements.flatMap((item) => item.sourceIds));
  let sourceCoverageComplete =
    claim.coverageRequirements.length > 0 &&
    relevantAssertions.every((item) => requiredSourceIds.has(item.source.id));
  let coverageStale = false;
  if (claim.coverageRequirements.length > 0 && !sourceCoverageComplete) {
    reasons.push("Every source contributing a medication assertion must have an explicit coverage requirement.");
  }
  for (const requirement of claim.coverageRequirements) {
    for (const sourceId of requirement.sourceIds) {
      const matching = coverage.filter((record) =>
        record.sourceId === sourceId &&
        record.scope === requirement.scope &&
        Date.parse(record.periodStart) <= Date.parse(requirement.periodStart) &&
        Date.parse(record.periodEnd) >= Date.parse(requirement.periodEnd),
      );
      const complete = matching.filter((record) => record.completeness === "COMPLETE");
      if (complete.length === 0) {
        sourceCoverageComplete = false;
        reasons.push(`No complete coverage record satisfies ${sourceId} / ${requirement.scope} for the required period.`);
        continue;
      }
      const fresh = complete.some((record) => {
        const queriedAt = Date.parse(record.queriedAt);
        return Number.isFinite(queriedAt) && queriedAt <= evaluatedAt &&
          evaluatedAt - queriedAt <= policy.staleAfterMs;
      });
      if (!fresh) coverageStale = true;
    }
  }
  if (claim.coverageRequirements.length === 0) {
    sourceCoverageComplete = false;
    reasons.push("Claim must declare explicit source coverage requirements.");
  }
  if (coverageStale) reasons.push("The required source coverage query is outside the configured freshness window.");

  const latestRecordedAt = activeAssertions.reduce(
    (latest, item) => Math.max(latest, Date.parse(item.temporal.recordedAt)),
    Number.NEGATIVE_INFINITY,
  );
  const assertionFresh =
    activeAssertions.length > 0 &&
    Number.isFinite(latestRecordedAt) &&
    evaluatedAt - latestRecordedAt <= policy.staleAfterMs;
  const evidenceFresh = assertionFresh && !coverageStale;
  if (!assertionFresh && activeAssertions.length > 0) {
    reasons.push("The latest effective assertion is outside the configured freshness window.");
  }

  const checks = {
    evidenceComplete,
    provenanceValid,
    temporalContextValid,
    sourceCoverageComplete,
    evidenceFresh,
    assertionsAgree,
    expectedStatusSupported,
  };

  let status: ProofStatus;
  if (claimIssues.length > 0 || !evidenceComplete || !provenanceValid || !temporalContextValid || activeAssertions.length === 0) {
    status = "UNPROVEN";
  } else if (!assertionsAgree) {
    status = "CONFLICTED";
  } else if (!sourceCoverageComplete || activeAssertions.some((item) => item.assertedStatus === "UNKNOWN")) {
    status = "PARTIAL";
  } else if (!evidenceFresh) {
    status = "STALE";
  } else if (expectedStatusSupported) {
    status = "PROVEN";
  } else {
    status = "UNPROVEN";
  }

  if (reasons.length === 0) reasons.push("All declared evidence, provenance, temporal, coverage, freshness, and status checks passed.");

  const evidenceSources = referencedAssertions.map((item) => ({
    assertionId: item.id,
    sourceId: item.source.id,
    sourceKind: item.source.kind,
    sourceDisplayName: item.source.displayName,
    sourceRecordId: item.source.sourceRecordId,
    capturedAt: item.source.capturedAt,
    assertedStatus: item.assertedStatus,
    effectiveFrom: item.temporal.effectiveFrom,
    effectiveTo: item.temporal.effectiveTo,
    recordedAt: item.temporal.recordedAt,
  })).sort((a, b) => a.assertionId < b.assertionId ? -1 : a.assertionId > b.assertionId ? 1 : 0);

  return {
    claimId: claim.id,
    statement: "The supplied source evidence records " + claim.medication.display + " as " + claim.expectedStatus.toLocaleLowerCase("en-US").replace("_", " ") + " at " + claim.asOf + ".",
    status,
    evaluatedAt: policy.evaluatedAt,
    checks,
    evidenceAssertionIds: [...claim.evidenceAssertionIds].sort(),
    evidenceSources,
    reasons,
  };
}
