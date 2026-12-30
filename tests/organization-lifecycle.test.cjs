const test=require("node:test");const assert=require("node:assert/strict");
const {createOrganization,createFacility}=require("../.test-dist/lib/domain/identity/organization-lifecycle.js");
const now="2026-12-30T10:00:00.000Z";
const principal={issuer:"https://idp.test",subject:"person-1",displayName:"Person",authenticatedAt:"2026-12-30T09:00:00.000Z",expiresAt:"2026-12-30T11:00:00.000Z",email:"owner@example.com",emailVerified:true};
test("organization creation atomically delegates pending-review org plus owner membership",async()=>{
 let received;const repo={async createWithOwner(v){received=v;return v.organization;}};
 const org=await createOrganization({name:"City Hospital",type:"HOSPITAL",tenantId:"tenant-1",ownerRoleId:"role-owner"},principal,repo,now);
 assert.equal(org.status,"PENDING_REVIEW");assert.equal(received.ownerMembership.subject,"person-1");assert.deepEqual(received.ownerMembership.facilityIds,[]);
});
test("unverified email cannot create an organization",async()=>{
 await assert.rejects(()=>createOrganization({name:"Hospital",type:"HOSPITAL",tenantId:"t",ownerRoleId:"owner"},{...principal,emailVerified:false},{createWithOwner:async v=>v.organization},now),e=>e.code==="EMAIL_NOT_VERIFIED");
});
test("facility creation requires permission, valid zone and trusted actor identity",async()=>{
 const access={tenantId:"t",membership:{membershipId:"m-owner"},principal,permissions:new Set(["organization.facilities.manage"])};
 let grant;const f=await createFacility({facilityId:"f1",tenantId:"t",name:"Main",timeZone:"Asia/Karachi"},access,{createFacility:async(v,g)=>{grant=g;return v;}},now);
 assert.equal(f.status,"ACTIVE");
 assert.deepEqual(grant,{membershipId:"m-owner",issuer:principal.issuer,subject:principal.subject});
 await assert.rejects(()=>createFacility({facilityId:"f2",tenantId:"t",name:"Other",timeZone:"UTC"},{...access,permissions:new Set()},{createFacility:async v=>v},now),e=>e.code==="FACILITY_PERMISSION_DENIED");
 await assert.rejects(()=>createFacility({facilityId:"f3",tenantId:"t",name:"Invalid zone",timeZone:"Not/AZone"},access,{createFacility:async v=>v},now),e=>e.code==="FACILITY_INPUT_INVALID");
});