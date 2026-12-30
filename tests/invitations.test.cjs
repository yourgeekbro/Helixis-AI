const test=require("node:test");const assert=require("node:assert/strict");
const {digestInvitationToken,createOrganizationInvitation,acceptOrganizationInvitation}=require("../.test-dist/lib/server/auth/invitations.js");
const access={tenantId:"t1",membership:{membershipId:"m-admin"},principal:{issuer:"https://idp.test",subject:"admin"},permissions:new Set(["organization.members.manage"]),facilityIds:new Set(["f1"])};
const now="2026-12-30T10:00:00.000Z";
test("invitation token digest is deterministic and does not equal bearer token",()=>{const d=digestInvitationToken("random-long-invite-token");assert.notEqual(d,"random-long-invite-token");assert.equal(d,digestInvitationToken("random-long-invite-token"));});
test("invitation stores digest and requires repository validation of delegated roles",async()=>{
 let stored;const r=await createOrganizationInvitation({invitationId:"i1",email:" User@Example.com ",roleIds:["clinician"],facilityIds:["f1"],expiresAt:"2026-12-31T10:00:00Z"},access,{createInvitation:async v=>{stored=v;return"CREATED";}},now);
 assert.equal(stored.invitation.normalizedEmail,"user@example.com");assert.notEqual(stored.invitation.tokenDigest,r.token);assert.equal("tokenDigest" in r.invitation,false);assert.equal(r.token.length>20,true);assert.equal(stored.actorMembershipId,"m-admin");
});
test("invitation rejects facility scope escalation and role delegation denial",async()=>{
 await assert.rejects(()=>createOrganizationInvitation({invitationId:"i2",email:"u@example.com",roleIds:["clinician"],facilityIds:["f2"],expiresAt:"2026-12-31T10:00:00Z"},access,{createInvitation:async()=> "CREATED"},now),e=>e.code==="INPUT_INVALID");
 await assert.rejects(()=>createOrganizationInvitation({invitationId:"i3",email:"u@example.com",roleIds:["organization-owner"],facilityIds:["f1"],expiresAt:"2026-12-31T10:00:00Z"},access,{createInvitation:async()=> "ROLE_ASSIGNMENT_DENIED"},now),e=>e.code==="ROLE_ASSIGNMENT_DENIED");
});
test("acceptance binds verified email, issuer and subject atomically",async()=>{
 let received;const principal={issuer:"https://idp.test",subject:"new-user",email:"person@example.com",emailVerified:true};
 const membership={membershipId:"m2",tenantId:"t1",issuer:principal.issuer,subject:principal.subject,status:"ACTIVE",roleIds:["clinician"],facilityIds:["f1"],invitedBy:"admin",joinedAt:now,createdAt:now,updatedAt:now};
 const r=await acceptOrganizationInvitation({tenantId:"t1",token:"an-invitation-bearer-token-long-enough",acceptedAt:now},principal,{consumeInvitation:async v=>{received=v;return{status:"ACCEPTED",membership};}});
 assert.equal(r.subject,"new-user");assert.equal(received.normalizedEmail,"person@example.com");assert.equal(received.issuer,principal.issuer);assert.equal(received.subject,principal.subject);
});
