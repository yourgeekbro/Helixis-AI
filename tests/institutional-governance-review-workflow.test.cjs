const test=require("node:test");
const assert=require("node:assert/strict");
const {generateKeyPairSync,sign}=require("node:crypto");
const {InstitutionalGovernanceReviewWorkflow}=require("../.test-dist/lib/server/governance/institutional-governance-review-workflow.js");
const {canonicalizeGovernancePayload}=require("../.test-dist/lib/server/governance/governance-signature-verifier.js");

const pair=generateKeyPairSync("ed25519");
const actor={tenantId:"tenant-a",actorIssuer:"https://issuer.example",actorSubject:"operator-1",actorRef:"actor-1",requestId:"request-1"};
const template={registerId:"register-a",profileVersion:"P30-v1",decision:"BLOCKED",
 gates:[],approvals:["SERVICE_OWNER","SECURITY","PRIVACY","CLINICAL_GOVERNANCE","INFRASTRUCTURE","INSTITUTIONAL_AUTHORITY"].map(role=>({role,status:"NOT_REQUESTED",approverRef:null,approvedAt:null,scope:"",approvalExpiresAt:null})),openRisks:[]};
function setup(deny=false,auditFails=false){
 const records=new Map(),events=[],audits=[];
 const roles=["SERVICE_OWNER","SECURITY","PRIVACY","CLINICAL_GOVERNANCE","INFRASTRUCTURE","INSTITUTIONAL_AUTHORITY"];
 const trustKeys=roles.map(role=>({keyId:"key-"+role,subjectRef:"actor-1",publicKeyPem:pair.publicKey.export({type:"spki",format:"pem"}),
  roles:[role],allowedPurposes:["APPROVAL_LIFECYCLE_EVENT"],validFrom:"2026-01-01T00:00:00.000Z",validUntil:"2027-12-31T00:00:00.000Z",revokedAt:null}));
 const workflow=new InstitutionalGovernanceReviewWorkflow({
  authorizer:{async authorize(){return deny?null:actor;}},
  registers:{async append(input){const record={tenantId:input.tenantId,registerId:input.registerId,version:input.version,
   snapshot:input.snapshot,profileVersion:input.snapshot.profileVersion,decision:input.snapshot.decision,createdAt:"2026-12-29T11:00:00.000Z"};
   records.set(input.registerId+":"+input.version,record);return{status:"APPENDED",record};},
   async get(input){return records.get(input.registerId+":"+input.version)||null;}},
  approvalEvents:{async list(input){return events.filter(e=>e.tenantId===input.tenantId&&e.payload.registerId===input.registerId&&
   e.payload.registerVersion===input.registerVersion&&e.payload.role===input.role).sort((a,b)=>a.payload.sequence-b.payload.sequence);},
   async append(e){events.push(e);return"APPENDED";}},
  audit:{async append(e){if(auditFails)throw new Error("audit unavailable");audits.push(e);return{payload:e.payload,previousHash:"0".repeat(64),eventHash:"a".repeat(64)};},
   async list(){return[];}},
  async trustKeys(){return trustKeys;},validateSnapshot(value){return !!value&&typeof value==="object"&&Array.isArray(value.approvals)&&Array.isArray(value.gates)&&Array.isArray(value.openRisks);},
 });
 return{workflow,records,events,audits,trustKeys};
}
function signedEvent(type,role,sequence,actorRole,extra={}){
 const payload={eventId:"event-"+role+"-"+sequence,registerId:"register-a",registerVersion:1,role,sequence,
  eventType:type,actorRef:"actor-1",occurredAt:"2026-12-29T11:00:00.000Z",
  approvalExpiresAt:type==="APPROVED"?"2027-01-29T11:00:00.000Z":null,
  scope:type==="APPROVED"?"staging governance review":null,reason:null,supersededByRegisterVersion:null,...extra};
 const canonical=canonicalizeGovernancePayload(payload);
 const message=Buffer.from("HELIXIS-GOVERNANCE-SIGNATURE-V1\nAPPROVAL_LIFECYCLE_EVENT\n"+canonical);
 return{payload,signature:{keyId:"key-"+actorRole,purpose:"APPROVAL_LIFECYCLE_EVENT",signedAt:"2026-12-29T11:00:00.000Z",
  payload,signature:sign(null,message,pair.privateKey).toString("base64url")}};
}
test("publish requires authorization, schema validation, and an unapproved immutable snapshot",async()=>{
 const f=setup();
 const result=await f.workflow.publishRegisterVersion({registerId:"register-a",version:1,previousVersion:null,
  idempotencyKey:"publish-0001",snapshot:template});
 assert.equal(result.status,"APPENDED");assert.equal(f.audits.length,1);
 const denied=setup(true);
 await assert.rejects(()=>denied.workflow.publishRegisterVersion({registerId:"register-a",version:1,
  previousVersion:null,idempotencyKey:"publish-0001",snapshot:template}),e=>e.code==="FORBIDDEN");
 const forged=setup();
 await assert.rejects(()=>forged.workflow.publishRegisterVersion({registerId:"register-a",version:1,
  previousVersion:null,idempotencyKey:"publish-0001",snapshot:{...template,approvals:template.approvals.map(a=>({...a,status:"APPROVED"}))}}),
  e=>e.code==="REGISTER_INVALID");
});
test("approval events require authenticated actor binding and signed role authority",async()=>{
 const f=setup();
 await f.workflow.publishRegisterVersion({registerId:"register-a",version:1,previousVersion:null,idempotencyKey:"pub",snapshot:template});
 const req=signedEvent("REQUESTED","SECURITY",1,"SERVICE_OWNER");
 const requested=await f.workflow.recordApproval({payload:req.payload,signature:req.signature,idempotencyKey:"req"});
 assert.equal(requested.state.status,"PENDING");
 const approval=signedEvent("APPROVED","SECURITY",2,"SECURITY");
 const approved=await f.workflow.recordApproval({payload:approval.payload,signature:approval.signature,idempotencyKey:"approve"});
 assert.equal(approved.state.status,"APPROVED");assert.equal(f.audits.length,3);
});
test("evaluation derives approval states from signed event streams and audits the computed decision",async()=>{
 const f=setup();
 await f.workflow.publishRegisterVersion({registerId:"register-a",version:1,previousVersion:null,idempotencyKey:"pub",snapshot:template});
 const req=signedEvent("REQUESTED","SECURITY",1,"SERVICE_OWNER");
 await f.workflow.recordApproval({payload:req.payload,signature:req.signature,idempotencyKey:"req"});
 const approval=signedEvent("APPROVED","SECURITY",2,"SECURITY");
 await f.workflow.recordApproval({payload:approval.payload,signature:approval.signature,idempotencyKey:"approve"});
 const result=await f.workflow.evaluateRegister({registerId:"register-a",version:1,idempotencyKey:"evaluate",now:new Date("2026-12-29T12:00:00.000Z")});
 assert.equal(result.approvalStates.SECURITY.status,"APPROVED");
 assert.equal(result.computedDecision,"BLOCKED");
 assert.equal(f.audits.length,4);
});
test("audit failure prevents workflow success response",async()=>{
 const f=setup(false,true);
 await assert.rejects(()=>f.workflow.publishRegisterVersion({registerId:"register-a",version:1,previousVersion:null,
  idempotencyKey:"pub",snapshot:template}),e=>e.code==="AUDIT_UNAVAILABLE");
});
