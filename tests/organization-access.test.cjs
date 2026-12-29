const test=require("node:test");const assert=require("node:assert/strict");
const {resolveOrganizationAccess,requireOrganizationPermission}=require("../.test-dist/lib/server/auth/organization-access.js");
const now=Date.parse("2026-12-30T10:00:00.000Z");
const principal={issuer:"https://idp.test",subject:"sub-1",displayName:"Person",authenticatedAt:"2026-12-30T09:00:00.000Z",expiresAt:"2026-12-30T11:00:00.000Z"};
const member={membershipId:"m1",tenantId:"tenant-1",issuer:principal.issuer,subject:principal.subject,status:"ACTIVE",roleIds:["clinician","integration"],facilityIds:["f1"],invitedBy:null,joinedAt:"2026-12-30T09:00:00.000Z",createdAt:"2026-12-30T09:00:00.000Z",updatedAt:"2026-12-30T09:00:00.000Z"};
function deps(m=member){return{memberships:{findMembership:async()=>({membership:m,organizationStatus:"ACTIVE"})},roles:{findRoles:async()=>[{roleId:"clinician",tenantId:"tenant-1",permissions:["clinical.patient_context.read"],systemManaged:true,status:"ACTIVE"},{roleId:"integration",tenantId:"tenant-1",permissions:["integration.sync.read"],systemManaged:true,status:"ACTIVE"}]}};}
test("resolves a person across one tenant and combines assigned role permissions",async()=>{
 const d=deps();const r=await resolveOrganizationAccess(principal,"tenant-1",undefined,d.memberships,d.roles,()=>now);
 assert.equal(r.ok,true);assert.ok(requireOrganizationPermission(r.context,"clinical.patient_context.read"));assert.ok(requireOrganizationPermission(r.context,"integration.sync.read"));
});
test("facility access is exact and tenant membership is independent from personal identity",async()=>{
 const d=deps();let r=await resolveOrganizationAccess(principal,"tenant-1","f2",d.memberships,d.roles,()=>now);assert.deepEqual(r,{ok:false,reason:"FACILITY_SCOPE_DENIED"});
 r=await resolveOrganizationAccess(principal,"tenant-2",undefined,d.memberships,d.roles,()=>now);assert.equal(r.ok,false);
});
test("suspended organization and role-resolution mismatch fail closed",async()=>{
 const d=deps();d.memberships.findMembership=async()=>({membership:member,organizationStatus:"SUSPENDED"});
 assert.deepEqual(await resolveOrganizationAccess(principal,"tenant-1",undefined,d.memberships,d.roles,()=>now),{ok:false,reason:"ORGANIZATION_INACTIVE"});
 const bad=deps();bad.roles.findRoles=async()=>[];
 assert.deepEqual(await resolveOrganizationAccess(principal,"tenant-1",undefined,bad.memberships,bad.roles,()=>now),{ok:false,reason:"ROLE_RESOLUTION_INVALID"});
});
