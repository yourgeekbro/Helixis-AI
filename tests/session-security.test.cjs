const test=require("node:test");const assert=require("node:assert/strict");
const {requireWebSession,hasRecentMfa,authorizeSessionPermission,WEB_SESSION_COOKIE_POLICY}=require("../.test-dist/lib/server/auth/session-security.js");
const now=Date.parse("2026-12-30T10:00:00.000Z");
const session={sessionRef:"s1",principal:{issuer:"https://idp.test",subject:"sub1",displayName:"Person",authenticatedAt:"2026-12-30T09:00:00Z",expiresAt:"2026-12-30T11:00:00Z"},issuedAt:"2026-12-30T09:00:00Z",expiresAt:"2026-12-30T11:00:00Z",lastAuthenticatedAt:"2026-12-30T09:00:00Z",mfaAuthenticatedAt:"2026-12-30T09:58:00Z",mfaMethod:"WEBAUTHN",revoked:false};
test("session cookie resolution rejects missing, expired and revoked sessions",async()=>{
 assert.deepEqual(await requireWebSession(undefined,{resolveSession:async()=>session},()=>now),{ok:false,reason:"SESSION_REQUIRED"});
 assert.equal((await requireWebSession("cookie",{resolveSession:async()=>({...session,revoked:true})},()=>now)).reason,"SESSION_REVOKED");
 assert.equal((await requireWebSession("cookie",{resolveSession:async()=>({...session,expiresAt:"2026-12-30T09:59:00Z"})},()=>now)).reason,"SESSION_EXPIRED");
});
test("valid session resolves only through provider adapter",async()=>{
 const r=await requireWebSession("opaque-cookie",{resolveSession:async()=>session},()=>now);assert.equal(r.ok,true);assert.equal(r.session.sessionRef,"s1");
});
test("sensitive actions require recent phishing-resistant MFA",()=>{
 assert.equal(hasRecentMfa(session,now),true);
 assert.equal(authorizeSessionPermission(session,"integration.credentials.rotate",now).allowed,true);
 assert.equal(authorizeSessionPermission({...session,mfaAuthenticatedAt:undefined},"integration.credentials.rotate",now).reason,"STEP_UP_REQUIRED");
 assert.equal(authorizeSessionPermission(session,"integration.sync.read",now).allowed,true);
 assert.equal(WEB_SESSION_COOKIE_POLICY.httpOnly,true);assert.equal(WEB_SESSION_COOKIE_POLICY.secure,true);
});
