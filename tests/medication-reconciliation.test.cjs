const test = require("node:test");
const assert = require("node:assert/strict");
const domain = require("../.test-dist/lib/domain/clinical/reconciliation.js");
const fixtures = require("../.test-dist/lib/domain/clinical/fixtures/medication-evidence.js");

const asOf = "2026-12-29T12:00:00.000Z";
const policy = { asOf, staleAfterMs: 30 * 24 * 60 * 60 * 1000 };

const makeAssertion = (overrides = {}) => ({
  ...fixtures.syntheticMedicationAssertions[1],
  id: "assertion-base",
  ...overrides,
});

const makeDecision = (overrides = {}) => ({
  id: "decision-1",
  medicationDisplay: "Metformin",
  outcome: "ACCEPTED",
  actor: { id: "clinician-1", displayName: "Demo Clinician", role: "Consultant" },
  decidedAt: "2026-12-29T11:00:00.000Z",
  rationale: "Reviewed against the cited source material in this synthetic example.",
  referencedAssertionIds: ["assertion-base"],
  ...overrides,
});

test("groups exact medication identities deterministically", () => {
  const one = makeAssertion();
  const two = makeAssertion({
    id: "assertion-two",
    source: { ...fixtures.syntheticMedicationAssertions[0].source, id: "source-two" },
  });
  const result = domain.reconcileMedicationEvidence({
    assertions: [two, one],
    coverage: [fixtures.completeMedicationCoverage],
    policy,
  });
  assert.equal(result.groups.length, 1);
  assert.deepEqual(result.groups[0].assertions.map((item) => item.id), ["assertion-base", "assertion-two"]);
});

test("does not fuzzy-merge different medication displays or strengths", () => {
  const metformin = makeAssertion();
  const anotherStrength = makeAssertion({
    id: "assertion-different-strength",
    medication: { ...metformin.medication, strength: "1000 mg" },
  });
  const anotherDisplay = makeAssertion({
    id: "assertion-different-display",
    medication: { ...metformin.medication, display: "Metformin XR" },
  });
  const result = domain.reconcileMedicationEvidence({
    assertions: [metformin, anotherStrength, anotherDisplay],
    coverage: [fixtures.completeMedicationCoverage],
    policy,
  });
  assert.equal(result.groups.length, 3);
});

test("uses concept IDs as the preferred grouping key", () => {
  const first = makeAssertion({
    medication: { conceptId: "RX-001", display: "Metformin" },
  });
  const second = makeAssertion({
    id: "assertion-alias",
    medication: { conceptId: "rx-001", display: "Metformin hydrochloride" },
  });
  const result = domain.reconcileMedicationEvidence({
    assertions: [first, second],
    coverage: [fixtures.completeMedicationCoverage],
    policy,
  });
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].assertions.length, 2);
});

test("flags exact source-record duplicates but preserves every assertion", () => {
  const first = makeAssertion();
  const duplicate = makeAssertion({ id: "assertion-copy" });
  const result = domain.reconcileMedicationEvidence({
    assertions: [first, duplicate],
    coverage: [fixtures.completeMedicationCoverage],
    policy,
  });
  assert.equal(result.groups[0].duplicateClusters.length, 1);
  assert.deepEqual(result.groups[0].duplicateClusters[0].assertionIds, ["assertion-base", "assertion-copy"]);
  assert.equal(result.groups[0].assertions.length, 2);
});

test("does not label distinct source records as duplicates", () => {
  const first = makeAssertion();
  const second = makeAssertion({
    id: "assertion-distinct-record",
    source: { ...first.source, sourceRecordId: "DEMO-DIFFERENT-RECORD" },
  });
  const result = domain.reconcileMedicationEvidence({
    assertions: [first, second],
    coverage: [fixtures.completeMedicationCoverage],
    policy,
  });
  assert.equal(result.groups[0].duplicateClusters.length, 0);
});

test("reports review as needed when no human decision exists", () => {
  const result = domain.reconcileMedicationEvidence({
    assertions: [makeAssertion()],
    coverage: [fixtures.completeMedicationCoverage],
    policy,
  });
  assert.equal(result.groups[0].review.coverage, "NEEDS_REVIEW");
  assert.deepEqual(result.groups[0].review.unreviewedAssertionIds, ["assertion-base"]);
});

test("tracks partial and complete review coverage without changing assertions", () => {
  const one = makeAssertion();
  const two = makeAssertion({
    id: "assertion-two",
    source: { ...fixtures.syntheticMedicationAssertions[0].source, id: "source-two" },
  });
  const partial = domain.reconcileMedicationEvidence({
    assertions: [one, two],
    coverage: [fixtures.completeMedicationCoverage],
    decisions: [makeDecision()],
    policy,
  });
  assert.equal(partial.groups[0].review.coverage, "PARTIALLY_REVIEWED");
  assert.deepEqual(partial.groups[0].review.unreviewedAssertionIds, ["assertion-two"]);

  const complete = domain.reconcileMedicationEvidence({
    assertions: [one, two],
    coverage: [fixtures.completeMedicationCoverage],
    decisions: [makeDecision(), makeDecision({
      id: "decision-2",
      referencedAssertionIds: ["assertion-two"],
    })],
    policy,
  });
  assert.equal(complete.groups[0].review.coverage, "REVIEWED");
  assert.equal(complete.groups[0].assertions.length, 2);
});

test("rejects a decision that mixes assertions from different medication groups", () => {
  const metformin = makeAssertion();
  const aspirin = makeAssertion({
    id: "assertion-aspirin",
    medication: { display: "Aspirin", strength: "81 mg", form: "tablet" },
  });
  const result = domain.reconcileMedicationEvidence({
    assertions: [metformin, aspirin],
    coverage: [fixtures.completeMedicationCoverage],
    decisions: [makeDecision({ referencedAssertionIds: ["assertion-base", "assertion-aspirin"] })],
    policy,
  });
  assert.equal(result.rejectedDecisions.length, 1);
  assert.equal(result.groups.every((group) => group.review.coverage === "NEEDS_REVIEW"), true);
});

test("retains a conflicted assessment alongside duplicate and review metadata", () => {
  const stopped = fixtures.syntheticMedicationAssertions[0];
  const active = fixtures.syntheticMedicationAssertions[1];
  const result = domain.reconcileMedicationEvidence({
    assertions: [stopped, active],
    coverage: [fixtures.completeMedicationCoverage],
    policy,
  });
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].assessment.state, "CONFLICTED");
  assert.equal(result.groups[0].review.coverage, "NEEDS_REVIEW");
  assert.equal(result.groups[0].assertions.length, 2);
});

test("a human decision does not overwrite a conflicted evidence assessment", () => {
  const stopped = fixtures.syntheticMedicationAssertions[0];
  const active = fixtures.syntheticMedicationAssertions[1];
  const result = domain.reconcileMedicationEvidence({
    assertions: [stopped, active],
    coverage: [fixtures.completeMedicationCoverage],
    decisions: [makeDecision({
      id: "decision-accept-conflict",
      referencedAssertionIds: [stopped.id, active.id],
      rationale: "Clinician review recorded for demonstration; no source assertion is modified.",
    })],
    policy,
  });
  assert.equal(result.groups[0].review.coverage, "REVIEWED");
  assert.equal(result.groups[0].assessment.state, "CONFLICTED");
  assert.equal(result.groups[0].assertions.length, 2);
});

test("rejects a decision with an invalid timestamp or missing rationale", () => {
  const result = domain.reconcileMedicationEvidence({
    assertions: [makeAssertion()],
    coverage: [fixtures.completeMedicationCoverage],
    decisions: [makeDecision({ decidedAt: "not-a-date", rationale: " " })],
    policy,
  });
  assert.equal(result.rejectedDecisions.length, 1);
  assert.equal(result.groups[0].review.coverage, "NEEDS_REVIEW");
});
