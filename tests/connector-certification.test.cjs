const test = require("node:test");
const assert = require("node:assert/strict");
const {
  validateConnectorCapabilityManifest, decidePublisherCertification,
  publisherCertificationMatches, PublisherCertificationError,
} = require("../.test-dist/lib/domain/integration/connector-certification.js");
const now = "2026-12-29T12:00:00.000Z";
const manifest = (overrides = {}) => ({
  schemaVersion: "1.0", publisherRef: "publisher-a", integrationRef: "ehr-connector",
  connectorVersion: "1.2.0", artifactDigest: "sha256:" + "a".repeat(64),
  sourceCommit: "b".repeat(40), displayName: "Hospital FHIR Connector",
  description: "Read selected clinical resources from an institution-authorized FHIR endpoint.",
  capabilities: [{ capabilityId: "fhir.patient.read", protocol: "FHIR_R4", interaction: "PULL",
    dataDirection: "SOURCE_TO_HELIXIS", resourceTypes: ["Patient", "MedicationRequest"],
    scopes: ["patient/Patient.read", "patient/MedicationRequest.read"],
    authMethods: ["SMART_ON_FHIR", "OAUTH2"], dataClasses: ["CLINICAL_DATA", "IDENTITY_DATA"],
    supportsIncrementalSync: true, supportsDeletionEvents: false }],
  declaredAt: "2026-12-01T00:00:00.000Z", ...overrides,
});
const submission = (overrides = {}) => ({
  submissionId: "submission-1", publisherRef: "publisher-a", integrationRef: "ehr-connector",
  connectorVersion: "1.2.0", artifactDigest: "sha256:" + "a".repeat(64),
  manifestDigest: "sha256:" + "c".repeat(64), requestedCapabilityIds: ["fhir.patient.read"],
  submittedAt: "2026-12-10T00:00:00.000Z", ...overrides,
});
const decision = (overrides = {}) => ({
  certificationId: "cert-1", status: "CERTIFIED", certifiedCapabilityIds: ["fhir.patient.read"],
  evidenceRef: "cert-evidence-1", expiresAt: "2027-12-01T00:00:00.000Z",
  reason: "Validated against the certification test profile.", ...overrides,
});
const reviewer = { reviewerRef: "reviewer-1", capabilities: ["PUBLISHER_CERTIFICATION_REVIEW"] };
const denied = (fn, code) => assert.throws(fn, (error) =>
  error instanceof PublisherCertificationError && error.code === code);
test("validates a least-privilege connector capability manifest", () =>
  assert.deepEqual(validateConnectorCapabilityManifest(manifest()), { valid: true, issues: [] }));
test("rejects malformed semantic versions, artifact digests and source commits", () => {
  const r = validateConnectorCapabilityManifest(manifest({ connectorVersion: "latest", artifactDigest: "sha256:xyz", sourceCommit: "main" }));
  assert.ok(r.issues.includes("VERSION_INVALID")); assert.ok(r.issues.includes("ARTIFACT_DIGEST_INVALID")); assert.ok(r.issues.includes("SOURCE_COMMIT_INVALID"));
});
test("rejects duplicate capability identifiers", () => {
  const c = manifest().capabilities[0];
  assert.ok(validateConnectorCapabilityManifest(manifest({ capabilities: [c, { ...c }] })).issues.includes("CAPABILITY_ID_INVALID_OR_DUPLICATE"));
});
test("rejects wildcard scopes and unsupported protocol, auth and data classes", () => {
  const c = { ...manifest().capabilities[0], scopes: ["*"], protocol: "UNKNOWN", authMethods: ["PASSWORD"], dataClasses: ["RAW_UNKNOWN"] };
  const r = validateConnectorCapabilityManifest(manifest({ capabilities: [c] }));
  for (const issue of ["WILDCARD_SCOPE_FORBIDDEN", "PROTOCOL_INVALID", "AUTH_METHODS_INVALID", "DATA_CLASSES_INVALID"]) assert.ok(r.issues.includes(issue));
});
test("requires capabilities and unique nonblank identifiers", () => {
  assert.ok(validateConnectorCapabilityManifest(manifest({ capabilities: [] })).issues.includes("CAPABILITIES_REQUIRED"));
  const r = validateConnectorCapabilityManifest(manifest({ capabilities: [{ ...manifest().capabilities[0], capabilityId: " " }, manifest().capabilities[0]] }));
  assert.ok(r.issues.includes("CAPABILITY_ID_INVALID_OR_DUPLICATE"));
});
test("issues certification for exact artifact, version and approved capability subset", () => {
  const r = decidePublisherCertification(manifest(), submission(), decision(), reviewer, now);
  assert.equal(r.status, "CERTIFIED"); assert.equal(r.connectorVersion, "1.2.0");
  assert.deepEqual(r.certifiedCapabilityIds, ["fhir.patient.read"]); assert.equal(r.reviewerRef, "reviewer-1");
});
test("denies reviewer without publisher certification capability", () =>
  denied(() => decidePublisherCertification(manifest(), submission(), decision(), { reviewerRef: "reviewer-1", capabilities: [] }, now), "REVIEWER_UNAUTHORIZED"));
test("denies submission whose version or artifact differs from manifest", () => {
  denied(() => decidePublisherCertification(manifest(), submission({ connectorVersion: "1.3.0" }), decision(), reviewer, now), "SUBMISSION_MANIFEST_MISMATCH");
  denied(() => decidePublisherCertification(manifest(), submission({ artifactDigest: "sha256:" + "d".repeat(64) }), decision(), reviewer, now), "SUBMISSION_MANIFEST_MISMATCH");
});
test("cannot certify capability absent from manifest", () =>
  denied(() => decidePublisherCertification(manifest(), submission({ requestedCapabilityIds: ["admin.all"] }), decision(), reviewer, now), "CAPABILITY_NOT_DECLARED"));
test("cannot certify capability not requested by publisher", () =>
  denied(() => decidePublisherCertification(manifest(), submission(), decision({ certifiedCapabilityIds: ["admin.all"] }), reviewer, now), "DECISION_INVALID"));
test("rejected submission is recorded without certified capabilities", () => {
  const result = decidePublisherCertification(manifest(), submission(),
    decision({ status: "REJECTED", certifiedCapabilityIds: [] }), reviewer, now);
  assert.equal(result.status, "REJECTED");
  assert.deepEqual(result.certifiedCapabilityIds, []);
});
test("rejects expired certification and future-dated submission", () => {
  denied(() => decidePublisherCertification(manifest(), submission(), decision({ expiresAt: now }), reviewer, now), "CERTIFICATION_TIME_INVALID");
  denied(() => decidePublisherCertification(manifest(), submission({ submittedAt: "2027-01-01T00:00:00.000Z" }), decision(), reviewer, now), "CERTIFICATION_TIME_INVALID");
});
test("matches exact artifact/version and capability subset; revocation invalidates match", () => {
  const r = decidePublisherCertification(manifest(), submission(), decision(), reviewer, now);
  assert.equal(publisherCertificationMatches(r, manifest(), ["fhir.patient.read"], now), true);
  assert.equal(publisherCertificationMatches(r, manifest({ connectorVersion: "1.2.1" }), ["fhir.patient.read"], now), false);
  assert.equal(publisherCertificationMatches(r, manifest(), ["fhir.patient.write"], now), false);
  assert.equal(publisherCertificationMatches({ ...r, status: "REVOKED" }, manifest(), ["fhir.patient.read"], now), false);
});
test("certification contains no hospital or facility authorization", () => {
  const r = decidePublisherCertification(manifest(), submission(), decision(), reviewer, now);
  assert.equal("tenantId" in r, false); assert.equal("organizationRef" in r, false); assert.equal("facilityRefs" in r, false);
});
