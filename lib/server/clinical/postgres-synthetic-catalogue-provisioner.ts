import { randomUUID } from "node:crypto";
import type { AuthSqlTransaction, AuthTransactionalDatabase } from "../auth/postgres-auth-repository";
import { PostgresMedicationEvidenceRepository } from "../../domain/clinical/postgres-evidence-repository";
import { PostgresClaimProofRepository } from "../../domain/clinical/postgres-claim-proof-repository";
import { PostgresClaimProofReadRepository } from "../../domain/clinical/postgres-claim-proof-read-repository";
import { catalogueProofId as proofId, expectedSyntheticCataloguePublication, validateSyntheticCataloguePublication } from "./synthetic-catalogue-publication";
import { syntheticSubjectRef } from "./synthetic-subject-access";

type Scope = {tenantId:string; facilityId:string; subjectRef:string; caseCode:string; operatorRef:string;
  confirmation:"ISOLATED_SYNTHETIC_DATABASE"};
type Assignment = Scope & {membershipId:string; expiresAt:string};
type Revocation = Scope & {membershipId:string};
const scopeId = (value:unknown):value is string => typeof value==="string" && value.trim()===value && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);

function assertScope(input:Scope) {
  if (input.confirmation!=="ISOLATED_SYNTHETIC_DATABASE" || !scopeId(input.tenantId) ||
      !scopeId(input.facilityId) || !scopeId(input.operatorRef) || !syntheticSubjectRef(input.subjectRef))
    throw Error("Explicit isolated synthetic scope is required.");
  return expectedSyntheticCataloguePublication(input.caseCode);
}

async function lockCase(tx:AuthSqlTransaction,input:Scope) {
  await tx.query("SELECT set_config('helixis.tenant_id',$1,true)",[input.tenantId]);
  const row=await tx.query<{case_code:string;facility_id:string;status:string}>(
    "SELECT case_code,facility_id,status FROM public.helixis_synthetic_clinical_subjects WHERE tenant_id=$1 AND subject_ref=$2 FOR UPDATE",
    [input.tenantId,input.subjectRef]);
  if (row.rows.length!==1 || row.rows[0].case_code!==input.caseCode ||
      row.rows[0].facility_id!==input.facilityId || row.rows[0].status!=="ACTIVE")
    throw Error("Active exact synthetic catalogue case is required.");
}

const align = <T extends {id:string}>(actual:T[],expected:T[]):T[] => {
  const byId=new Map(actual.map(item=>[item.id,item]));
  if (actual.length!==expected.length || byId.size!==actual.length) throw Error("Persisted catalogue evidence differs.");
  return expected.map(item=>{
    const match=byId.get(item.id);
    if (!match) throw Error("Persisted catalogue evidence differs.");
    return match;
  });
};

/** Trusted operator with independently approved disposable staging credentials.
 * No web endpoint calls this function. No arbitrary evidence input is accepted.
 * The caller's transaction adapter must pin a connection and rollback on error. */
export async function provisionSyntheticCatalogueCase(db:AuthTransactionalDatabase,input:Scope):Promise<"PUBLISHED"|"ALREADY_PUBLISHED"> {
  const expected=assertScope(input);
  const scope={tenantId:input.tenantId,subjectRef:input.subjectRef};
  return db.transaction(async tx=>{
    await tx.query("SELECT set_config('helixis.tenant_id',$1,true)",[input.tenantId]);
    const active=await tx.query(`SELECT 1 FROM public.helixis_organization_facilities f
      JOIN public.helixis_organizations o ON o.tenant_id=f.tenant_id
      WHERE f.tenant_id=$1 AND f.facility_id=$2 AND f.status='ACTIVE' AND o.status='ACTIVE'`,[input.tenantId,input.facilityId]);
    if (active.rows.length!==1) throw Error("Active synthetic facility is required.");
    await tx.query(`INSERT INTO public.helixis_synthetic_clinical_subjects(tenant_id,facility_id,subject_ref,case_code,status)
      VALUES($1,$2,$3,$4,'ACTIVE') ON CONFLICT (tenant_id,subject_ref) DO NOTHING`,
      [input.tenantId,input.facilityId,input.subjectRef,input.caseCode]);
    await lockCase(tx,input);
    const existing=await tx.query<{snapshot:unknown}>(
      "SELECT snapshot FROM public.helixis_synthetic_catalogue_publications WHERE tenant_id=$1 AND subject_ref=$2",
      [scope.tenantId,scope.subjectRef]);
    const pinned={transaction:<T>(work:(transaction:typeof tx)=>Promise<T>)=>work(tx)};
    const evidenceRepo=new PostgresMedicationEvidenceRepository(pinned);
    const proofRepo=new PostgresClaimProofRepository(pinned);
    const proofRead=new PostgresClaimProofReadRepository(pinned);
    async function readBack() {
      const stored=await evidenceRepo.read(scope);
      const evidence={
        sources:align(stored.sources,expected.evidence.sources),
        assertions:align(stored.assertions,expected.evidence.assertions),
        coverage:align(stored.coverage,expected.evidence.coverage),
      };
      const claims=await Promise.all(expected.claims.map(async entry=>{
        const result=await proofRead.get({...scope,proofId:proofId(entry.claim.id)});
        if (!result || result.evaluatedAt!==expected.evaluatedAt) throw Error("Synthetic catalogue proof not persisted.");
        return {claim:result.claim,proof:result.proof};
      }));
      const listed=await proofRead.list({...scope,limit:expected.claims.length+1});
      if (listed.length!==claims.length) throw Error("Unexpected persisted catalogue proof.");
      return validateSyntheticCataloguePublication({...expected,evidence,claims},input.caseCode);
    }
    if(existing.rows.length) {
      validateSyntheticCataloguePublication(existing.rows[0].snapshot,input.caseCode);
      await readBack();
      const links=await tx.query<{proof_id:string;claim_id:string}>(
        "SELECT proof_id,claim_id FROM public.helixis_synthetic_catalogue_proof_links WHERE tenant_id=$1 AND subject_ref=$2",
        [scope.tenantId,scope.subjectRef]);
      if(links.rows.length!==expected.claims.length || expected.claims.some(c=>!links.rows.some(l=>l.claim_id===c.claim.id && l.proof_id===proofId(c.claim.id))))
        throw Error("Synthetic catalogue proof links differ.");
      return "ALREADY_PUBLISHED";
    }
    const prior=await evidenceRepo.read(scope);
    if(prior.sources.length||prior.assertions.length||prior.coverage.length||(await proofRead.list({...scope,limit:1})).length)
      throw Error("Unpublished case contains existing clinical data.");
    for(const source of expected.evidence.sources) await evidenceRepo.append({...scope,source,
      assertions:expected.evidence.assertions.filter(a=>a.source.id===source.id),
      coverage:expected.evidence.coverage.filter(c=>c.sourceId===source.id)});
    for(const entry of expected.claims)
      await proofRepo.append({...scope,proofId:proofId(entry.claim.id),claim:entry.claim,proof:entry.proof});
    const publication=await readBack();
    await tx.query(`INSERT INTO public.helixis_synthetic_catalogue_publications(tenant_id,subject_ref,case_code,snapshot,operator_ref)
      VALUES($1,$2,$3,$4::jsonb,$5)`,[scope.tenantId,scope.subjectRef,input.caseCode,JSON.stringify(publication),input.operatorRef]);
    for(const entry of publication.claims) await tx.query(
      "INSERT INTO public.helixis_synthetic_catalogue_proof_links(tenant_id,subject_ref,proof_id,claim_id) VALUES($1,$2,$3,$4)",
      [scope.tenantId,scope.subjectRef,proofId(entry.claim.id),entry.claim.id]);
    return "PUBLISHED";
  });
}

async function recordGrant(tx:AuthSqlTransaction,input:Scope & {membershipId:string},type:"ASSIGNED"|"REVOKED",row:{valid_from:Date|string;expires_at:Date|string}) {
  await tx.query(`INSERT INTO public.helixis_synthetic_catalogue_grant_events
    (tenant_id,subject_ref,case_code,facility_id,membership_id,event_id,event_type,operator_ref,valid_from,expires_at)
    VALUES($1,$2,$3,$4,$5,$6::uuid,$7,$8,$9,$10)`,
    [input.tenantId,input.subjectRef,input.caseCode,input.facilityId,input.membershipId,randomUUID(),type,input.operatorRef,row.valid_from,row.expires_at]);
}

/** A separate, explicit operation: publishing a case never grants access. */
export async function assignSyntheticCatalogueCase(db:AuthTransactionalDatabase,input:Assignment):Promise<"ASSIGNED"> {
  assertScope(input);
  if (!scopeId(input.membershipId)||typeof input.expiresAt!=="string"||!Number.isFinite(Date.parse(input.expiresAt))||new Date(input.expiresAt).toISOString()!==input.expiresAt)
    throw Error("Explicit membership and expiry are required.");
  return db.transaction(async tx=>{
    await lockCase(tx,input);
    const pub=await tx.query<{snapshot:unknown}>("SELECT snapshot FROM public.helixis_synthetic_catalogue_publications WHERE tenant_id=$1 AND subject_ref=$2",
      [input.tenantId,input.subjectRef]);
    if(pub.rows.length!==1) throw Error("Published synthetic catalogue case is required.");
    validateSyntheticCataloguePublication(pub.rows[0].snapshot,input.caseCode);
    const granted=await tx.query<{valid_from:Date|string;expires_at:Date|string}>(`
      INSERT INTO public.helixis_synthetic_clinical_subject_grants(tenant_id,subject_ref,facility_id,membership_id,valid_from,expires_at)
      SELECT m.tenant_id,$2,$3,m.membership_id,statement_timestamp(),$5::timestamptz
      FROM public.helixis_organization_memberships m
      JOIN public.helixis_organizations o ON o.tenant_id=m.tenant_id
      JOIN public.helixis_membership_facilities mf ON mf.tenant_id=m.tenant_id AND mf.membership_id=m.membership_id AND mf.facility_id=$3
      JOIN public.helixis_organization_facilities f ON f.tenant_id=mf.tenant_id AND f.facility_id=mf.facility_id
      WHERE m.tenant_id=$1 AND m.membership_id=$4 AND o.status='ACTIVE' AND m.status='ACTIVE' AND f.status='ACTIVE'
        AND $5::timestamptz>statement_timestamp() AND $5::timestamptz<=statement_timestamp()+interval '30 days'
        AND EXISTS(SELECT 1 FROM public.helixis_membership_roles mr JOIN public.helixis_organization_roles r
          ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id
          WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id AND r.status='ACTIVE' AND 'clinical.patient_context.read'=ANY(r.permissions))
        AND EXISTS(SELECT 1 FROM public.helixis_membership_roles mr JOIN public.helixis_organization_roles r
          ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id
          WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id AND r.status='ACTIVE' AND 'clinical.evidence.read'=ANY(r.permissions))
        AND NOT EXISTS(SELECT 1 FROM public.helixis_membership_roles mr JOIN public.helixis_organization_roles r
          ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id
          WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id AND r.status<>'ACTIVE')
      ON CONFLICT (tenant_id,subject_ref,membership_id) DO UPDATE SET
        valid_from=excluded.valid_from,expires_at=excluded.expires_at,revoked_at=NULL
      WHERE helixis_synthetic_clinical_subject_grants.revoked_at IS NOT NULL OR helixis_synthetic_clinical_subject_grants.expires_at<=statement_timestamp()
      RETURNING valid_from,expires_at`,[input.tenantId,input.subjectRef,input.facilityId,input.membershipId,input.expiresAt]);
    if(granted.rows.length!==1) throw Error("Assignment denied or an active grant already exists.");
    await recordGrant(tx,input,"ASSIGNED",granted.rows[0]);
    return "ASSIGNED" as const;
  });
}

export async function revokeSyntheticCatalogueCase(db:AuthTransactionalDatabase,input:Revocation):Promise<"REVOKED"> {
  assertScope(input);
  if(!scopeId(input.membershipId)) throw Error("Explicit membership is required.");
  return db.transaction(async tx=>{
    await lockCase(tx,input);
    const revoked=await tx.query<{valid_from:Date|string;expires_at:Date|string}>(`
      UPDATE public.helixis_synthetic_clinical_subject_grants SET revoked_at=statement_timestamp()
      WHERE tenant_id=$1 AND subject_ref=$2 AND facility_id=$3 AND membership_id=$4 AND revoked_at IS NULL
      RETURNING valid_from,expires_at`,[input.tenantId,input.subjectRef,input.facilityId,input.membershipId]);
    if(revoked.rows.length!==1) throw Error("No unrevoked exact grant.");
    await recordGrant(tx,input,"REVOKED",revoked.rows[0]);
    return "REVOKED" as const;
  });
}
