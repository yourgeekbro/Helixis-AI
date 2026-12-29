/**
 * Hospital-owned connector connection authorization and non-secret credential references.
 * This is independent of publisher certification and never contains credential material.
 */
import {
  ConnectorAuthMethod,
  ConnectorCapabilityManifest,
  PublisherCertificationRecord,
  publisherCertificationMatches,
} from "./connector-certification";

export type CredentialReferenceProvider = "SECRET_MANAGER" | "KMS" | "HSM" | "INSTITUTION_MANAGED";
export interface NonSecretCredentialReference {
  provider: CredentialReferenceProvider;
  reference: string;
  versionRef: string;
}
export interface InstitutionalConnectionAuthorizationRequest {
  authorizationId: string;
  tenantId: string;
  organizationRef: string;
  facilityRefs: string[];
  publisherRef: string;
  integrationRef: string;
  connectorVersion: string;
  artifactDigest: string;
  capabilityGrants: Array<{
    capabilityId: string;
    scopes: string[];
    resourceTypes: string[];
    authMethods: ConnectorAuthMethod[];
  }>;
  credentialReference: NonSecretCredentialReference;
  effectiveAt: string;
  expiresAt: string;
  evidenceRef: string;
  reason: string;
}
export type InstitutionalAuthorizationStatus = "AUTHORIZED" | "SUSPENDED" | "REVOKED" | "EXPIRED";
export interface InstitutionalConnectionAuthorization extends InstitutionalConnectionAuthorizationRequest {
  status: InstitutionalAuthorizationStatus;
  authorizedBy: string;
  decidedAt: string;
}
export interface VerifiedInstitutionalAuthorizer {
  actorRef: string;
  tenantId: string;
  organizationRefs: string[];
  facilityRefs: string[];
  capabilities: string[];
}
export type ConnectionAuthorizationDenial =
  | "REQUEST_INVALID" | "AUTHORITATIVE_ACTOR_REQUIRED" | "TENANT_SCOPE_DENIED"
  | "ORGANIZATION_SCOPE_DENIED" | "FACILITY_SCOPE_DENIED" | "CAPABILITY_DENIED"
  | "PUBLISHER_CERTIFICATION_REQUIRED" | "CONNECTOR_IDENTITY_MISMATCH"
  | "CAPABILITY_GRANT_INVALID" | "SCOPE_ESCALATION_DENIED" | "CREDENTIAL_REFERENCE_INVALID"
  | "AUTHORIZATION_TIME_INVALID";
export class ConnectionAuthorizationError extends Error {
  constructor(public readonly code: ConnectionAuthorizationDenial) {
    super("INSTITUTIONAL_CONNECTION_AUTHORIZATION_DENIED:" + code);
    this.name = "ConnectionAuthorizationError";
  }
}
const nonBlank = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const unique = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length > 0 && v.every(nonBlank) && new Set(v).size === v.length;
const deny = (code: ConnectionAuthorizationDenial): never => { throw new ConnectionAuthorizationError(code); };
const validTime = (v: string): boolean => nonBlank(v) && Number.isFinite(Date.parse(v));

function validCredentialReference(ref: NonSecretCredentialReference): boolean {
  if (!ref || !["SECRET_MANAGER", "KMS", "HSM", "INSTITUTION_MANAGED"].includes(ref.provider) ||
      !nonBlank(ref.reference) || !nonBlank(ref.versionRef)) return false;
  // References identify externally managed material; they must not carry URI userinfo,
  // query parameters, fragments, or a literal secret payload.
  if (ref.reference.length > 512 || /[?\s#]/.test(ref.reference) || /:\/\/[^/]*@/.test(ref.reference)) return false;
  if (/^(?:password|token|secret|api[_-]?key)=/i.test(ref.reference)) return false;
  return ref.versionRef.length <= 128;
}

export function authorizeInstitutionalConnection(
  manifest: ConnectorCapabilityManifest,
  certification: PublisherCertificationRecord,
  request: InstitutionalConnectionAuthorizationRequest,
  actor: VerifiedInstitutionalAuthorizer,
  now: string,
): InstitutionalConnectionAuthorization {
  if (!request || !nonBlank(request.authorizationId) || !nonBlank(request.tenantId) ||
      !nonBlank(request.organizationRef) || !unique(request.facilityRefs) ||
      !unique(request.capabilityGrants.map((g) => g.capabilityId)) ||
      !nonBlank(request.publisherRef) || !nonBlank(request.integrationRef) ||
      !nonBlank(request.connectorVersion) || !/^sha256:[a-f0-9]{64}$/.test(request.artifactDigest) ||
      !nonBlank(request.evidenceRef) || !nonBlank(request.reason) || request.reason.length > 500) deny("REQUEST_INVALID");
  if (!actor || !nonBlank(actor.actorRef) || !nonBlank(actor.tenantId) ||
      !Array.isArray(actor.organizationRefs) || !Array.isArray(actor.facilityRefs) ||
      !Array.isArray(actor.capabilities)) deny("AUTHORITATIVE_ACTOR_REQUIRED");
  if (actor.tenantId !== request.tenantId) deny("TENANT_SCOPE_DENIED");
  if (!actor.organizationRefs.includes(request.organizationRef)) deny("ORGANIZATION_SCOPE_DENIED");
  if (!request.facilityRefs.every((f) => actor.facilityRefs.includes(f))) deny("FACILITY_SCOPE_DENIED");
  if (!actor.capabilities.includes("INSTITUTION_CONNECTION_AUTHORIZE")) deny("CAPABILITY_DENIED");
  if (!publisherCertificationMatches(certification, manifest,
      request.capabilityGrants.map((g) => g.capabilityId), now)) deny("PUBLISHER_CERTIFICATION_REQUIRED");
  if (request.publisherRef !== manifest.publisherRef || request.integrationRef !== manifest.integrationRef ||
      request.connectorVersion !== manifest.connectorVersion || request.artifactDigest !== manifest.artifactDigest) {
    deny("CONNECTOR_IDENTITY_MISMATCH");
  }
  const declared = new Map(manifest.capabilities.map((c) => [c.capabilityId, c]));
  for (const grant of request.capabilityGrants) {
    const capability = declared.get(grant.capabilityId);
    if (capability === undefined) {
      throw new ConnectionAuthorizationError("CAPABILITY_GRANT_INVALID");
    }
    if (!unique(grant.scopes) || !unique(grant.resourceTypes) || !unique(grant.authMethods)) {
      deny("CAPABILITY_GRANT_INVALID");
    }
    if (!grant.scopes.every((s) => capability.scopes.includes(s)) ||
        !grant.resourceTypes.every((r) => capability.resourceTypes.includes(r)) ||
        !grant.authMethods.every((a) => capability.authMethods.includes(a))) deny("SCOPE_ESCALATION_DENIED");
  }
  if (!validCredentialReference(request.credentialReference)) deny("CREDENTIAL_REFERENCE_INVALID");
  if (!validTime(now) || !validTime(request.effectiveAt) || !validTime(request.expiresAt) ||
      Date.parse(request.effectiveAt) > Date.parse(now) || Date.parse(request.expiresAt) <= Date.parse(now) ||
      Date.parse(request.expiresAt) <= Date.parse(request.effectiveAt)) deny("AUTHORIZATION_TIME_INVALID");
  return Object.freeze({
    ...request,
    facilityRefs: [...request.facilityRefs],
    capabilityGrants: request.capabilityGrants.map((g) => Object.freeze({
      ...g, scopes: [...g.scopes], resourceTypes: [...g.resourceTypes], authMethods: [...g.authMethods],
    })),
    credentialReference: Object.freeze({ ...request.credentialReference }),
    status: "AUTHORIZED",
    authorizedBy: actor.actorRef,
    decidedAt: now,
  });
}

export function institutionalAuthorizationMatches(
  authorization: InstitutionalConnectionAuthorization,
  expected: {
    tenantId: string; organizationRef: string; facilityRefs: string[];
    publisherRef: string; integrationRef: string; connectorVersion: string; artifactDigest: string;
    requiredCapabilityIds: string[];
  },
  now: string,
): boolean {
  return authorization.status === "AUTHORIZED" &&
    authorization.tenantId === expected.tenantId &&
    authorization.organizationRef === expected.organizationRef &&
    authorization.facilityRefs.length === expected.facilityRefs.length &&
    expected.facilityRefs.every((f) => authorization.facilityRefs.includes(f)) &&
    authorization.publisherRef === expected.publisherRef &&
    authorization.integrationRef === expected.integrationRef &&
    authorization.connectorVersion === expected.connectorVersion &&
    authorization.artifactDigest === expected.artifactDigest &&
    expected.requiredCapabilityIds.every((id) => authorization.capabilityGrants.some((g) => g.capabilityId === id)) &&
    validTime(now) && validTime(authorization.effectiveAt) && validTime(authorization.expiresAt) &&
    Date.parse(authorization.effectiveAt) <= Date.parse(now) &&
    Date.parse(authorization.expiresAt) > Date.parse(now);
}
