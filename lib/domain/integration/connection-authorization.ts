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
  stateVersion: number;
}

export type InstitutionalAuthorizationLifecycleAction = "SUSPEND" | "RESUME" | "REVOKE";

export interface InstitutionalAuthorizationLifecycleCommand {
  action: InstitutionalAuthorizationLifecycleAction;
  expectedStateVersion: number;
  idempotencyKey: string;
  reason: string;
}

export interface InstitutionalAuthorizationLifecycleEvent {
  authorizationId: string;
  tenantId: string;
  actorRef: string;
  action: "AUTHORIZE" | InstitutionalAuthorizationLifecycleAction;
  fromStatus: "AUTHORIZED" | "SUSPENDED" | null;
  toStatus: "AUTHORIZED" | "SUSPENDED" | "REVOKED";
  stateVersion: number;
  idempotencyKey: string;
  reason: string;
  occurredAt: string;
}

export interface InstitutionalAuthorizationLifecycleResult {
  authorization: InstitutionalConnectionAuthorization;
  event: InstitutionalAuthorizationLifecycleEvent;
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
  | "AUTHORIZATION_TIME_INVALID" | "AUTHORIZATION_VERSION_CONFLICT"
  | "AUTHORIZATION_IDEMPOTENCY_INVALID" | "AUTHORIZATION_REASON_REQUIRED"
  | "AUTHORIZATION_TRANSITION_NOT_ALLOWED" | "AUTHORIZATION_EXPIRED";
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
    stateVersion: 1,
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


/**
 * Institution-owned lifecycle decision. The actor context must be resolved
 * from authoritative server-side membership and permissions, never browser claims.
 * Publisher certification remains a separate platform trust decision.
 */
export function transitionInstitutionalConnectionAuthorization(
  current: InstitutionalConnectionAuthorization,
  command: InstitutionalAuthorizationLifecycleCommand,
  actor: VerifiedInstitutionalAuthorizer,
  now: string,
): InstitutionalAuthorizationLifecycleResult {
  if (!current || !nonBlank(current.authorizationId) || !nonBlank(current.tenantId) ||
      !nonBlank(current.organizationRef) || !unique(current.facilityRefs) ||
      !Number.isSafeInteger(current.stateVersion) || current.stateVersion < 1) {
    deny("REQUEST_INVALID");
  }
  if (!actor || !nonBlank(actor.actorRef) || !nonBlank(actor.tenantId) ||
      !Array.isArray(actor.organizationRefs) || !Array.isArray(actor.facilityRefs) ||
      !Array.isArray(actor.capabilities)) deny("AUTHORITATIVE_ACTOR_REQUIRED");
  if (actor.tenantId !== current.tenantId) deny("TENANT_SCOPE_DENIED");
  if (!actor.organizationRefs.includes(current.organizationRef)) deny("ORGANIZATION_SCOPE_DENIED");
  if (!current.facilityRefs.every((facility) => actor.facilityRefs.includes(facility))) {
    deny("FACILITY_SCOPE_DENIED");
  }
  if (!actor.capabilities.includes("INSTITUTION_CONNECTION_MANAGE")) deny("CAPABILITY_DENIED");
  if (!Number.isSafeInteger(command.expectedStateVersion) ||
      command.expectedStateVersion !== current.stateVersion) deny("AUTHORIZATION_VERSION_CONFLICT");
  if (!nonBlank(command.idempotencyKey) || command.idempotencyKey.length > 128) {
    deny("AUTHORIZATION_IDEMPOTENCY_INVALID");
  }
  if (!nonBlank(command.reason) || command.reason.length > 500) deny("AUTHORIZATION_REASON_REQUIRED");
  if (!validTime(now) || Date.parse(now) < Date.parse(current.decidedAt)) deny("AUTHORIZATION_TIME_INVALID");

  let fromStatus: "AUTHORIZED" | "SUSPENDED";
  let toStatus: "AUTHORIZED" | "SUSPENDED" | "REVOKED";
  switch (command.action) {
    case "SUSPEND":
      if (current.status !== "AUTHORIZED") deny("AUTHORIZATION_TRANSITION_NOT_ALLOWED");
      fromStatus = "AUTHORIZED";
      toStatus = "SUSPENDED";
      break;
    case "RESUME":
      if (current.status !== "SUSPENDED") deny("AUTHORIZATION_TRANSITION_NOT_ALLOWED");
      fromStatus = "SUSPENDED";
      toStatus = "AUTHORIZED";
      break;
    case "REVOKE":
      if (current.status === "AUTHORIZED") {
        fromStatus = "AUTHORIZED";
      } else if (current.status === "SUSPENDED") {
        fromStatus = "SUSPENDED";
      } else {
        return deny("AUTHORIZATION_TRANSITION_NOT_ALLOWED");
      }
      toStatus = "REVOKED";
      break;
    default:
      return deny("AUTHORIZATION_TRANSITION_NOT_ALLOWED");
  }
  if (command.action !== "REVOKE" &&
      (!validTime(current.expiresAt) || Date.parse(current.expiresAt) <= Date.parse(now))) {
    deny("AUTHORIZATION_EXPIRED");
  }

  const authorization: InstitutionalConnectionAuthorization = Object.freeze({
    ...current,
    status: toStatus,
    stateVersion: current.stateVersion + 1,
  });
  const event: InstitutionalAuthorizationLifecycleEvent = Object.freeze({
    authorizationId: current.authorizationId,
    tenantId: current.tenantId,
    actorRef: actor.actorRef,
    action: command.action,
    fromStatus,
    toStatus,
    stateVersion: authorization.stateVersion,
    idempotencyKey: command.idempotencyKey,
    reason: command.reason.trim(),
    occurredAt: now,
  });
  return { authorization, event };
}
