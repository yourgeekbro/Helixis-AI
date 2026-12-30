const test = require("node:test");
const assert = require("node:assert/strict");
const {
  toClaimProofApiResponse,
  mapClaimProofReadDenial,
  claimProofInternalError,
  createClaimProofAuditEvent,
} = require("../.test-dist/lib/server/clinical/claim-proof-http-contracts.js");

const record = {
  tenantId: "tenant-secret",
  subjectRef: "subject-secret",
  proofId: "proof-1",
  claimId: "claim-1",
  status: "CONFLICTED",
  evaluatedAt: "2026-12-29T10:00:00.000Z",
  createdAt: "2026-12-29T10:01:00.000Z",
  claim: { id: "claim-1" },
  proof: { claimId: "claim-1", status: "CONFLICTED", evidenceAssertionIds: ["assertion-1"] },
  evidenceAssertionIds: ["assertion-1"],
};

test("response projection includes the proof snapshot but excludes tenant and subject selectors", () => {
  const response = toClaimProofApiResponse(record);
  assert.equal(response.proofId, "proof-1");
  assert.equal(response.status, "CONFLICTED");
  assert.equal("tenantId" in response, false);
  assert.equal("subjectRef" in response, false);
  assert.deepEqual(response.evidenceAssertionIds, ["assertion-1"]);
});

test("response validation rejects metadata or evidence-link mismatch", () => {
  assert.throws(() => toClaimProofApiResponse({ ...record, proof: { ...record.proof, status: "PROVEN" } }), /boundary validation/);
  assert.throws(() => toClaimProofApiResponse({ ...record, evidenceAssertionIds: ["other"] }), /boundary validation/);
  assert.throws(() => toClaimProofApiResponse({ ...record, evaluatedAt: "yesterday" }), /boundary validation/);
});

test("all authorization denials share the same public not-found response", () => {
  const reasons = ["TENANT_REQUIRED", "IDENTITY_INVALID", "MEMBERSHIP_NOT_FOUND", "MEMBERSHIP_INACTIVE", "MEMBERSHIP_SCOPE_MISMATCH", "CAPABILITY_DENIED", "SUBJECT_ACCESS_DENIED"];
  const responses = reasons.map(mapClaimProofReadDenial);
  for (const response of responses) assert.deepEqual(response, {
    status: 404,
    body: { error: { code: "NOT_FOUND", message: "The requested resource was not found." } },
  });
  assert.equal(mapClaimProofReadDenial("INVALID_REQUEST").status, 400);
  assert.equal(claimProofInternalError().status, 500);
  assert.equal(JSON.stringify(claimProofInternalError()).includes("database"), false);
});

test("audit event is metadata-only and requires reason for non-success outcomes", () => {
  const event = createClaimProofAuditEvent({
    occurredAt: "2026-12-29T12:00:00.000Z",
    requestId: "req-123",
    actor: { issuer: "https://issuer.example", subject: "clinician-1" },
    tenantId: "tenant-1",
    action: "READ_ONE",
    outcome: "DENIED",
    reason: "SUBJECT_ACCESS_DENIED",
  });
  const serialized = JSON.stringify(event);
  assert.equal(event.schemaVersion, 1);
  assert.equal(serialized.includes("subjectRef"), false);
  assert.equal(serialized.includes("proofId"), false);
  assert.equal(serialized.includes("cursor"), false);
  assert.throws(() => createClaimProofAuditEvent({
    occurredAt: "2026-12-29T12:00:00.000Z",
    requestId: "req-123",
    actor: { issuer: "https://issuer.example", subject: "clinician-1" },
    tenantId: "tenant-1",
    action: "READ_ONE",
    outcome: "DENIED",
  }), /contract validation/);
  assert.throws(() => createClaimProofAuditEvent({
    occurredAt: "2026-12-29T12:00:00.000Z",
    requestId: "req-123",
    actor: { issuer: "https://issuer.example", subject: "clinician-1" },
    tenantId: "tenant-1",
    action: "READ_ONE",
    outcome: "SUCCESS",
    reason: "INTERNAL_ERROR",
  }), /contract validation/);
});
