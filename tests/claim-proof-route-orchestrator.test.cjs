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
      reads: {
        async get(input) { order.push("read"); assert.equal(input.requestedTenantId, "tenant-a"); return { ok: true, value: proofRecord() }; },
        async list(input) { order.push("list"); return { ok: true, value: { items: [], nextCursor: null } }; },
      },
      cursorCodec: { encode() { order.push("encode"); return "signed-next-page-token"; } },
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

test("post-membership capability and subject denials are durably audited without exposing denial detail", async () => {
  for (const reason of ["CAPABILITY_DENIED", "SUBJECT_ACCESS_DENIED"]) {
    const events = [];
    const d = dependencies({
      reads: { async get() {
        d.order.push("read");
        return {
          ok: false, reason,
          auditContext: { tenantId: "tenant-a", actor: { issuer: "https://issuer.example", subject: "actor-a" } },
        };
      } },
      audit: { async append(event) { d.order.push("audit"); events.push(event); return "APPENDED"; } },
    });
    const response = await new ClaimProofRouteOrchestrator(d.value).get(request(), "proof-a");
    assert.equal(response.status, 404);
    assert.deepEqual(d.order, ["identity", "read", "audit"]);
    assert.equal(events[0].tenantId, "tenant-a");
    assert.equal(events[0].outcome, "DENIED");
    assert.equal(events[0].reason, reason);
    assert.equal(events[0].actor.subject, "actor-a");
    assert.equal("subjectRef" in events[0], false);
    assert.equal("proofId" in events[0], false);
    const body = await response.json();
    assert.equal(body.error.code, "NOT_FOUND");
  }
});

test("pre-membership denials without trusted audit context never write tenant audit rows", async () => {
  const d = dependencies({ reads: { async get() {
    d.order.push("read");
    return { ok: false, reason: "MEMBERSHIP_NOT_FOUND" };
  } } });
  const response = await new ClaimProofRouteOrchestrator(d.value).get(request(), "proof-a");
  assert.equal(response.status, 404);
  assert.deepEqual(d.order, ["identity", "read"]);
});

test("failure to persist a post-membership denial audit fails closed", async () => {
  const d = dependencies({
    reads: { async get() {
      d.order.push("read");
      return { ok: false, reason: "CAPABILITY_DENIED",
        auditContext: { tenantId: "tenant-a", actor: { issuer: "https://issuer.example", subject: "actor-a" } } };
    } },
    audit: { async append() { d.order.push("audit"); throw new Error("private database detail"); } },
  });
  const response = await new ClaimProofRouteOrchestrator(d.value).get(request(), "proof-a");
  assert.equal(response.status, 500);
  assert.deepEqual(d.order, ["identity", "read", "audit"]);
  const body = await response.json();
  assert.equal(body.error.code, "INTERNAL_ERROR");
  assert.equal(JSON.stringify(body).includes("private database detail"), false);
});

test("invalid query and unauthenticated requests return generic boundary errors", async () => {
  const d = dependencies();
  const route = new ClaimProofRouteOrchestrator(d.value);
  const invalid = await route.get(request("tenantId=tenant-a&subjectRef=subject-a&debug=1"), "proof-a");
  assert.equal(invalid.status, 400);
  const unauthenticated = new ClaimProofRouteOrchestrator({
    identity: { async resolve() { return null; } },
    reads: d.value.reads, cursorCodec: d.value.cursorCodec, audit: d.value.audit,
  });
  assert.equal((await unauthenticated.get(request(), "proof-a")).status, 404);
});

test("list route signs the next cursor and audits before returning proof DTOs", async () => {
  const d = dependencies({
    reads: {
      async get() { return { ok: true, value: null }; },
      async list(input) {
        d.order.push("list");
        assert.equal(input.limit, 2);
        return { ok: true, value: { items: [proofRecord(), { ...proofRecord(), proofId: "proof-b" }], nextCursor: { evaluatedAt: "2026-12-29T10:00:00.000Z", proofId: "proof-b" } } };
      },
    },
    cursorCodec: { encode(scope, cursor) {
      d.order.push("encode");
      assert.deepEqual(scope, { tenantId: "tenant-a", subjectRef: "subject-a" });
      assert.equal(cursor.proofId, "proof-b");
      return "signed-next-page-token";
    } },
    audit: { async append(event) { d.order.push("audit"); assert.equal(event.action, "READ_LIST"); assert.equal(event.outcome, "SUCCESS"); return "APPENDED"; } },
  });
  const response = await new ClaimProofRouteOrchestrator(d.value).list(request("tenantId=tenant-a&subjectRef=subject-a&limit=2"));
  assert.equal(response.status, 200);
  assert.deepEqual(d.order, ["identity", "list", "encode", "audit"]);
  const body = await response.json();
  assert.equal(body.items.length, 2);
  assert.equal(body.nextCursor, "signed-next-page-token");
  assert.equal("tenantId" in body, false);
  assert.equal("subjectRef" in body, false);
});

test("list route returns null continuation when no additional records exist", async () => {
  const d = dependencies();
  const response = await new ClaimProofRouteOrchestrator(d.value).list(request());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { items: [], nextCursor: null });
  assert.deepEqual(d.order, ["identity", "list", "audit"]);
});

test("list route audits invalid cursor only after trusted membership and subject checks", async () => {
  const events = [];
  const d = dependencies({
    reads: { async get() { return { ok: true, value: null }; }, async list() {
      d.order.push("list");
      return { ok: false, reason: "CURSOR_INVALID", auditContext: { tenantId: "tenant-a", actor: { issuer: "https://issuer.example", subject: "actor-a" } } };
    } },
    audit: { async append(event) { d.order.push("audit"); events.push(event); return "APPENDED"; } },
  });
  const response = await new ClaimProofRouteOrchestrator(d.value).list(request());
  assert.equal(response.status, 400);
  assert.deepEqual(d.order, ["identity", "list", "audit"]);
  assert.equal(events[0].reason, "CURSOR_INVALID");
  assert.equal(events[0].action, "READ_LIST");
  assert.equal("subjectRef" in events[0], false);
});

test("list route rejects malformed query and fails closed on audit persistence failure", async () => {
  const d = dependencies();
  const invalid = await new ClaimProofRouteOrchestrator(d.value).list(request("tenantId=a&tenantId=b&subjectRef=s"));
  assert.equal(invalid.status, 400);
  const failing = dependencies({ audit: { async append() { throw new Error("private audit storage detail"); } } });
  const response = await new ClaimProofRouteOrchestrator(failing.value).list(request());
  assert.equal(response.status, 500);
  assert.equal((await response.json()).error.code, "INTERNAL_ERROR");
});