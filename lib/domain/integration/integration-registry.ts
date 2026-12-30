/**
 * Vendor-neutral integration registry and lifecycle contracts.
 * These contracts describe control-plane metadata only; they do not connect to source systems.
 */

export type IntegrationEnvironment = "SANDBOX" | "CERTIFICATION" | "PRODUCTION";
export type IntegrationLifecycleState = "REGISTERED" | "ACTIVE" | "SUSPENDED" | "REVOKED" | "RETIRED";
export type IntegrationLifecycleAction = "ACTIVATE" | "SUSPEND" | "RESUME" | "REVOKE" | "RETIRE";

export interface IntegrationRegistration {
  registrationId: string;
  tenantId: string;
  organizationRef: string;
  facilityRefs: string[];
  publisherRef: string;
  integrationRef: string;
  connectorVersion: string;
  environment: IntegrationEnvironment;
  state: IntegrationLifecycleState;
  stateVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface VerifiedIntegrationManagerContext {
  actorRef: string;
  tenantId: string;
  organizationRefs: string[];
  facilityRefs: string[];
  capabilities: string[];
}

export interface IntegrationLifecycleCommand {
  action: IntegrationLifecycleAction;
  expectedStateVersion: number;
  idempotencyKey: string;
  reason: string;
}

export interface ProductionPublisherCertificationAttestation {
  status: "CERTIFIED";
  publisherRef: string;
  integrationRef: string;
  connectorVersion: string;
  evidenceRef: string;
  expiresAt: string;
}

export interface ProductionConnectionAuthorizationAttestation {
  status: "AUTHORIZED";
  tenantId: string;
  organizationRef: string;
  facilityRefs: string[];
  integrationRef: string;
  connectorVersion: string;
  evidenceRef: string;
  expiresAt: string;
}

export interface IntegrationLifecycleEvent {
  registrationId: string;
  tenantId: string;
  actorRef: string;
  action: IntegrationLifecycleAction;
  fromState: IntegrationLifecycleState;
  toState: IntegrationLifecycleState;
  stateVersion: number;
  idempotencyKey: string;
  reason: string;
  occurredAt: string;
}

export interface IntegrationLifecycleResult {
  registration: IntegrationRegistration;
  event: IntegrationLifecycleEvent;
}

export type IntegrationLifecycleDenial =
  | "REGISTRATION_INVALID"
  | "ACTOR_CONTEXT_INVALID"
  | "TENANT_SCOPE_DENIED"
  | "ORGANIZATION_SCOPE_DENIED"
  | "FACILITY_SCOPE_DENIED"
  | "CAPABILITY_DENIED"
  | "VERSION_CONFLICT"
  | "IDEMPOTENCY_KEY_INVALID"
  | "REASON_REQUIRED"
  | "TRANSITION_NOT_ALLOWED"
  | "PRODUCTION_CERTIFICATION_REQUIRED"
  | "PRODUCTION_AUTHORIZATION_REQUIRED"
  | "PRODUCTION_GATE_SCOPE_MISMATCH"
  | "PRODUCTION_GATE_EXPIRED"
  | "SERVER_TIME_INVALID";

export class IntegrationLifecycleError extends Error {
  constructor(public readonly code: IntegrationLifecycleDenial) {
    super("INTEGRATION_LIFECYCLE_DENIED:" + code);
    this.name = "IntegrationLifecycleError";
  }
}

const nonBlank = (value: string): boolean => typeof value === "string" && value.trim().length > 0;
const validTime = (value: string): boolean => nonBlank(value) && Number.isFinite(Date.parse(value));
const uniqueNonBlank = (values: string[]): boolean =>
  Array.isArray(values) && values.length > 0 && values.every(nonBlank) && new Set(values).size === values.length;

export function validateIntegrationRegistration(record: IntegrationRegistration): string[] {
  const issues: string[] = [];
  if (!nonBlank(record.registrationId)) issues.push("REGISTRATION_ID_REQUIRED");
  if (!nonBlank(record.tenantId)) issues.push("TENANT_ID_REQUIRED");
  if (!nonBlank(record.organizationRef)) issues.push("ORGANIZATION_REF_REQUIRED");
  if (!uniqueNonBlank(record.facilityRefs)) issues.push("FACILITY_REFS_MUST_BE_NONEMPTY_UNIQUE");
  if (!nonBlank(record.publisherRef)) issues.push("PUBLISHER_REF_REQUIRED");
  if (!nonBlank(record.integrationRef)) issues.push("INTEGRATION_REF_REQUIRED");
  if (!nonBlank(record.connectorVersion)) issues.push("CONNECTOR_VERSION_REQUIRED");
  if (!["SANDBOX", "CERTIFICATION", "PRODUCTION"].includes(record.environment)) issues.push("ENVIRONMENT_INVALID");
  if (!["REGISTERED", "ACTIVE", "SUSPENDED", "REVOKED", "RETIRED"].includes(record.state)) issues.push("STATE_INVALID");
  if (!Number.isSafeInteger(record.stateVersion) || record.stateVersion < 1) issues.push("STATE_VERSION_INVALID");
  if (!validTime(record.createdAt) || !validTime(record.updatedAt)) issues.push("REGISTRATION_TIMESTAMPS_INVALID");
  if (validTime(record.createdAt) && validTime(record.updatedAt) && Date.parse(record.updatedAt) < Date.parse(record.createdAt)) issues.push("UPDATED_AT_PRECEDES_CREATED_AT");
  return issues;
}

function deny(code: IntegrationLifecycleDenial): never {
  throw new IntegrationLifecycleError(code);
}

function isAllowed(from: IntegrationLifecycleState, action: IntegrationLifecycleAction): boolean {
  const transitions: Record<IntegrationLifecycleState, IntegrationLifecycleAction[]> = {
    REGISTERED: ["ACTIVATE", "REVOKE", "RETIRE"],
    ACTIVE: ["SUSPEND", "REVOKE"],
    SUSPENDED: ["RESUME", "REVOKE", "RETIRE"],
    REVOKED: ["RETIRE"],
    RETIRED: [],
  };
  return transitions[from].includes(action);
}

/**
 * Pure transition decision. Context and production attestations must be resolved
 * by trusted server-side adapters; never pass browser-supplied claims here.
 */
export function transitionIntegrationRegistration(
  current: IntegrationRegistration,
  command: IntegrationLifecycleCommand,
  actor: VerifiedIntegrationManagerContext,
  now: string,
  certification?: ProductionPublisherCertificationAttestation,
  authorization?: ProductionConnectionAuthorizationAttestation,
): IntegrationLifecycleResult {
  if (validateIntegrationRegistration(current).length) deny("REGISTRATION_INVALID");
  if (!nonBlank(actor.actorRef) || !nonBlank(actor.tenantId) || !Array.isArray(actor.capabilities)) deny("ACTOR_CONTEXT_INVALID");
  if (actor.tenantId !== current.tenantId) deny("TENANT_SCOPE_DENIED");
  if (!actor.organizationRefs.includes(current.organizationRef)) deny("ORGANIZATION_SCOPE_DENIED");
  if (!current.facilityRefs.every((ref) => actor.facilityRefs.includes(ref))) deny("FACILITY_SCOPE_DENIED");
  if (!actor.capabilities.includes("INTEGRATION_MANAGE")) deny("CAPABILITY_DENIED");
  if (!Number.isSafeInteger(command.expectedStateVersion) || command.expectedStateVersion !== current.stateVersion) deny("VERSION_CONFLICT");
  if (!nonBlank(command.idempotencyKey) || command.idempotencyKey.length > 128) deny("IDEMPOTENCY_KEY_INVALID");
  if (!nonBlank(command.reason) || command.reason.length > 500) deny("REASON_REQUIRED");
  if (!validTime(now) || Date.parse(now) < Date.parse(current.updatedAt)) deny("SERVER_TIME_INVALID");
  if (!isAllowed(current.state, command.action)) deny("TRANSITION_NOT_ALLOWED");

  let nextState: IntegrationLifecycleState;
  switch (command.action) {
    case "ACTIVATE":
    case "RESUME":
      nextState = "ACTIVE";
      break;
    case "SUSPEND":
      nextState = "SUSPENDED";
      break;
    case "REVOKE":
      nextState = "REVOKED";
      break;
    case "RETIRE":
      nextState = "RETIRED";
      break;
  }

  if (nextState === "ACTIVE" && current.environment === "PRODUCTION") {
    if (!certification || certification.status !== "CERTIFIED" || !nonBlank(certification.evidenceRef) ||
        certification.publisherRef !== current.publisherRef || certification.integrationRef !== current.integrationRef ||
        certification.connectorVersion !== current.connectorVersion) deny("PRODUCTION_CERTIFICATION_REQUIRED");
    if (!authorization || authorization.status !== "AUTHORIZED" || !nonBlank(authorization.evidenceRef)) deny("PRODUCTION_AUTHORIZATION_REQUIRED");
    if (authorization.tenantId !== current.tenantId || authorization.organizationRef !== current.organizationRef ||
        authorization.integrationRef !== current.integrationRef || authorization.connectorVersion !== current.connectorVersion ||
        current.facilityRefs.length !== authorization.facilityRefs.length ||
        !current.facilityRefs.every((ref) => authorization.facilityRefs.includes(ref))) deny("PRODUCTION_GATE_SCOPE_MISMATCH");
    if (!validTime(certification.expiresAt) || !validTime(authorization.expiresAt) ||
        Date.parse(certification.expiresAt) <= Date.parse(now) || Date.parse(authorization.expiresAt) <= Date.parse(now)) {
      deny("PRODUCTION_GATE_EXPIRED");
    }
  }

  const registration: IntegrationRegistration = {
    ...current,
    facilityRefs: [...current.facilityRefs],
    state: nextState,
    stateVersion: current.stateVersion + 1,
    updatedAt: now,
  };
  const event: IntegrationLifecycleEvent = {
    registrationId: current.registrationId,
    tenantId: current.tenantId,
    actorRef: actor.actorRef,
    action: command.action,
    fromState: current.state,
    toState: nextState,
    stateVersion: registration.stateVersion,
    idempotencyKey: command.idempotencyKey,
    reason: command.reason.trim(),
    occurredAt: now,
  };
  return { registration, event };
}

/** Atomic persistence contract; implementations must enforce version + idempotency in one transaction. */
export interface IntegrationRegistryRepository {
  create(input: {
    registration: IntegrationRegistration;
    actor: VerifiedIntegrationManagerContext;
    idempotencyKey: string;
    reason: string;
  }): Promise<"APPENDED" | "ALREADY_RECORDED">;
  get(registrationId: string, tenantId: string): Promise<IntegrationRegistration | null>;
  transition(input: {
    tenantId: string;
    registrationId: string;
    expectedStateVersion: number;
    idempotencyKey: string;
    result: IntegrationLifecycleResult;
  }): Promise<"APPENDED" | "ALREADY_RECORDED">;
}
