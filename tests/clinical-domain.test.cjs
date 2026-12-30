const test = require("node:test");
const assert = require("node:assert/strict");
const domain = require("../.test-dist/lib/domain/clinical/medication.js");
const fixtures = require("../.test-dist/lib/domain/clinical/fixtures/medication-evidence.js");

const asOf = "2026-12-29T12:00:00.000Z";
const freshPolicy = { asOf, staleAfterMs: 30 * 24 * 60 * 60 * 1000 };

test("validates source assertions without changing their source-level facts", () => {
  const original = structuredClone(fixtures.syntheticMedicationAssertions[0]);
  assert.deepEqual(domain.validateMedicationAssertion(original), []);
  assert.equal(original.assertedStatus, "STOPPED");
  assert.equal(original.source.displayName, "Synthetic discharge summary");
});

test("rejects invalid temporal intervals", () => {
  const invalid = {
    ...fixtures.syntheticMedicationAssertions[0],
    temporal: {
      ...fixtures.syntheticMedicationAssertions[0].temporal,
      effectiveTo: "2026-12-19T00:00:00.000Z",
    },
  };
  assert.ok(domain.validateMedicationAssertion(invalid).some((issue) => issue.includes("effectiveTo")));
});

test("requires explicit limitations for partial coverage", () => {
  const invalid = { ...fixtures.partialMedicationCoverage, limitations: [] };
  assert.ok(domain.validateCoverageRecord(invalid).some((issue) => issue.includes("limitation")));
});

test("preserves disagreement as CONFLICTED instead of choosing one source", () => {
  const assessment = domain.assessMedicationEvidence(
    { assertions: fixtures.syntheticMedicationAssertions, coverage: [fixtures.completeMedicationCoverage] },
    freshPolicy,
  );
  assert.equal(assessment.state, "CONFLICTED");
  assert.equal(assessment.signals.conflict, true);
  assert.equal(assessment.assertionCount, 2);
  assert.equal(fixtures.syntheticMedicationAssertions[0].assertedStatus, "STOPPED");
  assert.equal(fixtures.syntheticMedicationAssertions[1].assertedStatus, "ACTIVE");
});

test("surfaces partial coverage independently from freshness", () => {
  const assessment = domain.assessMedicationEvidence(
    { assertions: [fixtures.syntheticMedicationAssertions[1]], coverage: [fixtures.partialMedicationCoverage] },
    freshPolicy,
  );
  assert.equal(assessment.state, "PARTIAL");
  assert.equal(assessment.signals.incompleteCoverage, true);
  assert.equal(assessment.signals.stale, false);
});

test("marks old evidence stale under an explicit as-of policy", () => {
  const assessment = domain.assessMedicationEvidence(
    { assertions: [fixtures.syntheticMedicationAssertions[0]], coverage: [fixtures.completeMedicationCoverage] },
    { asOf, staleAfterMs: 60 * 60 * 1000 },
  );
  assert.equal(assessment.state, "STALE");
  assert.equal(assessment.signals.stale, true);
});

test("does not treat UNKNOWN as a contradiction to a determinate status", () => {
  const unknown = {
    ...fixtures.syntheticMedicationAssertions[1],
    id: "assertion-unknown",
    assertedStatus: "UNKNOWN",
  };
  const assessment = domain.assessMedicationEvidence(
    { assertions: [fixtures.syntheticMedicationAssertions[1], unknown], coverage: [fixtures.completeMedicationCoverage] },
    freshPolicy,
  );
  assert.equal(assessment.signals.conflict, false);
  assert.equal(assessment.state, "SUPPORTED");
});

test("does not call sequential non-overlapping medication statuses a conflict", () => {
  const historicalStopped = {
    ...fixtures.syntheticMedicationAssertions[0],
    id: "assertion-historical-stopped",
    temporal: {
      ...fixtures.syntheticMedicationAssertions[0].temporal,
      effectiveFrom: "2026-01-01T00:00:00.000Z",
      effectiveTo: "2026-06-01T00:00:00.000Z",
      recordedAt: "2026-01-01T00:00:00.000Z",
    },
  };
  const currentActive = {
    ...fixtures.syntheticMedicationAssertions[1],
    temporal: {
      ...fixtures.syntheticMedicationAssertions[1].temporal,
      effectiveFrom: "2026-06-01T00:00:00.000Z",
      effectiveTo: null,
    },
  };
  const assessment = domain.assessMedicationEvidence(
    { assertions: [historicalStopped, currentActive], coverage: [fixtures.completeMedicationCoverage] },
    freshPolicy,
  );
  assert.equal(assessment.signals.conflict, false);
  assert.equal(assessment.state, "SUPPORTED");
});

test("classifies an empty evidence set as PARTIAL rather than STALE", () => {
  const assessment = domain.assessMedicationEvidence(
    { assertions: [], coverage: [fixtures.completeMedicationCoverage] },
    freshPolicy,
  );
  assert.equal(assessment.state, "PARTIAL");
  assert.equal(assessment.signals.stale, true);
});
