const test = require("node:test");
const assert = require("node:assert/strict");
const { authorizeClinicalWorkspace, authorizeIntegrationConsole } =
  require("../.test-dist/lib/server/auth/product-access.js");

const now = Date.parse("2027-01-01T12:00:00.000Z");
const identity = {
  issuer: "https://synthetic-idp.example.test",
  subject: "synthetic-subject-1",
  displayName: "Synthetic Federated User",
  authenticatedAt: "2027-01-01T11:00:00.000Z",
  expiresAt: "2027-01-01T13:00:00.000Z",
  // Deliberately present as identity context only; the authorization service
  // must ignore IdP group/role/permission claims.
  groups: ["tenant-admin", "clinical-admin"],
  roles: ["owner"],
  permissions: ["clinical.patient_context.read", "integration.sync.read"],
};
const membership = {
  membershipId: "membership-1", tenantId: "tenant-a",
  issuer: identity.issuer, subject: identity.subject, status: "ACTIVE",
  roleIds: ["clinician"], facilityIds: ["facility-a"],
  invitedBy: null, joinedAt: "2027-01-01T10:00:00.000Z",
  createdAt: "2027-01-01T10:00:00.000Z", updatedAt: "2027-01-01T10:00:00.000Z",
};
const deps = {
  memberships: {
    findMembership: async ({tenantId}) => tenantId === "tenant-a"
      ? {membership, organizationStatus: "ACTIVE"} : null,
    isFacilityActive: async ({facilityId}) => facilityId === "facility-a",
  },
  roles: { findRoles: async ({tenantId, roleIds}) => tenantId === "tenant-a" && roleIds.includes("clinician")
    ? [{roleId:"clinician",tenantId:"tenant-a",status:"ACTIVE",
        permissions:["clinical.patient_context.read"],systemManaged:true}]
    : [] },
};

test("SAML identity and IdP group claims do not grant tenant or clinical access", async () => {
  const allowed = await authorizeClinicalWorkspace(identity, "tenant-a", "facility-a",
    "clinical.patient_context.read", deps, () => now);
  assert.equal(allowed.ok, true);

  const denied = await authorizeClinicalWorkspace(identity, "tenant-a", "facility-a",
    "clinical.evidence.review", deps, () => now);
  assert.deepEqual(denied, {ok:false, reason:"PRODUCT_PERMISSION_DENIED"});
});

test("tenant membership and facility scope are independently required after identity handoff", async () => {
  assert.deepEqual(await authorizeClinicalWorkspace(identity, "tenant-b", "facility-a",
    "clinical.patient_context.read", deps, () => now),
    {ok:false, reason:"MEMBERSHIP_NOT_FOUND"});

  assert.deepEqual(await authorizeClinicalWorkspace(identity, "tenant-a", "facility-b",
    "clinical.patient_context.read", deps, () => now),
    {ok:false, reason:"FACILITY_SCOPE_DENIED"});
});

test("clinical and integration permissions remain separate despite IdP claims", async () => {
  const integration = await authorizeIntegrationConsole(identity, "tenant-a", "facility-a",
    "integration.sync.read", deps, () => now);
  assert.deepEqual(integration, {ok:false, reason:"PRODUCT_PERMISSION_DENIED"});
});
