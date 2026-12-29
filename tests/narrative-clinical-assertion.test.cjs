const test = require("node:test");
const assert = require("node:assert/strict");
const {
  validateNarrativeClinicalAssertion,
  assertNarrativeClinicalAssertion,
} = require("../.test-dist/lib/domain/clinical/narrative-assertion.js");

const valid = () => ({
  id: "na-001",
  subjectRef: "subject-synthetic-01",
  concept: { system: "http://snomed.info/sct", code: "44054006", display: "Type 2 diabetes mellitus", domain: "CONDITION" },
  assertionText: "The patient may have had diabetes since 2018.",
  polarity: "AFFIRMED",
  certainty: "POSSIBLE",
  experiencer: "PATIENT",
  attribution: { kind: "DOCUMENT_AUTHOR", actorRef: "clinician-opaque-01", role: "Consultant" },
  effectiveTime: { kind: "POINT", value: "2018-01-01T00:00:00.000Z", precision: "YEAR" },
  recordedAt: "2026-12-01T10:00:00.000Z",
  evidence: {
    sourceRef: "document-opaque-01",
    sourceVersion: "v3",
    location: { kind: "CHARACTER_RANGE", start: 120, end: 174 },
    quotedText: "The patient may have had diabetes since 2018."
  },
  extraction: { method: "MODEL_ASSISTED", extractorName: "synthetic-test-extractor", extractorVersion: "1.0", confidence: 0.82 }
});

test("accepts a well-formed uncertain narrative assertion", () => {
  assert.deepEqual(validateNarrativeClinicalAssertion(valid()), []);
});

test("keeps negation and uncertainty as separate explicit dimensions", () => {
  const assertion = valid();
  assertion.polarity = "NEGATED";
  assertion.certainty = "POSSIBLE";
  assert.deepEqual(validateNarrativeClinicalAssertion(assertion), []);
  assert.equal(assertion.polarity, "NEGATED");
  assert.equal(assertion.certainty, "POSSIBLE");
});

test("supports patient-reported attribution without converting it to authored fact", () => {
  const assertion = valid();
  assertion.attribution = { kind: "PATIENT_REPORTED", displayName: "Patient" };
  assert.deepEqual(validateNarrativeClinicalAssertion(assertion), []);
});

test("preserves unknown clinical time rather than inferring a date", () => {
  const assertion = valid();
  assertion.effectiveTime = { kind: "UNKNOWN", reason: "NOT_STATED" };
  assert.deepEqual(validateNarrativeClinicalAssertion(assertion), []);
});

test("rejects partial concept coding", () => {
  const assertion = valid();
  delete assertion.concept.system;
  assert.ok(validateNarrativeClinicalAssertion(assertion).includes("CONCEPT_SYSTEM_AND_CODE_MUST_APPEAR_TOGETHER"));
});

test("rejects malformed temporal intervals", () => {
  const assertion = valid();
  assertion.effectiveTime = {
    kind: "INTERVAL",
    start: "2026-02-01T00:00:00.000Z",
    end: "2026-01-01T00:00:00.000Z",
    precision: "DAY"
  };
  assert.ok(validateNarrativeClinicalAssertion(assertion).includes("EFFECTIVE_INTERVAL_END_NOT_AFTER_START"));
});

test("rejects invalid source locations and extraction confidence", () => {
  const assertion = valid();
  assertion.evidence.location = { kind: "PAGE_RANGE", startPage: 0, endPage: 2 };
  assertion.extraction.confidence = 1.2;
  const issues = validateNarrativeClinicalAssertion(assertion);
  assert.ok(issues.includes("PAGE_RANGE_INVALID"));
  assert.ok(issues.includes("EXTRACTION_CONFIDENCE_OUT_OF_RANGE"));
});

test("rejects missing evidence locator and recorded time", () => {
  const assertion = valid();
  assertion.evidence.sourceRef = " ";
  assertion.recordedAt = "not-a-date";
  const issues = validateNarrativeClinicalAssertion(assertion);
  assert.ok(issues.includes("EVIDENCE_SOURCE_REF_REQUIRED"));
  assert.ok(issues.includes("RECORDED_AT_INVALID"));
});

test("assert helper fails closed and returns the original assertion unchanged", () => {
  const assertion = valid();
  assert.equal(assertNarrativeClinicalAssertion(assertion), assertion);
  assertion.assertionText = " ";
  assert.throws(() => assertNarrativeClinicalAssertion(assertion), /INVALID_NARRATIVE_ASSERTION/);
});

test("does not interpret extraction confidence as clinical certainty", () => {
  const assertion = valid();
  assertion.extraction.confidence = 0.99;
  assertion.certainty = "UNKNOWN";
  assert.deepEqual(validateNarrativeClinicalAssertion(assertion), []);
  assert.equal(assertion.certainty, "UNKNOWN");
});
