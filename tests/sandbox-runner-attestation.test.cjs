const test=require("node:test");
const assert=require("node:assert/strict");
const {generateKeyPairSync,sign}=require("node:crypto");
const {verifySandboxAttestation,sandboxEvidenceDigest}=require("../.test-dist/lib/domain/integration/sandbox-runner-attestation.js");
const {publicKey,privateKey}=generateKeyPairSync("ed25519");
const pem=publicKey.export({type:"spki",format:"pem"});
const evidence={executionId:"exec-1",artifactDigest:"sha256:"+"a".repeat(64),
 isolationProfile:"EPHEMERAL_NO_PROD_NETWORK",dataClassification:"SYNTHETIC_ONLY",
 startedAt:"2026-12-30T08:00:00.000Z",completedAt:"2026-12-30T08:00:10.000Z",
 limits:{durationMs:10000,memoryLimitMb:128,networkEgress:"DENY_ALL",outboundHosts:[],inboundListeners:false,secretMaterialExposed:false},
 observedOperations:[],receipt:{receiptId:"r"},importEvents:[],replay:{identicalRetryReturnedOriginal:true,conflictingRetryRejected:true}};
const key={issuer:"helixis-test-runner",keyId:"key-2026-01",runnerIds:["runner-sandbox-1"],
 publicKeyPem:pem,audiences:["helixis-sandbox-conformance"],validFrom:"2026-01-01T00:00:00.000Z",
 validUntil:"2027-01-01T00:00:00.000Z",status:"ACTIVE"};
const expected={audience:"helixis-sandbox-conformance",executionId:"exec-1",
 artifactDigest:evidence.artifactDigest,evidence,now:"2026-12-30T08:02:00.000Z",
 maxAttestationTtlMs:300000,maxClockSkewMs:30000};
function makePayload(overrides={}){return {schemaVersion:"1.0",issuer:key.issuer,runnerId:"runner-sandbox-1",
 keyId:key.keyId,audience:expected.audience,executionId:"exec-1",artifactDigest:evidence.artifactDigest,
 evidenceDigest:sandboxEvidenceDigest(evidence),isolationProfile:evidence.isolationProfile,
 dataClassification:evidence.dataClassification,nonce:"abcdefghijklmnopqrstuv",issuedAt:"2026-12-30T08:01:00.000Z",
 expiresAt:"2026-12-30T08:04:00.000Z",...overrides};}
function signed(payload){return {payload,signature:sign(null,Buffer.from(JSON.stringify(Object.fromEntries(Object.keys(payload).sort().map(k=>[k,payload[k]]))),"utf8"),privateKey).toString("base64url")};}
function store(){const used=new Set();return {consume:async x=>{const id=x.issuer+":"+x.keyId+":"+x.nonce;if(used.has(id))return "REPLAY";used.add(id);return "CONSUMED";}};}
test("accepts valid Ed25519 attestation and consumes nonce once",async()=>{
 const nonce=store(), att=signed(makePayload());
 assert.equal((await verifySandboxAttestation(att,[key],expected,nonce)).valid,true);
 assert.deepEqual(await verifySandboxAttestation(att,[key],expected,nonce),{valid:false,reason:"ATTESTATION_REPLAY"});
});
test("rejects tampered signature and altered evidence",async()=>{
 const att=signed(makePayload());att.payload.runnerId="attacker";
 assert.equal((await verifySandboxAttestation(att,[key],expected,store())).valid,false);
 const changed={...expected,evidence:{...evidence,executionId:"other"}};
 assert.deepEqual(await verifySandboxAttestation(signed(makePayload()),[key],changed,store()),{valid:false,reason:"EVIDENCE_DIGEST_MISMATCH"});
});
test("rejects untrusted, revoked and expired trust keys",async()=>{
 assert.deepEqual(await verifySandboxAttestation(signed(makePayload()),[],expected,store()),{valid:false,reason:"TRUST_KEY_UNAVAILABLE"});
 assert.deepEqual(await verifySandboxAttestation(signed(makePayload()),[{...key,status:"REVOKED"}],expected,store()),{valid:false,reason:"TRUST_KEY_REVOKED"});
 assert.deepEqual(await verifySandboxAttestation(signed(makePayload()),[{...key,validUntil:"2026-12-01T00:00:00.000Z"}],expected,store()),{valid:false,reason:"TRUST_KEY_OUTSIDE_VALIDITY"});
});
test("rejects audience, runner, artifact and unsafe execution mismatches",async()=>{
 for(const [payload,reason] of [[makePayload({audience:"other"}),"AUDIENCE_MISMATCH"],
 [makePayload({runnerId:"unknown"}),"RUNNER_NOT_TRUSTED"],
 [makePayload({artifactDigest:"sha256:"+"b".repeat(64)}),"ARTIFACT_MISMATCH"],
 [makePayload({dataClassification:"CLINICAL_DATA"}),"UNSAFE_EXECUTION_CLASSIFICATION"]]){
  assert.deepEqual(await verifySandboxAttestation(signed(payload),[key],expected,store()),{valid:false,reason});
 }
});
test("rejects expired and overlong attestations",async()=>{
 assert.deepEqual(await verifySandboxAttestation(signed(makePayload({expiresAt:"2026-12-30T08:01:30.000Z"})),[key],expected,store()),{valid:false,reason:"ATTESTATION_EXPIRED"});
 assert.deepEqual(await verifySandboxAttestation(signed(makePayload({expiresAt:"2026-12-30T09:00:00.000Z"})),[key],expected,store()),{valid:false,reason:"ATTESTATION_TTL_EXCEEDED"});
});
test("fails closed when nonce persistence is unavailable",async()=>{
 const result=await verifySandboxAttestation(signed(makePayload()),[key],expected,{consume:async()=>{throw new Error("db unavailable");}});
 assert.deepEqual(result,{valid:false,reason:"NONCE_STORE_UNAVAILABLE"});
});
test("does not accept malformed or non-canonical signatures",async()=>{
 assert.deepEqual(await verifySandboxAttestation({payload:makePayload(),signature:"***"},[key],expected,store()),{valid:false,reason:"ATTESTATION_INVALID"});
});
