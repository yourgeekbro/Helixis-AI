const test=require("node:test");
const assert=require("node:assert/strict");
const {consumeBetaMutation,betaIdentityDigest,BETA_MUTATION_LIMITS}=require("../.test-dist/lib/server/auth/beta-mutation-limit.js");
const {onboardingRequestDigest}=require("../.test-dist/lib/server/auth/beta-identity-key.js");
const id={issuer:"https://synthetic.test",subject:"person-1"};
test("verified issuer and subject isolate quotas across identities, not session or email",()=>{
  assert.match(betaIdentityDigest(id),/^[a-f0-9]{64}$/);
  assert.equal(betaIdentityDigest({...id,email:"ignored@example.test",sessionRef:"ignored"}),betaIdentityDigest(id));
  assert.notEqual(betaIdentityDigest({...id,issuer:"https://other.test"}),betaIdentityDigest(id));
  assert.notEqual(betaIdentityDigest({...id,subject:"other"}),betaIdentityDigest(id));
  assert.equal(onboardingRequestDigest("Synthetic Clinic","HOSPITAL"),onboardingRequestDigest(" synthetic  clinic ","HOSPITAL"));
  assert.notEqual(onboardingRequestDigest("Synthetic Clinic","HOSPITAL"),onboardingRequestDigest("Synthetic Clinic","PARTNER"));
});
test("atomic fixed-window operation sets private identity RLS and uses server action policy",async()=>{
  const calls=[];
  let denied=false;
  const db={transaction:async work=>work({query:async(sql,args)=>{calls.push({sql,args});return {rows:sql.includes("set_config")||denied?[]:[{hits:1}]}}})};
  const result=await consumeBetaMutation(db,id,"CLINICAL_REVIEW");
  assert.deepEqual(result,{allowed:true});
  assert.equal(calls[0].args[0],betaIdentityDigest(id));
  assert.match(calls[1].sql,/ON CONFLICT/);
  assert.match(calls[1].sql,/statement_timestamp/);
  assert.deepEqual(calls[1].args,[betaIdentityDigest(id),"CLINICAL_REVIEW",BETA_MUTATION_LIMITS.CLINICAL_REVIEW.windowSeconds,BETA_MUTATION_LIMITS.CLINICAL_REVIEW.max]);
  assert(!JSON.stringify(calls).includes(id.subject));
  denied=true;
  assert.deepEqual(await consumeBetaMutation(db,id,"CLINICAL_REVIEW"),{allowed:false,retryAfterSeconds:60});
  await assert.rejects(()=>consumeBetaMutation(db,id,"invalid"));
  await assert.rejects(()=>consumeBetaMutation({transaction:async()=>{throw Error("offline")}},id,"CLINICAL_REVIEW"),/offline/);
});
