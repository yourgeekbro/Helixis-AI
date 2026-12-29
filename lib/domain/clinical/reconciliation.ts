import {
  assessMedicationEvidence,
  type AssessmentPolicy,
  type ClinicalState,
  type CoverageRecord,
  type EvidenceAssessment,
  type MedicationAssertion,
  type ReconciliationDecision,
} from "./medication";

export type MedicationIdentity = {
  conceptId?: string;
  display: string;
  strength?: string;
  form?: string;
};

export type DuplicateAssertionCluster = {
  /** Deterministically selected representative ID; all members remain preserved. */
  representativeAssertionId: string;
  assertionIds: string[];
  sourceId: string;
  sourceRecordId: string;
};

export type ReviewCoverage = "NEEDS_REVIEW" | "PARTIALLY_REVIEWED" | "REVIEWED";

export interface MedicationReconciliationGroup {
  groupKey: string;
  medication: MedicationIdentity;
  /** Original source assertions, in deterministic order; never deduplicated or rewritten. */
  assertions: MedicationAssertion[];
  assessment: EvidenceAssessment;
  duplicateClusters: DuplicateAssertionCluster[];
  review: {
    coverage: ReviewCoverage;
    reviewedAssertionIds: string[];
    unreviewedAssertionIds: string[];
    decisions: ReconciliationDecision[];
  };
}

export interface MedicationReconciliationResult {
  evaluatedAt: string;
  groups: MedicationReconciliationGroup[];
  rejectedDecisions: Array<{ decisionId: string; issues: string[] }>;
}

/**
 * Conservative medication identity:
 * - Prefer an explicit concept ID when both records supply one.
 * - Otherwise require exact normalized display + strength + form.
 * - No fuzzy matching, ingredient inference, dose equivalence, or synonym expansion.
 */
export function medicationIdentityKey(medication: MedicationIdentity): string {
  const conceptId = medication.conceptId?.trim().toLocaleLowerCase("en-US");
  if (conceptId) return `concept:${encodeURIComponent(conceptId)}`;

  const normalize = (value?: string) =>
    (value ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
  const display = normalize(medication.display);
  if (!display) throw new Error("Medication display is required to form a reconciliation key.");

  return [
    "display",
    encodeURIComponent(display),
    encodeURIComponent(normalize(medication.strength)),
    encodeURIComponent(normalize(medication.form)),
  ].join(":");
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function assertionOrder(left: MedicationAssertion, right: MedicationAssertion): number {
  return (
    compareText(left.medication.display, right.medication.display) ||
    compareText(left.temporal.effectiveFrom, right.temporal.effectiveFrom) ||
    compareText(left.temporal.recordedAt, right.temporal.recordedAt) ||
    compareText(left.source.id, right.source.id) ||
    compareText(left.id, right.id)
  );
}

function duplicateFingerprint(assertion: MedicationAssertion, groupKey: string): string {
  return [
    groupKey,
    assertion.source.id,
    assertion.source.sourceRecordId,
    assertion.assertedStatus,
    assertion.temporal.effectiveFrom,
    assertion.temporal.effectiveTo ?? "OPEN",
    assertion.temporal.recordedAt,
  ].map((part) => encodeURIComponent(part)).join("|");
}

function findDuplicateClusters(
  assertions: MedicationAssertion[],
  groupKey: string,
): DuplicateAssertionCluster[] {
  const buckets = new Map<string, MedicationAssertion[]>();
  for (const assertion of assertions) {
    const fingerprint = duplicateFingerprint(assertion, groupKey);
    const bucket = buckets.get(fingerprint) ?? [];
    bucket.push(assertion);
    buckets.set(fingerprint, bucket);
  }

  return [...buckets.entries()]
    .filter(([, members]) => members.length > 1)
    .map(([fingerprint, members]) => {
      const ordered = [...members].sort((a, b) => compareText(a.id, b.id));
      return {
        representativeAssertionId: ordered[0].id,
        assertionIds: ordered.map((item) => item.id),
        sourceId: ordered[0].source.id,
        sourceRecordId: ordered[0].source.sourceRecordId,
      };
    })
    .sort((a, b) => compareText(a.representativeAssertionId, b.representativeAssertionId));
}

function validateDecisionForGroup(
  decision: ReconciliationDecision,
  groupAssertionIds: Set<string>,
): string[] {
  const issues: string[] = [];
  if (!decision.id.trim()) issues.push("Decision id is required.");
  if (!decision.actor.id.trim()) issues.push("Decision actor id is required.");
  if (!decision.actor.displayName.trim()) issues.push("Decision actor display name is required.");
  if (!decision.actor.role.trim()) issues.push("Decision actor role is required.");
  if (!Number.isFinite(Date.parse(decision.decidedAt))) issues.push("Decision decidedAt must be a valid date-time.");
  if (!decision.rationale.trim()) issues.push("Decision rationale is required.");
  if (decision.referencedAssertionIds.length === 0) {
    issues.push("A decision must reference at least one assertion.");
  }
  if (new Set(decision.referencedAssertionIds).size !== decision.referencedAssertionIds.length) {
    issues.push("Decision assertion references must be unique.");
  }
  for (const assertionId of decision.referencedAssertionIds) {
    if (!groupAssertionIds.has(assertionId)) {
      issues.push(`Decision references assertion outside this medication group: ${assertionId}.`);
    }
  }
  return issues;
}

/**
 * Builds a read-only reconciliation view. It never selects a winning source,
 * removes duplicate assertions, or treats a clinician decision as source truth.
 */
export function reconcileMedicationEvidence(args: {
  assertions: MedicationAssertion[];
  coverage: CoverageRecord[];
  decisions?: ReconciliationDecision[];
  policy: AssessmentPolicy;
}): MedicationReconciliationResult {
  const grouped = new Map<string, MedicationAssertion[]>();
  for (const assertion of args.assertions) {
    const key = medicationIdentityKey({
      conceptId: assertion.medication.conceptId,
      display: assertion.medication.display,
      strength: assertion.medication.strength,
      form: assertion.medication.form,
    });
    const members = grouped.get(key) ?? [];
    members.push(assertion);
    grouped.set(key, members);
  }

  const decisions = args.decisions ?? [];
  const rejectedDecisions: MedicationReconciliationResult["rejectedDecisions"] = [];
  const groups = [...grouped.entries()]
    .sort(([left], [right]) => compareText(left, right))
    .map(([groupKey, inputAssertions]) => {
      const assertions = [...inputAssertions].sort(assertionOrder);
      const assertionIds = new Set(assertions.map((item) => item.id));
      const applicableDecisions: ReconciliationDecision[] = [];

      for (const decision of decisions) {
        const referencesThisGroup = decision.referencedAssertionIds.some((id) => assertionIds.has(id));
        if (!referencesThisGroup) continue;
        const issues = validateDecisionForGroup(decision, assertionIds);
        if (issues.length > 0) {
          rejectedDecisions.push({ decisionId: decision.id, issues });
          continue;
        }
        applicableDecisions.push(decision);
      }

      applicableDecisions.sort(
        (a, b) => Date.parse(a.decidedAt) - Date.parse(b.decidedAt) || compareText(a.id, b.id),
      );
      const reviewedIds = new Set(applicableDecisions.flatMap((item) => item.referencedAssertionIds));
      const reviewedAssertionIds = [...reviewedIds].sort(compareText);
      const unreviewedAssertionIds = [...assertionIds].filter((id) => !reviewedIds.has(id)).sort(compareText);
      const reviewCoverage: ReviewCoverage =
        reviewedAssertionIds.length === 0
          ? "NEEDS_REVIEW"
          : unreviewedAssertionIds.length > 0
            ? "PARTIALLY_REVIEWED"
            : "REVIEWED";

      const firstMedication = assertions[0].medication;
      const medication: MedicationIdentity = {
        ...(firstMedication.conceptId ? { conceptId: firstMedication.conceptId } : {}),
        display: firstMedication.display,
        ...(firstMedication.strength ? { strength: firstMedication.strength } : {}),
        ...(firstMedication.form ? { form: firstMedication.form } : {}),
      };

      return {
        groupKey,
        medication,
        assertions,
        assessment: assessMedicationEvidence(
          { assertions, coverage: args.coverage },
          args.policy,
        ),
        duplicateClusters: findDuplicateClusters(assertions, groupKey),
        review: {
          coverage: reviewCoverage,
          reviewedAssertionIds,
          unreviewedAssertionIds,
          decisions: applicableDecisions,
        },
      };
    });

  const uniqueRejected = new Map<string, { decisionId: string; issues: string[] }>();
  for (const rejected of rejectedDecisions) {
    const existing = uniqueRejected.get(rejected.decisionId);
    if (!existing) {
      uniqueRejected.set(rejected.decisionId, rejected);
    } else {
      existing.issues = [...new Set([...existing.issues, ...rejected.issues])].sort(compareText);
    }
  }

  return {
    evaluatedAt: args.policy.asOf,
    groups,
    rejectedDecisions: [...uniqueRejected.values()].sort((a, b) => compareText(a.decisionId, b.decisionId)),
  };
}

/** UI-safe label helper; it does not turn an assessment into a clinical recommendation. */
export function reconciliationAttentionLabel(
  state: ClinicalState,
  reviewCoverage: ReviewCoverage,
): string {
  if (state === "CONFLICTED") return "Conflicting source assertions";
  if (state === "PARTIAL") return "Incomplete evidence coverage";
  if (state === "STALE") return "Evidence may be out of date";
  if (reviewCoverage !== "REVIEWED") return "Human review required";
  return "Evidence aligned; review recorded";
}
