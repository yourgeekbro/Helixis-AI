const test=require("node:test");
const assert=require("node:assert/strict");
const {generateKeyPairSync,sign}=require("node:crypto");
const {
  validateTrustedSandboxOperationalEvidence,
}=require("../.test-dist/lib/domain/integration/trusted-sandbox-operational-validation.js");
const {
  verifySandboxAttestation,sandboxEvidenceDigest,
}=require("../.test-dist/lib/domain/integration/sandbox-runner-attestation.js");

const digest=(v)=>"sha256:"+v.repeat(64);
const now="2026-12-30T08:02:00.000Z";
const pair=generateKeyPairSync("ed25519");
const key={issuer:"trusted-runner",keyId:"runner-key-v1",runnerIds:["runner-a"],
  publicKeyPem:pair.publicKey.export({type:"spki",format:"pem"}).toString(),
  audiences:["helixis-sandbox"],validFrom:"2026-01-01T00:00:00.000Z",
  validUntil:"2027-01-01T00:00:00.000Z",status:"ACTIVE"};
const manifest={schemaVersion:"1.0",publisherRef:"publisher-1",integrationRef:"connector-1",
  connectorVersion:"1.0.0",artifactDigest:digest("a"),sourceCommit:"b".repeat(40),
  displayName:"Synthetic read connector",description:"Synthetic fixture",
  declaredAt:"2026-12-30T07:00:00.000Z",
  capabilities:[{capabilityId:"patient-read",protocol:"FHIR_R4",interaction:"PULL",
    dataDirection:"SOURCE_TO_HELIXIS",resourceTypes:["Patient"],scopes:["patient.read"],
    authMethods:["SMART_ON_FHIR"],dataClasses:["IDENTITY_DATA"],
    supportsIncrementalSync:true,supportsDeletionEvents:false}]};
const certification={certificationId:"cert-1",submissionId:"submission-1",
  publisherRef:"publisher-1",integrationRef:"connector-1",connectorVersion:"1.0.0",
  artifactDigest:digest("a"),manifestDigest:digest("c"),certifiedCapabilityIds:["patient-read"],
  status:"CERTIFIED",evidenceRef:"cert-evidence",decidedAt:"2026-12-30T07:30:00.000Z",
  expiresAt:"2027-01-01T00:00:00.000Z",reviewerRef:"platform-reviewer",reason:"Synthetic approval"};
const authorization={authorizationId:"authorization-1",tenantId:"tenant-1",
  organizationRef:"org-1",facilityRefs:["facility-1"],publisherRef:"publisher-1",
  integrationRef:"connector-1",connectorVersion:"1.0.0",artifactDigest:digest("a"),
  capabilityGrants:[{capabilityId:"patient-read",scopes:["patient.read"],
    resourceTypes:["Patient"],authMethods:["SMART_ON_FHIR"]}],
  credentialReference:{provider:"INSTITUTION_MANAGED",reference:"vault/ref",versionRef:"v1"},
  effectiveAt:"2026-12-30T07:00:00.000Z",expiresAt:"2027-01-01T00:00:00.000Z",
  evidenceRef:"institution-approval",reason:"Synthetic approval",status:"AUTHORIZED",
  authorizedBy:"institution-admin",decidedAt:"2026-12-30T07:30:00.000Z",stateVersion:1};
const expected={registrationId:"registration-1",tenantId:"tenant-1",organizationRef:"org-1",
  facilityRefs:["facility-1"],publisherRef:"publisher-1",integrationRef:"connector-1",
  connectorVersion:"1.0.0",artifactDigest:digest("a")};
const evidence=()=>({
  executionId:"execution-1",isolationProfile:"EPHEMERAL_NO_PROD_NETWORK",dataClassification:"SYNTHETIC_ONLY",
  artifactDigest:digest("a"),startedAt:"2026-12-30T08:00:00.000Z",completedAt:"2026-12-30T08:01:00.000Z",
  limits:{durationMs:60000,memoryLimitMb:128,networkEgress:"DENY_ALL",outboundHosts:[],
    inboundListeners:false,secretMaterialExposed:false},
  observedOperations:[{capabilityId:"patient-read",protocol:"FHIR_R4",interaction:"PULL",
    dataDirection:"SOURCE_TO_HELIXIS",resourceTypes:["Patient"],scopes:["patient.read"],
    authMethod:"SMART_ON_FHIR"}],
  receipt:{schemaVersion:"1.0",receiptId:"receipt-1",importId:"import-1",tenantId:"tenant-1",
    integrationRegistrationId:"registration-1",connectionAuthorizationId:"authorization-1",
    publisherRef:"publisher-1",integrationRef:"connector-1",connectorVersion:"1.0.0",
    artifactDigest:digest("a"),sourceSystemRef:"synthetic",sourceInstanceRef:"instance-1",
    sourceRecordRef:"opaque-record",sourceRecordVersion:"v1",payloadDigest:digest("d"),
    payloadMediaType:"application/fhir+json",receivedAt:"2026-12-30T08:01:00.000Z",
    coverage:{retrievalMode:"FULL",completeness:"COMPLETE",limitationCodes:[]},
    idempotencyKey:"receipt-idem",receiptFingerprint:digest("e")},
  importEvents:[{eventId:"event-1",sequence:1,eventType:"RECEIPT_RECORDED",previousEventId:null,
    tenantId:"tenant-1",importId:"import-1",receiptId:"receipt-1",
    eventFingerprint:digest("f"),idempotencyKey:"event-idem"}],
  replay:{identicalRetryReturnedOriginal:true,conflictingRetryRejected:true},
});
let nonceCounter=0;
function signEvidence(e,overrides={}){
 const payload={schemaVersion:"1.0",issuer:key.issuer,runnerId:"runner-a",keyId:key.keyId,
  audience:"helixis-sandbox",executionId:e.executionId,artifactDigest:e.artifactDigest,
  evidenceDigest:sandboxEvidenceDigest(e),isolationProfile:e.isolationProfile,
  dataClassification:e.dataClassification,nonce:"abcdefghijklmnopqrstuv"+String(++nonceCounter).padStart(2,"0"),
  issuedAt:"2026-12-30T08:01:00.000Z",expiresAt:"2026-12-30T08:04:00.000Z",...overrides};
 const canonical=JSON.stringify(Object.fromEntries(Object.keys(payload).sort().map(k=>[k,payload[k]])));
 return {payload,signature:sign(null,Buffer.from(canonical),pair.privateKey).toString("base64url")};
}
const used=new Set();
const trustService={verificationMode:"TRANSACTIONAL_TRUST_AND_NONCE",
  verifyAttestation:(input,exp)=>verifySandboxAttestation(input,[key],exp,{
    consume:async n=>{const id=n.issuer+":"+n.keyId+":"+n.nonce;
      if(used.has(id))return "REPLAY";used.add(id);return "CONSUMED";}
  })};
const input=(e=evidence(),signed=signEvidence(e),overrides={})=>({
  manifest,certification,authorization,expected,evidence:e,signedAttestation:signed,
  audience:"helixis-sandbox",now,maxAttestationTtlMs:300000,maxClockSkewMs:30000,
  conformancePolicy:{maxDurationMs:120000,maxMemoryLimitMb:512,allowedOutboundHosts:[]},
  ...overrides,
});

test("requires trusted Ed25519 runner attestation and produces exact operational binding",async()=>{
 const result=await validateTrustedSandboxOperationalEvidence(input(),trustService);
 assert.equal(result.valid,true);
 assert.equal(result.status,"TRUSTED_CONFORMANCE_PASSED");
 assert.equal(result.binding.registrationId,"registration-1");
 assert.equal(result.binding.authorizationId,"authorization-1");
 assert.equal(result.binding.runnerId,"runner-a");
 assert.equal(result.binding.evidenceDigest,sandboxEvidenceDigest(evidence()));
 assert.equal(result.binding.durableNonceConsumed,true);
 assert.deepEqual(result.conformance.issues,[]);
});

test("rejects invalid runner signatures before evaluating sandbox report",async()=>{
 const att=signEvidence(evidence());att.signature="A".repeat(86);
 const result=await validateTrustedSandboxOperationalEvidence(input(evidence(),att),trustService);
 assert.equal(result.valid,false);
 assert.equal(result.status,"BLOCKED");
 assert.equal(result.issues.includes("ATTESTATION_REJECTED"),true);
 assert.equal(result.conformance,null);
 assert.equal(result.binding,null);
});

test("valid signature does not bypass failed synthetic sandbox conformance",async()=>{
 const e=evidence();e.limits.inboundListeners=true;
 const result=await validateTrustedSandboxOperationalEvidence(input(e),trustService);
 assert.equal(result.valid,false);
 assert.equal(result.issues.includes("SANDBOX_CONFORMANCE_FAILED"),true);
 assert.equal(result.conformance.issues.includes("INBOUND_LISTENER_FORBIDDEN"),true);
 assert.equal(result.binding,null);
});

test("rejects operations outside institution-authorized capability set",async()=>{
 const e=evidence();e.observedOperations.push({capabilityId:"other-capability",protocol:"FHIR_R4",
   interaction:"PULL",dataDirection:"SOURCE_TO_HELIXIS",resourceTypes:["Patient"],
   scopes:["patient.read"],authMethod:"SMART_ON_FHIR"});
 // Re-sign the changed evidence so the denial comes from conformance, not the digest check.
 const result=await validateTrustedSandboxOperationalEvidence(input(e,signEvidence(e)),trustService);
 assert.equal(result.valid,false);
 assert.ok(result.conformance.issues.includes("OBSERVED_CAPABILITY_OUT_OF_SCOPE"));
});

test("requires registration and exact scope metadata",async()=>{
 const result=await validateTrustedSandboxOperationalEvidence(
  input(evidence(),signEvidence(evidence()),{expected:{...expected,registrationId:""}}),trustService);
 assert.equal(result.valid,false);
 assert.ok(result.issues.includes("OPERATIONAL_SCOPE_INVALID"));
 assert.equal(result.binding,null);
});

test("fails closed if caller supplies a non-transactional trust service",async()=>{
 const result=await validateTrustedSandboxOperationalEvidence(input(),{
   verifyAttestation:async()=>({valid:true,issuer:"x",runnerId:"x",keyId:"x",executionId:"x",evidenceDigest:digest("a")})
 });
 assert.equal(result.valid,false);
 assert.ok(result.issues.includes("OPERATIONAL_SCOPE_INVALID"));
});
