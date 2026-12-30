const test = require("node:test");
const assert = require("node:assert/strict");
const {
  evaluateIntegrationReleaseReadiness,
  REQUIRED_RELEASE_CONTROLS,
} = require("../.test-dist/lib/domain/integration/release-readiness.js");
const {
  sourceReceiptFingerprint,
  importEventFingerprint,
} = require("../.test-dist/lib/domain/integration/postgres-source-receipt-import-event-repository.js");

const digest = (letter) => "sha256:" + letter.repeat(64);
const now = "2026-12-30T10:00:00.000Z";
const later = "2027-01-02T00:00:00.000Z";
const manifestDigest = digest("c");
const artifactDigest = digest("a");

const registration = {
  registrationId:"registration-1",tenantId:"tenant-1",organizationRef:"org-1",
  facilityRefs:["facility-1"],publisherRef:"publisher-1",integrationRef:"ehr-connector",
  connectorVersion:"1.2.0",environment:"PRODUCTION",state:"REGISTERED",stateVersion:1,
  createdAt:"2026-12-30T08:00:00.000Z",updatedAt:"2026-12-30T08:00:00.000Z",
};
const manifest = {
  schemaVersion:"1.0",publisherRef:"publisher-1",integrationRef:"ehr-connector",
  connectorVersion:"1.2.0",artifactDigest,sourceCommit:"b".repeat(40),
  displayName:"Synthetic release-readiness connector",description:"Synthetic fixture only",
  declaredAt:"2026-12-30T07:50:00.000Z",
  capabilities:[{
    capabilityId:"patient-read",protocol:"FHIR_R4",interaction:"PULL",
    dataDirection:"SOURCE_TO_HELIXIS",resourceTypes:["Patient"],scopes:["patient.read"],
    authMethods:["SMART_ON_FHIR"],dataClasses:["IDENTITY_DATA"],
    supportsIncrementalSync:true,supportsDeletionEvents:false,
  }],
};
const certification = {
  certificationId:"cert-1",submissionId:"submission-1",publisherRef:"publisher-1",
  integrationRef:"ehr-connector",connectorVersion:"1.2.0",artifactDigest,
  manifestDigest,certifiedCapabilityIds:["patient-read"],status:"CERTIFIED",
  evidenceRef:"cert-evidence-1",decidedAt:"2026-12-30T08:00:00.000Z",
  expiresAt:later,reviewerRef:"platform-reviewer",reason:"Synthetic certification",
};
const authorization = {
  authorizationId:"authorization-1",tenantId:"tenant-1",organizationRef:"org-1",
  facilityRefs:["facility-1"],publisherRef:"publisher-1",integrationRef:"ehr-connector",
  connectorVersion:"1.2.0",artifactDigest,
  capabilityGrants:[{capabilityId:"patient-read",scopes:["patient.read"],
    resourceTypes:["Patient"],authMethods:["SMART_ON_FHIR"]}],
  credentialReference:{provider:"INSTITUTION_MANAGED",reference:"vault/private/secret-ref",versionRef:"v1"},
  effectiveAt:"2026-12-30T08:00:00.000Z",expiresAt:later,
  evidenceRef:"connection-authorization-evidence",reason:"Synthetic institution grant",
  status:"AUTHORIZED",authorizedBy:"institution-admin",decidedAt:"2026-12-30T08:00:00.000Z",stateVersion:1,
};

const preflightBinding = {
  registrationId:"registration-1",tenantId:"tenant-1",organizationRef:"org-1",
  facilityRefs:["facility-1"],publisherRef:"publisher-1",integrationRef:"ehr-connector",
  connectorVersion:"1.2.0",artifactDigest,manifestDigest,certificationId:"cert-1",
  authorizationId:"authorization-1",capabilityIds:["patient-read"],
  executionId:"execution-1",receiptId:"receipt-1",
};
const preflight = {
  valid:true,status:"PREFLIGHT_PASSED",issues:[],binding:preflightBinding,
  sandboxConformance:{valid:true,issues:[]},evaluatedAt:"2026-12-30T09:00:00.000Z",
  productionActivationAllowed:false,
};
const operationalBinding = {
  registrationId:"registration-1",tenantId:"tenant-1",organizationRef:"org-1",
  facilityRefs:["facility-1"],authorizationId:"authorization-1",
  publisherRef:"publisher-1",integrationRef:"ehr-connector",connectorVersion:"1.2.0",
  artifactDigest,executionId:"execution-1",receiptId:"receipt-1",
  issuer:"trusted-runner",runnerId:"runner-a",keyId:"runner-key-v1",
  audience:"helixis-sandbox",evidenceDigest:digest("b"),
  attestationIssuedAt:"2026-12-30T09:30:00.000Z",
  attestationExpiresAt:"2026-12-30T10:05:00.000Z",
  verifiedAt:"2026-12-30T09:35:00.000Z",durableNonceConsumed:true,
  verificationMode:"TRANSACTIONAL_TRUST_AND_NONCE",
};
const operationalValidation = {
  valid:true,status:"TRUSTED_CONFORMANCE_PASSED",issues:[],
  attestation:{valid:true,evidenceDigest:digest("b")},
  conformance:{valid:true,issues:[]},binding:operationalBinding,
  evaluatedAt:"2026-12-30T09:35:00.000Z",
};

function sourceReceipt() {
  const value = {
    schemaVersion:"1.0",receiptId:"receipt-1",importId:"import-1",tenantId:"tenant-1",
    integrationRegistrationId:"registration-1",connectionAuthorizationId:"authorization-1",
    publisherRef:"publisher-1",integrationRef:"ehr-connector",connectorVersion:"1.2.0",
    artifactDigest,sourceSystemRef:"synthetic-source",sourceInstanceRef:"synthetic-instance",
    sourceRecordRef:"synthetic-opaque-record",sourceRecordVersion:"v1",
    payloadDigest:digest("d"),payloadMediaType:"application/fhir+json",
    receivedAt:"2026-12-30T09:40:00.000Z",
    coverage:{retrievalMode:"FULL",completeness:"COMPLETE",limitationCodes:[]},
    idempotencyKey:"receipt-idempotency",receiptFingerprint:"",
  };
  value.receiptFingerprint = sourceReceiptFingerprint(value);
  return value;
}
function importEvents(receipt) {
  const rows = [
    {eventId:"event-1",sequence:1,eventType:"RECEIPT_RECORDED",previousEventId:null,
      occurredAt:"2026-12-30T09:40:01.000Z",idempotencyKey:"event-once-1"},
    {eventId:"event-2",sequence:2,eventType:"TRANSPORT_VALIDATION_PASSED",previousEventId:"event-1",
      occurredAt:"2026-12-30T09:41:00.000Z",idempotencyKey:"event-once-2",
      validationReportRef:"synthetic-validation-report"},
    {eventId:"event-3",sequence:3,eventType:"IMPORT_COMMITTED",previousEventId:"event-2",
      occurredAt:"2026-12-30T09:42:00.000Z",idempotencyKey:"event-once-3"},
  ];
  return rows.map((event) => {
    const full = {
      schemaVersion:"1.0",tenantId:receipt.tenantId,importId:receipt.importId,
      receiptId:receipt.receiptId,...event,eventFingerprint:"",
    };
    full.eventFingerprint = importEventFingerprint(full);
    return full;
  });
}
const institutionalApproval = {
  schemaVersion:"1.0",approvalId:"release-approval-1",decision:"APPROVED",
  authority:"INSTITUTIONAL_RELEASE_AUTHORITY",tenantId:"tenant-1",
  organizationRef:"org-1",facilityRefs:["facility-1"],registrationId:"registration-1",
  publisherRef:"publisher-1",integrationRef:"ehr-connector",connectorVersion:"1.2.0",
  artifactDigest,manifestDigest,authorizationId:"authorization-1",
  capabilityIds:["patient-read"],approvedBy:"hospital-release-authority",
  approvedAt:"2026-12-30T09:45:00.000Z",expiresAt:later,
  evidenceRef:"institutional-release-approval",evidenceDigest:digest("e"),
};
const authorityFor = (controlId) =>
  controlId === "PLATFORM_TRUSTED_RUNNER_DEPLOYMENT_AND_ISOLATION" ? "PLATFORM" : "INSTITUTION";
function operationalControls() {
  return REQUIRED_RELEASE_CONTROLS.map((controlId,index) => ({
    controlId,status:"VERIFIED",authority:authorityFor(controlId),
    evidenceRef:"control-evidence-" + index,evidenceDigest:digest(String(index).padStart(1,"0")),
    verifiedBy:authorityFor(controlId).toLowerCase() + "-operator-" + index,
    verifiedAt:"2026-12-30T09:30:00.000Z",expiresAt:later,
  }));
}
function input(overrides={}) {
  const receipt = sourceReceipt();
  return {
    registration,manifest,manifestDigest,certification,authorization,preflight,
    operationalValidation,sourceReceipt:receipt,importEvents:importEvents(receipt),
    institutionalApproval,operationalControls:operationalControls(),evaluatedAt:now,
    ...overrides,
  };
}
const run = (overrides={}) => evaluateIntegrationReleaseReadiness(input(overrides));

test("produces a deterministic ready-for-review evidence package without authorizing activation", () => {
  const result = run();
  assert.equal(result.ready,true);
  assert.equal(result.decision,"READY_FOR_CONTROLLED_REVIEW");
  assert.deepEqual(result.issues,[]);
  assert.ok(result.gates.every((gate) => gate.status === "PASSED"));
  assert.equal(result.productionActivationAllowed,false);
  assert.equal(result.operatorEvidencePackage.productionActivationAllowed,false);
  assert.match(result.operatorEvidencePackage.packageDigest,/^sha256:[a-f0-9]{64}$/);
  assert.equal(result.operatorEvidencePackage.packageDigest,run().operatorEvidencePackage.packageDigest);
  assert.equal(result.operatorEvidencePackage.evidence.persistedSourceImport.events.length,3);
  const serialized = JSON.stringify(result.operatorEvidencePackage);
  assert.equal(serialized.includes("vault/private/secret-ref"),false);
  assert.equal(serialized.includes("synthetic-opaque-record"),false);
});

test("blocks when P75 preflight is absent, blocked, or scope-mismatched", () => {
  assert.ok(run({preflight:null}).issues.includes("PREFLIGHT_NOT_PASSED"));
  assert.ok(run({preflight:{...preflight,valid:false,status:"BLOCKED"}}).issues.includes("PREFLIGHT_NOT_PASSED"));
  const changed = {...preflight,binding:{...preflightBinding,facilityRefs:["facility-elsewhere"]}};
  assert.ok(run({preflight:changed}).issues.includes("PREFLIGHT_SCOPE_MISMATCH"));
});

test("rechecks current publisher certification and institutional authorization", () => {
  assert.ok(run({certification:{...certification,expiresAt:"2026-12-30T09:59:59.000Z"}})
    .issues.includes("MANIFEST_OR_CERTIFICATION_INVALID"));
  assert.ok(run({authorization:{...authorization,status:"SUSPENDED"}})
    .issues.includes("INSTITUTIONAL_AUTHORIZATION_NOT_CURRENT"));
  assert.ok(run({authorization:{...authorization,expiresAt:"2026-12-30T09:59:59.000Z"}})
    .issues.includes("INSTITUTIONAL_AUTHORIZATION_NOT_CURRENT"));
});

test("rejects stale or mismatched trusted runner evidence and nonce claims", () => {
  assert.ok(run({operationalValidation:{...operationalValidation,valid:false,status:"BLOCKED"}})
    .issues.includes("TRUSTED_OPERATIONAL_VALIDATION_FAILED"));
  const binding={...operationalBinding,durableNonceConsumed:false};
  assert.ok(run({operationalValidation:{...operationalValidation,binding}})
    .issues.includes("OPERATIONAL_BINDING_MISMATCH"));
  const wrongReceipt={...operationalValidation,binding:{...operationalBinding,receiptId:"another-receipt"}};
  assert.ok(run({operationalValidation:wrongReceipt}).issues.includes("OPERATIONAL_BINDING_MISMATCH"));
});

test("requires a fingerprint-valid persisted receipt and committed, ordered import chain", () => {
  const badReceipt={...sourceReceipt(),sourceRecordVersion:"tampered"};
  assert.ok(run({sourceReceipt:badReceipt}).issues.includes("SOURCE_RECEIPT_FINGERPRINT_MISMATCH"));
  const receipt=sourceReceipt();
  const wrongEvents=importEvents(receipt).map((event)=>({...event}));
  wrongEvents[1].previousEventId="wrong-predecessor";
  wrongEvents[1].eventFingerprint=importEventFingerprint(wrongEvents[1]);
  const result=run({sourceReceipt:receipt,importEvents:wrongEvents});
  assert.ok(result.issues.includes("IMPORT_EVENT_CHAIN_INVALID"));
  assert.ok(result.issues.includes("IMPORT_NOT_COMMITTED"));
  const uncommitted=importEvents(receipt).slice(0,2);
  assert.ok(run({sourceReceipt:receipt,importEvents:uncommitted}).issues.includes("IMPORT_NOT_COMMITTED"));
});

test("requires institution-owned approval bound to the exact registration and capability scope", () => {
  assert.ok(run({institutionalApproval:null}).issues.includes("INSTITUTIONAL_APPROVAL_MISSING"));
  assert.ok(run({institutionalApproval:{...institutionalApproval,facilityRefs:["facility-2"]}})
    .issues.includes("INSTITUTIONAL_APPROVAL_INVALID"));
  assert.ok(run({institutionalApproval:{...institutionalApproval,expiresAt:"2026-12-30T09:59:59.000Z"}})
    .issues.includes("INSTITUTIONAL_APPROVAL_INVALID"));
});

test("requires every current operational control from its designated authority exactly once", () => {
  const missing=operationalControls().slice(1);
  assert.ok(run({operationalControls:missing}).issues.includes("CONTROL_MISSING"));
  const expired=operationalControls();
  expired[0]={...expired[0],expiresAt:"2026-12-30T09:59:59.000Z"};
  assert.ok(run({operationalControls:expired}).issues.includes("CONTROL_EVIDENCE_INVALID"));
  const duplicate=[...operationalControls(),operationalControls()[0]];
  assert.ok(run({operationalControls:duplicate}).issues.includes("CONTROL_DUPLICATE"));
  const wrongOwner=operationalControls();
  wrongOwner[0]={...wrongOwner[0],authority:"PLATFORM"};
  assert.ok(run({operationalControls:wrongOwner}).issues.includes("CONTROL_AUTHORITY_MISMATCH"));
});

test("blocks non-production or already-transitioned registrations", () => {
  assert.ok(run({registration:{...registration,environment:"SANDBOX"}})
    .issues.includes("REGISTRATION_NOT_PRODUCTION"));
  assert.ok(run({registration:{...registration,state:"ACTIVE"}})
    .issues.includes("REGISTRATION_NOT_RELEASE_ELIGIBLE"));
});
