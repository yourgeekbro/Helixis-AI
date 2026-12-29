/**
 * Narrative clinical assertions are faithful representations of what a source
 * states, not verified clinical facts. This module defines a vendor-neutral
 * contract only; it does not extract, interpret, or reconcile live documents.
 */

export type NarrativeISODateTime = string;

export type NarrativeClinicalDomain =
  | "CONDITION"
  | "SYMPTOM"
  | "MEDICATION"
  | "PROCEDURE"
  | "INVESTIGATION"
  | "ALLERGY"
  | "SOCIAL_HISTORY"
  | "FAMILY_HISTORY"
  | "OTHER";

export interface NarrativeConcept {
  /** Optional coding system URI/name; absence must not be silently filled. */
  system?: string;
  /** Code within system, when an exact mapping is justified. */
  code?: string;
  display: string;
  domain: NarrativeClinicalDomain;
}

export type AssertionPolarity = "AFFIRMED" | "NEGATED" | "UNKNOWN";
export type AssertionCertainty = "CERTAIN" | "POSSIBLE" | "CONDITIONAL" | "UNKNOWN";
export type AssertionExperiencer = "PATIENT" | "FAMILY_MEMBER" | "OTHER" | "UNKNOWN";
export type AssertionTemporalPrecision = "INSTANT" | "DAY" | "MONTH" | "YEAR" | "UNKNOWN";

export type AssertionEffectiveTime =
  | {
      kind: "POINT";
      value: NarrativeISODateTime;
      precision: AssertionTemporalPrecision;
    }
  | {
      kind: "INTERVAL";
      start: NarrativeISODateTime;
      end: NarrativeISODateTime | null;
      precision: AssertionTemporalPrecision;
    }
  | {
      kind: "UNKNOWN";
      reason: "NOT_STATED" | "AMBIGUOUS" | "UNPARSEABLE";
    };

export interface NarrativeAttribution {
  /** Opaque actor reference in the source system, if available. */
  actorRef?: string;
  displayName?: string;
  role?: string;
  /** Whether the statement is authored, reported, or unattributed. */
  kind: "DOCUMENT_AUTHOR" | "PATIENT_REPORTED" | "CAREGIVER_REPORTED" | "QUOTED_OTHER" | "UNKNOWN";
}

export interface NarrativeEvidenceLocator {
  /** Opaque source/document reference; never a patient identifier. */
  sourceRef: string;
  /** Source version or digest reference, when supplied by the source system. */
  sourceVersion?: string;
  /** Stable location within the source, not a generated citation. */
  location:
    | { kind: "CHARACTER_RANGE"; start: number; end: number }
    | { kind: "PAGE_RANGE"; startPage: number; endPage: number }
    | { kind: "LINE_RANGE"; startLine: number; endLine: number }
    | { kind: "SECTION"; section: string }
    | { kind: "DOCUMENT_ONLY" };
  /** Exact source excerpt used for the assertion; may be omitted if unavailable. */
  quotedText?: string;
}

export interface NarrativeExtractionProvenance {
  method: "RULE_BASED" | "MODEL_ASSISTED" | "HUMAN_ENTERED" | "SOURCE_STRUCTURED";
  extractorName: string;
  extractorVersion: string;
  /** Extraction confidence only; never clinical certainty or proof. */
  confidence?: number;
}

export interface NarrativeClinicalAssertion {
  id: string;
  /** Opaque subject reference, scoped by the caller's tenant/authorization layer. */
  subjectRef: string;
  concept: NarrativeConcept;
  /** Faithful wording as represented by this assertion. */
  assertionText: string;
  polarity: AssertionPolarity;
  certainty: AssertionCertainty;
  experiencer: AssertionExperiencer;
  attribution: NarrativeAttribution;
  /** Clinical time described by the statement, distinct from note time. */
  effectiveTime: AssertionEffectiveTime;
  /** Time the source document recorded/published the statement. */
  recordedAt: NarrativeISODateTime;
  evidence: NarrativeEvidenceLocator;
  extraction: NarrativeExtractionProvenance;
}

const isDateTime = (value: string): boolean => value.length > 0 && Number.isFinite(Date.parse(value));

/** Returns issues without coercing, repairing, or upgrading an assertion. */
export function validateNarrativeClinicalAssertion(
  assertion: NarrativeClinicalAssertion,
): string[] {
  const issues: string[] = [];
  if (!assertion.id.trim()) issues.push("ASSERTION_ID_REQUIRED");
  if (!assertion.subjectRef.trim()) issues.push("SUBJECT_REF_REQUIRED");
  if (!assertion.concept.display.trim()) issues.push("CONCEPT_DISPLAY_REQUIRED");
  if (!assertion.assertionText.trim()) issues.push("ASSERTION_TEXT_REQUIRED");
  if (!assertion.evidence.sourceRef.trim()) issues.push("EVIDENCE_SOURCE_REF_REQUIRED");
  if (!isDateTime(assertion.recordedAt)) issues.push("RECORDED_AT_INVALID");

  if ((assertion.concept.code && !assertion.concept.system) ||
      (assertion.concept.system && !assertion.concept.code)) {
    issues.push("CONCEPT_SYSTEM_AND_CODE_MUST_APPEAR_TOGETHER");
  }

  if (assertion.extraction.extractorName.trim() === "" ||
      assertion.extraction.extractorVersion.trim() === "") {
    issues.push("EXTRACTOR_IDENTITY_REQUIRED");
  }
  if (assertion.extraction.confidence !== undefined &&
      (!Number.isFinite(assertion.extraction.confidence) ||
       assertion.extraction.confidence < 0 ||
       assertion.extraction.confidence > 1)) {
    issues.push("EXTRACTION_CONFIDENCE_OUT_OF_RANGE");
  }

  const time = assertion.effectiveTime;
  if (time.kind === "POINT" && !isDateTime(time.value)) {
    issues.push("EFFECTIVE_POINT_TIME_INVALID");
  }
  if (time.kind === "INTERVAL") {
    const start = Date.parse(time.start);
    const end = time.end === null ? null : Date.parse(time.end);
    if (!Number.isFinite(start)) issues.push("EFFECTIVE_INTERVAL_START_INVALID");
    if (time.end !== null && !Number.isFinite(end)) issues.push("EFFECTIVE_INTERVAL_END_INVALID");
    if (Number.isFinite(start) && end !== null && Number.isFinite(end) && end <= start) {
      issues.push("EFFECTIVE_INTERVAL_END_NOT_AFTER_START");
    }
  }

  const locator = assertion.evidence.location;
  if (locator.kind === "CHARACTER_RANGE") {
    if (!Number.isInteger(locator.start) || !Number.isInteger(locator.end) ||
        locator.start < 0 || locator.end <= locator.start) {
      issues.push("CHARACTER_RANGE_INVALID");
    }
  } else if (locator.kind === "PAGE_RANGE") {
    if (!Number.isInteger(locator.startPage) || !Number.isInteger(locator.endPage) ||
        locator.startPage < 1 || locator.endPage < locator.startPage) {
      issues.push("PAGE_RANGE_INVALID");
    }
  } else if (locator.kind === "LINE_RANGE") {
    if (!Number.isInteger(locator.startLine) || !Number.isInteger(locator.endLine) ||
        locator.startLine < 1 || locator.endLine < locator.startLine) {
      issues.push("LINE_RANGE_INVALID");
    }
  } else if (locator.kind === "SECTION" && !locator.section.trim()) {
    issues.push("EVIDENCE_SECTION_REQUIRED");
  }

  if (assertion.evidence.quotedText !== undefined && !assertion.evidence.quotedText.trim()) {
    issues.push("QUOTED_EVIDENCE_MUST_NOT_BE_BLANK");
  }
  return issues;
}

/** A valid contract remains an assertion, never a clinical proof status. */
export function assertNarrativeClinicalAssertion(
  assertion: NarrativeClinicalAssertion,
): NarrativeClinicalAssertion {
  const issues = validateNarrativeClinicalAssertion(assertion);
  if (issues.length > 0) throw new Error(`INVALID_NARRATIVE_ASSERTION:${issues.join(",")}`);
  return assertion;
}
