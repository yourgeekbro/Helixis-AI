import { createHash } from "node:crypto";
import {
  IntegrationEnvironment,
  IntegrationLifecycleEvent,
  IntegrationLifecycleResult,
  IntegrationLifecycleState,
  IntegrationRegistration,
  VerifiedIntegrationManagerContext,
  validateIntegrationRegistration,
} from "./integration-registry";

export interface IntegrationRegistryQueryResult {
  rows: Array<Record<string, unknown>>;
}
export interface IntegrationRegistryTransaction {
  query(sql: string, parameters?: unknown[]): Promise<IntegrationRegistryQueryResult>;
}
export interface IntegrationRegistryTransactionalDatabase {
  transaction<T>(work: (tx: IntegrationRegistryTransaction) => Promise<T>): Promise<T>;
}
export interface CreateIntegrationRegistrationInput {
  registration: IntegrationRegistration;
  actor: VerifiedIntegrationManagerContext;
  idempotencyKey: string;
  reason: string;
}
export type IntegrationRegistryAppendResult = "APPENDED" | "ALREADY_RECORDED";

const nonBlank = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;
const sameArray = (left: string[], right: string[]): boolean =>
  Array.isArray(left) && Array.isArray(right) &&
  left.length === right.length && left.every((value, index) => value === right[index]);

function required(value: unknown, max: number, code: string): asserts value is string {
  if (!nonBlank(value) || value.length > max) throw new Error("INTEGRATION_REGISTRY_" + code);
}
function canonicalTime(value: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) {
    throw new Error("INTEGRATION_REGISTRY_TIMESTAMP_INVALID");
  }
  return value;
}
function fingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}
function identity(registration: IntegrationRegistration): Record<string, unknown> {
  return {
    registrationId: registration.registrationId,
    tenantId: registration.tenantId,
    organizationRef: registration.organizationRef,
    facilityRefs: [...registration.facilityRefs],
    publisherRef: registration.publisherRef,
    integrationRef: registration.integrationRef,
    connectorVersion: registration.connectorVersion,
    environment: registration.environment,
    createdAt: registration.createdAt,
  };
}
function sameIdentity(left: IntegrationRegistration, right: IntegrationRegistration): boolean {
  return left.registrationId === right.registrationId &&
    left.tenantId === right.tenantId &&
    left.organizationRef === right.organizationRef &&
    sameArray(left.facilityRefs, right.facilityRefs) &&
    left.publisherRef === right.publisherRef &&
    left.integrationRef === right.integrationRef &&
    left.connectorVersion === right.connectorVersion &&
    left.environment === right.environment &&
    left.createdAt === right.createdAt;
}
export function eventFingerprint(event: IntegrationLifecycleEvent): string {
  return fingerprint({
    tenantId: event.tenantId,
    registrationId: event.registrationId,
    actorRef: event.actorRef,
    action: event.action,
    fromState: event.fromState,
    toState: event.toState,
    stateVersion: event.stateVersion,
    idempotencyKey: event.idempotencyKey,
    reason: event.reason,
    occurredAt: event.occurredAt,
  });
}
function registrationFingerprint(input: CreateIntegrationRegistrationInput): string {
  return fingerprint({
    eventType: "REGISTERED",
    registration: identity(input.registration),
    actorRef: input.actor.actorRef,
    idempotencyKey: input.idempotencyKey,
    reason: input.reason.trim(),
    occurredAt: input.registration.updatedAt,
  });
}
function stateAllowed(from: IntegrationLifecycleState, action: IntegrationLifecycleEvent["action"],
  to: IntegrationLifecycleState): boolean {
  const allowed: Record<IntegrationLifecycleState, Partial<Record<IntegrationLifecycleEvent["action"], IntegrationLifecycleState>>> = {
    REGISTERED: { ACTIVATE: "ACTIVE", REVOKE: "REVOKED", RETIRE: "RETIRED" },
    ACTIVE: { SUSPEND: "SUSPENDED", REVOKE: "REVOKED" },
    SUSPENDED: { RESUME: "ACTIVE", REVOKE: "REVOKED", RETIRE: "RETIRED" },
    REVOKED: { RETIRE: "RETIRED" },
    RETIRED: {},
  };
  return allowed[from][action] === to;
}
function asString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.length) throw new Error("INTEGRATION_REGISTRY_ROW_INVALID_" + field);
  return value;
}
function asTimestamp(value: unknown, field: string): string {
  if (value instanceof Date) return value.toISOString();
  return canonicalTime(String(value));
}
function mapRegistration(row: Record<string, unknown>): IntegrationRegistration {
  return {
    registrationId: asString(row.registration_id, "REGISTRATION_ID"),
    tenantId: asString(row.tenant_id, "TENANT_ID"),
    organizationRef: asString(row.organization_ref, "ORGANIZATION_REF"),
    facilityRefs: row.facility_refs as string[],
    publisherRef: asString(row.publisher_ref, "PUBLISHER_REF"),
    integrationRef: asString(row.integration_ref, "INTEGRATION_REF"),
    connectorVersion: asString(row.connector_version, "CONNECTOR_VERSION"),
    environment: asString(row.environment, "ENVIRONMENT") as IntegrationEnvironment,
    state: asString(row.state, "STATE") as IntegrationLifecycleState,
    stateVersion: Number(row.state_version),
    createdAt: asTimestamp(row.created_at, "CREATED_AT"),
    updatedAt: asTimestamp(row.updated_at, "UPDATED_AT"),
  };
}

const CURRENT_REGISTRATION_SQL =
  "SELECT r.registration_id,r.tenant_id,r.organization_ref,r.facility_refs,r.publisher_ref," +
  "r.integration_ref,r.connector_version,r.environment,r.created_at," +
  "latest.to_state AS state,latest.state_version,latest.occurred_at AS updated_at " +
  "FROM public.helixis_integration_registrations r " +
  "JOIN LATERAL (SELECT e.to_state,e.state_version,e.occurred_at " +
  "FROM public.helixis_integration_lifecycle_events e " +
  "WHERE e.tenant_id=r.tenant_id AND e.registration_id=r.registration_id " +
  "ORDER BY e.state_version DESC LIMIT 1) latest ON TRUE " +
  "WHERE r.tenant_id=$1 AND r.registration_id=$2";

async function setTenant(tx: IntegrationRegistryTransaction, tenantId: string): Promise<void> {
  required(tenantId, 128, "TENANT_ID_INVALID");
  await tx.query("SELECT set_config('helixis.tenant_id',$1,true)", [tenantId]);
}
async function lockRegistration(tx: IntegrationRegistryTransaction, tenantId: string, registrationId: string): Promise<void> {
  await tx.query(
    "SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0))",
    [tenantId, registrationId],
  );
}

/**
 * PostgreSQL append-only integration registry. The caller must resolve actor,
 * tenant, certification and authorization context server-side before invoking it.
 * The adapter stores metadata only; it never retrieves credentials or connects to a source.
 */
export class PostgresIntegrationRegistryRepository {
  constructor(private readonly database: IntegrationRegistryTransactionalDatabase) {}

  async create(input: CreateIntegrationRegistrationInput): Promise<IntegrationRegistryAppendResult> {
    const registration = input.registration;
    const issues = validateIntegrationRegistration(registration);
    if (issues.length) throw new Error("INTEGRATION_REGISTRATION_INVALID:" + issues.join(","));
    if (registration.state !== "REGISTERED" || registration.stateVersion !== 1 ||
        registration.createdAt !== registration.updatedAt) {
      throw new Error("INTEGRATION_REGISTRATION_MUST_START_REGISTERED");
    }
    required(registration.registrationId, 128, "REGISTRATION_ID_INVALID");
    required(registration.tenantId, 128, "TENANT_ID_INVALID");
    required(registration.organizationRef, 128, "ORGANIZATION_REF_INVALID");
    required(registration.publisherRef, 200, "PUBLISHER_REF_INVALID");
    required(registration.integrationRef, 200, "INTEGRATION_REF_INVALID");
    required(registration.connectorVersion, 64, "CONNECTOR_VERSION_INVALID");
    required(input.actor?.actorRef, 256, "ACTOR_INVALID");
    required(input.idempotencyKey, 128, "IDEMPOTENCY_KEY_INVALID");
    required(input.reason, 500, "REASON_INVALID");
    canonicalTime(registration.createdAt);
    canonicalTime(registration.updatedAt);
    if (!Array.isArray(input.actor.organizationRefs) ||
        !input.actor.organizationRefs.includes(registration.organizationRef)) {
      throw new Error("INTEGRATION_REGISTRY_ORGANIZATION_SCOPE_DENIED");
    }
    if (!Array.isArray(input.actor.facilityRefs) ||
        !registration.facilityRefs.every((facility) => input.actor.facilityRefs.includes(facility))) {
      throw new Error("INTEGRATION_REGISTRY_FACILITY_SCOPE_DENIED");
    }
    if (input.actor.tenantId !== registration.tenantId) {
      throw new Error("INTEGRATION_REGISTRY_TENANT_SCOPE_DENIED");
    }
    if (!Array.isArray(input.actor.capabilities) || !input.actor.capabilities.includes("INTEGRATION_MANAGE")) {
      throw new Error("INTEGRATION_REGISTRY_CAPABILITY_DENIED");
    }
    const requestFingerprint = registrationFingerprint(input);

    return this.database.transaction(async (tx) => {
      await setTenant(tx, registration.tenantId);
      await lockRegistration(tx, registration.tenantId, registration.registrationId);
      const existing = await tx.query(
        "SELECT request_fingerprint FROM public.helixis_integration_lifecycle_events " +
        "WHERE tenant_id=$1 AND registration_id=$2 AND idempotency_key=$3",
        [registration.tenantId, registration.registrationId, input.idempotencyKey],
      );
      if (existing.rows.length) {
        if (existing.rows[0].request_fingerprint === requestFingerprint) return "ALREADY_RECORDED";
        throw new Error("INTEGRATION_REGISTRY_IDEMPOTENCY_CONFLICT");
      }
      const priorRegistration = await tx.query(
        "SELECT registration_id FROM public.helixis_integration_registrations " +
        "WHERE tenant_id=$1 AND registration_id=$2",
        [registration.tenantId, registration.registrationId],
      );
      if (priorRegistration.rows.length) throw new Error("INTEGRATION_REGISTRATION_ALREADY_EXISTS");

      await tx.query(
        "INSERT INTO public.helixis_integration_registrations " +
        "(tenant_id,registration_id,organization_ref,facility_refs,publisher_ref,integration_ref,connector_version,environment,created_at) " +
        "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        [registration.tenantId, registration.registrationId, registration.organizationRef,
          registration.facilityRefs, registration.publisherRef, registration.integrationRef,
          registration.connectorVersion, registration.environment, registration.createdAt],
      );
      await tx.query(
        "INSERT INTO public.helixis_integration_lifecycle_events " +
        "(tenant_id,registration_id,event_id,event_type,from_state,to_state,state_version,actor_ref," +
        "idempotency_key,reason,request_fingerprint,occurred_at) " +
        "VALUES ($1,$2,$3,'REGISTERED',NULL,'REGISTERED',1,$4,$5,$6,$7,$8)",
        [registration.tenantId, registration.registrationId, registration.registrationId + ":1",
          input.actor.actorRef, input.idempotencyKey, input.reason.trim(), requestFingerprint,
          registration.createdAt],
      );
      return "APPENDED";
    });
  }

  async get(registrationId: string, tenantId: string): Promise<IntegrationRegistration | null> {
    required(registrationId, 128, "REGISTRATION_ID_INVALID");
    return this.database.transaction(async (tx) => {
      await setTenant(tx, tenantId);
      const result = await tx.query(CURRENT_REGISTRATION_SQL, [tenantId, registrationId]);
      return result.rows.length ? mapRegistration(result.rows[0]) : null;
    });
  }

  async transition(input: {
    tenantId: string;
    registrationId: string;
    expectedStateVersion: number;
    idempotencyKey: string;
    result: IntegrationLifecycleResult;
  }): Promise<IntegrationRegistryAppendResult> {
    required(input.tenantId, 128, "TENANT_ID_INVALID");
    required(input.registrationId, 128, "REGISTRATION_ID_INVALID");
    required(input.idempotencyKey, 128, "IDEMPOTENCY_KEY_INVALID");
    const event = input.result.event;
    const next = input.result.registration;
    canonicalTime(event.occurredAt);
    const requestFingerprint = eventFingerprint(event);

    return this.database.transaction(async (tx) => {
      await setTenant(tx, input.tenantId);
      await lockRegistration(tx, input.tenantId, input.registrationId);
      const previousEvent = await tx.query(
        "SELECT request_fingerprint FROM public.helixis_integration_lifecycle_events " +
        "WHERE tenant_id=$1 AND registration_id=$2 AND idempotency_key=$3",
        [input.tenantId, input.registrationId, input.idempotencyKey],
      );
      if (previousEvent.rows.length) {
        if (previousEvent.rows[0].request_fingerprint === requestFingerprint) return "ALREADY_RECORDED";
        throw new Error("INTEGRATION_REGISTRY_IDEMPOTENCY_CONFLICT");
      }

      const currentResult = await tx.query(CURRENT_REGISTRATION_SQL, [input.tenantId, input.registrationId]);
      if (!currentResult.rows.length) throw new Error("INTEGRATION_REGISTRATION_NOT_FOUND");
      const current = mapRegistration(currentResult.rows[0]);
      if (current.stateVersion !== input.expectedStateVersion) {
        throw new Error("INTEGRATION_REGISTRY_VERSION_CONFLICT");
      }
      if (!sameIdentity(current, next) ||
          next.stateVersion !== current.stateVersion + 1 ||
          event.stateVersion !== next.stateVersion ||
          event.registrationId !== current.registrationId ||
          event.tenantId !== current.tenantId ||
          event.fromState !== current.state ||
          event.toState !== next.state ||
          event.idempotencyKey !== input.idempotencyKey ||
          event.occurredAt !== next.updatedAt ||
          !nonBlank(event.actorRef) || !nonBlank(event.reason) ||
          !stateAllowed(current.state, event.action, next.state)) {
        throw new Error("INTEGRATION_REGISTRY_TRANSITION_RESULT_INVALID");
      }

      await tx.query(
        "INSERT INTO public.helixis_integration_lifecycle_events " +
        "(tenant_id,registration_id,event_id,event_type,from_state,to_state,state_version,actor_ref," +
        "idempotency_key,reason,request_fingerprint,occurred_at) " +
        "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
        [input.tenantId, input.registrationId, input.registrationId + ":" + next.stateVersion,
          event.action, event.fromState, event.toState, event.stateVersion, event.actorRef,
          event.idempotencyKey, event.reason.trim(), requestFingerprint, event.occurredAt],
      );
      return "APPENDED";
    });
  }
}
