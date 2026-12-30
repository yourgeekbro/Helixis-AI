const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const schema = JSON.parse(fs.readFileSync(path.join(root, "docs/institutional-readiness-register.schema.json"), "utf8"));
const register = JSON.parse(fs.readFileSync(path.join(root, "docs/institutional-readiness-register.template.json"), "utf8"));

test("template follows the strict versioned top-level schema contract", () => {
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.deepEqual(Object.keys(register).sort(), [...schema.required].sort());
  for (const key of schema.required) assert.ok(Object.prototype.hasOwnProperty.call(register, key), `missing ${key}`);
  assert.equal(register.schemaVersion, 1);
  assert.equal(register.decision, "BLOCKED");
  assert.equal(register.environment, "UNSPECIFIED");
  assert.equal(schema.additionalProperties, false);
});

test("all required operational and authorization gates remain unevidenced", () => {
  const ids = ["TELEMETRY_AVAILABILITY","QUEUE_CAPACITY","EVENT_LOSS_ACCOUNTING","EXPORTER_RECOVERY","RETENTION_AND_DELETION","ACCESS_CONTROL","TRANSPORT_AND_STORAGE","CLINICAL_AUDIT_DEPENDENCY","PRE_MEMBERSHIP_AUDIT_DEPENDENCY","MONITORING_AND_INCIDENT_RESPONSE","RESILIENCE_AND_RECOVERY","IDENTITY_PROVIDER","TENANT_MEMBERSHIP","SUBJECT_ACCESS","DEPLOYMENT_EVIDENCE","INSTITUTIONAL_AUTHORIZATION"];
  assert.deepEqual(register.gates.map(g => g.gateId), ids);
  for (const gate of register.gates) {
    assert.equal(gate.mandatory, true);
    assert.equal(gate.status, "NOT_EVIDENCED");
    assert.equal(gate.ownerRef, null);
    assert.deepEqual(gate.evidenceRefs, []);
    assert.equal(gate.lastVerifiedAt, null);
  }
  assert.equal(schema.properties.gates.items.additionalProperties, false);
});

test("approvals are not requested and critical blockers remain open", () => {
  for (const approval of register.approvals) {
    assert.equal(approval.status, "NOT_REQUESTED");
    assert.equal(approval.approverRef, null);
    assert.equal(approval.approvedAt, null);
  }
  assert.ok(register.openRisks.some(r => r.severity === "CRITICAL" && r.status === "OPEN"));
  assert.ok(register.openRisks.some(r => r.riskId === "CLINICAL_ENDPOINT_EXPOSURE_BLOCKED"));
  assert.ok(schema.properties.decision.enum.includes("INSTITUTIONALLY_APPROVED"));
  assert.ok(schema.properties.gates.items.properties.status.enum.includes("NOT_EVIDENCED"));
});
