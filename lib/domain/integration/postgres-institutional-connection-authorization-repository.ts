import { createHash } from "node:crypto";
import {
  InstitutionalAuthorizationLifecycleEvent,
  InstitutionalConnectionAuthorization,
  InstitutionalAuthorizationLifecycleResult,
  VerifiedInstitutionalAuthorizer,
} from "./connection-authorization";

export interface InstitutionalAuthorizationQueryResult {
  rows: Array<Record<string, unknown>>;
}
export interface InstitutionalAuthorizationTransaction {
  query(sql: string, parameters?: unknown[]): Promise<InstitutionalAuthorizationQueryResult>;
}
export interface InstitutionalAuthorizationTransactionalDatabase {
  transaction<T>(work: (tx: InstitutionalAuthorizationTransaction) => Promise<T>): Promise<T>;
}
export type InstitutionalAuthorizationAppendResult = "APPENDED" | "ALREADY_RECORDED";

const nonBlank = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

function required(value: unknown, max: number, code: string): asserts value is string {
  if (!nonBlank(value) || value.length > max) {
    throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_" + code);
  }
}
function canonicalTime(value: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) {
    throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_TIMESTAMP_INVALID");
  }
  return value;
}
function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}
function sorted(values: string[]): string[] {
  return [...values].sort();
}
function sameSet(left: unknown, right: unknown): boolean {
  return Array.isArray(left) && Array.isArray(right) &&
    left.length === right.length && sorted(left as string[]).every((value, index) => value === sorted(right as string[])[index]);
}
function grantIdentity(authorization: InstitutionalConnectionAuthorization): unknown[] {
  return authorization.capabilityGrants.map((grant) => ({
    capabilityId: grant.capabilityId,
    scopes: sorted(grant.scopes),
    resourceTypes: sorted(grant.resourceTypes),
    authMethods: sorted(grant.authMethods),
  })).sort((a, b) => String(a.capabilityId).localeCompare(String(b.capabilityId)));
}
function immutableAuthorizationFingerprint(authorization: InstitutionalConnectionAuthorization): string {
  return digest({
    authorizationId: authorization.authorizationId,
    tenantId: authorization.tenantId,
    organizationRef: authorization.organizationRef,
    facilityRefs: sorted(authorization.facilityRefs),
    publisherRef: authorization.publisherRef,
    integrationRef: authorization.integrationRef,
    connectorVersion: authorization.connectorVersion,
    artifactDigest: authorization.artifactDigest,
    capabilityGrants: grantIdentity(authorization),
    credentialReference: authorization.credentialReference,
    effectiveAt: authorization.effectiveAt,
    expiresAt: authorization.expiresAt,
    evidenceRef: authorization.evidenceRef,
    reason: authorization.reason.trim(),
    authorizedBy: authorization.authorizedBy,
    decidedAt: authorization.decidedAt,
  });
}
function eventFingerprint(event: InstitutionalAuthorizationLifecycleEvent): string {
  return digest({
    authorizationId: event.authorizationId,
    tenantId: event.tenantId,
    actorRef: event.actorRef,
    action: event.action,
    fromStatus: event.fromStatus,
    toStatus: event.toStatus,
    stateVersion: event.stateVersion,
    idempotencyKey: event.idempotencyKey,
    reason: event.reason,
    occurredAt: event.occurredAt,
  });
}
function asString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.length) {
    throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_ROW_INVALID_" + field);
  }
  return value;
}
function asTimestamp(value: unknown, field: string): string {
  if (value instanceof Date) return value.toISOString();
  return canonicalTime(String(value));
}
function asArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_ROW_INVALID_" + field);
  }
  return value as string[];
}

const CURRENT_AUTHORIZATION_SQL =
  "SELECT a.tenant_id,a.authorization_id,a.registration_id,a.organization_ref,a.facility_refs," +
  "a.publisher_ref,a.integration_ref,a.connector_version,a.artifact_digest," +
  "a.credential_provider,a.credential_reference,a.credential_version_ref," +
  "a.effective_at,a.expires_at,a.evidence_ref,a.reason,a.authorized_by,a.decided_at," +
  "latest.to_status AS stored_status,latest.state_version," +
  "CASE WHEN latest.to_status='REVOKED' THEN 'REVOKED' " +
  "WHEN a.expires_at <= $3::timestamptz THEN 'EXPIRED' ELSE latest.to_status END AS current_status " +
  "FROM public.helixis_institution_connection_authorizations a " +
  "JOIN LATERAL (SELECT e.to_status,e.state_version " +
  "FROM public.helixis_institution_connection_authorization_events e " +
  "WHERE e.tenant_id=a.tenant_id AND e.authorization_id=a.authorization_id " +
  "ORDER BY e.state_version DESC LIMIT 1) latest ON TRUE " +
  "WHERE a.tenant_id=$1 AND a.authorization_id=$2";

async function setTenant(tx: InstitutionalAuthorizationTransaction, tenantId: string): Promise<void> {
  required(tenantId, 128, "TENANT_ID_INVALID");
  await tx.query("SELECT set_config('helixis.tenant_id',$1,true)", [tenantId]);
}
async function lockRegistration(
  tx: InstitutionalAuthorizationTransaction,
  tenantId: string,
  registrationId: string,
): Promise<void> {
  await tx.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('institution-connection:' || $1 || ':' || $2, 0))",
    [tenantId, registrationId],
  );
}
async function readAuthorization(
  tx: InstitutionalAuthorizationTransaction,
  authorizationId: string,
  tenantId: string,
  now: string,
): Promise<InstitutionalConnectionAuthorization | null> {
  const result = await tx.query(CURRENT_AUTHORIZATION_SQL, [tenantId, authorizationId, now]);
  if (!result.rows.length) return null;
  const row = result.rows[0];
  const grants = await tx.query(
    "SELECT capability_id,scopes,resource_types,auth_methods " +
    "FROM public.helixis_institution_connection_authorization_capabilities " +
    "WHERE tenant_id=$1 AND authorization_id=$2 ORDER BY capability_id",
    [tenantId, authorizationId],
  );
  return {
    authorizationId: asString(row.authorization_id, "AUTHORIZATION_ID"),
    tenantId: asString(row.tenant_id, "TENANT_ID"),
    organizationRef: asString(row.organization_ref, "ORGANIZATION_REF"),
    facilityRefs: asArray(row.facility_refs, "FACILITY_REFS"),
    publisherRef: asString(row.publisher_ref, "PUBLISHER_REF"),
    integrationRef: asString(row.integration_ref, "INTEGRATION_REF"),
    connectorVersion: asString(row.connector_version, "CONNECTOR_VERSION"),
    artifactDigest: asString(row.artifact_digest, "ARTIFACT_DIGEST"),
    capabilityGrants: grants.rows.map((grant) => ({
      capabilityId: asString(grant.capability_id, "CAPABILITY_ID"),
      scopes: asArray(grant.scopes, "SCOPES"),
      resourceTypes: asArray(grant.resource_types, "RESOURCE_TYPES"),
      authMethods: asArray(grant.auth_methods, "AUTH_METHODS") as InstitutionalConnectionAuthorization["capabilityGrants"][number]["authMethods"],
    })),
    credentialReference: {
      provider: asString(row.credential_provider, "CREDENTIAL_PROVIDER") as InstitutionalConnectionAuthorization["credentialReference"]["provider"],
      reference: asString(row.credential_reference, "CREDENTIAL_REFERENCE"),
      versionRef: asString(row.credential_version_ref, "CREDENTIAL_VERSION_REF"),
    },
    effectiveAt: asTimestamp(row.effective_at, "EFFECTIVE_AT"),
    expiresAt: asTimestamp(row.expires_at, "EXPIRES_AT"),
    evidenceRef: asString(row.evidence_ref, "EVIDENCE_REF"),
    reason: asString(row.reason, "REASON"),
    status: asString(row.current_status, "STATUS") as InstitutionalConnectionAuthorization["status"],
    authorizedBy: asString(row.authorized_by, "AUTHORIZED_BY"),
    decidedAt: asTimestamp(row.decided_at, "DECIDED_AT"),
    stateVersion: Number(row.state_version),
  };
}

/**
 * Tenant-scoped, append-only persistence for institution-owned connection grants.
 * The caller must invoke the P41 authorization decision with trusted server-side
 * identity, manifest and certification inputs before calling create().
 */
export class PostgresInstitutionalConnectionAuthorizationRepository {
  constructor(private readonly database: InstitutionalAuthorizationTransactionalDatabase) {}

  async create(input: {
    authorization: InstitutionalConnectionAuthorization;
    registrationId: string;
    actor: VerifiedInstitutionalAuthorizer;
    idempotencyKey: string;
  }): Promise<InstitutionalAuthorizationAppendResult> {
    const authorization = input.authorization;
    required(input.registrationId, 128, "REGISTRATION_ID_INVALID");
    required(authorization.authorizationId, 128, "AUTHORIZATION_ID_INVALID");
    required(authorization.tenantId, 128, "TENANT_ID_INVALID");
    required(authorization.organizationRef, 128, "ORGANIZATION_REF_INVALID");
    required(authorization.publisherRef, 200, "PUBLISHER_REF_INVALID");
    required(authorization.integrationRef, 200, "INTEGRATION_REF_INVALID");
    required(authorization.connectorVersion, 64, "CONNECTOR_VERSION_INVALID");
    required(authorization.artifactDigest, 80, "ARTIFACT_DIGEST_INVALID");
    required(authorization.evidenceRef, 512, "EVIDENCE_REF_INVALID");
    required(authorization.reason, 500, "REASON_INVALID");
    required(input.idempotencyKey, 128, "IDEMPOTENCY_KEY_INVALID");
    required(input.actor?.actorRef, 256, "ACTOR_INVALID");
    if (!/^sha256:[a-f0-9]{64}$/.test(authorization.artifactDigest)) {
      throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_ARTIFACT_DIGEST_INVALID");
    }
    if (authorization.status !== "AUTHORIZED" || authorization.stateVersion !== 1 ||
        authorization.authorizedBy !== input.actor.actorRef) {
      throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_MUST_START_AUTHORIZED");
    }
    if (input.actor.tenantId !== authorization.tenantId ||
        !input.actor.organizationRefs.includes(authorization.organizationRef) ||
        !authorization.facilityRefs.every((facility) => input.actor.facilityRefs.includes(facility)) ||
        !input.actor.capabilities.includes("INSTITUTION_CONNECTION_AUTHORIZE")) {
      throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_ACTOR_SCOPE_DENIED");
    }
    if (!Array.isArray(authorization.facilityRefs) || !authorization.facilityRefs.length ||
        new Set(authorization.facilityRefs).size !== authorization.facilityRefs.length) {
      throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_FACILITY_SCOPE_INVALID");
    }
    if (!Array.isArray(authorization.capabilityGrants) || !authorization.capabilityGrants.length ||
        new Set(authorization.capabilityGrants.map((grant) => grant.capabilityId)).size !== authorization.capabilityGrants.length) {
      throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_CAPABILITIES_INVALID");
    }
    const credential = authorization.credentialReference;
    if (!credential || !["SECRET_MANAGER","KMS","HSM","INSTITUTION_MANAGED"].includes(credential.provider) ||
        !nonBlank(credential.reference) || credential.reference.length > 512 ||
        /[?\s#]/.test(credential.reference) || /:\/\/[^/]*@/.test(credential.reference) ||
        /^(?:password|token|secret|api[_-]?key)=/i.test(credential.reference) ||
        !nonBlank(credential.versionRef) || credential.versionRef.length > 128) {
      throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_CREDENTIAL_REFERENCE_INVALID");
    }
    canonicalTime(authorization.effectiveAt);
    canonicalTime(authorization.expiresAt);
    canonicalTime(authorization.decidedAt);
    if (Date.parse(authorization.effectiveAt) > Date.parse(authorization.decidedAt) ||
        Date.parse(authorization.expiresAt) <= Date.parse(authorization.decidedAt)) {
      throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_TIME_INVALID");
    }
    for (const grant of authorization.capabilityGrants) {
      required(grant.capabilityId, 128, "CAPABILITY_ID_INVALID");
      if (!Array.isArray(grant.scopes) || !grant.scopes.length || new Set(grant.scopes).size !== grant.scopes.length ||
          !Array.isArray(grant.resourceTypes) || !grant.resourceTypes.length ||
          new Set(grant.resourceTypes).size !== grant.resourceTypes.length ||
          !Array.isArray(grant.authMethods) || !grant.authMethods.length ||
          new Set(grant.authMethods).size !== grant.authMethods.length) {
        throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_CAPABILITY_GRANT_INVALID");
      }
    }
    const fingerprint = digest({
      authorizationId: authorization.authorizationId,
      registrationId: input.registrationId,
      tenantId: authorization.tenantId,
      organizationRef: authorization.organizationRef,
      facilityRefs: sorted(authorization.facilityRefs),
      publisherRef: authorization.publisherRef,
      integrationRef: authorization.integrationRef,
      connectorVersion: authorization.connectorVersion,
      artifactDigest: authorization.artifactDigest,
      capabilityGrants: grantIdentity(authorization),
      credentialReference: authorization.credentialReference,
      effectiveAt: authorization.effectiveAt,
      expiresAt: authorization.expiresAt,
      evidenceRef: authorization.evidenceRef,
      reason: authorization.reason.trim(),
      actorRef: input.actor.actorRef,
      idempotencyKey: input.idempotencyKey,
      decidedAt: authorization.decidedAt,
    });

    return this.database.transaction(async (tx) => {
      await setTenant(tx, authorization.tenantId);
      await lockRegistration(tx, authorization.tenantId, input.registrationId);
      const prior = await tx.query(
        "SELECT request_fingerprint FROM public.helixis_institution_connection_authorization_events " +
        "WHERE tenant_id=$1 AND authorization_id=$2 AND idempotency_key=$3",
        [authorization.tenantId, authorization.authorizationId, input.idempotencyKey],
      );
      if (prior.rows.length) {
        if (prior.rows[0].request_fingerprint === fingerprint) return "ALREADY_RECORDED";
        throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_IDEMPOTENCY_CONFLICT");
      }
      const registration = await tx.query(
        "SELECT r.organization_ref,r.facility_refs,r.publisher_ref,r.integration_ref,r.connector_version," +
        "latest.to_state AS registration_state " +
        "FROM public.helixis_integration_registrations r " +
        "JOIN LATERAL (SELECT e.to_state FROM public.helixis_integration_lifecycle_events e " +
        "WHERE e.tenant_id=r.tenant_id AND e.registration_id=r.registration_id " +
        "ORDER BY e.state_version DESC LIMIT 1) latest ON TRUE " +
        "WHERE r.tenant_id=$1 AND r.registration_id=$2",
        [authorization.tenantId, input.registrationId],
      );
      if (!registration.rows.length) throw new Error("INTEGRATION_REGISTRATION_NOT_FOUND");
      const source = registration.rows[0];
      if (source.registration_state === "REVOKED" || source.registration_state === "RETIRED") {
        throw new Error("INTEGRATION_REGISTRATION_NOT_ELIGIBLE");
      }
      if (source.organization_ref !== authorization.organizationRef ||
          !sameSet(source.facility_refs, authorization.facilityRefs) ||
          source.publisher_ref !== authorization.publisherRef ||
          source.integration_ref !== authorization.integrationRef ||
          source.connector_version !== authorization.connectorVersion) {
        throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_REGISTRATION_SCOPE_MISMATCH");
      }
      await tx.query(
        "INSERT INTO public.helixis_institution_connection_authorizations " +
        "(tenant_id,authorization_id,registration_id,organization_ref,facility_refs,publisher_ref," +
        "integration_ref,connector_version,artifact_digest,credential_provider,credential_reference," +
        "credential_version_ref,effective_at,expires_at,evidence_ref,reason,authorized_by,decided_at) " +
        "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)",
        [authorization.tenantId, authorization.authorizationId, input.registrationId,
          authorization.organizationRef, authorization.facilityRefs, authorization.publisherRef,
          authorization.integrationRef, authorization.connectorVersion, authorization.artifactDigest,
          credential.provider, credential.reference, credential.versionRef,
          authorization.effectiveAt, authorization.expiresAt, authorization.evidenceRef,
          authorization.reason.trim(), authorization.authorizedBy, authorization.decidedAt],
      );
      for (const grant of authorization.capabilityGrants) {
        await tx.query(
          "INSERT INTO public.helixis_institution_connection_authorization_capabilities " +
          "(tenant_id,authorization_id,capability_id,scopes,resource_types,auth_methods) " +
          "VALUES ($1,$2,$3,$4,$5,$6)",
          [authorization.tenantId, authorization.authorizationId, grant.capabilityId,
            grant.scopes, grant.resourceTypes, grant.authMethods],
        );
      }
      await tx.query(
        "INSERT INTO public.helixis_institution_connection_authorization_events " +
        "(tenant_id,authorization_id,event_id,event_type,from_status,to_status,state_version," +
        "actor_ref,idempotency_key,reason,request_fingerprint,occurred_at) " +
        "VALUES ($1,$2,$3,'AUTHORIZED',NULL,'AUTHORIZED',1,$4,$5,$6,$7,$8)",
        [authorization.tenantId, authorization.authorizationId, authorization.authorizationId + ":1",
          input.actor.actorRef, input.idempotencyKey, authorization.reason.trim(), fingerprint,
          authorization.decidedAt],
      );
      return "APPENDED";
    });
  }

  async get(
    authorizationId: string,
    tenantId: string,
    now = new Date().toISOString(),
  ): Promise<InstitutionalConnectionAuthorization | null> {
    required(authorizationId, 128, "AUTHORIZATION_ID_INVALID");
    canonicalTime(now);
    return this.database.transaction(async (tx) => {
      await setTenant(tx, tenantId);
      return readAuthorization(tx, authorizationId, tenantId, now);
    });
  }

  async transition(input: {
    tenantId: string;
    registrationId: string;
    authorizationId: string;
    expectedStateVersion: number;
    idempotencyKey: string;
    actor: VerifiedInstitutionalAuthorizer;
    result: InstitutionalAuthorizationLifecycleResult;
  }): Promise<InstitutionalAuthorizationAppendResult> {
    required(input.tenantId, 128, "TENANT_ID_INVALID");
    required(input.registrationId, 128, "REGISTRATION_ID_INVALID");
    required(input.authorizationId, 128, "AUTHORIZATION_ID_INVALID");
    required(input.idempotencyKey, 128, "IDEMPOTENCY_KEY_INVALID");
    const event = input.result.event;
    const next = input.result.authorization;
    canonicalTime(event.occurredAt);
    const fingerprint = eventFingerprint(event);

    return this.database.transaction(async (tx) => {
      await setTenant(tx, input.tenantId);
      const owner = await tx.query(
        "SELECT registration_id FROM public.helixis_institution_connection_authorizations " +
        "WHERE tenant_id=$1 AND authorization_id=$2",
        [input.tenantId, input.authorizationId],
      );
      if (!owner.rows.length) throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_NOT_FOUND");
      if (owner.rows[0].registration_id !== input.registrationId) {
        throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_REGISTRATION_MISMATCH");
      }
      await lockRegistration(tx, input.tenantId, input.registrationId);
      await tx.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('institution-authorization-event:' || $1 || ':' || $2, 0))",
        [input.tenantId, input.authorizationId],
      );
      const prior = await tx.query(
        "SELECT request_fingerprint FROM public.helixis_institution_connection_authorization_events " +
        "WHERE tenant_id=$1 AND authorization_id=$2 AND idempotency_key=$3",
        [input.tenantId, input.authorizationId, input.idempotencyKey],
      );
      if (prior.rows.length) {
        if (prior.rows[0].request_fingerprint === fingerprint) return "ALREADY_RECORDED";
        throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_IDEMPOTENCY_CONFLICT");
      }
      const current = await readAuthorization(tx, input.authorizationId, input.tenantId, event.occurredAt);
      if (!current) throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_NOT_FOUND");
      if (current.stateVersion !== input.expectedStateVersion) {
        throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_VERSION_CONFLICT");
      }
      if (current.status !== event.fromStatus || next.status !== event.toStatus ||
          next.stateVersion !== current.stateVersion + 1 ||
          event.stateVersion !== next.stateVersion ||
          event.authorizationId !== current.authorizationId ||
          event.tenantId !== current.tenantId ||
          event.actorRef !== input.actor.actorRef ||
          event.idempotencyKey !== input.idempotencyKey ||
          next.decidedAt !== current.decidedAt ||
          immutableAuthorizationFingerprint(current) !== immutableAuthorizationFingerprint(next) ||
          !nonBlank(event.reason) || event.reason.length > 500 ||
          (event.action !== "SUSPEND" && event.action !== "RESUME" && event.action !== "REVOKE")) {
        throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_TRANSITION_INVALID");
      }
      if (input.actor.tenantId !== current.tenantId ||
          !Array.isArray(input.actor.organizationRefs) ||
          !input.actor.organizationRefs.includes(current.organizationRef) ||
          !Array.isArray(input.actor.facilityRefs) ||
          !current.facilityRefs.every((facility) => input.actor.facilityRefs.includes(facility)) ||
          !Array.isArray(input.actor.capabilities) ||
          !input.actor.capabilities.includes("INSTITUTION_CONNECTION_MANAGE")) {
        throw new Error("INSTITUTION_CONNECTION_AUTHORIZATION_ACTOR_SCOPE_DENIED");
      }
      const eventType = event.action === "SUSPEND" ? "SUSPENDED" :
        event.action === "RESUME" ? "RESUMED" : "REVOKED";
      await tx.query(
        "INSERT INTO public.helixis_institution_connection_authorization_events " +
        "(tenant_id,authorization_id,event_id,event_type,from_status,to_status,state_version," +
        "actor_ref,idempotency_key,reason,request_fingerprint,occurred_at) " +
        "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
        [input.tenantId, input.authorizationId, input.authorizationId + ":" + next.stateVersion,
          eventType, event.fromStatus, event.toStatus, event.stateVersion, event.actorRef,
          event.idempotencyKey, event.reason.trim(), fingerprint, event.occurredAt],
      );
      return "APPENDED";
    });
  }

  async listEvents(authorizationId: string, tenantId: string): Promise<InstitutionalAuthorizationLifecycleEvent[]> {
    required(authorizationId, 128, "AUTHORIZATION_ID_INVALID");
    return this.database.transaction(async (tx) => {
      await setTenant(tx, tenantId);
      const result = await tx.query(
        "SELECT authorization_id,tenant_id,actor_ref,event_type,from_status,to_status," +
        "state_version,idempotency_key,reason,occurred_at " +
        "FROM public.helixis_institution_connection_authorization_events " +
        "WHERE tenant_id=$1 AND authorization_id=$2 ORDER BY state_version",
        [tenantId, authorizationId],
      );
      return result.rows.map((row) => ({
        authorizationId: asString(row.authorization_id, "AUTHORIZATION_ID"),
        tenantId: asString(row.tenant_id, "TENANT_ID"),
        actorRef: asString(row.actor_ref, "ACTOR_REF"),
        action: (row.event_type === "AUTHORIZED" ? "AUTHORIZE" :
          row.event_type === "SUSPENDED" ? "SUSPEND" :
          row.event_type === "RESUMED" ? "RESUME" : "REVOKE") as InstitutionalAuthorizationLifecycleEvent["action"],
        fromStatus: row.from_status === null ? null :
          asString(row.from_status, "FROM_STATUS") as InstitutionalAuthorizationLifecycleEvent["fromStatus"],
        toStatus: asString(row.to_status, "TO_STATUS") as InstitutionalAuthorizationLifecycleEvent["toStatus"],
        stateVersion: Number(row.state_version),
        idempotencyKey: asString(row.idempotency_key, "IDEMPOTENCY_KEY"),
        reason: asString(row.reason, "REASON"),
        occurredAt: asTimestamp(row.occurred_at, "OCCURRED_AT"),
      }));
    });
  }
}
