import { createHash } from "node:crypto";
import { transitionIntegrationRegistration, type IntegrationLifecycleState } from "../../domain/integration/integration-registry";
import { eventFingerprint } from "../../domain/integration/postgres-integration-registry-repository";
import { syntheticSourceContract as source } from "./synthetic-source-artifact";
import { authorizeIntegrationConsole, type ProductAccessDependencies } from "../auth/product-access";
import type { AuthTransactionalDatabase } from "../auth/postgres-auth-repository";
import type { VerifiedWebSession } from "../auth/session-security";

const id = (s:unknown):s is string => typeof s==="string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(s);
export type Command = {registrationId:string;action:"SUSPEND"|"RESUME";version:number;requestId:string};
export function parseCommand(value:unknown):Command|null {
  if (!value || typeof value!=="object" || Array.isArray(value)) return null;
  const v=value as Record<string,unknown>;
  if (Object.keys(v).length!==4 || !id(v.registrationId) || (v.action!=="SUSPEND" && v.action!=="RESUME") ||
      typeof v.version!=="number" || !Number.isSafeInteger(v.version) || v.version<1 || v.version>=2147483647 ||
      typeof v.requestId!=="string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v.requestId)) return null;
  return {registrationId:v.registrationId,action:v.action,version:v.version,requestId:v.requestId};
}
type Activity={at:string;event:string;receipt:string};
type Row={registration_id:string;state:IntegrationLifecycleState;version:number;created_at:Date;updated_at:Date;
  can_manage:boolean;can_sync:boolean;can_audit:boolean;authorized:boolean;activity:Activity[]|null};
type Result={status:"OK";rows:Row[];truncated:boolean}|{status:"DENIED"|"CONFLICT"|"INVALID"|"UPDATED"|"UNAVAILABLE"};

// Resolve current permissions again inside the listing and the actual INSERT.
const scope = `WITH eligible AS (
  SELECT m.tenant_id,m.membership_id,f.facility_id,array_agg(DISTINCT perm) AS rights
  FROM public.helixis_organization_memberships m
  JOIN public.helixis_organizations o ON o.tenant_id=m.tenant_id
  JOIN public.helixis_membership_facilities mf ON mf.tenant_id=m.tenant_id AND mf.membership_id=m.membership_id
  JOIN public.helixis_organization_facilities f ON f.tenant_id=m.tenant_id AND f.facility_id=mf.facility_id
  JOIN public.helixis_web_sessions w ON w.issuer=m.issuer AND w.subject=m.subject
  JOIN public.helixis_membership_roles mr ON mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id
  JOIN public.helixis_organization_roles role_row ON role_row.tenant_id=m.tenant_id AND role_row.role_id=mr.role_id
  CROSS JOIN LATERAL unnest(role_row.permissions) AS perms(perm)
  WHERE m.tenant_id=$1 AND f.facility_id=$2 AND m.membership_id=$3
    AND m.issuer=$4 AND m.subject=$5 AND w.session_ref=$6::uuid AND w.session_token_digest=$7
    AND w.revoked_at IS NULL AND w.expires_at>statement_timestamp() AND w.token_expires_at>statement_timestamp()
    AND o.status='ACTIVE' AND m.status='ACTIVE' AND f.status='ACTIVE' AND role_row.status='ACTIVE'
    AND NOT EXISTS (SELECT 1 FROM public.helixis_membership_roles x JOIN public.helixis_organization_roles y
      ON y.tenant_id=x.tenant_id AND y.role_id=x.role_id WHERE x.tenant_id=m.tenant_id
      AND x.membership_id=m.membership_id AND y.status<>'ACTIVE')
  GROUP BY m.tenant_id,m.membership_id,f.facility_id
), scoped AS (
  SELECT r.tenant_id,r.registration_id,r.created_at,l.to_state AS state,l.state_version AS version,l.occurred_at AS updated_at,
    'integration.registry.manage'=ANY(e.rights) AND $11::boolean AS can_manage,
    'integration.sync.read'=ANY(e.rights) AND $12::boolean AS can_sync,
    'integration.audit.read'=ANY(e.rights) AND $13::boolean AS can_audit,
    EXISTS (SELECT 1 FROM public.helixis_institution_connection_authorizations a
      WHERE a.tenant_id=r.tenant_id AND a.registration_id=r.registration_id AND a.artifact_digest=$14
        AND a.effective_at<=statement_timestamp() AND a.expires_at>statement_timestamp()
        AND (SELECT ae.to_status FROM public.helixis_institution_connection_authorization_events ae
          WHERE ae.tenant_id=a.tenant_id AND ae.authorization_id=a.authorization_id ORDER BY ae.state_version DESC LIMIT 1)='AUTHORIZED') AS authorized
  FROM eligible e JOIN public.helixis_integration_registrations r ON r.tenant_id=e.tenant_id
  JOIN LATERAL (SELECT to_state,state_version,occurred_at FROM public.helixis_integration_lifecycle_events
    WHERE tenant_id=r.tenant_id AND registration_id=r.registration_id ORDER BY state_version DESC LIMIT 1) l ON true
  WHERE 'integration.registry.read'=ANY(e.rights) AND r.environment='SANDBOX' AND r.organization_ref=e.tenant_id
    AND r.facility_refs=ARRAY[e.facility_id] AND r.publisher_ref=$8 AND r.integration_ref=$9 AND r.connector_version=$10
    AND r.registration_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'
)`;

export async function sandboxConsole(session:VerifiedWebSession,cookie:string|undefined,tenantId:string,facilityId:string,
  deps:ProductAccessDependencies & {database:AuthTransactionalDatabase}, mutation?:unknown):Promise<Result> {
  const cmd=mutation===undefined?null:parseCommand(mutation);
  if (!id(tenantId)||!id(facilityId)||(mutation!==undefined&&!cmd)) return {status:"INVALID"};
  if (!cookie || session.revoked || !/^[A-Za-z0-9_-]{40,64}$/.test(cookie)) return {status:"DENIED"};
  try {
    const access=await authorizeIntegrationConsole(session.principal,tenantId,facilityId,"integration.registry.read",deps);
    if (!access.ok) return {status:"DENIED"};
    const {membership,permissions}=access.access;
    if (cmd&&!permissions.has("integration.registry.manage")) return {status:"DENIED"};
    const params=[tenantId,facilityId,membership.membershipId,session.principal.issuer,session.principal.subject,
      session.sessionRef,createHash("sha256").update(cookie).digest("hex"),source.publisherRef,source.integrationRef,
      source.connectorVersion,permissions.has("integration.registry.manage"),permissions.has("integration.sync.read"),
      permissions.has("integration.audit.read"),source.artifactDigest];
    return await deps.database.transaction<Result>(async tx=>{
      await tx.query("SELECT set_config('helixis.tenant_id',$1,true)",[tenantId]);
      if (!cmd) {
        const result=await tx.query<Row>(`${scope}
          SELECT s.registration_id,s.state,s.version,s.created_at,s.updated_at,s.can_manage,s.can_sync,s.can_audit,s.authorized,
            CASE WHEN s.can_sync THEN (SELECT jsonb_agg(to_jsonb(h) ORDER BY h.at DESC,h.receipt)
              FROM (SELECT r.received_at AS at, r.receipt_id AS receipt,
                COALESCE((SELECT ev.event_type FROM public.helixis_import_events ev
                  WHERE ev.tenant_id=r.tenant_id AND ev.import_id=r.import_id AND ev.receipt_id=r.receipt_id
                  ORDER BY ev.sequence DESC LIMIT 1),'RECEIVED') AS event
                FROM public.helixis_source_receipts r WHERE r.tenant_id=s.tenant_id AND r.integration_registration_id=s.registration_id
                  AND r.artifact_digest=$14 AND r.receipt_id ~ '^synthetic-receipt-[0-9a-f]{64}$'
                ORDER BY r.received_at DESC,r.receipt_id LIMIT CASE WHEN s.can_audit THEN 10 ELSE 1 END) h)
              ELSE NULL END AS activity
          FROM scoped s ORDER BY s.registration_id LIMIT 51`,params);
        return {status:"OK",truncated:result.rows.length>50,rows:result.rows.slice(0,50).map(row=>({...row,
          activity:row.can_sync && row.activity ? row.activity.map(a=>({...a,receipt:row.can_audit?a.receipt:""})):null}))};
      }
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[tenantId+":"+cmd.registrationId]);
      const prior=await tx.query<Row & {prior_key:string;prior_actor:string;prior_action:string}>(`${scope}
        SELECT s.*,e.idempotency_key AS prior_key,e.actor_ref AS prior_actor,e.event_type AS prior_action
        FROM scoped s LEFT JOIN public.helixis_integration_lifecycle_events e
        ON e.tenant_id=s.tenant_id AND e.registration_id=s.registration_id AND e.state_version=$16
        WHERE s.registration_id=$15 AND s.can_manage`,[...params,cmd.registrationId,cmd.version+1]);
      const row=prior.rows[0];
      if (!row) return {status:"DENIED"};
      const actorRef="member:"+membership.membershipId;
      if (row.version!==cmd.version) return {status:row.prior_key===cmd.requestId && row.prior_actor===actorRef &&
        row.prior_action===cmd.action ? "UPDATED":"CONFLICT"};
      if (row.state!==(cmd.action==="SUSPEND"?"ACTIVE":"SUSPENDED") || (cmd.action==="RESUME"&&!row.authorized)) return {status:"CONFLICT"};
      const {event}=transitionIntegrationRegistration({
        tenantId,registrationId:cmd.registrationId,organizationRef:tenantId,facilityRefs:[facilityId],
        publisherRef:source.publisherRef,integrationRef:source.integrationRef,connectorVersion:source.connectorVersion,
        environment:"SANDBOX",state:row.state,stateVersion:row.version,createdAt:row.created_at.toISOString(),updatedAt:row.updated_at.toISOString(),
      },{action:cmd.action,expectedStateVersion:cmd.version,idempotencyKey:cmd.requestId,reason:"Facility sandbox console "+cmd.action},
        {actorRef,tenantId,organizationRefs:[tenantId],facilityRefs:[facilityId],capabilities:["INTEGRATION_MANAGE"]},new Date().toISOString());
      const inserted=await tx.query(`${scope}
        INSERT INTO public.helixis_integration_lifecycle_events
          (tenant_id,registration_id,event_id,event_type,from_state,to_state,state_version,actor_ref,idempotency_key,reason,request_fingerprint,occurred_at)
        SELECT tenant_id,registration_id,$16,$17,state,$18,version+1,$19,$20,$21,$22,$23::timestamptz
        FROM scoped WHERE registration_id=$15 AND can_manage AND version=$24 AND ($17='SUSPEND' OR authorized)
        ON CONFLICT DO NOTHING RETURNING registration_id`,[...params,cmd.registrationId,cmd.registrationId+":"+event.stateVersion,
          event.action,event.toState,actorRef,cmd.requestId,event.reason,eventFingerprint(event),event.occurredAt,cmd.version]);
      return {status:inserted.rows.length?"UPDATED":"CONFLICT"};
    });
  } catch {return {status:"UNAVAILABLE"};}
}
