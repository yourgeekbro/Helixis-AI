import { randomUUID } from "node:crypto";
import type { OidcClientConfiguration } from "./oidc-contracts";
import {
  validateInstitutionOidcProvider,
  type OidcClientAuthenticationMethod,
} from "./oidc-provider-registry";
import type { AuthSqlTransaction, AuthTransactionalDatabase } from "./postgres-auth-repository";

export interface OidcProviderAdminConfiguration {
  providerId: string;
  displayName: string;
  configuration: OidcClientConfiguration;
  clientAuthentication: OidcClientAuthenticationMethod;
  clientSecretReference?: string;
}
export interface OidcProviderAdminActor {
  tenantId: string;
  issuer: string;
  subject: string;
  mfaAuthenticatedAt?: string;
  mfaMethod?: "TOTP" | "WEBAUTHN" | "PASSKEY";
}
export interface OidcProviderAdminView {
  tenantId: string;
  providerId: string;
  displayName: string;
  status: "DISABLED" | "PENDING_APPROVAL" | "ENABLED";
  version: number;
  configuration: OidcClientConfiguration;
  clientAuthentication: OidcClientAuthenticationMethod;
  hasClientSecretReference: boolean;
  updatedAt: string;
}
export interface OidcProviderAdminEventView {
  eventId: string;
  providerId: string;
  providerVersion: number;
  eventType: string;
  actorIssuer: string;
  actorSubject: string;
  occurredAt: string;
  rationale: string;
}
type AdminFailure =
  | "INPUT_INVALID" | "ACTOR_MEMBERSHIP_INACTIVE" | "ORGANIZATION_INACTIVE"
  | "PERMISSION_DENIED" | "NOT_FOUND" | "VERSION_CONFLICT"
  | "INVALID_TRANSITION" | "SELF_APPROVAL_DENIED" | "NO_CHANGE";
type AdminResult<T> = { ok: true; value: T } | { ok: false; reason: AdminFailure };
interface ProviderRow {
  tenant_id: string; provider_id: string; display_name: string; status: string;
  issuer_url: string; client_id: string; redirect_uri: string; scopes: string[];
  allowed_signing_algorithms: string[]; max_authentication_age_seconds: number;
  client_authentication: string; client_secret_reference: string | null;
  version: string | number; updated_at: string | Date;
}
interface ActorRow {
  membership_id: string; issuer: string; subject: string;
  organization_status: string; can_manage: boolean;
}
interface EventRow {
  event_id: string; provider_id: string; provider_version: string | number;
  event_type: string; actor_issuer: string; actor_subject: string;
  occurred_at: string | Date; rationale: string;
}
const providerIdPattern = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const tenantIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const providerColumns = "tenant_id,provider_id,display_name,status,issuer_url,client_id,redirect_uri,scopes,allowed_signing_algorithms,max_authentication_age_seconds,client_authentication,client_secret_reference,version,updated_at";

function iso(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("OIDC_PROVIDER_TIMESTAMP_INVALID");
  return date.toISOString();
}
function validRationale(value: unknown): value is string {
  return typeof value === "string" && value === value.trim() &&
    value.length >= 10 && value.length <= 2000;
}
function validRecentMfa(value: OidcProviderAdminActor): boolean {
  if (!value.mfaAuthenticatedAt || !value.mfaMethod ||
      !["TOTP","WEBAUTHN","PASSKEY"].includes(value.mfaMethod)) return false;
  const authenticatedAt = Date.parse(value.mfaAuthenticatedAt);
  const now = Date.now();
  return Number.isFinite(authenticatedAt) && authenticatedAt <= now &&
    now - authenticatedAt <= 10 * 60 * 1000;
}
function validScope(value: OidcProviderAdminActor, requireRecentMfa = true): boolean {
  if (!value || typeof value.tenantId !== "string" || !tenantIdPattern.test(value.tenantId) ||
      typeof value.issuer !== "string" || !value.issuer.trim() || value.issuer.length > 512 ||
      typeof value.subject !== "string" || !value.subject.trim() || value.subject.length > 512) return false;
  // Read-only inventory may be viewed with an active session and tenant permission.
  // Fresh MFA is enforced for history and all writes.
  return requireRecentMfa ? validRecentMfa(value) : true;
}
function providerIssues(tenantId: string, value: OidcProviderAdminConfiguration): string[] {
  if (!value || typeof value !== "object" || !providerIdPattern.test(value.providerId ?? "")) {
    return ["PROVIDER_ID_INVALID"];
  }
  return validateInstitutionOidcProvider({
    ...value,
    tenantId,
    status: "DISABLED",
  });
}
function mapProvider(row: ProviderRow): OidcProviderAdminView {
  return {
    tenantId: row.tenant_id,
    providerId: row.provider_id,
    displayName: row.display_name,
    status: row.status as OidcProviderAdminView["status"],
    version: Number(row.version),
    configuration: {
      issuerUrl: row.issuer_url,
      clientId: row.client_id,
      redirectUri: row.redirect_uri,
      scopes: [...row.scopes],
      allowedSigningAlgorithms: [...row.allowed_signing_algorithms] as OidcClientConfiguration["allowedSigningAlgorithms"],
      maxAuthenticationAgeSeconds: row.max_authentication_age_seconds,
    },
    clientAuthentication: row.client_authentication as OidcClientAuthenticationMethod,
    hasClientSecretReference: !!row.client_secret_reference,
    updatedAt: iso(row.updated_at),
  };
}
function mapEvent(row: EventRow): OidcProviderAdminEventView {
  return {
    eventId: row.event_id,
    providerId: row.provider_id,
    providerVersion: Number(row.provider_version),
    eventType: row.event_type,
    actorIssuer: row.actor_issuer,
    actorSubject: row.actor_subject,
    occurredAt: iso(row.occurred_at),
    rationale: row.rationale,
  };
}

/**
 * Provider administration is bound to a live tenant membership and a dedicated
 * permission inside each transaction. The database trigger repeats that check,
 * validates status transitions, and appends the immutable configuration snapshot.
 */
export class PostgresOidcProviderAdministrationRepository {
  constructor(private readonly database: AuthTransactionalDatabase) {}

  private async withAdmin<T>(
    actor: OidcProviderAdminActor,
    rationale: string,
    work: (tx: AuthSqlTransaction, membershipId: string) => Promise<T>,
    requireRecentMfa = true,
  ): Promise<AdminResult<T>> {
    if (!validScope(actor, requireRecentMfa) || !validRationale(rationale)) return { ok: false, reason: "INPUT_INVALID" };
    return this.database.transaction(async (tx) => {
      await tx.query("SELECT set_config('helixis.tenant_id',$1,true)", [actor.tenantId]);
      await tx.query("SELECT set_config('helixis.oidc_provider_tenant_id',$1,true)", [actor.tenantId]);
      const found = await tx.query<ActorRow>(
        "SELECT m.membership_id,m.issuer,m.subject,o.status AS organization_status," +
        "EXISTS (SELECT 1 FROM helixis_membership_roles mr " +
        "JOIN helixis_organization_roles r ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id " +
        "WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id " +
        "AND r.status='ACTIVE' AND 'organization.identity_providers.manage'=ANY(r.permissions)) AS can_manage " +
        "FROM helixis_organization_memberships m " +
        "JOIN helixis_organizations o ON o.tenant_id=m.tenant_id " +
        "WHERE m.tenant_id=$1 AND m.issuer=$2 AND m.subject=$3 AND m.status='ACTIVE' " +
        "FOR SHARE OF m",
        [actor.tenantId, actor.issuer, actor.subject],
      );
      const member = found.rows[0];
      if (!member) return { ok: false, reason: "ACTOR_MEMBERSHIP_INACTIVE" } as const;
      if (member.organization_status !== "ACTIVE") {
        return { ok: false, reason: "ORGANIZATION_INACTIVE" } as const;
      }
      if (!member.can_manage) return { ok: false, reason: "PERMISSION_DENIED" } as const;
      await tx.query(
        "SELECT set_config('helixis.oidc_provider_admin_actor_membership_id',$1,true)," +
        "set_config('helixis.oidc_provider_admin_actor_issuer',$2,true)," +
        "set_config('helixis.oidc_provider_admin_actor_subject',$3,true)," +
        "set_config('helixis.oidc_provider_admin_rationale',$4,true)," +
        "set_config('helixis.oidc_provider_admin_mfa_authenticated_at',$5,true)," +
        "set_config('helixis.oidc_provider_admin_mfa_method',$6,true)",
        [member.membership_id, actor.issuer, actor.subject, rationale,
          actor.mfaAuthenticatedAt ?? "", actor.mfaMethod ?? ""],
      );
      return { ok: true, value: await work(tx, member.membership_id) } as const;
    });
  }

  private async readProvider(tx: AuthSqlTransaction, tenantId: string, providerId: string): Promise<ProviderRow | null> {
    const result = await tx.query<ProviderRow>(
      "SELECT " + providerColumns + " FROM helixis_oidc_provider_registrations " +
      "WHERE tenant_id=$1 AND provider_id=$2 FOR UPDATE",
      [tenantId, providerId],
    );
    return result.rows[0] ?? null;
  }

  async listProviders(actor: OidcProviderAdminActor): Promise<AdminResult<OidcProviderAdminView[]>> {
    const result = await this.withAdmin(actor, "Read organization identity provider registrations.", async (tx) => {
      const rows = await tx.query<ProviderRow>(
        "SELECT " + providerColumns + " FROM helixis_oidc_provider_registrations " +
        "WHERE tenant_id=$1 ORDER BY provider_id",
        [actor.tenantId],
      );
      return rows.rows.map(mapProvider);
    }, false);
    return result;
  }

  async listEvents(
    actor: OidcProviderAdminActor, providerId: string,
  ): Promise<AdminResult<OidcProviderAdminEventView[]>> {
    if (!providerIdPattern.test(providerId)) return { ok: false, reason: "INPUT_INVALID" };
    return this.withAdmin(actor, "Read the organization identity provider audit history.", async (tx) => {
      const rows = await tx.query<EventRow>(
        "SELECT event_id,provider_id,provider_version,event_type,actor_issuer,actor_subject,occurred_at,rationale " +
        "FROM helixis_oidc_provider_registration_events WHERE tenant_id=$1 AND provider_id=$2 " +
        "ORDER BY occurred_at DESC,event_id DESC LIMIT 200",
        [actor.tenantId, providerId],
      );
      return rows.rows.map(mapEvent);
    });
  }

  async register(input: {
    actor: OidcProviderAdminActor; provider: OidcProviderAdminConfiguration; rationale: string;
  }): Promise<AdminResult<{ status: "CREATED"; provider: OidcProviderAdminView }>> {
    if (providerIssues(input.actor.tenantId, input.provider).length || !validRationale(input.rationale)) {
      return { ok: false, reason: "INPUT_INVALID" };
    }
    return this.withAdmin(input.actor, input.rationale, async (tx) => {
      const p = input.provider;
      const inserted = await tx.query<ProviderRow>(
        "INSERT INTO helixis_oidc_provider_registrations " +
        "(tenant_id,provider_id,display_name,issuer_url,client_id,redirect_uri,scopes," +
        "allowed_signing_algorithms,max_authentication_age_seconds,client_authentication,client_secret_reference) " +
        "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING " + providerColumns,
        [input.actor.tenantId,p.providerId,p.displayName,p.configuration.issuerUrl,
          p.configuration.clientId,p.configuration.redirectUri,p.configuration.scopes,
          p.configuration.allowedSigningAlgorithms,p.configuration.maxAuthenticationAgeSeconds,
          p.clientAuthentication,p.clientSecretReference ?? null],
      );
      return { status: "CREATED" as const, provider: mapProvider(inserted.rows[0]) };
    });
  }

  async updateConfiguration(input: {
    actor: OidcProviderAdminActor; providerId: string; expectedVersion: number;
    provider: OidcProviderAdminConfiguration; rationale: string;
  }): Promise<AdminResult<{ status: "UPDATED" | "NO_CHANGE"; provider?: OidcProviderAdminView }>> {
    if (!providerIdPattern.test(input.providerId) || input.provider.providerId !== input.providerId ||
        !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1 ||
        !validRationale(input.rationale)) {
      return { ok: false, reason: "INPUT_INVALID" };
    }
    return this.withAdmin(input.actor, input.rationale, async (tx) => {
      const current = await this.readProvider(tx,input.actor.tenantId,input.providerId);
      if (!current) return { status: "NOT_FOUND" as const };
      if (Number(current.version) !== input.expectedVersion) return { status: "VERSION_CONFLICT" as const };
      const p = input.provider;
      // Secret-reference values are intentionally never returned by the API.
      // Omission during an ordinary edit means "keep the current reference".
      // Switching to public-client authentication clears the prior reference.
      const secretReference = p.clientAuthentication === "none"
        ? undefined
        : p.clientSecretReference ?? current.client_secret_reference ?? undefined;
      const effectiveProvider: OidcProviderAdminConfiguration = {
        ...p,
        ...(secretReference ? { clientSecretReference: secretReference } : {}),
      };
      if (providerIssues(input.actor.tenantId, effectiveProvider).length) {
        return { status: "INVALID_CONFIGURATION" as const };
      }
      const same = current.display_name===p.displayName && current.issuer_url===p.configuration.issuerUrl &&
        current.client_id===p.configuration.clientId && current.redirect_uri===p.configuration.redirectUri &&
        JSON.stringify(current.scopes)===JSON.stringify(p.configuration.scopes) &&
        JSON.stringify(current.allowed_signing_algorithms)===JSON.stringify(p.configuration.allowedSigningAlgorithms) &&
        current.max_authentication_age_seconds===p.configuration.maxAuthenticationAgeSeconds &&
        current.client_authentication===p.clientAuthentication &&
        current.client_secret_reference===(secretReference ?? null);
      if (same) return { status: "NO_CHANGE" as const };
      const updated=await tx.query<ProviderRow>(
        "UPDATE helixis_oidc_provider_registrations SET display_name=$3,issuer_url=$4,client_id=$5," +
        "redirect_uri=$6,scopes=$7,allowed_signing_algorithms=$8,max_authentication_age_seconds=$9," +
        "client_authentication=$10,client_secret_reference=$11,status='DISABLED'," +
        "version=version+1,updated_at=clock_timestamp() WHERE tenant_id=$1 AND provider_id=$2 " +
        "AND version=$12 RETURNING " + providerColumns,
        [input.actor.tenantId,input.providerId,p.displayName,p.configuration.issuerUrl,
          p.configuration.clientId,p.configuration.redirectUri,p.configuration.scopes,
          p.configuration.allowedSigningAlgorithms,p.configuration.maxAuthenticationAgeSeconds,
          p.clientAuthentication,secretReference ?? null,input.expectedVersion],
      );
      if (!updated.rows[0]) return { status: "VERSION_CONFLICT" as const };
      return { status: "UPDATED" as const, provider: mapProvider(updated.rows[0]) };
    }).then((result) => {
      if (!result.ok) return result;
      if (result.value.status === "NOT_FOUND") return { ok: false, reason: "NOT_FOUND" } as const;
      if (result.value.status === "VERSION_CONFLICT") return { ok: false, reason: "VERSION_CONFLICT" } as const;
      if (result.value.status === "INVALID_CONFIGURATION") return { ok: false, reason: "INPUT_INVALID" } as const;
      if (result.value.status === "NO_CHANGE") return { ok: false, reason: "NO_CHANGE" } as const;
      return { ok: true, value: result.value } as const;
    });
  }

  async requestEnable(input: {
    actor: OidcProviderAdminActor; providerId: string; expectedVersion: number; rationale: string;
  }): Promise<AdminResult<{ status: "PENDING_APPROVAL"; provider: OidcProviderAdminView }>> {
    if (!providerIdPattern.test(input.providerId) || !Number.isSafeInteger(input.expectedVersion) ||
        input.expectedVersion < 1 || !validRationale(input.rationale)) {
      return { ok: false, reason: "INPUT_INVALID" };
    }
    const result = await this.withAdmin(input.actor,input.rationale,async (tx) => {
      const current=await this.readProvider(tx,input.actor.tenantId,input.providerId);
      if (!current) return { status:"NOT_FOUND" as const };
      if (Number(current.version)!==input.expectedVersion) return { status:"VERSION_CONFLICT" as const };
      if (current.status!=="DISABLED") return { status:"INVALID_TRANSITION" as const };
      const valid = validateInstitutionOidcProvider({
        providerId: current.provider_id, tenantId: current.tenant_id, displayName: current.display_name,
        status: "DISABLED", configuration: {
          issuerUrl:current.issuer_url,clientId:current.client_id,redirectUri:current.redirect_uri,
          scopes:current.scopes,allowedSigningAlgorithms:current.allowed_signing_algorithms as OidcClientConfiguration["allowedSigningAlgorithms"],
          maxAuthenticationAgeSeconds:current.max_authentication_age_seconds,
        },
        clientAuthentication:current.client_authentication,
        ...(current.client_secret_reference ? {clientSecretReference:current.client_secret_reference} : {}),
      });
      if (valid.length) return { status:"INVALID_TRANSITION" as const };
      const updated=await tx.query<ProviderRow>(
        "UPDATE helixis_oidc_provider_registrations SET status='PENDING_APPROVAL'," +
        "version=version+1,updated_at=clock_timestamp() WHERE tenant_id=$1 AND provider_id=$2 " +
        "AND version=$3 RETURNING " + providerColumns,
        [input.actor.tenantId,input.providerId,input.expectedVersion],
      );
      if (!updated.rows[0]) return { status:"VERSION_CONFLICT" as const };
      return { status:"PENDING_APPROVAL" as const,provider:mapProvider(updated.rows[0]) };
    });
    if (!result.ok) return result;
    if (result.value.status==="NOT_FOUND") return {ok:false,reason:"NOT_FOUND"};
    if (result.value.status==="VERSION_CONFLICT") return {ok:false,reason:"VERSION_CONFLICT"};
    if (result.value.status==="INVALID_TRANSITION") return {ok:false,reason:"INVALID_TRANSITION"};
    return {ok:true,value:result.value};
  }

  async approveEnable(input: {
    actor: OidcProviderAdminActor; providerId: string; expectedVersion: number; rationale: string;
  }): Promise<AdminResult<{ status: "ENABLED"; provider: OidcProviderAdminView }>> {
    if (!providerIdPattern.test(input.providerId) || !Number.isSafeInteger(input.expectedVersion) ||
        input.expectedVersion < 1 || !validRationale(input.rationale)) {
      return { ok: false, reason: "INPUT_INVALID" };
    }
    const result=await this.withAdmin(input.actor,input.rationale,async (tx) => {
      const current=await this.readProvider(tx,input.actor.tenantId,input.providerId);
      if (!current) return {status:"NOT_FOUND" as const};
      if (Number(current.version)!==input.expectedVersion) return {status:"VERSION_CONFLICT" as const};
      if (current.status!=="PENDING_APPROVAL") return {status:"INVALID_TRANSITION" as const};
      const requested=await tx.query<{actor_issuer:string;actor_subject:string}>(
        "SELECT actor_issuer,actor_subject FROM helixis_oidc_provider_registration_events " +
        "WHERE tenant_id=$1 AND provider_id=$2 AND provider_version=$3 AND event_type='ENABLE_REQUESTED' " +
        "ORDER BY occurred_at DESC,event_id DESC LIMIT 1",
        [input.actor.tenantId,input.providerId,input.expectedVersion],
      );
      if (!requested.rows[0]) return {status:"INVALID_TRANSITION" as const};
      if (requested.rows[0].actor_issuer===input.actor.issuer &&
          requested.rows[0].actor_subject===input.actor.subject) return {status:"SELF_APPROVAL_DENIED" as const};
      const updated=await tx.query<ProviderRow>(
        "UPDATE helixis_oidc_provider_registrations SET status='ENABLED'," +
        "version=version+1,updated_at=clock_timestamp() WHERE tenant_id=$1 AND provider_id=$2 " +
        "AND version=$3 RETURNING " + providerColumns,
        [input.actor.tenantId,input.providerId,input.expectedVersion],
      );
      if (!updated.rows[0]) return {status:"VERSION_CONFLICT" as const};
      return {status:"ENABLED" as const,provider:mapProvider(updated.rows[0])};
    });
    if (!result.ok) return result;
    if (result.value.status==="NOT_FOUND") return {ok:false,reason:"NOT_FOUND"};
    if (result.value.status==="VERSION_CONFLICT") return {ok:false,reason:"VERSION_CONFLICT"};
    if (result.value.status==="INVALID_TRANSITION") return {ok:false,reason:"INVALID_TRANSITION"};
    if (result.value.status==="SELF_APPROVAL_DENIED") return {ok:false,reason:"SELF_APPROVAL_DENIED"};
    return {ok:true,value:result.value};
  }

  async disable(input: {
    actor: OidcProviderAdminActor; providerId: string; expectedVersion: number; rationale: string;
  }): Promise<AdminResult<{ status: "DISABLED" | "NO_CHANGE"; provider?: OidcProviderAdminView }>> {
    if (!providerIdPattern.test(input.providerId) || !Number.isSafeInteger(input.expectedVersion) ||
        input.expectedVersion < 1 || !validRationale(input.rationale)) {
      return {ok:false,reason:"INPUT_INVALID"};
    }
    const result=await this.withAdmin(input.actor,input.rationale,async (tx) => {
      const current=await this.readProvider(tx,input.actor.tenantId,input.providerId);
      if (!current) return {status:"NOT_FOUND" as const};
      if (Number(current.version)!==input.expectedVersion) return {status:"VERSION_CONFLICT" as const};
      if (current.status==="DISABLED") return {status:"NO_CHANGE" as const};
      const updated=await tx.query<ProviderRow>(
        "UPDATE helixis_oidc_provider_registrations SET status='DISABLED'," +
        "version=version+1,updated_at=clock_timestamp() WHERE tenant_id=$1 AND provider_id=$2 " +
        "AND version=$3 RETURNING " + providerColumns,
        [input.actor.tenantId,input.providerId,input.expectedVersion],
      );
      if (!updated.rows[0]) return {status:"VERSION_CONFLICT" as const};
      return {status:"DISABLED" as const,provider:mapProvider(updated.rows[0])};
    });
    if (!result.ok) return result;
    if (result.value.status==="NOT_FOUND") return {ok:false,reason:"NOT_FOUND"};
    if (result.value.status==="VERSION_CONFLICT") return {ok:false,reason:"VERSION_CONFLICT"};
    if (result.value.status==="NO_CHANGE") return {ok:false,reason:"NO_CHANGE"};
    return {ok:true,value:result.value};
  }
}
