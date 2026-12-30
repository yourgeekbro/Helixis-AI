const test = require("node:test");
const assert = require("node:assert/strict");
const { ClaimProofReadService } = require("../.test-dist/lib/server/clinical/claim-proof-read-service.js");

const now = Date.parse("2026-12-29T12:00:00.000Z");
const principal = {
  issuer: "https://identity.example.test",
  subject: "clinician-123",
  displayName: "Verified Clinician",
  authenticatedAt: "2026-12-29T11:00:00.000Z",
  expiresAt: "2026-12-29T13:00:00.000Z",
};
const membership = {
  membershipId: "membership-1",
  issuer: principal.issuer,
  subject: principal.subject,
  tenantId: "tenant-alpha",
  status: "ACTIVE",
  role: "CONSULTANT",
  displayName: "Consultant",
  capabilities: ["clinical:medication-review:read"],
};

function fixture({ member = membership, subjectAllowed = true, proofs = {} } = {}) {
  const calls = { membership: [], subject: [], get: [], list: [], cursor: [] };
  const service = new ClaimProofReadService({
    now: () => now,
    memberships: { async findMembership(input) { calls.membership.push(input); return member; } },
    subjects: { async canReadSubject(input) { calls.subject.push(input); return subjectAllowed; } },
    cursorCodec: { decode(token, scope) { calls.cursor.push({ token, scope }); return { evaluatedAt: "2026-12-29T10:00:00.000Z", proofId: "proof-older" }; } },
    proofs: {
      async get(input) { calls.get.push(input); return proofs.get ?? null; },
      async list(input) { calls.list.push(input); return proofs.list ?? []; },
    },
  });
  return { service, calls };
}

test("get resolves active tenant, read capability, and subject authorization before repository access", async () => {
  const ctx = fixture({ proofs: { get: { proofId: "proof-1" } } });
  const result = await ctx.service.get({
    principal, requestedTenantId: "tenant-alpha", subjectRef: "opaque-subject-1", proofId: "proof-1",
  });
  assert.deepEqual(result, { ok: true, value: { proofId: "proof-1" } });
  assert.equal(ctx.calls.subject[0].tenantId, "tenant-alpha");
  assert.equal(ctx.calls.subject[0].subjectRef, "opaque-subject-1");
  assert.deepEqual(ctx.calls.get[0], {
    tenantId: "tenant-alpha", subjectRef: "opaque-subject-1", proofId: "proof-1",
  });
});

test("denies missing or inactive tenant membership without subject or proof lookup", async () => {
  for (const [member, reason] of [[null, "MEMBERSHIP_NOT_FOUND"], [{ ...membership, status: "SUSPENDED" }, "MEMBERSHIP_INACTIVE"]]) {
    const ctx = fixture({ member });
    const result = await ctx.service.get({ principal, requestedTenantId: "tenant-alpha", subjectRef: "subject", proofId: "proof" });
    assert.deepEqual(result, { ok: false, reason });
    assert.equal(ctx.calls.subject.length, 0);
    assert.equal(ctx.calls.get.length, 0);
  }
});

test("denies users without explicit read capability before subject or proof lookup", async () => {
  const ctx = fixture({ member: { ...membership, capabilities: ["clinical:medication-review:write"] } });
  const result = await ctx.service.get({ principal, requestedTenantId: "tenant-alpha", subjectRef: "subject", proofId: "proof" });
  assert.deepEqual(result, {
    ok: false, reason: "CAPABILITY_DENIED",
    auditContext: { tenantId: "tenant-alpha", actor: { issuer: principal.issuer, subject: principal.subject } },
  });
  assert.equal(ctx.calls.subject.length, 0);
  assert.equal(ctx.calls.get.length, 0);
});

test("denies subject outside the verified user's authorized scope before proof lookup", async () => {
  const ctx = fixture({ subjectAllowed: false });
  const result = await ctx.service.get({ principal, requestedTenantId: "tenant-alpha", subjectRef: "other-subject", proofId: "proof" });
  assert.deepEqual(result, {
    ok: false, reason: "SUBJECT_ACCESS_DENIED",
    auditContext: { tenantId: "tenant-alpha", actor: { issuer: principal.issuer, subject: principal.subject } },
  });
  assert.equal(ctx.calls.get.length, 0);
});

test("list decodes signed cursor only after the complete authorization chain", async () => {
  const ctx = fixture({ proofs: { list: [{ proofId: "proof-1" }] } });
  const result = await ctx.service.list({
    principal, tenantId: "tenant-alpha", subjectRef: "opaque-subject-1", limit: 5,
    cursorToken: "signed.cursor.token-123",
  });
  assert.deepEqual(result, { ok: true, value: { items: [{ proofId: "proof-1" }], nextCursor: null } });
  assert.deepEqual(ctx.calls.cursor[0], { token: "signed.cursor.token-123", scope: { tenantId: "tenant-alpha", subjectRef: "opaque-subject-1" } });
  assert.deepEqual(ctx.calls.list[0], {
    tenantId: "tenant-alpha", subjectRef: "opaque-subject-1", limit: 6,
    before: { evaluatedAt: "2026-12-29T10:00:00.000Z", proofId: "proof-older" },
  });
});

test("list rejects invalid pagination before performing authorization or repository access", async () => {
  const ctx = fixture();
  const result = await ctx.service.list({ principal, tenantId: "tenant-alpha", subjectRef: "subject", limit: 101 });
  assert.deepEqual(result, { ok: false, reason: "INVALID_REQUEST" });
  assert.equal(ctx.calls.membership.length, 0);
  assert.equal(ctx.calls.list.length, 0);
  assert.equal(ctx.calls.cursor.length, 0);
});

test("get rejects missing selectors before performing authorization or repository access", async () => {
  const ctx = fixture();
  const result = await ctx.service.get({ principal, requestedTenantId: " ", subjectRef: "subject", proofId: "proof" });
  assert.deepEqual(result, { ok: false, reason: "INVALID_REQUEST" });
  assert.equal(ctx.calls.membership.length, 0);
  assert.equal(ctx.calls.get.length, 0);
});

test("expired identity is denied before subject or proof lookup", async () => {
  const ctx = fixture();
  const result = await ctx.service.get({
    principal: { ...principal, expiresAt: "2026-12-29T11:59:00.000Z" },
    requestedTenantId: "tenant-alpha", subjectRef: "subject", proofId: "proof",
  });
  assert.deepEqual(result, { ok: false, reason: "IDENTITY_INVALID" });
  assert.equal(ctx.calls.subject.length, 0);
  assert.equal(ctx.calls.get.length, 0);
});

test("list denies membership and subject access before cursor decoding or proof reads", async () => {
  const noMembership = fixture({ member: null });
  const denied = await noMembership.service.list({ principal, tenantId: "tenant-alpha", subjectRef: "subject", cursorToken: "signed.cursor.token-123" });
  assert.deepEqual(denied, { ok: false, reason: "MEMBERSHIP_NOT_FOUND" });
  assert.equal(noMembership.calls.cursor.length, 0);
  assert.equal(noMembership.calls.list.length, 0);

  const noSubject = fixture({ subjectAllowed: false });
  const subjectDenied = await noSubject.service.list({ principal, tenantId: "tenant-alpha", subjectRef: "subject", cursorToken: "signed.cursor.token-123" });
  assert.deepEqual(subjectDenied, { ok: false, reason: "SUBJECT_ACCESS_DENIED", auditContext: { tenantId: "tenant-alpha", actor: { issuer: principal.issuer, subject: principal.subject } } });
  assert.equal(noSubject.calls.cursor.length, 0);
  assert.equal(noSubject.calls.list.length, 0);
});

test("list trims the lookahead row and returns a composite cursor only when more records exist", async () => {
  const records = Array.from({ length: 6 }, (_, i) => ({ proofId: "proof-" + i, evaluatedAt: "2026-12-29T10:00:0" + i + ".000Z" }));
  const ctx = fixture({ proofs: { list: records } });
  const result = await ctx.service.list({ principal, tenantId: "tenant-alpha", subjectRef: "opaque-subject-1", limit: 5 });
  assert.equal(result.ok, true);
  assert.equal(result.value.items.length, 5);
  assert.deepEqual(result.value.nextCursor, { evaluatedAt: records[4].evaluatedAt, proofId: records[4].proofId });
  assert.equal(ctx.calls.list[0].limit, 6);
});

test("list returns no next cursor when the lookahead query has no extra record", async () => {
  const ctx = fixture({ proofs: { list: [{ proofId: "proof-1", evaluatedAt: "2026-12-29T10:00:00.000Z" }] } });
  const result = await ctx.service.list({ principal, tenantId: "tenant-alpha", subjectRef: "subject", limit: 5 });
  assert.deepEqual(result.value.nextCursor, null);
});

test("invalid signed cursor is auditable only after membership and subject access are established", async () => {
  const ctx = fixture();
  ctx.service.dependencies.cursorCodec.decode = () => null;
  const result = await ctx.service.list({ principal, tenantId: "tenant-alpha", subjectRef: "subject", cursorToken: "signed.cursor.token-123" });
  assert.deepEqual(result, { ok: false, reason: "CURSOR_INVALID", auditContext: { tenantId: "tenant-alpha", actor: { issuer: principal.issuer, subject: principal.subject } } });
});

test("list capability denial includes trusted membership context for audit", async () => {
  const ctx = fixture({ member: { ...membership, capabilities: ["clinical:medication-review:write"] } });
  const result = await ctx.service.list({ principal, tenantId: "tenant-alpha", subjectRef: "subject" });
  assert.deepEqual(result, { ok: false, reason: "CAPABILITY_DENIED", auditContext: { tenantId: "tenant-alpha", actor: { issuer: principal.issuer, subject: principal.subject } } });
});