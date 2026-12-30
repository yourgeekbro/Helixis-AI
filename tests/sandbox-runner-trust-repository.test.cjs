const test=require("node:test");
const assert=require("node:assert/strict");
const {generateKeyPairSync}=require("node:crypto");
const {PostgresSandboxRunnerTrustRepository}=require("../.test-dist/lib/domain/integration/postgres-sandbox-runner-trust-repository.js");
function fakeDb(){
 const state={keys:new Map(),events:[],nonces:new Set()};
 const db={state,transaction:async work=>work({query:async(sql,p=[])=>{
  if(sql.includes("INSERT INTO helixis_sandbox_runner_keys")){
   const id=p[0]+":"+p[1];if(state.keys.has(id))return {rows:[]};
   state.keys.set(id,{issuer:p[0],key_id:p[1],public_key_pem:p[2],runner_ids:p[3],audiences:p[4],valid_from:p[5],valid_until:p[6],key_fingerprint:p[7]});return {rows:[{issuer:p[0]}]};
  }
  if(sql.includes("SELECT pg_advisory_xact_lock"))return {rows:[]};
  if(sql.includes("SELECT k.issuer,k.key_id")&&sql.includes("WHERE k.issuer=$1 AND k.key_id=$2")){
   const k=state.keys.get(p[0]+":"+p[1]);
   if(!k)return {rows:[]};
   const is_revoked=state.events.some(e=>e.issuer===p[0]&&e.key_id===p[1]&&e.event_type==="REVOKED");
   return {rows:[{...k,is_revoked}]};
  }
  if(sql.includes("SELECT key_fingerprint"))return {rows:state.keys.has(p[0]+":"+p[1])?[{key_fingerprint:state.keys.get(p[0]+":"+p[1]).key_fingerprint}]:[]};
  if(sql.includes("INSERT INTO helixis_sandbox_runner_key_events")){
   const e={event_id:p[0],issuer:p[1],key_id:p[2],event_type:sql.includes("'REVOKED'")?"REVOKED":"REGISTERED",actor_ref:p[3],reason:p[4],idempotency_key:p[5],request_fingerprint:p[6],occurred_at:p[7]};
   if(state.events.some(x=>x.issuer===e.issuer&&x.key_id===e.key_id&&x.idempotency_key===e.idempotency_key))return {rows:[]};
   state.events.push(e);return {rows:[{event_id:e.event_id}]};
  }
  if(sql.includes("SELECT request_fingerprint")){const e=state.events.find(x=>x.issuer===p[0]&&x.key_id===p[1]&&x.idempotency_key===p[2]);return {rows:e?[{request_fingerprint:e.request_fingerprint}]:[]};}
  if(sql.includes("SELECT issuer FROM helixis_sandbox_runner_keys"))return {rows:state.keys.has(p[0]+":"+p[1])?[{issuer:p[0]}]:[]};
  if(sql.includes("SELECT event_id")&&sql.includes("event_type='REVOKED'"))return {rows:state.events.filter(x=>x.issuer===p[0]&&x.key_id===p[1]&&x.event_type==="REVOKED").map(x=>({event_id:x.event_id}))};
  if(sql.includes("SELECT k.issuer"))return {rows:[...state.keys.values()].filter(k=>!state.events.some(e=>e.issuer===k.issuer&&e.key_id===k.key_id&&e.event_type==="REVOKED"))};
  if(sql.includes("INSERT INTO helixis_sandbox_runner_attestation_nonces")){const id=p.slice(0,3).join(":");if(state.nonces.has(id))return {rows:[]};state.nonces.add(id);return {rows:[{nonce:p[2]}]};}
  return {rows:[]};
 }})};return db;
}
test("validates Ed25519 key material and bounded registration metadata",async()=>{
 const db=fakeDb(),repo=new PostgresSandboxRunnerTrustRepository(db);
 const keyPair=generateKeyPairSync("ed25519");
 const key={issuer:"issuer",keyId:"key1",runnerIds:["runner"],publicKeyPem:keyPair.publicKey.export({type:"spki",format:"pem"}).toString(),
 audiences:["aud"],validFrom:"2026-01-01T00:00:00.000Z",validUntil:"2027-01-01T00:00:00.000Z",status:"ACTIVE"};
 const base={key,actorRef:"operator",reason:"test",idempotencyKey:"idem",eventId:"event",occurredAt:"2026-12-30T08:00:00.000Z"};
 assert.equal(await repo.registerKey(base),"APPENDED");
 await assert.rejects(()=>repo.registerKey({...base,key:{...key,publicKeyPem:"not-a-key"}}),/INVALID_PUBLIC_KEY/);
 await assert.rejects(()=>repo.registerKey({...base,key:{...key,validUntil:key.validFrom}}),/INVALID_KEY_VALIDITY/);
});
test("key revocation is append-only and removes key from trusted listing",async()=>{
 const db=fakeDb(),repo=new PostgresSandboxRunnerTrustRepository(db),pair=generateKeyPairSync("ed25519");
 const key={issuer:"issuer",keyId:"key1",runnerIds:["runner"],publicKeyPem:pair.publicKey.export({type:"spki",format:"pem"}).toString(),
 audiences:["aud"],validFrom:"2026-01-01T00:00:00.000Z",validUntil:"2027-01-01T00:00:00.000Z",status:"ACTIVE"};
 await repo.registerKey({key,actorRef:"operator",reason:"test",idempotencyKey:"reg",eventId:"reg-1",occurredAt:"2026-12-30T08:00:00.000Z"});
 assert.equal((await repo.listTrustedKeys()).length,1);
 const rev={issuer:"issuer",keyId:"key1",actorRef:"operator",reason:"rotation",idempotencyKey:"rev",eventId:"rev-1",occurredAt:"2026-12-30T08:01:00.000Z"};
 assert.equal(await repo.revokeKey(rev),"APPENDED");assert.equal((await repo.listTrustedKeys()).length,0);
 assert.equal(await repo.revokeKey(rev),"ALREADY_RECORDED");
});
test("nonce consumption is idempotent only as replay and does not overwrite first execution",async()=>{
 const db=fakeDb(),repo=new PostgresSandboxRunnerTrustRepository(db),pair=generateKeyPairSync("ed25519");
 const key={issuer:"issuer",keyId:"key1",runnerIds:["runner"],publicKeyPem:pair.publicKey.export({type:"spki",format:"pem"}).toString(),
 audiences:["aud"],validFrom:"2026-01-01T00:00:00.000Z",validUntil:"2027-01-01T00:00:00.000Z",status:"ACTIVE"};
 await repo.registerKey({key,actorRef:"operator",reason:"test",idempotencyKey:"reg",eventId:"reg-1",occurredAt:"2026-12-30T08:00:00.000Z"});
 const n={issuer:"issuer",keyId:"key1",nonce:"abcdefghijklmnopqrstuv",expiresAt:"2026-12-30T08:10:00.000Z",executionId:"exec-1"};
 assert.equal(await repo.consume(n),"CONSUMED");assert.equal(await repo.consume({...n,executionId:"exec-2"}),"REPLAY");
});


const {sign}=require("node:crypto");
const {sandboxEvidenceDigest}=require("../.test-dist/lib/domain/integration/sandbox-runner-attestation.js");
function signedAttestation(key,evidence,overrides={}){
 const payload={schemaVersion:"1.0",issuer:key.issuer,runnerId:key.runnerIds[0],keyId:key.keyId,
  audience:key.audiences[0],executionId:evidence.executionId,artifactDigest:evidence.artifactDigest,
  evidenceDigest:sandboxEvidenceDigest(evidence),isolationProfile:evidence.isolationProfile,
  dataClassification:evidence.dataClassification,nonce:"abcdefghijklmnopqrstuv",
  issuedAt:"2026-12-30T08:01:00.000Z",expiresAt:"2026-12-30T08:04:00.000Z",...overrides};
 const canonical=JSON.stringify(Object.fromEntries(Object.keys(payload).sort().map(k=>[k,payload[k]])));
 return {payload,signature:sign(null,Buffer.from(canonical),key.privateKey).toString("base64url")};
}
test("transactional verifier reads authoritative key and consumes nonce under one trust lock",async()=>{
 const db=fakeDb(),repo=new PostgresSandboxRunnerTrustRepository(db),pair=generateKeyPairSync("ed25519");
 const key={issuer:"issuer",keyId:"key-atomic",runnerIds:["runner-a"],
  publicKeyPem:pair.publicKey.export({type:"spki",format:"pem"}).toString(),privateKey:pair.privateKey,
  audiences:["sandbox"],validFrom:"2026-01-01T00:00:00.000Z",validUntil:"2027-01-01T00:00:00.000Z",status:"ACTIVE"};
 await repo.registerKey({key,actorRef:"operator",reason:"test",idempotencyKey:"reg",eventId:"reg-1",occurredAt:"2026-12-30T08:00:00.000Z"});
 const evidence={executionId:"exec-atomic",artifactDigest:"sha256:"+"a".repeat(64),
  isolationProfile:"EPHEMERAL_NO_PROD_NETWORK",dataClassification:"SYNTHETIC_ONLY"};
 const att=signedAttestation(key,evidence);
 const expected={audience:"sandbox",executionId:evidence.executionId,artifactDigest:evidence.artifactDigest,
  evidence,now:"2026-12-30T08:02:00.000Z",maxAttestationTtlMs:300000,maxClockSkewMs:30000};
 const [first,second]=await Promise.all([repo.verifyAttestation(att,expected),repo.verifyAttestation(att,expected)]);
 assert.equal([first,second].filter(x=>x.valid).length,1);
 assert.equal([first,second].filter(x=>!x.valid&&x.reason==="ATTESTATION_REPLAY").length,1);
});
test("transactional verifier observes terminal revocation before nonce consumption",async()=>{
 const db=fakeDb(),repo=new PostgresSandboxRunnerTrustRepository(db),pair=generateKeyPairSync("ed25519");
 const key={issuer:"issuer",keyId:"key-revoked",runnerIds:["runner-a"],
  publicKeyPem:pair.publicKey.export({type:"spki",format:"pem"}).toString(),privateKey:pair.privateKey,
  audiences:["sandbox"],validFrom:"2026-01-01T00:00:00.000Z",validUntil:"2027-01-01T00:00:00.000Z",status:"ACTIVE"};
 await repo.registerKey({key,actorRef:"operator",reason:"test",idempotencyKey:"reg",eventId:"reg-1",occurredAt:"2026-12-30T08:00:00.000Z"});
 const rev={issuer:key.issuer,keyId:key.keyId,actorRef:"operator",reason:"compromised",idempotencyKey:"rev",eventId:"rev-1",occurredAt:"2026-12-30T08:01:00.000Z"};
 await repo.revokeKey(rev);
 const evidence={executionId:"exec-revoked",artifactDigest:"sha256:"+"a".repeat(64),
  isolationProfile:"EPHEMERAL_NO_PROD_NETWORK",dataClassification:"SYNTHETIC_ONLY"};
 const expected={audience:"sandbox",executionId:evidence.executionId,artifactDigest:evidence.artifactDigest,
  evidence,now:"2026-12-30T08:02:00.000Z",maxAttestationTtlMs:300000,maxClockSkewMs:30000};
 const result=await repo.verifyAttestation(signedAttestation(key,evidence),expected);
 assert.deepEqual(result,{valid:false,reason:"TRUST_KEY_REVOKED"});
 assert.equal(db.state.nonces.size,0);
});
