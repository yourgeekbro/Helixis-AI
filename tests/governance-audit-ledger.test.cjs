const test=require("node:test");
const assert=require("node:assert/strict");
const {generateKeyPairSync,sign}=require("node:crypto");
const {computeGovernanceAuditHash,verifyGovernanceAuditLedger}=require("../.test-dist/lib/server/governance/governance-audit-ledger.js");
const {canonicalizeGovernancePayload}=require("../.test-dist/lib/server/governance/governance-signature-verifier.js");
const zero="0".repeat(64);
function chain(count=2){
 const entries=[];let previousHash=zero;
 for(let i=1;i<=count;i++){
  const payload={auditId:"audit-"+i,registerId:"register-a",registerVersion:1,sequence:i,
   eventType:"REVIEW_SUBMITTED",action:"SUBMIT_REVIEW",outcome:"SUCCESS",
   occurredAt:"2026-12-29T11:00:00.000Z",actorIssuer:"https://issuer.example",
   actorSubject:"reviewer-1",reason:null,requestId:"request-"+i};
  const eventHash=computeGovernanceAuditHash(payload,previousHash);
  entries.push({payload,previousHash,eventHash});previousHash=eventHash;
 }
 return entries;
}
test("validates a complete ordered hash chain",()=>{
 const result=verifyGovernanceAuditLedger(chain(),{registerId:"register-a"});
 assert.equal(result.valid,true);assert.equal(result.eventCount,2);assert.equal(result.headSequence,2);
});
test("detects payload tampering, hash tampering, reordering, and chain breaks",()=>{
 const entries=chain();
 assert.equal(verifyGovernanceAuditLedger([{...entries[0],payload:{...entries[0].payload,action:"FORGED"}},entries[1]],{registerId:"register-a"}).valid,false);
 assert.ok(verifyGovernanceAuditLedger([{...entries[0],eventHash:"f".repeat(64)},entries[1]],{registerId:"register-a"}).issues.some(x=>x.code==="EVENT_HASH_MISMATCH"));
 assert.ok(verifyGovernanceAuditLedger([...entries].reverse(),{registerId:"register-a"}).issues.some(x=>x.code==="EVENT_SCOPE_OR_SEQUENCE_INVALID"));
 assert.ok(verifyGovernanceAuditLedger([entries[0],{...entries[1],previousHash:zero}],{registerId:"register-a"}).issues.some(x=>x.code==="PREVIOUS_HASH_MISMATCH"));
});
test("rejects another register's events",()=>{
 assert.equal(verifyGovernanceAuditLedger(chain(),{registerId:"register-b"}).valid,false);
});
test("verifies a signed checkpoint bound to the exact ledger head",()=>{
 const entries=chain(),head=entries[entries.length-1];
 const payload={registerId:"register-a",headSequence:head.payload.sequence,headHash:head.eventHash,
  checkpointedAt:"2026-12-29T11:30:00.000Z"};
 const pair=generateKeyPairSync("ed25519");
 const key={keyId:"audit-key",subjectRef:"security-1",publicKeyPem:pair.publicKey.export({type:"spki",format:"pem"}),
  roles:["SECURITY"],allowedPurposes:["AUDIT_CHECKPOINT"],validFrom:"2026-01-01T00:00:00.000Z",
  validUntil:"2027-12-31T00:00:00.000Z",revokedAt:null};
 const canonical=canonicalizeGovernancePayload(payload);
 const message=Buffer.from("HELIXIS-GOVERNANCE-SIGNATURE-V1\nAUDIT_CHECKPOINT\n"+canonical);
 const checkpoint={payload,signature:{keyId:key.keyId,purpose:"AUDIT_CHECKPOINT",
  signedAt:"2026-12-29T11:30:00.000Z",payload,signature:sign(null,message,pair.privateKey).toString("base64url")}};
 const result=verifyGovernanceAuditLedger(entries,{registerId:"register-a",checkpoint,trustKeys:[key],now:new Date("2026-12-29T12:00:00Z")});
 assert.equal(result.valid,true);assert.equal(result.checkpointVerified,true);
 const altered={...checkpoint,payload:{...payload,headHash:"a".repeat(64)}};
 assert.equal(verifyGovernanceAuditLedger(entries,{registerId:"register-a",checkpoint:altered,trustKeys:[key],now:new Date("2026-12-29T12:00:00Z")}).checkpointVerified,false);
});
