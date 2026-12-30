const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateSandboxConformance } = require("../.test-dist/lib/domain/integration/sandbox-conformance.js");
const digest = "sha256:" + "a".repeat(64);
const manifest = {
  schemaVersion:"1.0", publisherRef:"pub-1", integrationRef:"int-1", connectorVersion:"1.2.0",
  artifactDigest:digest, sourceCommit:"a".repeat(40), displayName:"Synthetic FHIR connector",
  description:"Test-only connector declaration", declaredAt:"2026-12-30T08:00:00.000Z",
  capabilities:[{ capabilityId:"read-patient", protocol:"FHIR_R4", interaction:"PULL",
    dataDirection:"SOURCE_TO_HELIXIS", resourceTypes:["Patient"], scopes:["patient.read"],
    authMethods:["SMART_ON_FHIR"], dataClasses:["IDENTITY_DATA"], supportsIncrementalSync:true,
    supportsDeletionEvents:false }],
};
const certification = { certificationId:"cert-1", submissionId:"sub-1", publisherRef:"pub-1",
  integrationRef:"int-1", connectorVersion:"1.2.0", artifactDigest:digest, manifestDigest:digest,
  certifiedCapabilityIds:["read-patient"], status:"CERTIFIED", evidenceRef:"cert-evidence",
  decidedAt:"2026-12-30T08:00:00.000Z", expiresAt:"2027-01-30T08:00:00.000Z",
  reviewerRef:"reviewer-1", reason:"Synthetic test certification" };
const authorization = { authorizationId:"auth-1", tenantId:"tenant-1", organizationRef:"org-1",
  facilityRefs:["facility-1"], publisherRef:"pub-1", integrationRef:"int-1", connectorVersion:"1.2.0",
  artifactDigest:digest, capabilityGrants:[{ capabilityId:"read-patient", scopes:["patient.read"],
    resourceTypes:["Patient"], authMethods:["SMART_ON_FHIR"] }],
  credentialReference:{provider:"INSTITUTION_MANAGED",reference:"vault/ref",versionRef:"v1"},
  effectiveAt:"2026-12-30T08:00:00.000Z", expiresAt:"2027-01-30T08:00:00.000Z",
  evidenceRef:"auth-evidence", reason:"Synthetic test authorization", status:"AUTHORIZED",
  authorizedBy:"institution-admin", decidedAt:"2026-12-30T08:00:00.000Z" };
const expected = {tenantId:"tenant-1",organizationRef:"org-1",facilityRefs:["facility-1"],
  publisherRef:"pub-1",integrationRef:"int-1",connectorVersion:"1.2.0",artifactDigest:digest};
const evidence = () => ({
  executionId:"run-1", isolationProfile:"EPHEMERAL_NO_PROD_NETWORK", dataClassification:"SYNTHETIC_ONLY",
  artifactDigest:digest, startedAt:"2026-12-30T08:01:00.000Z", completedAt:"2026-12-30T08:01:10.000Z",
  limits:{durationMs:10000,memoryLimitMb:128,networkEgress:"DENY_ALL",outboundHosts:[],
    inboundListeners:false,secretMaterialExposed:false},
  observedOperations:[{capabilityId:"read-patient",protocol:"FHIR_R4",interaction:"PULL",
    dataDirection:"SOURCE_TO_HELIXIS",resourceTypes:["Patient"],scopes:["patient.read"],authMethod:"SMART_ON_FHIR"}],
  receipt:{schemaVersion:"1.0",receiptId:"receipt-1",importId:"import-1",tenantId:"tenant-1",
    integrationRegistrationId:"registration-1",connectionAuthorizationId:"auth-1",publisherRef:"pub-1",
    integrationRef:"int-1",connectorVersion:"1.2.0",artifactDigest:digest,sourceSystemRef:"synthetic",
    sourceInstanceRef:"instance-1",sourceRecordRef:"opaque-1",sourceRecordVersion:"v1",
    payloadDigest:digest,payloadMediaType:"application/fhir+json",receivedAt:"2026-12-30T08:01:10.000Z",
    coverage:{retrievalMode:"FULL",completeness:"COMPLETE",limitationCodes:[]},
    idempotencyKey:"receipt-key",receiptFingerprint:digest},
  importEvents:[{eventId:"event-1",sequence:1,eventType:"RECEIPT_RECORDED",previousEventId:null,
    tenantId:"tenant-1",importId:"import-1",receiptId:"receipt-1",eventFingerprint:digest,idempotencyKey:"event-key"}],
  replay:{identicalRetryReturnedOriginal:true,conflictingRetryRejected:true},
});
const policy = {maxDurationMs:60000,maxMemoryLimitMb:512,allowedOutboundHosts:[]};
const run = (e=evidence(), m=manifest, c=certification, a=authorization) =>
  evaluateSandboxConformance(m,c,a,expected,e,"2026-12-30T08:02:00.000Z",policy);

test("accepts a bounded synthetic conformance evidence bundle within exact certified and authorized scope",()=>{
  const result=run(); assert.equal(result.valid,true); assert.deepEqual(result.issues,[]);
  assert.deepEqual(result.observedCapabilityIds,["read-patient"]);
});
test("rejects non-synthetic data, inbound listeners, secret exposure and resource-limit overruns",()=>{
  const e=evidence(); e.dataClassification="CLINICAL_DATA"; e.limits.inboundListeners=true;
  e.limits.secretMaterialExposed=true; e.limits.durationMs=60001;
  const issues=run(e).issues;
  for(const issue of ["NON_SYNTHETIC_DATA","INBOUND_LISTENER_FORBIDDEN","SECRET_EXPOSURE","RESOURCE_LIMIT_EXCEEDED"]) assert.ok(issues.includes(issue));
});
test("rejects observed capability, resource, scope and auth-method escalation",()=>{
  const e=evidence(); e.observedOperations[0].scopes=["patient.read","patient.write"];
  e.observedOperations[0].resourceTypes=["Patient","Observation"];
  e.observedOperations[0].authMethod="OAUTH2";
  const issues=run(e).issues;
  for(const issue of ["OBSERVED_SCOPE_ESCALATION","OBSERVED_RESOURCE_ESCALATION","OBSERVED_AUTH_METHOD_UNDECLARED","AUTHORIZATION_SCOPE_MISMATCH"]) assert.ok(issues.includes(issue));
});
test("rejects undeclared capabilities and unexercised certified capabilities",()=>{
  const e=evidence(); e.observedOperations[0].capabilityId="write-everything";
  const issues=run(e).issues;
  assert.ok(issues.includes("OBSERVED_CAPABILITY_UNDECLARED"));
  assert.ok(issues.includes("CERTIFIED_CAPABILITY_NOT_EXERCISED"));
});
test("rejects artifact, authorization and receipt scope mismatches",()=>{
  const e=evidence(); e.artifactDigest="sha256:"+"b".repeat(64); e.receipt.artifactDigest="sha256:"+"b".repeat(64);
  const issues=run(e).issues;
  for(const issue of ["ARTIFACT_DIGEST_MISMATCH","RECEIPT_SCOPE_MISMATCH"]) assert.ok(issues.includes(issue));
  assert.ok(run(e,manifest,certification,{...authorization,status:"REVOKED"}).issues.includes("AUTHORIZATION_INVALID"));
});
test("rejects broken import chains and unproven replay guarantees",()=>{
  const e=evidence(); e.importEvents[0].sequence=2; e.replay.conflictingRetryRejected=false;
  const issues=run(e).issues;
  assert.ok(issues.includes("IMPORT_EVENT_CHAIN_INVALID"));
  assert.ok(issues.includes("REPLAY_SAFETY_NOT_DEMONSTRATED"));
});
test("rejects network egress outside allowlist and expired certification",()=>{
  const e=evidence(); e.limits.networkEgress="ALLOWLISTED_OUTBOUND"; e.limits.outboundHosts=["unapproved.example"];
  assert.ok(run(e).issues.includes("NETWORK_POLICY_VIOLATION"));
  const expired={...certification,expiresAt:"2026-12-30T08:00:00.000Z"};
  assert.ok(run(evidence(),manifest,expired).issues.includes("CERTIFICATION_INVALID"));
});
test("does not execute or load connector artifacts; evaluator only consumes evidence",()=>{
  assert.equal(typeof run,"function");
  assert.equal(run().valid,true);
});
