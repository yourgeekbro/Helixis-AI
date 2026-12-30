const test = require("node:test");
const assert = require("node:assert/strict");
const {
  PostgresMedicationEvidenceRepository,
} = require("../.test-dist/lib/domain/clinical/postgres-evidence-repository.js");

const source = {
  id: "source-1", kind: "EHR_MEDICATION_LIST", displayName: "Synthetic list",
  sourceRecordId: "opaque-source-1", capturedAt: "2026-12-29T10:00:00.000Z",
};
const assertion = {
  id: "assertion-1",
  medication: { display: "Synthetic medication", strength: "10 mg" },
  assertedStatus: "ACTIVE",
  temporal: {
    effectiveFrom: "2026-12-01T00:00:00.000Z",
    effectiveTo: null,
    recordedAt: "2026-12-29T10:00:00.000Z",
  },
  source,
  sourceText: "Do not persist this source wording",
};
const coverage = {
  id: "coverage-1", sourceId: source.id, scope: "MEDICATION_HISTORY",
  periodStart: "2026-01-01T00:00:00.000Z",
  periodEnd: "2026-12-29T00:00:00.000Z",
  completeness: "PARTIAL", queriedAt: "2026-12-29T10:00:00.000Z",
  limitations: ["Older archive unavailable"],
};

test("append scopes tenant context and never persists raw source text", async () => {
  const statements = [];
  const database = { async transaction(work) {
    return work({ async query(sql, parameters = []) {
      statements.push({ sql, parameters });
      return { rows: [] };
    }});
  }};
  const repository = new PostgresMedicationEvidenceRepository(database);
  await repository.append({
    tenantId: "tenant-a", subjectRef: "opaque-subject-a",
    source, assertions: [assertion], coverage: [coverage],
  });
  assert.match(statements[0].sql, /set_config\('helixis\.tenant_id'/);
  assert.equal(statements[0].parameters[0], "tenant-a");
  assert.equal(statements.length, 4);
  assert.ok(statements.every((item) => !item.parameters.includes(assertion.sourceText)));
  assert.match(statements[2].sql, /INSERT INTO helixis_medication_assertions/);
  assert.equal(statements[2].parameters.includes(assertion.sourceText), false);
});

test("append rejects cross-source assertion and coverage references before opening a transaction", async () => {
  let transactionCalls = 0;
  const database = { async transaction(work) {
    transactionCalls++;
    return work({ async query() { return { rows: [] }; }});
  }};
  const repository = new PostgresMedicationEvidenceRepository(database);
  await assert.rejects(() => repository.append({
    tenantId: "tenant-a", subjectRef: "subject-a", source,
    assertions: [{ ...assertion, source: { ...source, id: "other-source" } }],
    coverage: [],
  }), /must reference the source being appended/);
  await assert.rejects(() => repository.append({
    tenantId: "tenant-a", subjectRef: "subject-a", source,
    assertions: [],
    coverage: [{ ...coverage, sourceId: "other-source" }],
  }), /must reference the source being appended/);
  assert.equal(transactionCalls, 0);
});

test("append rejects incomplete coverage without a stated limitation", async () => {
  const database = { async transaction(work) {
    return work({ async query() { return { rows: [] }; }});
  }};
  const repository = new PostgresMedicationEvidenceRepository(database);
  await assert.rejects(() => repository.append({
    tenantId: "tenant-a", subjectRef: "subject-a", source,
    assertions: [],
    coverage: [{ ...coverage, limitations: [] }],
  }), /Non-complete coverage must explain/);
});

test("read applies tenant context and maps database rows without manufacturing evidence", async () => {
  const calls = [];
  const database = { async transaction(work) {
    return work({ async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/FROM helixis_evidence_sources/.test(sql)) return { rows: [{
        source_id:"source-1",source_kind:"EHR_MEDICATION_LIST",display_name:"Synthetic list",
        organization_label:null,source_record_ref:"opaque-source-1",captured_at:new Date("2026-12-29T10:00:00Z"),
      }]};
      if (/FROM helixis_medication_assertions/.test(sql)) return { rows: [{
        assertion_id:"assertion-1",source_id:"source-1",medication_concept_ref:null,
        medication_display:"Synthetic medication",strength_text:null,form_text:null,
        asserted_status:"ACTIVE",effective_from:new Date("2026-12-01T00:00:00Z"),
        effective_to:null,recorded_at:new Date("2026-12-29T10:00:00Z"),
        source_kind:"EHR_MEDICATION_LIST",source_display_name:"Synthetic list",
        source_organization_label:null,source_record_ref:"opaque-source-1",
        source_captured_at:new Date("2026-12-29T10:00:00Z"),
      }]};
      return { rows: [{
        coverage_id:"coverage-1",source_id:"source-1",scope:"MEDICATION_HISTORY",
        period_start:new Date("2026-01-01T00:00:00Z"),period_end:new Date("2026-12-29T00:00:00Z"),
        completeness:"PARTIAL",queried_at:new Date("2026-12-29T10:00:00Z"),
        limitations:["Older archive unavailable"],
      }]};
    }});
  }};
  const repository = new PostgresMedicationEvidenceRepository(database);
  const result = await repository.read({tenantId:"tenant-a",subjectRef:"opaque-subject-a"});
  assert.equal(calls[0].parameters[0],"tenant-a");
  assert.equal(calls.length,4);
  assert.equal(result.sources.length,1);
  assert.equal(result.assertions.length,1);
  assert.equal(result.assertions[0].sourceText,undefined);
  assert.deepEqual(result.coverage[0].limitations,["Older archive unavailable"]);
});

test("read rejects missing tenant or subject scope", async () => {
  let transactionCalls = 0;
  const database = { async transaction(work) {
    transactionCalls++;
    return work({ async query() { return { rows: [] }; }});
  }};
  const repository = new PostgresMedicationEvidenceRepository(database);
  await assert.rejects(() => repository.read({tenantId:"",subjectRef:"subject"}), /Tenant scope is required/);
  await assert.rejects(() => repository.read({tenantId:"tenant",subjectRef:" "}), /Opaque subject reference is required/);
  assert.equal(transactionCalls,0);
});
