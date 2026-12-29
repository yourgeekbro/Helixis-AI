const test = require("node:test");
const assert = require("node:assert/strict");
const { ClaimProofRouteOrchestrator } = require("../.test-dist/lib/server/clinical/claim-proof-route-orchestrator.js");

function proofRecord() {
  return {
    proofId: "proof-a", claimId: "claim-a", status: "PROVEN",
    evaluatedAt: "2026-12-29T10:00:00.000Z", createdAt: "2026-12-29T10:01:00.000Z",
    claim: { id: "claim-a", evidenceAssertionIds: ["assertion-a"] },
    proof: { claimId: "claim-a", status: "PROVEN", evidenceAssertionIds: ["assertion-a"] },
    evidenceAssertionIds: ["assertion-a"],
  };
}
function request(query = "tenantId=tenant-a&subjectRef=subject-a") {
  return new Request("https://helixis.invalid/api/claim-proofs/proof-a?" + query);
}
function dependencies(overrides = {}) {
  const order = [];
  const principal = {
    issuer: "https://issuer.example", subject: "actor-a", displayName: "Synthetic Reviewer",
    authenticatedAt: "2026-12-29T09:00:00.000Z", expiresAt: "2026-12-29T11:00:00.000Z",
  };
  return {
    order,
    value: {
      identity: { async resolve() { order.push("identity"); return principal; } },
      reads: { async get(input) { order.push("read"); assert.equal(input.requestedTenantId, "tenant-a"); return { ok: true, value: proofRecord() }; } },
      audit: { async append(event) { order.push("audit"); assert.equal(event.tenantId, "tenant-a"); assert.equal(event.actor.subject, "actor-a"); return "APPENDED"; } },
      now: () => Date.parse("2026-12-29T10:02:00.000Z"),
      ...overrides,
    },
  };
}

test("route orchestration durably audits before returning the proof DTO", async () => {
  const d = dependencies();
  const route = new ClaimProofRouteOrchestrator(d.value);
  const response = await route.get(request(), "proof-a");
  assert.equal(response.status, 200);
  assert.deepEqual(d.order, ["identity", "read", "audit"]);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.ok(response.headers.get("x-request-id"));
  const body = await response.json();
  assert.equal(body.proofId, "proof-a");
  assert.equal(body.status, "PROVEN");
  assert.equal("tenantId" in body, false);
});

test("audit persistence failure fails closed without returning clinical content", async () => {
  const d = dependencies({ audit: { async append() { throw new Error("database detail must not escape"); } } });
  const response = await new ClaimProofRouteOrchestrator(d.value).get(request(), "proof-a");
  assert.equal(response.status, 500);
  assert.deepEqual(d.order, ["identity", "read"]);
  const body = await response.json();
  assert.equal(body.error.code, "INTERNAL_ERROR");
  assert.equal(JSON.stringify(body).includes("database detail"), false);
});

test("authorization denials use the generic not-found response and are not written to tenant audit", async () => {
  const d = dependencies({ reads: { async get() { d.order.push("read"); return { ok: false, reason: "SUBJECT_ACCESS_DENIED" }; } } });
  const response = await new ClaimProofRouteOrchestrator(d.value).get(request(), "proof-a");
  assert.equal(response.status, 404);
  assert.deepEqual(d.order, ["identity", "read"]);
});

test("invalid query and unauthenticated requests return generic boundary errors", async () => {
  const d = dependencies();
  const route = new ClaimProofRouteOrchestrator(d.value);
  const invalid = await route.get(request("tenantId=tenant-a&subjectRef=subject-a&debug=1"), "proof-a");
  assert.equal(invalid.status, 400);
  const unauthenticated = new ClaimProofRouteOrchestrator({
    identity: { async resolve() { return null; } },
    reads: d.value.reads, audit: d.value.audit,
  });
  assert.equal((await unauthenticated.get(request(), "proof-a")).status, 404);
});
