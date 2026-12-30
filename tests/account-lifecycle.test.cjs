const test=require("node:test");const assert=require("node:assert/strict");
const {AccountLifecycleService,AccountLifecycleError}=require("../.test-dist/lib/server/auth/account-lifecycle.js");
function provider(){const calls=[];return {calls,
 async register(v){calls.push(["register",v]);return{status:"VERIFICATION_REQUIRED",identity:{issuer:"https://idp.test",subject:"sub-1"}};},
 async signIn(v){calls.push(["signIn",v]);return{status:"MFA_REQUIRED",challengeRef:"challenge-1"};},
 async verifyEmail(v){calls.push(["verifyEmail",v]);return{issuer:"https://idp.test",subject:"sub-1"};},
 async requestPasswordRecovery(v){calls.push(["recover",v]);},
 async completePasswordRecovery(v){calls.push(["complete",v]);},
 async signOut(v){calls.push(["signOut",v]);}};}
test("registration normalizes email and delegates secret handling to provider",async()=>{
 const p=provider(),svc=new AccountLifecycleService(p);
 const r=await svc.register({email:" User@Example.com ",displayName:" User ",password:"a-long-test-passphrase"});
 assert.equal(r.status,"VERIFICATION_REQUIRED");assert.deepEqual(p.calls[0][1],{email:"user@example.com",displayName:"User",password:"a-long-test-passphrase"});
});
test("weak password and malformed email are rejected before provider call",async()=>{
 const p=provider(),svc=new AccountLifecycleService(p);
 await assert.rejects(()=>svc.register({email:"bad",displayName:"User",password:"short"}),AccountLifecycleError);
 assert.equal(p.calls.length,0);
});
test("sign-in returns MFA challenge from provider without inventing a session",async()=>{
 const p=provider(),svc=new AccountLifecycleService(p);
 const r=await svc.signIn({email:"User@Example.com",password:"a-long-test-passphrase"});
 assert.equal(r.status,"MFA_REQUIRED");assert.equal(r.challengeRef,"challenge-1");
});
test("password recovery response is enumeration-resistant",async()=>{
 const svc=new AccountLifecycleService(provider());
 assert.deepEqual(await svc.requestPasswordRecovery("known@example.com"),{accepted:true});
 assert.deepEqual(await svc.requestPasswordRecovery("not-an-email"),{accepted:true});
});
