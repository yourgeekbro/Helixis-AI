const test = require("node:test");
const assert = require("node:assert/strict");
const { decidePublisherCertification } = require("../.test-dist/lib/domain/integration/connector-certification.js");
const {
  authorizeInstitutionalConnection, institutionalAuthorizationMatches, ConnectionAuthorizationError,
} = require("../.test-dist/lib/domain/integration/connection-authorization.js");
const now = "2026-12-29T12:00:00.000Z";
const manifest = {
  schemaVersion: "1.0", publisherRef: "publisher-a", integrationRef: "ehr-connector",
  connectorVersion: "1.2.0", artifactDigest: "sha256:" + "a".repeat(64),
  sourceCommit: "b".repeat(40), displayName: "FHIR Connector", description: "Institution-authorized read connector.",
  declaredAt: "2026-12-01T00:00:00.000Z",
  capabilities: [{ capabilityId: "fhir.patient.read", protocol: "FHIR_R4", interaction: "PULL",
    dataDirection: "SOURCE_TO_HELIXIS", resourceTypes: ["Patient", "MedicationRequest"],
    scopes: ["patient/Patient.read", "patient/MedicationRequest.read"], authMethods: ["SMART_ON_FHIR", "OAUTH2"],
    dataClasses: ["CLINICAL_DATA", "IDENTITY_DATA"], supportsIncrementalSync: true, supportsDeletionEvents: false }],
};
const certification = decidePublisherCertification(manifest, {
  submissionId: "sub-1", publisherRef: "publisher-a", integrationRef: "ehr-connector",
  connectorVersion: "1.2.0", artifactDigest: manifest.artifactDigest,
  manifestDigest: "sha256:" + "c".repeat(64), requestedCapabilityIds: ["fhir.patient.read"],
  submittedAt: "2026-12-10T00:00:00.000Z",
}, {
  certificationId: "cert-1", status: "CERTIFIED", certifiedCapabilityIds: ["fhir.patient.read"],
  evidenceRef: "cert-evidence", expiresAt: "2027-12-01T00:00:00.000Z", reason: "Passed review.",
}, { reviewerRef: "platform-reviewer", capabilities: ["PUBLISHER_CERTIFICATION_REVIEW"] }, now);
const request = (overrides = {}) => ({
  authorizationId: "auth-1", tenantId: "hospital-1", organizationRef: "org-1", facilityRefs: ["site-a", "site-b"],
  publisherRef: "publisher-a", integrationRef: "ehr-connector", connectorVersion: "1.2.0",
  artifactDigest: manifest.artifactDigest,
  capabilityGrants: [{ capabilityId: "fhir.patient.read", scopes: ["patient/Patient.read"],
    resourceTypes: ["Patient"], authMethods: ["SMART_ON_FHIR"] }],
  credentialReference: { provider: "SECRET_MANAGER", reference: "secretmanager://projects/hospital/secrets/ehr-connector", versionRef: "versions/7" },
  effectiveAt: "2026-12-01T00:00:00.000Z", expiresAt: "2027-06-01T00:00:00.000Z",
  evidenceRef: "hospital-approval-1", reason: "Approved read-only patient context access.", ...overrides,
});
const actor = (overrides = {}) => ({
  actorRef: "hospital-admin-1", tenantId: "hospital-1", organizationRefs: ["org-1"],
  facilityRefs: ["site-a", "site-b"], capabilities: ["INSTITUTION_CONNECTION_AUTHORIZE"], ...overrides,
});
const denied = (fn, code) => assert.throws(fn, (e) => e instanceof ConnectionAuthorizationError && e.code === code);
test("authorizes a capability subset within hospital-owned tenant and facility scope", () => {
  const result = authorizeInstitutionalConnection(manifest, certification, request(), actor(), now);
  assert.equal(result.status, "AUTHORIZED"); assert.deepEqual(result.facilityRefs, ["site-a", "site-b"]);
  assert.deepEqual(result.capabilityGrants[0].scopes, ["patient/Patient.read"]);
  assert.equal(result.authorizedBy, "hospital-admin-1");
});
test("denies missing or unauthorized institutional actor", () =>
  denied(() => authorizeInstitutionalConnection(manifest, certification, request(), actor({ capabilities: [] }), now), "CAPABILITY_DENIED"));
test("denies cross-tenant, organization and facility scope", () => {
  denied(() => authorizeInstitutionalConnection(manifest, certification, request(), actor({ tenantId: "other" }), now), "TENANT_SCOPE_DENIED");
  denied(() => authorizeInstitutionalConnection(manifest, certification, request(), actor({ organizationRefs: ["other"] }), now), "ORGANIZATION_SCOPE_DENIED");
  denied(() => authorizeInstitutionalConnection(manifest, certification, request(), actor({ facilityRefs: ["site-a"] }), now), "FACILITY_SCOPE_DENIED");
});
test("denies absent, expired, revoked or mismatched publisher certification", () => {
  denied(() => authorizeInstitutionalConnection(manifest, { ...certification, status: "REVOKED" }, request(), actor(), now), "PUBLISHER_CERTIFICATION_REQUIRED");
  denied(() => authorizeInstitutionalConnection(manifest, { ...certification, expiresAt: now }, request(), actor(), now), "PUBLISHER_CERTIFICATION_REQUIRED");
  denied(() => authorizeInstitutionalConnection(manifest, certification, request({ connectorVersion: "2.0.0" }), actor(), now), "PUBLISHER_CERTIFICATION_REQUIRED");
});
test("cannot authorize a capability or scope not declared and certified", () => {
  denied(() => authorizeInstitutionalConnection(manifest, certification,
    request({ capabilityGrants: [{ capabilityId: "admin.all", scopes: ["*"], resourceTypes: ["*"], authMethods: ["OAUTH2"] }] }), actor(), now),
    "PUBLISHER_CERTIFICATION_REQUIRED");
  denied(() => authorizeInstitutionalConnection(manifest, certification,
    request({ capabilityGrants: [{ capabilityId: "fhir.patient.read", scopes: ["patient/*.read"], resourceTypes: ["Patient"], authMethods: ["SMART_ON_FHIR"] }] }), actor(), now),
    "SCOPE_ESCALATION_DENIED");
});
test("credential references are opaque non-secret locators, not secret values", () => {
  denied(() => authorizeInstitutionalConnection(manifest, certification,
    request({ credentialReference: { provider: "SECRET_MANAGER", reference: "password=hunter2", versionRef: "1" } }), actor(), now),
    "CREDENTIAL_REFERENCE_INVALID");
  denied(() => authorizeInstitutionalConnection(manifest, certification,
    request({ credentialReference: { provider: "SECRET_MANAGER", reference: "https://user:pass@vault.local/path", versionRef: "1" } }), actor(), now),
    "CREDENTIAL_REFERENCE_INVALID");
});
test("rejects future, expired and inverted authorization periods", () => {
  denied(() => authorizeInstitutionalConnection(manifest, certification,
    request({ effectiveAt: "2027-01-01T00:00:00.000Z" }), actor(), now), "AUTHORIZATION_TIME_INVALID");
  denied(() => authorizeInstitutionalConnection(manifest, certification,
    request({ expiresAt: now }), actor(), now), "AUTHORIZATION_TIME_INVALID");
});
test("authorization match requires exact institution and connector scope and current validity", () => {
  const a = authorizeInstitutionalConnection(manifest, certification, request(), actor(), now);
  const expected = { tenantId: "hospital-1", organizationRef: "org-1", facilityRefs: ["site-a", "site-b"],
    publisherRef: "publisher-a", integrationRef: "ehr-connector", connectorVersion: "1.2.0",
    artifactDigest: manifest.artifactDigest, requiredCapabilityIds: ["fhir.patient.read"] };
  assert.equal(institutionalAuthorizationMatches(a, expected, now), true);
  assert.equal(institutionalAuthorizationMatches(a, { ...expected, facilityRefs: ["site-a"] }, now), false);
  assert.equal(institutionalAuthorizationMatches(a, expected, "2027-07-01T00:00:00.000Z"), false);
  assert.equal(institutionalAuthorizationMatches({ ...a, status: "REVOKED" }, expected, now), false);
});
test("credential references never contain a credential field", () => {
  const a = authorizeInstitutionalConnection(manifest, certification, request(), actor(), now);
  assert.deepEqual(Object.keys(a.credentialReference).sort(), ["provider", "reference", "versionRef"]);
});
