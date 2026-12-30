const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPreMembershipSecurityAuditEvent,
} = require("../.test-dist/lib/server/clinical/pre-membership-security-audit.js");

const base = {
  occurredAt: "2026-12-29T15:00:00.000Z",
  requestId: "9a98f9d4-0c2d-4e7c-a56c-0f2c7e35bcb1",
  action: "CLAIM_PROOF_READ",
  outcome: "REJECTED",
  reason: "IDENTITY_UNAVAILABLE",
};

test("unauthenticated event omits actor and all tenant/clinical selectors", () => {
  const event = createPreMembershipSecurityAuditEvent(base);
  assert.equal(event.schemaVersion, 1);
  assert.equal(event.eventType, "PRE_MEMBERSHIP_CLINICAL_ACCESS_REJECTED");
  assert.equal("verifiedActor" in event, false);
  const serialized = JSON.stringify(event);
  for (const forbidden of ["tenantId", "subjectRef", "proofId", "claimId", "cursor", "query", "exception"]) {
    assert.equal(serialized.includes(forbidden), false);
  }
});

test("membership rejection may include only an independently verified actor", () => {
  const event = createPreMembershipSecurityAuditEvent({
    ...base,
    reason: "TENANT_MEMBERSHIP_NOT_ESTABLISHED",
    verifiedActor: { issuer: "https://identity.example", subject: "verified-user-7" },
  });
  assert.deepEqual(event.verifiedActor, {
    issuer: "https://identity.example",
    subject: "verified-user-7",
  });
  assert.equal("tenantId" in event, false);
});

test("invalid timestamps, reasons, and oversized actor fields fail closed", () => {
  assert.throws(() => createPreMembershipSecurityAuditEvent({ ...base, occurredAt: "yesterday" }), /contract validation/);
  assert.throws(() => createPreMembershipSecurityAuditEvent({ ...base, reason: "CAPABILITY_DENIED" }), /contract validation/);
  assert.throws(() => createPreMembershipSecurityAuditEvent({
    ...base,
    verifiedActor: { issuer: "https://identity.example", subject: "x".repeat(257) },
  }), /contract validation/);
});

test("partial verified actor and missing request correlation are rejected", () => {
  assert.throws(() => createPreMembershipSecurityAuditEvent({
    ...base, verifiedActor: { issuer: "https://identity.example", subject: "" },
  }), /contract validation/);
  assert.throws(() => createPreMembershipSecurityAuditEvent({ ...base, requestId: " " }), /contract validation/);
});
