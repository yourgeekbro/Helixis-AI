const test = require("node:test");
const assert = require("node:assert/strict");
const {
  runPreMembershipSecurityAuditSinkContract,
} = require("./helpers/pre-membership-security-audit-sink-contract.cjs");
const {
  createPreMembershipSecurityAuditEvent,
} = require("../.test-dist/lib/server/clinical/pre-membership-security-audit.js");

const event = createPreMembershipSecurityAuditEvent({
  occurredAt: "2026-12-29T15:00:00.000Z",
  requestId: "8c3f6b9d-29bd-4d6b-8d8f-2e6c4f0d6a21",
  action: "CLAIM_PROOF_READ",
  outcome: "REJECTED",
  reason: "TENANT_MEMBERSHIP_NOT_ESTABLISHED",
  verifiedActor: { issuer: "https://identity.example", subject: "verified-user-9" },
});

function createInMemorySink() {
  const records = new Map();
  return {
    sink: {
      async append(input) {
        const key = input.eventType + ":" + input.requestId;
        const fingerprint = JSON.stringify(input);
        const existing = records.get(key);
        if (existing) {
          if (existing.fingerprint !== fingerprint) {
            throw new Error("Idempotency key reused with different event content.");
          }
          return "ALREADY_RECORDED";
        }
        records.set(key, { fingerprint, event: structuredClone(input) });
        return "APPENDED";
      },
    },
    inspect() {
      return [...records.values()].map((record) => record.event);
    },
  };
}

test("pre-membership security audit sink conformance", async (t) => {
  await runPreMembershipSecurityAuditSinkContract({
    test: t.test.bind(t),
    assert,
    createSink: createInMemorySink,
    event,
  });
});
