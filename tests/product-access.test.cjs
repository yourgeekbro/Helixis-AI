const test=require("node:test");const assert=require("node:assert/strict");
const {authorizeIntegrationConsole,authorizeClinicalWorkspace}=require("../.test-dist/lib/server/auth/product-access.js");
const now=Date.parse("2026-12-30T10:00:00.000Z");
const principal={issuer:"https://idp.test",subject:"sub1",displayName:"Person",authenticatedAt:"2026-12-30T09:00:00Z",expiresAt:"2026-12-30T11:00:00Z"};
const membership={membershipId:"m1",tenantId:"t1",issuer:principal.issuer,subject:principal.subject,status:"ACTIVE",roleIds:["integrator","clinician"],facilityIds:["f1"],invitedBy:null,joinedAt:"2026-12-30T09:00:00Z",createdAt:"2026-12-30T09:00:00Z",updatedAt:"2026-12-30T09:00:00Z"};
const deps={memberships:{findMembership:async()=>({membership,organizationStatus:"ACTIVE"})},roles:{findRoles:async()=>[
 {roleId:"integrator",tenantId:"t1",permissions:["integration.sync.read"],systemManaged:true,status:"ACTIVE"},
 {roleId:"clinician",tenantId:"t1",permissions:["clinical.patient_context.read"],systemManaged:true,status:"ACTIVE"}
]}};
test("integration console requires integration permission and tenant scope",async()=>{
 assert.equal((await authorizeIntegrationConsole(principal,"t1","f1","integration.sync.read",deps,()=>now)).ok,true);
 assert.deepEqual(await authorizeIntegrationConsole(principal,"t1","f1","clinical.patient_context.read",deps,()=>now),{ok:false,reason:"PRODUCT_PERMISSION_DENIED"});
 assert.deepEqual(await authorizeIntegrationConsole(principal,"t1",undefined,"integration.credentials.rotate",deps,()=>now),{ok:false,reason:"FACILITY_SCOPE_DENIED"});
});
test("clinical workspace requires an explicit facility and clinical permission",async()=>{
 assert.equal((await authorizeClinicalWorkspace(principal,"t1","f1","clinical.patient_context.read",deps,()=>now)).ok,true);
 assert.equal((await authorizeClinicalWorkspace(principal,"t1","","clinical.patient_context.read",deps,()=>now)).reason,"FACILITY_SCOPE_DENIED");
 assert.equal((await authorizeClinicalWorkspace(principal,"t1","f1","integration.sync.read",deps,()=>now)).reason,"PRODUCT_PERMISSION_DENIED");
});
