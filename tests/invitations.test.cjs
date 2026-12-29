const test=require("node:test");const assert=require("node:assert/strict");
const {digestInvitationToken,createOrganizationInvitation,acceptOrganizationInvitation,InvitationError}=require("../.test-dist/lib/server/auth/invitations.js");
const access={tenantId:"t1",principal:{issuer:"https://idp.test",subject:"admin"},permissions:new Set(["organization.members.manage"]),facilityIds:new Set(["f1"])};
const now="2026-12-30T10:00:00.000Z";
test("invitation token digest is deterministic and does not equal bearer token",()=>{const d=digestInvitationToken("random-long-invite-token");assert.notEqual(d,"random-long-invite-token");assert.equal(d,digestInvitationToken("random-long-invite-token"));});
test("invitation persists only digest and returns one-time bearer token",async()=>{
 let stored;const r=await createOrganizationInvitation({invitationId:"i1",email:" User@Example.com ",roleIds:["clinician"],facilityIds:["f1"],expiresAt:"2026-12-31T10:00:00Z"},access,{createInvitation:async v=>{stored=v;}},now);
 assert.equal(stored.normalizedEmail,"user@example.com");assert.notEqual(stored.tokenDigest,r.token);assert.equal(r.token.length>20,true);
});
test("invitation refuses facility scope escalation",async()=>{
 await assert.rejects(()=>createOrganizationInvitation({invitationId:"i2",email:"u@example.com",roleIds:["clinician"],facilityIds:["f2"],expiresAt:"2026-12-31T10:00:00Z"},access,{createInvitation:async()=>{}},now),e=>e.code==="INPUT_INVALID");
});
test("acceptance binds verified email and verified identity from the auth provider",async()=>{
 let input;const principal={issuer:"https://idp.test",subject:"new-user",email:"person@example.com",emailVerified:true};
 const membership={membershipId:"m2",tenantId:"t1",issuer:principal.issuer,subject:principal.subject,status:"ACTIVE",roleIds:["clinician"],facilityIds:["f1"],invitedBy:"admin",joinedAt:now,createdAt:now,updatedAt:now};
 const r=await acceptOrganizationInvitation({tenantId:"t1",token:"an-invitation-bearer-token-long-enough",acceptedAt:now},principal,{consumeInvitation:async v=>{input=v;return{status:"ACCEPTED",membership};}});
 assert.equal(r.subject,"new-user");assert.equal(input.normalizedEmail,"person@example.com");
});
