"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const {webRoute,webTargetFingerprint}=require("../scripts/staging-web-target.cjs");
const hash=x=>createHash("sha256").update(x).digest("hex");
const target={databaseName:"helixis_synthetic_beta_test",serverAddress:"10.1.0.42/32",serverPort:"5432",databaseOid:"17219",executingRole:"postgres"};
const ca="-----BEGIN CERTIFICATE-----\nsynthetic-test-only\n-----END CERTIFICATE-----\n";
test("DBA projection matches the original P105 fingerprint format; neither privileged role nor password is included",()=>{
  const observed="helixis_synthetic_beta_test@10.1.0.42/32:5432#role=helixis_beta_web#db=17219";
  const result=webTargetFingerprint(target,"DB.EXAMPLE.INVALID","5432",ca);
  assert.deepEqual(result,{observed,targetSha256:hash(JSON.stringify([observed,"db.example.invalid",5432,hash(ca)]))});
  assert.deepEqual(result,webTargetFingerprint({...target,executingRole:"helixis_beta_web",password:"ignored"},"db.example.invalid",5432,ca));
});
test("route, actual target, and CA drift change the fingerprint",()=>{
  const base=webTargetFingerprint(target,"db.example.invalid",5432,ca).targetSha256;
  for(const args of [
    [target,"db2.example.invalid",5432,ca],[target,"db.example.invalid",5433,ca],[target,"db.example.invalid",5432,ca+"\n"],
    [{...target,databaseOid:"17220"},"db.example.invalid",5432,ca],
    [{...target,databaseName:"helixis_synthetic_beta_other"},"db.example.invalid",5432,ca],
    [{...target,serverAddress:"10.1.0.43/32"},"db.example.invalid",5432,ca],
    [{...target,serverPort:"5433"},"db.example.invalid",5432,ca]
  ])assert.notEqual(webTargetFingerprint(...args).targetSha256,base);
});
test("route input is normalized and rejects URL, query, credentials, wildcard, malformed ports and invalid CA",()=>{
  assert.equal(webRoute("2001:0db8:0:0::1",5432,ca).host,"2001:db8::1");
  for(const host of ["postgres://db.invalid","db.invalid?sslmode=disable","user:pass@db.invalid","*.invalid","db.invalid.","-host.invalid","localhost/",""])assert.throws(()=>webRoute(host,"5432",ca));
  for(const port of ["5432.0","05432","5432x","0","65536",null,true])assert.throws(()=>webRoute("db.invalid",port,ca));
  assert.throws(()=>webRoute("db.invalid",5432,"not a certificate"));
  for(const patch of [{databaseName:"production"},{serverAddress:"local-socket"},{serverAddress:"not-an-address"},{serverPort:"local"},{databaseOid:"0"}])
    assert.throws(()=>webTargetFingerprint({...target,...patch},"db.invalid",5432,ca));
});
