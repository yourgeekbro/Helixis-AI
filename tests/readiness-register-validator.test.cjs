const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { validateReadinessRegister } = require("../.test-dist/lib/server/governance/readiness-register-validator.js");

const root = path.resolve(__dirname, "..");
const template = JSON.parse(fs.readFileSync(path.join(root, "docs/institutional-readiness-register.template.json"), "utf8"));
const now = new Date("2026-12-29T12:00:00.000Z");

function readyRegister() {
  const value = structuredClone(template);
  value.environment = "STAGING";
  value.reviewedAt = "2026-12-29T11:00:00.000Z";
  value.gates = value.gates.map(gate => ({
    ...gate, status: "PASS", ownerRef: "owner-ref",
    evidenceRefs: ["evidence://controlled/record-1"],
    lastVerifiedAt: "2026-12-29T10:00:00.000Z",
    evidenceExpiresAt: "2027-12-29T10:00:00.000Z",
  }));
  value.approvals = value.approvals.map(approval => ({
    ...approval, status: "APPROVED", approverRef: `approver-${approval.role}`,
    approvedAt: "2026-12-29T10:00:00.000Z", scope: "P28 staging profile",
    approvalExpiresAt: "2027-12-29T10:00:00.000Z",
  }));
  value.openRisks = [];
  value.decision = "INSTITUTIONALLY_APPROVED";
  return value;
}

test("checked-in template computes BLOCKED rather than trusting a declared decision", () => {
  const result = validateReadinessRegister(template, now);
  assert.equal(result.computedDecision, "BLOCKED");
  assert.equal(result.consistent, true);
  assert.ok(result.issues.some(issue => issue.code === "MANDATORY_GATE_NOT_PASSED"));
});

test("all gates and institutional approvals produce institutionally approved decision", () => {
  const result = validateReadinessRegister(readyRegister(), now);
  assert.equal(result.computedDecision, "INSTITUTIONALLY_APPROVED");
  assert.equal(result.consistent, true);
  assert.deepEqual(result.issues, []);
});

test("missing required approval blocks a fully evidenced register", () => {
  const value = readyRegister();
  value.approvals = value.approvals.map(a => a.role === "SECURITY" ? { ...a, status: "PENDING" } : a);
  value.decision = "READY_FOR_INSTITUTIONAL_REVIEW";
  const result = validateReadinessRegister(value, now);
  assert.equal(result.computedDecision, "BLOCKED");
  assert.ok(result.issues.some(issue => issue.code === "REQUIRED_APPROVAL_MISSING"));
});

test("expired evidence blocks readiness even when all gates say PASS", () => {
  const value = readyRegister();
  value.gates[0].evidenceExpiresAt = "2026-12-28T10:00:00.000Z";
  value.decision = "BLOCKED";
  const result = validateReadinessRegister(value, now);
  assert.equal(result.computedDecision, "BLOCKED");
  assert.ok(result.issues.some(issue => issue.code === "EVIDENCE_EXPIRED"));
});

test("open critical or high risks block readiness; noncritical risks require owner and due date", () => {
  const critical = readyRegister();
  critical.openRisks = [{ riskId: "RISK_1", severity: "CRITICAL", status: "OPEN", ownerRef: "owner", dueDate: "2027-01-01" }];
  critical.decision = "BLOCKED";
  assert.equal(validateReadinessRegister(critical, now).computedDecision, "BLOCKED");
  const minor = readyRegister();
  minor.openRisks = [{ riskId: "RISK_2", severity: "LOW", status: "OPEN", ownerRef: "owner", dueDate: "2027-01-01" }];
  minor.decision = "CONDITIONAL";
  assert.equal(validateReadinessRegister(minor, now).computedDecision, "CONDITIONAL");
});

test("NOT_APPLICABLE_APPROVED requires institutional authority approval and a recorded evidence reference", () => {
  const value = readyRegister();
  value.gates[0] = { ...value.gates[0], status: "NOT_APPLICABLE_APPROVED", evidenceRefs: [] };
  value.decision = "BLOCKED";
  const result = validateReadinessRegister(value, now);
  assert.equal(result.computedDecision, "BLOCKED");
  assert.ok(result.issues.some(issue => issue.code === "NOT_APPLICABLE_NOT_AUTHORIZED"));
});

test("duplicate approvals and malformed input fail closed", () => {
  const value = readyRegister();
  value.approvals.push(value.approvals[0]);
  value.decision = "BLOCKED";
  const result = validateReadinessRegister(value, now);
  assert.ok(result.issues.some(issue => issue.code === "APPROVAL_DUPLICATE"));
  assert.equal(result.computedDecision, "BLOCKED");
  assert.equal(validateReadinessRegister(null, now).computedDecision, "BLOCKED");
});

test("internal approvals and passed gates yield review-ready without institutional authority approval", () => {
  const value = readyRegister();
  const authority = value.approvals.find(a => a.role === "INSTITUTIONAL_AUTHORITY");
  assert.ok(authority);
  authority.status = "PENDING";
  authority.approverRef = null;
  authority.approvedAt = null;
  authority.scope = "";
  value.decision = "READY_FOR_INSTITUTIONAL_REVIEW";
  const result = validateReadinessRegister(value, now);
  assert.equal(result.computedDecision, "READY_FOR_INSTITUTIONAL_REVIEW");
  assert.equal(result.consistent, true);
  assert.deepEqual(result.issues, []);
});


test("expired approval blocks an otherwise fully evidenced register", () => {
  const value = readyRegister();
  value.approvals[0].approvalExpiresAt = "2026-12-28T10:00:00.000Z";
  value.decision = "BLOCKED";
  const result = validateReadinessRegister(value, now);
  assert.equal(result.computedDecision, "BLOCKED");
  assert.ok(result.issues.some(issue => issue.code === "APPROVAL_EXPIRED_OR_INVALID"));
});

test("future-dated approval and future gate verification are rejected", () => {
  const value = readyRegister();
  value.approvals[0].approvedAt = "2026-12-30T10:00:00.000Z";
  value.gates[0].lastVerifiedAt = "2026-12-30T10:00:00.000Z";
  value.decision = "BLOCKED";
  const result = validateReadinessRegister(value, now);
  assert.ok(result.issues.some(issue => issue.code === "APPROVAL_TIMESTAMP_FUTURE"));
  assert.ok(result.issues.some(issue => issue.code === "GATE_VERIFICATION_FUTURE"));
  assert.equal(result.computedDecision, "BLOCKED");
});

test("duplicate evidence references within a gate cannot satisfy the gate", () => {
  const value = readyRegister();
  value.gates[0].evidenceRefs = ["evidence://same", "evidence://same"];
  value.decision = "BLOCKED";
  const result = validateReadinessRegister(value, now);
  assert.equal(result.computedDecision, "BLOCKED");
  assert.ok(result.issues.some(issue => issue.code === "EVIDENCE_REFERENCE_DUPLICATE"));
});

test("missing profile gates and duplicate gate IDs block readiness", () => {
  const missing = readyRegister();
  missing.gates = missing.gates.slice(1);
  missing.decision = "BLOCKED";
  const missingResult = validateReadinessRegister(missing, now);
  assert.ok(missingResult.issues.some(issue => issue.code === "MANDATORY_GATE_MISSING"));
  assert.equal(missingResult.computedDecision, "BLOCKED");

  const duplicate = readyRegister();
  duplicate.gates[1].gateId = duplicate.gates[0].gateId;
  duplicate.decision = "BLOCKED";
  const duplicateResult = validateReadinessRegister(duplicate, now);
  assert.ok(duplicateResult.issues.some(issue => issue.code === "GATE_DUPLICATE"));
  assert.equal(duplicateResult.computedDecision, "BLOCKED");
});

test("profile-mandatory gate cannot be downgraded to optional", () => {
  const value = readyRegister();
  value.gates[0].mandatory = false;
  value.decision = "BLOCKED";
  const result = validateReadinessRegister(value, now);
  assert.equal(result.computedDecision, "BLOCKED");
  assert.ok(result.issues.some(issue => issue.code === "MANDATORY_GATE_DOWNGRADED"));
});

test("institutional sign-off is mandatory for INSTITUTIONALLY_APPROVED", () => {
  const value = readyRegister();
  const authority = value.approvals.find(a => a.role === "INSTITUTIONAL_AUTHORITY");
  authority.status = "PENDING";
  authority.approverRef = null;
  authority.approvedAt = null;
  authority.scope = "";
  value.decision = "INSTITUTIONALLY_APPROVED";
  const result = validateReadinessRegister(value, now);
  assert.equal(result.computedDecision, "READY_FOR_INSTITUTIONAL_REVIEW");
  assert.ok(result.issues.some(issue => issue.code === "INSTITUTIONAL_AUTHORITY_APPROVAL_MISSING"));
  assert.ok(result.issues.some(issue => issue.code === "DECISION_MISMATCH"));
});

test("conflicting declared decision never overrides computed blocked state", () => {
  const value = readyRegister();
  value.gates[0].status = "FAIL";
  value.decision = "INSTITUTIONALLY_APPROVED";
  const result = validateReadinessRegister(value, now);
  assert.equal(result.computedDecision, "BLOCKED");
  assert.equal(result.consistent, false);
  assert.ok(result.issues.some(issue => issue.code === "DECISION_MISMATCH"));
});

test("unrecognized gate IDs fail closed", () => {
  const value = readyRegister();
  value.gates[0].gateId = "OPTIONAL_BYPASS_GATE";
  value.decision = "BLOCKED";
  const result = validateReadinessRegister(value, now);
  assert.ok(result.issues.some(issue => issue.code === "GATE_ID_UNKNOWN"));
  assert.ok(result.issues.some(issue => issue.code === "MANDATORY_GATE_MISSING"));
  assert.equal(result.computedDecision, "BLOCKED");
});
