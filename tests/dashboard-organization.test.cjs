"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveDashboardOrganization } = require("../.test-dist/lib/server/auth/dashboard-organization.js");
const NOW = Date.parse("2027-01-01T12:00:00Z");
const principal = { issuer: "https://idp.example", subject: "person-a", displayName: "Synthetic Person", authenticatedAt: "2027-01-01T11:00:00Z", expiresAt: "2027-01-01T13:00:00Z" };
function harness({ status = "ACTIVE", memberStatus = "ACTIVE", issuer = principal.issuer, permissions = ["clinical.patient_context.read"], overviewTenant = "tenant-a", throwOverview = false } = {}) {
  let reads = 0;
  const repository = {
    async findMembership(input) { assert.equal(input.issuer, principal.issuer); assert.equal(input.subject, principal.subject); return { organizationStatus: status, membership: { issuer, subject: principal.subject, tenantId: input.tenantId, membershipId: "member-a", status: memberStatus, roleIds: ["role-a"], facilityIds: ["f1", "f2"] } }; },
    async findRoles({ tenantId }) { return [{ tenantId, roleId: "role-a", status: "ACTIVE", permissions }]; },
    async getOrganizationOverview() { reads++; if (throwOverview) throw new Error("unavailable"); return { tenantId: overviewTenant, name: "Synthetic Hospital", type: "HOSPITAL", status: "ACTIVE", facilities: [{facilityId:"f1",name:"Assigned active",status:"ACTIVE"}, {facilityId:"f2",name:"Assigned suspended",status:"SUSPENDED"}, {facilityId:"f3",name:"Unassigned",status:"ACTIVE"}] }; }
  };
  return { repository, reads: () => reads };
}
test("dashboard resolves only current membership, filters facilities and projects permissions", async () => {
  const h = harness();
  assert.deepEqual(await resolveDashboardOrganization(principal, "tenant-a", h.repository, () => NOW), {ok:true, tenantId:"tenant-a",name:"Synthetic Hospital",facilities:[{facilityId:"f1",name:"Assigned active"}],administration:false,integration:false,clinical:true});
  assert.equal(h.reads(), 1);
  const noClinical = harness({ permissions: ["integration.registry.read"] });
  const result = await resolveDashboardOrganization(principal, "tenant-a", noClinical.repository, () => NOW);
  assert.equal(result.integration,true); assert.equal(result.clinical,false);
});
test("dashboard never reads overview for invalid, pending, suspended or mismatched membership", async () => {
  for (const options of [{status:"PENDING_REVIEW"},{memberStatus:"SUSPENDED"},{issuer:"https://other.example"}]) {
    const h = harness(options);
    assert.deepEqual(await resolveDashboardOrganization(principal, "tenant-a", h.repository, () => NOW), {ok:false,reason:"DENIED"});
    assert.equal(h.reads(),0);
  }
  const h = harness();
  assert.deepEqual(await resolveDashboardOrganization(principal, "../tenant-a", h.repository, () => NOW), {ok:false,reason:"DENIED"});
  assert.equal(h.reads(),0);
});
test("dashboard rejects mismatched overview and fails closed on directory errors", async () => {
  for (const [options, reason] of [[{overviewTenant:"other"},"DENIED"],[{throwOverview:true},"UNAVAILABLE"]]) {
    const h=harness(options);
    assert.deepEqual(await resolveDashboardOrganization(principal, "tenant-a", h.repository, () => NOW), {ok:false,reason});
  }
});
