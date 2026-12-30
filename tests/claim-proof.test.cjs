const test = require("node:test");
const assert = require("node:assert/strict");
const proof = require("../.test-dist/lib/domain/clinical/claim-proof.js");
const fixtures = require("../.test-dist/lib/domain/clinical/fixtures/medication-evidence.js");

const evaluatedAt = "2026-12-29T12:00:00.000Z";
const policy = { evaluatedAt, staleAfterMs: 30 * 24 * 60 * 60 * 1000 };
const claimFor = (overrides = {}) => ({
  id: "claim-metformin-active",
  medication: { display: "Metformin", strength: "500 mg", form: "tablet" },
  expectedStatus: "ACTIVE",
  asOf: "2026-12-29T11:00:00.000Z",
  evidenceAssertionIds: [fixtures.syntheticMedicationAssertions[1].id],
  coverageRequirements: [{
    sourceIds: [fixtures.syntheticMedicationAssertions[1].source.id],
    scope: "MEDICATION_HISTORY",
    periodStart: "2026-12-01T00:00:00.000Z",
    periodEnd: "2026-12-30T00:00:00.000Z",
  }],
  ...overrides,
});

const freshCoverage = {
  ...fixtures.completeMedicationCoverage,
  sourceId: fixtures.syntheticMedicationAssertions[1].source.id,
  periodStart: "2026-11-01T00:00:00.000Z",
  periodEnd: "2027-01-01T00:00:00.000Z",
  queriedAt: "2026-12-29T10:00:00.000Z",
};

test("proves a claim only when evidence, provenance, time, and coverage are complete", () => {
  const assertion = fixtures.syntheticMedicationAssertions[1];
  const result = proof.proveMedicationStatusClaim({
    claim: claimFor(),
    assertions: [assertion],
    coverage: [freshCoverage],
    policy,
  });
  assert.equal(result.status, "PROVEN");
  assert.match(result.statement, /Metformin as active at 2026-12-29T11:00:00.000Z/);
  assert.equal(result.checks.evidenceComplete, true);
  assert.equal(result.checks.provenanceValid, true);
  assert.equal(result.checks.temporalContextValid, true);
  assert.equal(result.checks.sourceCoverageComplete, true);
  assert.equal(result.checks.evidenceFresh, true);
  assert.equal(result.evidenceSources[0].sourceRecordId, assertion.source.sourceRecordId);
});

test("does not prove a claim that omits a supplied contradictory assertion", () => {
  const [stopped, active] = fixtures.syntheticMedicationAssertions;
  const result = proof.proveMedicationStatusClaim({
    claim: claimFor(),
    assertions: [stopped, active],
    coverage: [freshCoverage],
    policy,
  });
  assert.equal(result.status, "UNPROVEN");
  assert.equal(result.checks.evidenceComplete, false);
});

test("returns CONFLICTED when effective assertions disagree at the claim time", () => {
  const [stopped, active] = fixtures.syntheticMedicationAssertions;
  const result = proof.proveMedicationStatusClaim({
    claim: claimFor({
      evidenceAssertionIds: [stopped.id, active.id],
      coverageRequirements: [{
        sourceIds: [stopped.source.id, active.source.id],
        scope: "MEDICATION_HISTORY",
        periodStart: "2026-12-01T00:00:00.000Z",
        periodEnd: "2026-12-30T00:00:00.000Z",
      }],
    }),
    assertions: [stopped, active],
    coverage: [
      freshCoverage,
      {
        ...freshCoverage,
        sourceId: stopped.source.id,
      },
    ],
    policy,
  });
  assert.equal(result.status, "CONFLICTED");
  assert.equal(result.checks.assertionsAgree, false);
});

test("returns PARTIAL when required source coverage is missing", () => {
  const result = proof.proveMedicationStatusClaim({
    claim: claimFor(),
    assertions: [fixtures.syntheticMedicationAssertions[1]],
    coverage: [],
    policy,
  });
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.checks.sourceCoverageComplete, false);
});

test("returns STALE when the assertion or coverage query is too old", () => {
  const oldAssertion = {
    ...fixtures.syntheticMedicationAssertions[1],
    temporal: {
      ...fixtures.syntheticMedicationAssertions[1].temporal,
      recordedAt: "2026-01-01T00:00:00.000Z",
    },
  };
  const oldCoverage = { ...freshCoverage, queriedAt: "2026-01-01T00:00:00.000Z" };
  const result = proof.proveMedicationStatusClaim({
    claim: claimFor({ evidenceAssertionIds: [oldAssertion.id] }),
    assertions: [oldAssertion],
    coverage: [oldCoverage],
    policy: { evaluatedAt, staleAfterMs: 60 * 60 * 1000 },
  });
  assert.equal(result.status, "STALE");
  assert.equal(result.checks.evidenceFresh, false);
});

test("returns UNPROVEN when the requested status is not supported", () => {
  const result = proof.proveMedicationStatusClaim({
    claim: claimFor({ expectedStatus: "STOPPED" }),
    assertions: [fixtures.syntheticMedicationAssertions[1]],
    coverage: [freshCoverage],
    policy,
  });
  assert.equal(result.status, "UNPROVEN");
  assert.equal(result.checks.expectedStatusSupported, false);
});

test("requires explicit coverage requirements and evidence citations", () => {
  const result = proof.proveMedicationStatusClaim({
    claim: claimFor({ evidenceAssertionIds: [], coverageRequirements: [] }),
    assertions: [fixtures.syntheticMedicationAssertions[1]],
    coverage: [freshCoverage],
    policy,
  });
  assert.equal(result.status, "UNPROVEN");
  assert.equal(result.checks.evidenceComplete, false);
  assert.equal(result.checks.sourceCoverageComplete, false);
});

test("does not treat an assertion outside its effective interval as support", () => {
  const ended = {
    ...fixtures.syntheticMedicationAssertions[1],
    temporal: {
      ...fixtures.syntheticMedicationAssertions[1].temporal,
      effectiveTo: "2026-12-29T10:00:00.000Z",
    },
  };
  const result = proof.proveMedicationStatusClaim({
    claim: claimFor({ evidenceAssertionIds: [ended.id] }),
    assertions: [ended],
    coverage: [freshCoverage],
    policy,
  });
  assert.equal(result.status, "UNPROVEN");
  assert.equal(result.checks.expectedStatusSupported, false);
});

test("does not prove when a cited source has no declared coverage requirement", () => {
  const result = proof.proveMedicationStatusClaim({
    claim: claimFor({ coverageRequirements: [] }),
    assertions: [fixtures.syntheticMedicationAssertions[1]],
    coverage: [freshCoverage],
    policy,
  });
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.checks.sourceCoverageComplete, false);
});

test("rejects future-dated evidence relative to proof evaluation", () => {
  const future = {
    ...fixtures.syntheticMedicationAssertions[1],
    temporal: {
      ...fixtures.syntheticMedicationAssertions[1].temporal,
      recordedAt: "2026-12-30T00:00:00.000Z",
    },
  };
  const result = proof.proveMedicationStatusClaim({
    claim: claimFor({ evidenceAssertionIds: [future.id] }),
    assertions: [future],
    coverage: [freshCoverage],
    policy,
  });
  assert.equal(result.status, "UNPROVEN");
  assert.equal(result.checks.temporalContextValid, false);
});
