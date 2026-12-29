/**
 * Narrative clinical assertions represent source statements, not verified facts.
 */
export type NarrativeISODateTime = string;
export type NarrativeClinicalDomain = "CONDITION" | "SYMPTOM" | "MEDICATION" | "PROCEDURE" | "INVESTIGATION" | "ALLERGY" | "SOCIAL_HISTORY" | "FAMILY_HISTORY" | "OTHER";
export interface NarrativeConcept { system?: string; code?: string; display: string; domain: NarrativeClinicalDomain; }
export type AssertionPolarity = "AFFIRMED" | "NEGATED" | "UNKNOWN";
export type AssertionCertainty = "CERTAIN" | "POSSIBLE" | "CONDITIONAL" | "UNKNOWN";
export type AssertionExperiencer = "PATIENT" | "FAMILY_MEMBER" | "OTHER" | "UNKNOWN";
export type AssertionTemporalPrecision = "INSTANT" | "DAY" | "MONTH" | "YEAR" | "UNKNOWN";
export type AssertionEffectiveTime =
 | { kind: "POINT"; value: NarrativeISODateTime; precision: AssertionTemporalPrecision }
 | { kind: "INTERVAL"; start: NarrativeISODateTime; end: NarrativeISODateTime | null; precision: AssertionTemporalPrecision }
 | { kind: "UNKNOWN"; reason: "NOT_STATED" | "AMBIGUOUS" | "UNPARSEABLE" };
export interface NarrativeAttribution { actorRef?: string; displayName?: string; role?: string; kind: "DOCUMENT_AUTHOR" | "PATIENT_REPORTED" | "CAREGIVER_REPORTED" | "QUOTED_OTHER" | "UNKNOWN"; }
export interface NarrativeEvidenceLocator {
 sourceRef: string; sourceVersion?: string;
 location:
 | { kind: "CHARACTER_RANGE"; start: number; end: number }
 | { kind: "PAGE_RANGE"; startPage: number; endPage: number }
 | { kind: "LINE_RANGE"; startLine: number; endLine: number }
 | { kind: "SECTION"; section: string }
 | { kind: "DOCUMENT_ONLY" };
 quotedText?: string;
}
export interface NarrativeExtractionProvenance { method: "RULE_BASED" | "MODEL_ASSISTED" | "HUMAN_ENTERED" | "SOURCE_STRUCTURED"; extractorName: string; extractorVersion: string; confidence?: number; }
export interface NarrativeClinicalAssertion {
 id: string; subjectRef: string; concept: NarrativeConcept; assertionText: string;
 polarity: AssertionPolarity; certainty: AssertionCertainty; experiencer: AssertionExperiencer;
 attribution: NarrativeAttribution; effectiveTime: AssertionEffectiveTime; recordedAt: NarrativeISODateTime;
 evidence: NarrativeEvidenceLocator; extraction: NarrativeExtractionProvenance;
}
const isDateTime = (v: string): boolean => v.length > 0 && Number.isFinite(Date.parse(v));
const optionalNotBlank = (v: string | undefined): boolean => v === undefined || v.trim().length > 0;

/** Deterministic validation; never repairs, coerces or upgrades an assertion. */
export function validateNarrativeClinicalAssertion(a: NarrativeClinicalAssertion): string[] {
 const issues: string[] = [];
 if (!a.id.trim()) issues.push("ASSERTION_ID_REQUIRED");
 if (!a.subjectRef.trim()) issues.push("SUBJECT_REF_REQUIRED");
 if (!a.concept.display.trim()) issues.push("CONCEPT_DISPLAY_REQUIRED");
 if (!a.assertionText.trim()) issues.push("ASSERTION_TEXT_REQUIRED");
 if (!a.evidence.sourceRef.trim()) issues.push("EVIDENCE_SOURCE_REF_REQUIRED");
 if (!isDateTime(a.recordedAt)) issues.push("RECORDED_AT_INVALID");
 if ((a.concept.code && !a.concept.system) || (a.concept.system && !a.concept.code)) issues.push("CONCEPT_SYSTEM_AND_CODE_MUST_APPEAR_TOGETHER");
 if (![a.concept.system,a.concept.code,a.evidence.sourceVersion,a.attribution.actorRef,a.attribution.displayName,a.attribution.role].every(optionalNotBlank)) issues.push("OPTIONAL_METADATA_MUST_NOT_BE_BLANK");
 if (!a.extraction.extractorName.trim() || !a.extraction.extractorVersion.trim()) issues.push("EXTRACTOR_IDENTITY_REQUIRED");
 if (a.extraction.confidence !== undefined && (!Number.isFinite(a.extraction.confidence) || a.extraction.confidence < 0 || a.extraction.confidence > 1)) issues.push("EXTRACTION_CONFIDENCE_OUT_OF_RANGE");
 const t = a.effectiveTime;
 if (t.kind === "POINT") {
  if (!isDateTime(t.value)) issues.push("EFFECTIVE_POINT_TIME_INVALID");
  if (t.precision === "UNKNOWN") issues.push("KNOWN_TIME_REQUIRES_KNOWN_PRECISION");
 } else if (t.kind === "INTERVAL") {
  const start = Date.parse(t.start), end = t.end === null ? null : Date.parse(t.end);
  if (!Number.isFinite(start)) issues.push("EFFECTIVE_INTERVAL_START_INVALID");
  if (t.end !== null && !Number.isFinite(end)) issues.push("EFFECTIVE_INTERVAL_END_INVALID");
  if (Number.isFinite(start) && end !== null && Number.isFinite(end) && end <= start) issues.push("EFFECTIVE_INTERVAL_END_NOT_AFTER_START");
  if (t.precision === "UNKNOWN") issues.push("KNOWN_TIME_REQUIRES_KNOWN_PRECISION");
 }
 const l = a.evidence.location;
 if (l.kind === "CHARACTER_RANGE" && (!Number.isInteger(l.start) || !Number.isInteger(l.end) || l.start < 0 || l.end <= l.start)) issues.push("CHARACTER_RANGE_INVALID");
 else if (l.kind === "PAGE_RANGE" && (!Number.isInteger(l.startPage) || !Number.isInteger(l.endPage) || l.startPage < 1 || l.endPage < l.startPage)) issues.push("PAGE_RANGE_INVALID");
 else if (l.kind === "LINE_RANGE" && (!Number.isInteger(l.startLine) || !Number.isInteger(l.endLine) || l.startLine < 1 || l.endLine < l.startLine)) issues.push("LINE_RANGE_INVALID");
 else if (l.kind === "SECTION" && !l.section.trim()) issues.push("EVIDENCE_SECTION_REQUIRED");
 if (a.evidence.quotedText !== undefined && !a.evidence.quotedText.trim()) issues.push("QUOTED_EVIDENCE_MUST_NOT_BE_BLANK");
 // Cross-field consistency, without interpreting assertion wording.
 if (a.attribution.kind === "UNKNOWN" && (a.attribution.actorRef !== undefined || a.attribution.displayName !== undefined || a.attribution.role !== undefined)) issues.push("UNKNOWN_ATTRIBUTION_MUST_NOT_CARRY_ACTOR_METADATA");
 if (a.polarity === "UNKNOWN" && a.certainty !== "UNKNOWN") issues.push("UNKNOWN_POLARITY_REQUIRES_UNKNOWN_CERTAINTY");
 if (a.concept.domain === "FAMILY_HISTORY" && a.experiencer !== "FAMILY_MEMBER") issues.push("FAMILY_HISTORY_REQUIRES_FAMILY_MEMBER_EXPERIENCER");
 return issues;
}
export function assertNarrativeClinicalAssertion(a: NarrativeClinicalAssertion): NarrativeClinicalAssertion {
 const issues = validateNarrativeClinicalAssertion(a);
 if (issues.length) throw new Error("INVALID_NARRATIVE_ASSERTION:" + issues.join(","));
 return a;
}
