/**
 * Helixis clinical domain primitives.
 *
 * These types preserve source assertions as reported. They do not establish
 * clinical truth, medication adherence, or a prescribing recommendation.
 */

export type ISODateTime = string;
export type ClinicalState = "SUPPORTED" | "CONFLICTED" | "PARTIAL" | "STALE";

export type SourceKind =
  | "EHR_MEDICATION_LIST"
  | "DISCHARGE_NOTE"
  | "PRESCRIPTION"
  | "PHARMACY_DISPENSE"
  | "MAR"
  | "PATIENT_OR_CAREGIVER_REPORT"
  | "EXTERNAL_RECORD"
  | "OTHER";

export interface EvidenceSource {
  id: string;
  kind: SourceKind;
  displayName: string;
  organization?: string;
  /** Stable identifier within the source system; never a patient identifier. */
  sourceRecordId: string;
  /** When this source record was captured by Helixis. */
  capturedAt: ISODateTime;
}

export interface TemporalContext {
  /** When the assertion is said to be true in the clinical world. */
  effectiveFrom: ISODateTime;
  /** Exclusive end of validity; null means the source did not specify one. */
  effectiveTo: ISODateTime | null;
  /** When the source recorded or published this assertion. */
  recordedAt: ISODateTime;
}

export type MedicationStatusAssertion = "ACTIVE" | "STOPPED" | "ON_HOLD" | "UNKNOWN";

export interface MedicationAssertion {
  id: string;
  medication: {
    /** Normalized concept identifier when available; not required for ingestion. */
    conceptId?: string;
    display: string;
    strength?: string;
    form?: string;
  };
  assertedStatus: MedicationStatusAssertion;
  temporal: TemporalContext;
  source: EvidenceSource;
  /** Original source wording retained for inspection; do not treat as normalized truth. */
  sourceText?: string;
}

export interface CoverageRecord {
  id: string;
  sourceId: string;
  scope: "MEDICATION_HISTORY" | "PRESCRIPTIONS" | "DISPENSES" | "ADMINISTRATIONS";
  periodStart: ISODateTime;
  periodEnd: ISODateTime;
  completeness: "COMPLETE" | "PARTIAL" | "UNAVAILABLE" | "NOT_QUERIED";
  queriedAt: ISODateTime;
  /** Explicitly describes what is missing or why coverage is limited. */
  limitations: string[];
}

interface MedicationEventBase {
  id: string;
  medicationDisplay: string;
  source: EvidenceSource;
  occurredAt: ISODateTime;
  recordedAt: ISODateTime;
  sourceText?: string;
}

export type MedicationLifecycleEvent =
  | (MedicationEventBase & {
      kind: "ORDER";
      action: "START" | "CHANGE" | "STOP" | "RENEW";
      doseText?: string;
      routeText?: string;
      frequencyText?: string;
      intendedDurationText?: string;
    })
  | (MedicationEventBase & {
      kind: "DISPENSE";
      quantityText?: string;
      daysSupply?: number;
      pharmacyName?: string;
    })
  | (MedicationEventBase & {
      kind: "ADMINISTRATION";
      doseGivenText?: string;
      routeText?: string;
      administrationOutcome: "GIVEN" | "NOT_GIVEN" | "UNKNOWN";
    })
  | (MedicationEventBase & {
      kind: "PATIENT_REPORT";
      reportedStatus: MedicationStatusAssertion;
      reporter: "PATIENT" | "CAREGIVER" | "UNKNOWN";
    });

export interface ReconciliationDecision {
  id: string;
  medicationDisplay: string;
  outcome: "ACCEPTED" | "REJECTED" | "DEFERRED";
  actor: {
    id: string;
    displayName: string;
    role: string;
  };
  decidedAt: ISODateTime;
  rationale: string;
  referencedAssertionIds: string[];
  /** A review decision is an auditable human action, not a mutation of source assertions. */
  supersedesDecisionId?: string;
}

export interface MedicationEvidenceSet {
  assertions: MedicationAssertion[];
  coverage: CoverageRecord[];
}

export interface EvidenceAssessment {
  state: ClinicalState;
  signals: {
    conflict: boolean;
    incompleteCoverage: boolean;
    stale: boolean;
  };
  assertionCount: number;
  evaluatedAt: ISODateTime;
  /** The assessment explains its result; it never removes or rewrites input evidence. */
  reasons: string[];
}

export interface AssessmentPolicy {
  asOf: ISODateTime;
  staleAfterMs: number;
}

/** Returns validation issues without coercing or repairing the supplied record. */
export function validateMedicationAssertion(assertion: MedicationAssertion): string[] {
  const issues: string[] = [];
  const parseable = (value: string) => Number.isFinite(Date.parse(value));

  if (!assertion.id.trim()) issues.push("Assertion id is required.");
  if (!assertion.medication.display.trim()) issues.push("Medication display is required.");
  if (!assertion.source.id.trim()) issues.push("Source id is required.");
  if (!assertion.source.sourceRecordId.trim()) issues.push("Source record id is required.");
  if (!parseable(assertion.source.capturedAt)) issues.push("Source capturedAt must be a valid ISO date-time.");
  if (!parseable(assertion.temporal.effectiveFrom)) issues.push("effectiveFrom must be a valid ISO date-time.");
  if (!parseable(assertion.temporal.recordedAt)) issues.push("recordedAt must be a valid ISO date-time.");

  if (assertion.temporal.effectiveTo !== null) {
    if (!parseable(assertion.temporal.effectiveTo)) {
      issues.push("effectiveTo must be a valid ISO date-time or null.");
    } else if (
      parseable(assertion.temporal.effectiveFrom) &&
      Date.parse(assertion.temporal.effectiveTo) <= Date.parse(assertion.temporal.effectiveFrom)
    ) {
      issues.push("effectiveTo must be later than effectiveFrom.");
    }
  }
  return issues;
}

export function validateCoverageRecord(record: CoverageRecord): string[] {
  const issues: string[] = [];
  const start = Date.parse(record.periodStart);
  const end = Date.parse(record.periodEnd);
  if (!record.id.trim()) issues.push("Coverage id is required.");
  if (!record.sourceId.trim()) issues.push("Coverage sourceId is required.");
  if (!Number.isFinite(start)) issues.push("periodStart must be a valid ISO date-time.");
  if (!Number.isFinite(end)) issues.push("periodEnd must be a valid ISO date-time.");
  if (Number.isFinite(start) && Number.isFinite(end) && end <= start) {
    issues.push("periodEnd must be later than periodStart.");
  }
  if (!Number.isFinite(Date.parse(record.queriedAt))) {
    issues.push("queriedAt must be a valid ISO date-time.");
  }
  if (record.completeness !== "COMPLETE" && record.limitations.length === 0) {
    issues.push("Non-complete coverage must explain at least one limitation.");
  }
  return issues;
}

/**
 * Deterministic evidence-state assessment for a single medication concept.
 * Conflicts are surfaced ahead of coverage/freshness in the primary label;
 * secondary signals remain available so no uncertainty is hidden.
 * @deprecated This retains historical single-set semantics. New reconciliation
 * should use the source/scope/window-aware assessScopedMedicationEvidence.
 */
export function assessMedicationEvidence(
  evidence: MedicationEvidenceSet,
  policy: AssessmentPolicy,
): EvidenceAssessment {
  const asOfMs = Date.parse(policy.asOf);
  if (!Number.isFinite(asOfMs)) throw new Error("Assessment asOf must be a valid ISO date-time.");
  if (!Number.isFinite(policy.staleAfterMs) || policy.staleAfterMs < 0) {
    throw new Error("staleAfterMs must be a non-negative finite number.");
  }

  const determinateAssertions = evidence.assertions.filter(
    (item) => item.assertedStatus !== "UNKNOWN",
  );
  const intervalsOverlap = (left: MedicationAssertion, right: MedicationAssertion) => {
    const leftStart = Date.parse(left.temporal.effectiveFrom);
    const rightStart = Date.parse(right.temporal.effectiveFrom);
    const leftEnd = left.temporal.effectiveTo === null
      ? Number.POSITIVE_INFINITY
      : Date.parse(left.temporal.effectiveTo);
    const rightEnd = right.temporal.effectiveTo === null
      ? Number.POSITIVE_INFINITY
      : Date.parse(right.temporal.effectiveTo);
    return leftStart < rightEnd && rightStart < leftEnd;
  };
  const conflict = determinateAssertions.some((left, index) =>
    determinateAssertions.slice(index + 1).some(
      (right) => left.assertedStatus !== right.assertedStatus && intervalsOverlap(left, right),
    ),
  );
  const incompleteCoverage =
    evidence.coverage.length === 0 ||
    evidence.coverage.some((item) => item.completeness !== "COMPLETE");
  const latestRecordedAt = evidence.assertions.reduce(
    (latest, item) => Math.max(latest, Date.parse(item.temporal.recordedAt)),
    Number.NEGATIVE_INFINITY,
  );
  const stale =
    evidence.assertions.length === 0 ||
    !Number.isFinite(latestRecordedAt) ||
    asOfMs - latestRecordedAt > policy.staleAfterMs;

  const reasons: string[] = [];
  if (conflict) reasons.push("Source assertions contain different determinate medication statuses.");
  if (incompleteCoverage) reasons.push("Medication source coverage is missing or incomplete.");
  if (stale) reasons.push("No recent recorded assertion meets the configured freshness window.");
  if (evidence.assertions.length === 0) reasons.push("No medication assertions were supplied.");
  if (reasons.length === 0) reasons.push("Available assertions agree and supplied coverage is complete and current.");

  const state: ClinicalState = conflict
    ? "CONFLICTED"
    : incompleteCoverage || determinateAssertions.length === 0
      ? "PARTIAL"
      : stale
        ? "STALE"
        : evidence.assertions.length > 0 && determinateAssertions.length > 0
          ? "SUPPORTED"
          : "PARTIAL";

  return {
    state,
    signals: { conflict, incompleteCoverage, stale },
    assertionCount: evidence.assertions.length,
    evaluatedAt: policy.asOf,
    reasons,
  };
}
