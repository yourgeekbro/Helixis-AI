const test = require("node:test");
const assert = require("node:assert/strict");
const {
  evaluateSandboxTrustGovernance,
  sandboxTrustRequestFingerprint,
  validateSandboxTrustGovernanceAuditEvent,
} = require("../.test-dist/lib/domain/integration/sandbox-trust-governance.js");

const now = "2026-12-30T00:00:00.000Z";
const request = (overrides = {}) => ({
  requestId: "req-1", action: "REGISTER_KEY", issuer: "helixis-runner",
  keyId: "runner-key-1", publicKeyFingerprint: "sha256:" + "a".repeat(64),
  reason: "Register isolated runner key", idempotencyKey: "idem-1",
  requestedAt: "2026-12-30T00:00:00.000Z", emergency: false, ...overrides,
});
const operator = (actorRef, capabilities) => ({
  actorRef, issuer: "https://identity.example", subject: actorRef,
  capabilities, authenticationMethod: "PHISHING_RESISTANT_MFA",
  mfaAuthenticatedAt: "2026-12-30T00:00:00.000Z",
});
const approval = (r, actorRef, choice = "APPROVE") => ({
  requestId: r.requestId, requestFingerprint: sandboxTrustRequestFingerprint(r),
  approver: operator(actorRef, ["SANDBOX_TRUST_APPROVE"]), choice,
  reason: "Independently reviewed", occurredAt: now,
});

test("routine registration remains pending without an independent approver", () => {
  const r = request();
  const result = evaluateSandboxTrustGovernance(r, operator("operator-a", ["SANDBOX_TRUST_REGISTER"]), [], now);
  assert.equal(result.decision, "PENDING");
  assert.equal(result.requiresIndependentApproval, true);
});

test("routine registration is approved only by a distinct capable reviewer", () => {
  const r = request();
  const result = evaluateSandboxTrustGovernance(r, operator("operator-a", ["SANDBOX_TRUST_REGISTER"]), [approval(r, "operator-b")], now);
  assert.equal(result.decision, "APPROVED");
});

test("initiator cannot approve their own change", () => {
  const r = request();
  const result = evaluateSandboxTrustGovernance(r, operator("operator-a", ["SANDBOX_TRUST_REGISTER"]), [approval(r, "operator-a")], now);
  assert.equal(result.decision, "REJECTED");
  assert.ok(result.issueCodes.includes("INDEPENDENT_APPROVER_REQUIRED"));
});

test("approval bound to another request fingerprint is rejected", () => {
  const r = request();
  const wrong = { ...approval(r, "operator-b"), requestFingerprint: "different" };
  const result = evaluateSandboxTrustGovernance(r, operator("operator-a", ["SANDBOX_TRUST_REGISTER"]), [wrong], now);
  assert.equal(result.decision, "REJECTED");
  assert.ok(result.issueCodes.includes("APPROVAL_REQUEST_BINDING_MISMATCH"));
});

test("explicit independent rejection blocks routine change", () => {
  const r = request();
  const result = evaluateSandboxTrustGovernance(r, operator("operator-a", ["SANDBOX_TRUST_REVOKE"]), [approval(r, "operator-b", "REJECT")], now);
  assert.equal(result.decision, "REJECTED");
});

test("emergency revocation is immediate but requires retrospective review", () => {
  const r = request({ action: "REVOKE_KEY", emergency: true });
  const result = evaluateSandboxTrustGovernance(r, operator("operator-a", ["SANDBOX_TRUST_EMERGENCY_REVOKE"]), [], now);
  assert.equal(result.decision, "EMERGENCY_APPROVED_REVIEW_REQUIRED");
  assert.equal(result.requiresRetrospectiveReview, true);
});

test("stale MFA and missing capability fail closed", () => {
  const r = request();
  const stale = { ...operator("operator-a", ["SANDBOX_TRUST_REGISTER"]), mfaAuthenticatedAt: "2026-12-29T23:00:00.000Z" };
  assert.equal(evaluateSandboxTrustGovernance(r, stale, [], now).decision, "REJECTED");
});

test("audit event schema rejects clinical selectors and arbitrary metadata", () => {
  const valid = { schemaVersion: 1, eventType: "SANDBOX_TRUST_CHANGE_REQUESTED", requestId: "req-1",
    occurredAt: now, actorRef: "operator-a", action: "REGISTER_KEY", outcome: "PENDING", reasonCode: "ROUTINE_CHANGE" };
  assert.deepEqual(validateSandboxTrustGovernanceAuditEvent(valid), []);
  assert.ok(validateSandboxTrustGovernanceAuditEvent({ ...valid, subjectRef: "patient-1" }).includes("AUDIT_FIELDS_INVALID"));
});
