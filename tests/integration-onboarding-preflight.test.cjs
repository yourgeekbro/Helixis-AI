const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateIntegrationOnboardingPreflight } = require("../.test-dist/lib/domain/integration/onboarding-preflight.js");

const digest = (letter) => "sha256:" + letter.repeat(64);
const now = "2026-12-30T08:02:00.000Z";
const manifest = {
  schemaVersion:"1.0", publisherRef:"publisher-1", integrationRef:"ehr-connector",
  connectorVersion:"1.2.0", artifactDigest:digest("a"), sourceCommit:"b".repeat(40),
  displayName:"Synthetic integration", description:"Synthetic test manifest",
  declaredAt:"2026-12-30T07:50:00.000Z",
  capabilities:[
    {capabilityId:"patient-read",protocol:"FHIR_R4",interaction:"PULL",dataDirection:"SOURCE_TO_HELIXIS",
      resourceTypes:["Patient"],scopes:["patient.read"],authMethods:["SMART_ON_FHIR"],
      dataClasses:["IDENTITY_DATA"],supportsIncrementalSync:true,supportsDeletionEvents:false},
    {capabilityId:"observation-write",protocol:"FHIR_R4",interaction:"PUSH",dataDirection:"HELIXIS_TO_SOURCE",
      resourceTypes:["Observation"],scopes:["observation.write"],authMethods:["OAUTH2"],
      dataClasses:["CLINICAL_DATA"],supportsIncrementalSync:false,supportsDeletionEvents:false},
  ],
};
const manifestDigest = digest("c");
const registration = {
  registrationId:"registration-1",tenantId:"tenant-1",organizationRef:"org-1",
  facilityRefs:["facility-1"],publisherRef:"publisher-1",integrationRef:"ehr-connector",
  connectorVersion:"1.2.0",environment:"SANDBOX",state:"REGISTERED",stateVersion:1,
  createdAt:"2026-12-30T07:50:00.000Z",updatedAt:"2026-12-30T07:50:00.000Z",
};
const certification = {
  certificationId:"cert-1",submissionId:"submission-1",publisherRef:"publisher-1",
  integrationRef:"ehr-connector",connectorVersion:"1.2.0",artifactDigest:digest("a"),
  manifestDigest,certifiedCapabilityIds:["patient-read","observation-write"],status:"CERTIFIED",
  evidenceRef:"cert-evidence-1",decidedAt:"2026-12-30T07:55:00.000Z",
  expiresAt:"2027-01-30T00:00:00.000Z",reviewerRef:"platform-reviewer",
  reason:"Synthetic certification decision",
};
const authorization = {
  authorizationId:"authorization-1",tenantId:"tenant-1",organizationRef:"org-1",
  facilityRefs:["facility-1"],publisherRef:"publisher-1",integrationRef:"ehr-connector",
  connectorVersion:"1.2.0",artifactDigest:digest("a"),
  capabilityGrants:[{capabilityId:"patient-read",scopes:["patient.read"],
    resourceTypes:["Patient"],authMethods:["SMART_ON_FHIR"]}],
  credentialReference:{provider:"INSTITUTION_MANAGED",reference:"vault/ref-1",versionRef:"v1"},
  effectiveAt:"2026-12-30T07:50:00.000Z",expiresAt:"2027-01-30T00:00:00.000Z",
  evidenceRef:"institution-approval-1",reason:"Synthetic institutional approval",
  status:"AUTHORIZED",authorizedBy:"institution-admin",decidedAt:"2026-12-30T07:55:00.000Z",stateVersion:1,
};
const evidence = () => ({
  executionId:"execution-1",isolationProfile:"EPHEMERAL_NO_PROD_NETWORK",dataClassification:"SYNTHETIC_ONLY",
  artifactDigest:digest("a"),startedAt:"2026-12-30T08:00:00.000Z",completedAt:"2026-12-30T08:01:00.000Z",
  limits:{durationMs:60000,memoryLimitMb:128,networkEgress:"DENY_ALL",outboundHosts:[],
    inboundListeners:false,secretMaterialExposed:false},
  observedOperations:[{capabilityId:"patient-read",protocol:"FHIR_R4",interaction:"PULL",
    dataDirection:"SOURCE_TO_HELIXIS",resourceTypes:["Patient"],scopes:["patient.read"],authMethod:"SMART_ON_FHIR"}],
  receipt:{schemaVersion:"1.0",receiptId:"receipt-1",importId:"import-1",tenantId:"tenant-1",
    integrationRegistrationId:"registration-1",connectionAuthorizationId:"authorization-1",
    publisherRef:"publisher-1",integrationRef:"ehr-connector",connectorVersion:"1.2.0",
    artifactDigest:digest("a"),sourceSystemRef:"synthetic-system",sourceInstanceRef:"synthetic-instance",
    sourceRecordRef:"opaque-record",sourceRecordVersion:"v1",payloadDigest:digest("d"),
    payloadMediaType:"application/fhir+json",receivedAt:"2026-12-30T08:01:00.000Z",
    coverage:{retrievalMode:"FULL",completeness:"COMPLETE",limitationCodes:[]},
    idempotencyKey:"receipt-idempotency-1",receiptFingerprint:digest("e")},
  importEvents:[{eventId:"event-1",sequence:1,eventType:"RECEIPT_RECORDED",previousEventId:null,
    tenantId:"tenant-1",importId:"import-1",receiptId:"receipt-1",eventFingerprint:digest("f"),
    idempotencyKey:"event-idempotency-1"}],
  replay:{identicalRetryReturnedOriginal:true,conflictingRetryRejected:true},
});
const sandboxPolicy = {maxDurationMs:120000,maxMemoryLimitMb:512,allowedOutboundHosts:[]};
const input = (overrides={}) => ({
  registration,manifest,manifestDigest,certification,authorization,
  sandboxEvidence:evidence(),evaluatedAt:now,sandboxPolicy,...overrides,
});
const run = (overrides={}) => evaluateIntegrationOnboardingPreflight(input(overrides));

test("passes exact onboarding preflight for the institution-authorized capability subset",()=>{
  const result=run();
  assert.equal(result.valid,true);
  assert.equal(result.status,"PREFLIGHT_PASSED");
  assert.deepEqual(result.issues,[]);
  assert.deepEqual(result.binding.capabilityIds,["patient-read"]);
  assert.equal(result.binding.registrationId,"registration-1");
  assert.equal(result.binding.artifactDigest,digest("a"));
  assert.equal(result.productionActivationAllowed,false);
  assert.deepEqual(result.sandboxConformance.checkedCapabilityIds,["patient-read"]);
});

test("does not require ungranted manifest capabilities to be certified by the institution or exercised",()=>{
  const result=run();
  assert.equal(result.valid,true);
  assert.deepEqual(result.binding.capabilityIds,["patient-read"]);
  assert.equal(result.sandboxConformance.observedCapabilityIds.includes("observation-write"),false);
});

test("rejects a capability operation outside the institutional authorization subset",()=>{
  const e=evidence();
  e.observedOperations.push({capabilityId:"observation-write",protocol:"FHIR_R4",interaction:"PUSH",
    dataDirection:"HELIXIS_TO_SOURCE",resourceTypes:["Observation"],scopes:["observation.write"],authMethod:"OAUTH2"});
  const result=run({sandboxEvidence:e});
  assert.equal(result.valid,false);
  assert.ok(result.sandboxConformance.issues.includes("OBSERVED_CAPABILITY_OUT_OF_SCOPE"));
  assert.equal(result.binding,null);
});

test("rejects an authorization whose facility scope differs from the P73 registration",()=>{
  const result=run({authorization:{...authorization,facilityRefs:["facility-2"]}});
  assert.equal(result.valid,false);
  assert.ok(result.issues.includes("REGISTRATION_SCOPE_MISMATCH"));
  assert.ok(result.issues.includes("AUTHORIZATION_INVALID"));
});

test("requires the synthetic receipt to bind the exact registration and authorization IDs",()=>{
  const e=evidence(); e.receipt.integrationRegistrationId="other-registration";
  const result=run({sandboxEvidence:e});
  assert.equal(result.valid,false);
  assert.ok(result.sandboxConformance.issues.includes("RECEIPT_SCOPE_MISMATCH"));
});

test("rejects a certification for another manifest digest",()=>{
  const result=run({certification:{...certification,manifestDigest:digest("9")}});
  assert.equal(result.valid,false);
  assert.ok(result.issues.includes("CERTIFICATION_INVALID"));
});

test("rejects capability grants that exceed the immutable manifest declaration",()=>{
  const result=run({authorization:{...authorization,capabilityGrants:[{
    capabilityId:"patient-read",scopes:["patient.write"],resourceTypes:["Patient"],authMethods:["SMART_ON_FHIR"],
  }]}});
  assert.equal(result.valid,false);
  assert.ok(result.issues.includes("CAPABILITY_GRANT_ESCALATION"));
});

test("rejects suspended or revoked integration registrations",()=>{
  const result=run({registration:{...registration,state:"SUSPENDED"}});
  assert.equal(result.valid,false);
  assert.ok(result.issues.includes("REGISTRATION_NOT_ELIGIBLE"));
});

test("rejects non-synthetic execution reports and malformed evidence without throwing",()=>{
  const e=evidence(); e.dataClassification="CLINICAL_DATA";
  const result=run({sandboxEvidence:e});
  assert.equal(result.valid,false);
  assert.ok(result.issues.includes("SANDBOX_CONFORMANCE_FAILED"));
  assert.ok(result.sandboxConformance.issues.includes("NON_SYNTHETIC_DATA"));
  const malformed=run({sandboxEvidence:{...e,observedOperations:[null]}});
  assert.equal(malformed.valid,false);
  assert.equal(malformed.status,"BLOCKED");
});

test("fails closed for expired authorization and invalid policy",()=>{
  const expired=run({authorization:{...authorization,expiresAt:"2026-12-30T08:01:00.000Z"}});
  assert.equal(expired.valid,false);
  assert.ok(expired.issues.includes("AUTHORIZATION_INVALID"));
  const badPolicy=run({sandboxPolicy:{maxDurationMs:0,maxMemoryLimitMb:512,allowedOutboundHosts:[]}});
  assert.equal(badPolicy.valid,false);
  assert.ok(badPolicy.issues.includes("SANDBOX_POLICY_INVALID"));
});

test("preflight success never authorizes production activation",()=>{
  const result=run({registration:{...registration,environment:"PRODUCTION"}});
  assert.equal(result.valid,true);
  assert.equal(result.productionActivationAllowed,false);
});
