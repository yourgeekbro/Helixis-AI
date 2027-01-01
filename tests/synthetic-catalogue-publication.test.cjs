const test = require("node:test");
const assert = require("node:assert/strict");
const { createSyntheticCaseCatalogue, syntheticCatalogueVersion } =
  require("../.test-dist/lib/domain/clinical/fixtures/synthetic-case-catalogue.js");
const { expectedSyntheticCataloguePublication, validateSyntheticCataloguePublication } =
  require("../.test-dist/lib/server/clinical/synthetic-catalogue-publication.js");
const { validateSyntheticPublication, expectedSyntheticPublication } =
  require("../.test-dist/lib/server/clinical/synthetic-evidence-publication.js");
const code = id => `${syntheticCatalogueVersion}:${id}`;
const copy = value => JSON.parse(JSON.stringify(value));

test("every case builds a deterministic, strictly validated immutable snapshot", () => {
  for (const fixture of createSyntheticCaseCatalogue()) {
    const caseCode = code(fixture.id);
    const snapshot = expectedSyntheticCataloguePublication(caseCode);
    assert.equal(snapshot.catalogueVersion, syntheticCatalogueVersion);
    assert.equal(snapshot.caseCode, caseCode);
    assert.deepEqual(snapshot.evidence.assertions, fixture.assertions);
    assert.deepEqual(snapshot.evidence.coverage, fixture.coverage);
    assert.equal(snapshot.evidence.sources.length, new Set(fixture.assertions.map(a => a.source.id)).size);
    assert(snapshot.evidence.sources.every(s => fixture.assertions.some(a => a.source.id === s.id)));
    assert.equal(snapshot.claims.length, fixture.expectations.length);
    for (const {claim, proof} of snapshot.claims) {
      const expectation = fixture.expectations.find(e => e.claim.id === claim.id);
      assert(expectation);
      assert.deepEqual(claim, expectation.claim);
      assert.equal(proof.status, expectation.proof);
      assert.deepEqual(proof.evidenceAssertionIds, [...claim.evidenceAssertionIds].sort());
      assert.deepEqual(proof.evidenceSources.map(s => s.assertionId).sort(), proof.evidenceAssertionIds);
    }
    assert.deepEqual(snapshot, expectedSyntheticCataloguePublication(caseCode));
    assert.deepEqual(validateSyntheticCataloguePublication(copy(snapshot), caseCode), snapshot);
  }
});

test("rejects unknown case codes and refuses the legacy V1 fixed publication", () => {
  for (const invalid of ["CAT-01", "MEDICATION_CATALOGUE_V2:CAT-00", "MEDICATION_CATALOGUE_V2:CAT-31",
    "MEDICATION_CATALOGUE_V2:CAT-01\n", "MEDICATION_RECONCILIATION_V1", "MEDICATION_CATALOGUE_V3:CAT-01"]) {
    assert.throws(() => expectedSyntheticCataloguePublication(invalid));
  }
  assert.throws(() => validateSyntheticCataloguePublication(expectedSyntheticPublication(), code("CAT-01")));
  assert.throws(() => validateSyntheticPublication(expectedSyntheticCataloguePublication(code("CAT-01"))));
});

test("rejects an otherwise valid snapshot belonging to another case", () => {
  const snapshot = expectedSyntheticCataloguePublication(code("CAT-01"));
  assert.throws(() => validateSyntheticCataloguePublication(snapshot, code("CAT-02")));
  const relabelled = {...snapshot, caseCode: code("CAT-02")};
  assert.throws(() => validateSyntheticCataloguePublication(relabelled, code("CAT-02")));
});

test("rejects altered evidence, omitted coverage, forged proof, extra data and missing claims", () => {
  const caseCode = code("CAT-28");
  const original = expectedSyntheticCataloguePublication(caseCode);
  const tamper = [
    s => {s.evidence.assertions[0].assertedStatus = "UNKNOWN";},
    s => {s.evidence.coverage.pop();},
    s => {s.claims[0].proof.status = "PROVEN";},
    s => {s.claims[0].proof.evidenceSources[0].sourceRecordId = "other-record";},
    s => {s.claims.pop();},
    s => {s.evidence.assertions[0].sourceText = "unexpected text";},
    s => {s.evidence.sources.reverse();},
    s => {s.catalogueVersion = "MEDICATION_CATALOGUE_V3";},
    s => {s.evaluatedAt = "2027-01-01T00:00:00.000Z";},
    s => {s.evidence.assertions[0].source.sourceRecordId = "wrong-source";},
    s => {s.evidence.assertions[0].temporal.effectiveTo = NaN;},
    s => {s.evidence.assertions[0].extra = undefined;},
  ];
  for (const change of tamper) {
    const candidate = copy(original);
    change(candidate);
    assert.throws(() => validateSyntheticCataloguePublication(candidate, caseCode));
  }
  const circular = {}; circular.circular = circular;
  assert.throws(() => validateSyntheticCataloguePublication(circular, caseCode));
});

test("accepts JSONB object-key ordering but returns a fresh independent object", () => {
  const caseCode = code("CAT-20");
  const snapshot = expectedSyntheticCataloguePublication(caseCode);
  const reverseKeys = value => Array.isArray(value) ? value.map(reverseKeys)
    : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).reverse().map(k => [k, reverseKeys(value[k])]))
    : value;
  const reversed = reverseKeys(snapshot);
  const validated = validateSyntheticCataloguePublication(reversed, caseCode);
  assert.deepEqual(validated, snapshot);
  assert.notEqual(validated, reversed);
  validated.evidence.sources[0].id = "mutated";
  assert.deepEqual(expectedSyntheticCataloguePublication(caseCode), snapshot);
});

test("multi-medication publication retains separate claim proofs and conflicting reports", () => {
  const snapshot = expectedSyntheticCataloguePublication(code("CAT-28"));
  assert.equal(snapshot.claims.length, 2);
  assert.deepEqual(snapshot.claims.map(c => c.proof.status), ["CONFLICTED", "PROVEN"]);
  assert.equal(new Set(snapshot.claims.flatMap(c => c.proof.evidenceAssertionIds)).size,
    snapshot.evidence.assertions.length);
  assert.equal(snapshot.claims[0].proof.evidenceSources.length, 2);
});

test("V2 snapshot contract has a frozen golden digest", () => {
  const { createHash } = require("node:crypto");
  const stable = value => Array.isArray(value) ? value.map(stable)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]))
      : value;
  const snapshots = createSyntheticCaseCatalogue().map(c => expectedSyntheticCataloguePublication(code(c.id)));
  const digest = createHash("sha256").update(JSON.stringify(stable(snapshots))).digest("hex");
  // A change to persisted evidence or proof semantics requires explicit version
  // migration/compatibility, not silently refreshing this digest.
  assert.equal(digest, "e9df52a6c1ef7cdcccd28fd2b32850ee558583a302ed06a9b5387bb78a7596aa");
});
