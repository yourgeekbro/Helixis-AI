/**
 * Connector capability manifests and publisher certification contracts.
 * Certification is publisher/version/capability-specific; it never authorizes a hospital connection.
 */
export type ConnectorProtocol = "FHIR_R4" | "FHIR_R5" | "HL7_V2" | "REST" | "WEBHOOK";
export type ConnectorInteraction = "PULL" | "PUSH" | "POLL";
export type ConnectorDataDirection = "SOURCE_TO_HELIXIS" | "HELIXIS_TO_SOURCE" | "BIDIRECTIONAL";
export type ConnectorAuthMethod = "OAUTH2" | "SMART_ON_FHIR" | "MTLS" | "SIGNED_WEBHOOK" | "INSTITUTION_MANAGED";
export type ConnectorDataClass = "OPERATIONAL_METADATA" | "CLINICAL_DATA" | "IDENTITY_DATA";
export interface ConnectorCapability {
  capabilityId: string; protocol: ConnectorProtocol; interaction: ConnectorInteraction;
  dataDirection: ConnectorDataDirection; resourceTypes: string[]; scopes: string[];
  authMethods: ConnectorAuthMethod[]; dataClasses: ConnectorDataClass[];
  supportsIncrementalSync: boolean; supportsDeletionEvents: boolean;
}
export interface ConnectorCapabilityManifest {
  schemaVersion: "1.0"; publisherRef: string; integrationRef: string; connectorVersion: string;
  artifactDigest: string; sourceCommit: string; displayName: string; description: string;
  capabilities: ConnectorCapability[]; declaredAt: string;
}
export type ConnectorManifestIssue =
  | "MANIFEST_INVALID" | "IDENTITY_REQUIRED" | "VERSION_INVALID" | "ARTIFACT_DIGEST_INVALID"
  | "SOURCE_COMMIT_INVALID" | "DESCRIPTION_INVALID" | "CAPABILITIES_REQUIRED"
  | "CAPABILITY_ID_INVALID_OR_DUPLICATE" | "PROTOCOL_INVALID" | "INTERACTION_INVALID"
  | "DATA_DIRECTION_INVALID" | "RESOURCE_TYPES_INVALID" | "SCOPES_INVALID"
  | "AUTH_METHODS_INVALID" | "DATA_CLASSES_INVALID" | "BOOLEAN_FLAGS_INVALID"
  | "WILDCARD_SCOPE_FORBIDDEN" | "TIMESTAMP_INVALID";
export interface ConnectorManifestValidation { valid: boolean; issues: ConnectorManifestIssue[]; }
const nonBlank = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const uniqueStrings = (values: unknown): values is string[] =>
  Array.isArray(values) && values.length > 0 && values.every(nonBlank) && new Set(values).size === values.length;
const oneOf = (value: unknown, allowed: readonly string[]): boolean =>
  typeof value === "string" && allowed.includes(value);
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const digest = /^sha256:[a-f0-9]{64}$/;
const commit = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
export function validateConnectorCapabilityManifest(input: unknown): ConnectorManifestValidation {
  const issues: ConnectorManifestIssue[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) return { valid: false, issues: ["MANIFEST_INVALID"] };
  const m = input as Partial<ConnectorCapabilityManifest>;
  if (m.schemaVersion !== "1.0") issues.push("MANIFEST_INVALID");
  if (!nonBlank(m.publisherRef) || !nonBlank(m.integrationRef) || !nonBlank(m.displayName)) issues.push("IDENTITY_REQUIRED");
  if (!nonBlank(m.connectorVersion) || !semver.test(m.connectorVersion)) issues.push("VERSION_INVALID");
  if (!nonBlank(m.artifactDigest) || !digest.test(m.artifactDigest)) issues.push("ARTIFACT_DIGEST_INVALID");
  if (!nonBlank(m.sourceCommit) || !commit.test(m.sourceCommit)) issues.push("SOURCE_COMMIT_INVALID");
  if (!nonBlank(m.description) || m.description.length > 2000) issues.push("DESCRIPTION_INVALID");
  if (!nonBlank(m.declaredAt) || !Number.isFinite(Date.parse(m.declaredAt))) issues.push("TIMESTAMP_INVALID");
  if (!Array.isArray(m.capabilities) || m.capabilities.length === 0) issues.push("CAPABILITIES_REQUIRED");
  else {
    const ids = new Set<string>();
    for (const c of m.capabilities) {
      if (!c || typeof c !== "object") { issues.push("MANIFEST_INVALID"); continue; }
      if (!nonBlank(c.capabilityId) || ids.has(c.capabilityId)) issues.push("CAPABILITY_ID_INVALID_OR_DUPLICATE");
      else ids.add(c.capabilityId);
      if (!oneOf(c.protocol, ["FHIR_R4", "FHIR_R5", "HL7_V2", "REST", "WEBHOOK"])) issues.push("PROTOCOL_INVALID");
      if (!oneOf(c.interaction, ["PULL", "PUSH", "POLL"])) issues.push("INTERACTION_INVALID");
      if (!oneOf(c.dataDirection, ["SOURCE_TO_HELIXIS", "HELIXIS_TO_SOURCE", "BIDIRECTIONAL"])) issues.push("DATA_DIRECTION_INVALID");
      if (!uniqueStrings(c.resourceTypes)) issues.push("RESOURCE_TYPES_INVALID");
      if (!uniqueStrings(c.scopes)) issues.push("SCOPES_INVALID");
      else if (c.scopes.some((scope) => scope === "*" || scope.includes("/*") || scope.includes(".*"))) issues.push("WILDCARD_SCOPE_FORBIDDEN");
      if (!uniqueStrings(c.authMethods) || c.authMethods.some((v) => !oneOf(v, ["OAUTH2", "SMART_ON_FHIR", "MTLS", "SIGNED_WEBHOOK", "INSTITUTION_MANAGED"]))) issues.push("AUTH_METHODS_INVALID");
      if (!uniqueStrings(c.dataClasses) || c.dataClasses.some((v) => !oneOf(v, ["OPERATIONAL_METADATA", "CLINICAL_DATA", "IDENTITY_DATA"]))) issues.push("DATA_CLASSES_INVALID");
      if (typeof c.supportsIncrementalSync !== "boolean" || typeof c.supportsDeletionEvents !== "boolean") issues.push("BOOLEAN_FLAGS_INVALID");
    }
  }
  return { valid: issues.length === 0, issues: [...new Set(issues)] };
}
export interface ConnectorCertificationSubmission {
  submissionId: string; publisherRef: string; integrationRef: string; connectorVersion: string;
  artifactDigest: string; manifestDigest: string; requestedCapabilityIds: string[]; submittedAt: string;
}
export type PublisherCertificationStatus = "CERTIFIED" | "REJECTED" | "REVOKED" | "EXPIRED";
export interface PublisherCertificationRecord {
  certificationId: string; submissionId: string; publisherRef: string; integrationRef: string;
  connectorVersion: string; artifactDigest: string; manifestDigest: string;
  certifiedCapabilityIds: string[]; status: PublisherCertificationStatus; evidenceRef: string;
  decidedAt: string; expiresAt: string; reviewerRef: string; reason: string;
}
export interface VerifiedCertificationReviewer { reviewerRef: string; capabilities: string[]; }
export interface PublisherCertificationDecision {
  certificationId: string; status: "CERTIFIED" | "REJECTED"; certifiedCapabilityIds: string[];
  evidenceRef: string; expiresAt: string; reason: string;
}
export type PublisherCertificationDenial =
  | "MANIFEST_INVALID" | "SUBMISSION_INVALID" | "REVIEWER_UNAUTHORIZED"
  | "SUBMISSION_MANIFEST_MISMATCH" | "CAPABILITY_NOT_DECLARED"
  | "DECISION_INVALID" | "CERTIFICATION_TIME_INVALID";
export class PublisherCertificationError extends Error {
  constructor(public readonly code: PublisherCertificationDenial) {
    super("PUBLISHER_CERTIFICATION_DENIED:" + code); this.name = "PublisherCertificationError";
  }
}
function certificationDeny(code: PublisherCertificationDenial): never { throw new PublisherCertificationError(code); }
/** Reviewer identity and manifest digest verification are trusted server-side prerequisites. */
export function decidePublisherCertification(
  manifestInput: unknown, submission: ConnectorCertificationSubmission,
  decision: PublisherCertificationDecision, reviewer: VerifiedCertificationReviewer, now: string,
): PublisherCertificationRecord {
  if (!validateConnectorCapabilityManifest(manifestInput).valid) certificationDeny("MANIFEST_INVALID");
  const manifest = manifestInput as ConnectorCapabilityManifest;
  if (!nonBlank(submission.submissionId) || !nonBlank(submission.publisherRef) ||
      !nonBlank(submission.integrationRef) || !nonBlank(submission.connectorVersion) ||
      !digest.test(submission.artifactDigest) || !digest.test(submission.manifestDigest) ||
      !uniqueStrings(submission.requestedCapabilityIds) || !Number.isFinite(Date.parse(submission.submittedAt))) certificationDeny("SUBMISSION_INVALID");
  if (!nonBlank(reviewer.reviewerRef) || !Array.isArray(reviewer.capabilities) ||
      !reviewer.capabilities.includes("PUBLISHER_CERTIFICATION_REVIEW")) certificationDeny("REVIEWER_UNAUTHORIZED");
  if (submission.publisherRef !== manifest.publisherRef || submission.integrationRef !== manifest.integrationRef ||
      submission.connectorVersion !== manifest.connectorVersion || submission.artifactDigest !== manifest.artifactDigest) certificationDeny("SUBMISSION_MANIFEST_MISMATCH");
  const declared = new Set(manifest.capabilities.map((c) => c.capabilityId));
  if (!submission.requestedCapabilityIds.every((id) => declared.has(id))) certificationDeny("CAPABILITY_NOT_DECLARED");
  if (!nonBlank(decision.certificationId) || !nonBlank(decision.evidenceRef) || !nonBlank(decision.reason) ||
      !Array.isArray(decision.certifiedCapabilityIds) ||
      new Set(decision.certifiedCapabilityIds).size !== decision.certifiedCapabilityIds.length ||
      !["CERTIFIED", "REJECTED"].includes(decision.status)) certificationDeny("DECISION_INVALID");
  if (decision.status === "CERTIFIED" &&
      (decision.certifiedCapabilityIds.length === 0 || !decision.certifiedCapabilityIds.every((id) => submission.requestedCapabilityIds.includes(id)))) certificationDeny("DECISION_INVALID");
  if (decision.status === "REJECTED" && decision.certifiedCapabilityIds.length !== 0) certificationDeny("DECISION_INVALID");
  if (!nonBlank(now) || !Number.isFinite(Date.parse(now)) || !nonBlank(decision.expiresAt) ||
      !Number.isFinite(Date.parse(decision.expiresAt)) || Date.parse(decision.expiresAt) <= Date.parse(now) ||
      Date.parse(submission.submittedAt) > Date.parse(now)) certificationDeny("CERTIFICATION_TIME_INVALID");
  return Object.freeze({
    certificationId: decision.certificationId, submissionId: submission.submissionId,
    publisherRef: manifest.publisherRef, integrationRef: manifest.integrationRef,
    connectorVersion: manifest.connectorVersion, artifactDigest: manifest.artifactDigest,
    manifestDigest: submission.manifestDigest, certifiedCapabilityIds: [...decision.certifiedCapabilityIds],
    status: decision.status, evidenceRef: decision.evidenceRef, decidedAt: now,
    expiresAt: decision.expiresAt, reviewerRef: reviewer.reviewerRef, reason: decision.reason.trim(),
  });
}
/** Exact match required when a P39 production gate consumes this certification record. */
export function publisherCertificationMatches(
  certification: PublisherCertificationRecord, manifest: ConnectorCapabilityManifest,
  requiredCapabilityIds: string[], now: string,
): boolean {
  return certification.status === "CERTIFIED" &&
    certification.publisherRef === manifest.publisherRef && certification.integrationRef === manifest.integrationRef &&
    certification.connectorVersion === manifest.connectorVersion && certification.artifactDigest === manifest.artifactDigest &&
    requiredCapabilityIds.every((id) => certification.certifiedCapabilityIds.includes(id)) &&
    Number.isFinite(Date.parse(now)) && Number.isFinite(Date.parse(certification.expiresAt)) &&
    Date.parse(certification.expiresAt) > Date.parse(now);
}
