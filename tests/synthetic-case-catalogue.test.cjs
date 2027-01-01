const test = require("node:test");
const assert = require("node:assert/strict");
const { createSyntheticCaseCatalogue, syntheticCatalogueAsOf, syntheticCatalogueStaleAfterMs } =
  require("../.test-dist/lib/domain/clinical/fixtures/synthetic-case-catalogue.js");
const { reconcileMedicationEvidence, medicationIdentityKey } =
  require("../.test-dist/lib/domain/clinical/reconciliation.js");
const { proveMedicationStatusClaim } = require("../.test-dist/lib/domain/clinical/claim-proof.js");
const { validateMedicationAssertion, validateCoverageRecord } =
  require("../.test-dist/lib/domain/clinical/medication.js");

const cases = createSyntheticCaseCatalogue();
const assessmentPolicy = { asOf: syntheticCatalogueAsOf, staleAfterMs: syntheticCatalogueStaleAfterMs };
const proofPolicy = { evaluatedAt: syntheticCatalogueAsOf, staleAfterMs: syntheticCatalogueStaleAfterMs };

test("catalogue has exactly the seven planned categories and 30 isolated, deterministic cases", () => {
  assert.equal(cases.length, 30);
  assert.equal(new Set(cases.map(c => c.id)).size, 30);
  const counts = {};
  const ids = new Set();
  const sourceOwners = new Map();
  for (const c of cases) {
    counts[c.scenario] = (counts[c.scenario] || 0) + 1;
    for (const a of c.assertions) {
      assert.equal(ids.has(a.id), false);
      ids.add(a.id);
      assert.deepEqual(validateMedicationAssertion(a), []);
      assert(!a.sourceText);
      if (sourceOwners.has(a.source.id)) assert.equal(sourceOwners.get(a.source.id), c.id);
      sourceOwners.set(a.source.id, c.id);
    }
    for (const record of c.coverage) {
      assert.deepEqual(validateCoverageRecord(record), []);
      assert.equal(sourceOwners.get(record.sourceId), c.id);
      assert.equal(ids.has(record.id), false);
      ids.add(record.id);
    }
    for (const e of c.expectations) {
      assert.equal(ids.has(e.claim.id), false);
      ids.add(e.claim.id);
    }
  }
  assert.deepEqual(counts, {CONSISTENT: 5, CONFLICT: 5, COVERAGE: 5, STALE: 4, DUPLICATE: 3, TEMPORAL_CHANGE: 4, MULTI_MEDICATION: 4});
  assert.deepEqual(cases, createSyntheticCaseCatalogue());
  const independent = createSyntheticCaseCatalogue();
  independent[0].assertions[0].source.id = "modified";
  assert.deepEqual(cases, createSyntheticCaseCatalogue());
});

for (const c of cases) {
  test(`${c.id}: ${c.label}`, () => {
    const before = JSON.stringify(c);
    const result = reconcileMedicationEvidence({ assertions: c.assertions, coverage: c.coverage, policy: assessmentPolicy });
    assert.equal(result.groups.length, c.expectations.length);
    assert.deepEqual(result.groups.flatMap(g => g.assertions.map(a => a.id)).sort(), c.assertions.map(a => a.id).sort());
    for (const expectation of c.expectations) {
      const group = result.groups.find(g => g.groupKey === medicationIdentityKey(expectation.claim.medication));
      assert(group);
      assert.equal(group.assessment.state, expectation.assessment);
      assert.equal(group.duplicateClusters.length, expectation.duplicateClusters);
      assert.equal(group.review.coverage, "NEEDS_REVIEW");
      const proof = proveMedicationStatusClaim({ claim: expectation.claim, assertions: c.assertions,
        coverage: c.coverage, policy: proofPolicy });
      assert.equal(proof.status, expectation.proof);
      assert.deepEqual(proof.evidenceAssertionIds, group.assertions.map(a => a.id).sort());
      assert.deepEqual(proof.evidenceSources.map(s => s.assertionId).sort(), proof.evidenceAssertionIds);
      assert.equal(proof.checks.provenanceValid, true);
      assert.equal(proof.checks.temporalContextValid, true);
      if (expectation.proof === "PROVEN") {
        assert(Object.values(proof.checks).every(Boolean));
      }
    }
    assert.equal(JSON.stringify(c), before);
  });
}
