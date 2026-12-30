const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveTenantAccess, requireCapability } = require("../.test-dist/lib/server/auth/tenant-access.js");
const { createMedicationReviewerContext } = require("../.test-dist/lib/server/auth/reviewer-context.js");

const now = Date.parse("2026-12-29T12:00:00.000Z");
const principal = {
  issuer: "https://identity.example.test",
  subject: "subject-123",
  displayName: "Verified Identity Name",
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
  displayName: "Tenant Directory Name",
  capabilities: ["clinical:medication-review:read", "clinical:medication-review:write"],
};

function repositoryFor(value) {
  return {
    async findMembership(input) {
      assert.equal(input.issuer, principal.issuer);
      assert.equal(input.subject, principal.subject);
      return value;
    },
  };
}

test("resolves active membership and scopes identity to the requested tenant", async () => {
  const result = await resolveTenantAccess(principal, "tenant-alpha", repositoryFor(membership), () => now);
  assert.equal(result.ok, true);
  assert.equal(result.context.tenantId, "tenant-alpha");
  assert.equal(result.context.actorId, principal.issuer + "|" + principal.subject);
  assert.equal(result.context.displayName, "Tenant Directory Name");
  assert.equal(requireCapability(result.context, "clinical:medication-review:write"), true);
});

test("rejects missing membership and inactive membership", async () => {
  const missing = await resolveTenantAccess(principal, "tenant-alpha", repositoryFor(null), () => now);
  assert.deepEqual(missing, { ok: false, reason: "MEMBERSHIP_NOT_FOUND" });
  const suspended = await resolveTenantAccess(principal, "tenant-alpha", repositoryFor({ ...membership, status: "SUSPENDED" }), () => now);
  assert.deepEqual(suspended, { ok: false, reason: "MEMBERSHIP_INACTIVE" });
});

test("rejects membership records that do not match verified subject or requested tenant", async () => {
  const wrongSubject = await resolveTenantAccess(principal, "tenant-alpha", repositoryFor({ ...membership, subject: "attacker" }), () => now);
  assert.deepEqual(wrongSubject, { ok: false, reason: "MEMBERSHIP_SCOPE_MISMATCH" });
  const wrongTenant = await resolveTenantAccess(principal, "tenant-beta", repositoryFor(membership), () => now);
  assert.deepEqual(wrongTenant, { ok: false, reason: "MEMBERSHIP_SCOPE_MISMATCH" });
});

test("rejects invalid, expired, or not-yet-authenticated identity timestamps", async () => {
  const expired = await resolveTenantAccess({ ...principal, expiresAt: "2026-12-29T11:59:59.000Z" }, "tenant-alpha", repositoryFor(membership), () => now);
  assert.deepEqual(expired, { ok: false, reason: "IDENTITY_INVALID" });
  const futureAuth = await resolveTenantAccess({ ...principal, authenticatedAt: "2026-12-29T12:01:00.000Z" }, "tenant-alpha", repositoryFor(membership), () => now);
  assert.deepEqual(futureAuth, { ok: false, reason: "IDENTITY_INVALID" });
});

test("only a tenant capability grants a reviewer context", async () => {
  const allowed = await resolveTenantAccess(principal, "tenant-alpha", repositoryFor(membership), () => now);
  assert.equal(createMedicationReviewerContext(allowed.context).canReviewMedicationEvidence, true);
  const readOnly = await resolveTenantAccess(principal, "tenant-alpha", repositoryFor({
    ...membership,
    capabilities: ["clinical:medication-review:read"],
  }), () => now);
  assert.equal(createMedicationReviewerContext(readOnly.context), null);
});
