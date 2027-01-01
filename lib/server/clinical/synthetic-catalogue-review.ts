import type { VerifiedWebSession } from "../auth/session-security";
import { authorizeSessionPermission } from "../auth/session-security";
import { authorizeClinicalWorkspace, type ProductAccessDependencies } from "../auth/product-access";
import { syntheticSubjectRef, type SyntheticSubjectQuery } from "./synthetic-subject-access";
import type { MedicationStatusAssertion } from "../../domain/clinical/medication";
import type { SyntheticReviewResult } from "./synthetic-review";

export type CatalogueReviewOutcome="ACKNOWLEDGED"|"DEFERRED"|"CORRECTION_PROPOSED"|"ESCALATED";
export type CatalogueReviewRationale="REVIEW_COMPLETED"|"CONFLICTING_SOURCES"|"INCOMPLETE_COVERAGE"|"STALE_EVIDENCE"|"PROVENANCE_CONCERN"|"SOURCE_ASSERTION_DISPUTED";
export type CatalogueReviewRequest={facilityId:string;subjectRef:string;proofId:string;requestId:string;
  supersedesRequestId:string|null;outcome:CatalogueReviewOutcome;rationaleCode:CatalogueReviewRationale;
  correctionAssertionId:string|null;proposedStatus:MedicationStatusAssertion|null};
export type CatalogueReviewEntry=Omit<CatalogueReviewRequest,"facilityId"|"subjectRef">&{reviewSequence:number;actorDisplayName:string;recordedAt:string};
export type CatalogueReviewSummary={proofId:string;reviewerCount:number;disagreement:boolean;escalated:boolean;correctionProposed:boolean};
export interface CatalogueReviewRepository {
  appendAuthorized(input:SyntheticSubjectQuery & CatalogueReviewRequest):Promise<"CREATED"|"REPLAYED"|"CONFLICT"|"DENIED">;
}
const scope=(v:unknown):v is string=>typeof v==="string"&&v.trim()===v&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);
const uuid=(v:unknown):v is string=>typeof v==="string"&&v.length===36&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
export const catalogueReviewProofId=(v:unknown):v is string=>typeof v==="string"&&v.length<=64&&v.trim()===v&&/^CAT-(0[1-9]|[12][0-9]|30)-g[1-3]-claim-proof-v2$/.test(v);
const assertionId=(v:unknown):v is string=>typeof v==="string"&&v.trim()===v&&/^CAT-(0[1-9]|[12][0-9]|30)-g[1-3]-a[1-3]$/.test(v);
const outcomes=new Set<CatalogueReviewOutcome>(["ACKNOWLEDGED","DEFERRED","CORRECTION_PROPOSED","ESCALATED"]);
const reasons=new Set<CatalogueReviewRationale>(["REVIEW_COMPLETED","CONFLICTING_SOURCES","INCOMPLETE_COVERAGE","STALE_EVIDENCE","PROVENANCE_CONCERN","SOURCE_ASSERTION_DISPUTED"]);
const statuses=new Set<MedicationStatusAssertion>(["ACTIVE","STOPPED","ON_HOLD","UNKNOWN"]);

export function parseCatalogueReview(value:unknown):CatalogueReviewRequest|null {
  if(!value||typeof value!=="object"||Array.isArray(value))return null;
  const v=value as Record<string,unknown>;
  if(Object.keys(v).length!==9||!scope(v.facilityId)||!syntheticSubjectRef(v.subjectRef)||
     !catalogueReviewProofId(v.proofId)||!uuid(v.requestId)||
     (v.supersedesRequestId!==null&&!uuid(v.supersedesRequestId))||v.supersedesRequestId===v.requestId||
     !outcomes.has(v.outcome as CatalogueReviewOutcome)||!reasons.has(v.rationaleCode as CatalogueReviewRationale))return null;
  const correction=v.outcome==="CORRECTION_PROPOSED";
  if(correction) {
    if(v.rationaleCode!=="SOURCE_ASSERTION_DISPUTED"||!assertionId(v.correctionAssertionId)||
      !statuses.has(v.proposedStatus as MedicationStatusAssertion))return null;
  }else if(v.correctionAssertionId!==null||v.proposedStatus!==null||v.rationaleCode==="SOURCE_ASSERTION_DISPUTED")return null;
  if(v.outcome!=="ACKNOWLEDGED"&&v.rationaleCode==="REVIEW_COMPLETED")return null;
  return v as CatalogueReviewRequest;
}

export function parseCatalogueReviewEntries(value:unknown,publication:import("./synthetic-catalogue-publication").SyntheticCataloguePublication):CatalogueReviewEntry[] {
  if(!Array.isArray(value)||value.length>51)throw Error("Invalid catalogue assessment history.");
  const proofIds=new Map(publication.claims.map(c=>[c.claim.id+"-proof-v2",c]));
  return value.map(row=>{
    if(!row||typeof row!=="object"||typeof row.actor_display_name!=="string"||!row.actor_display_name.trim()||row.actor_display_name.length>160||
       !Number.isSafeInteger(row.review_sequence)||row.review_sequence<1||typeof row.recorded_at!=="string"||!Number.isFinite(Date.parse(row.recorded_at)))throw Error("Invalid catalogue assessment entry.");
    const v=parseCatalogueReview({facilityId:"validated",subjectRef:"synthetic-00000000-0000-4000-8000-000000000000",proofId:row.proof_id,
      requestId:row.request_id,supersedesRequestId:row.supersedes_request_id,outcome:row.outcome,rationaleCode:row.rationale_code,
      correctionAssertionId:row.correction_assertion_id,proposedStatus:row.proposed_status});
    if(!v||(row.review_sequence===1)!==(v.supersedesRequestId===null))throw Error("Invalid catalogue assessment entry.");
    const claim=proofIds.get(v.proofId);
    if(!claim||(v.correctionAssertionId&&!claim.proof.evidenceAssertionIds.includes(v.correctionAssertionId)))throw Error("Assessment proof or citation does not match publication.");
    if(v.correctionAssertionId&&publication.evidence.assertions.find(a=>a.id===v.correctionAssertionId)?.assertedStatus===v.proposedStatus)
      throw Error("Correction proposal must differ from the original reported status.");
    const {facilityId:_facility,subjectRef:_subject,...entry}=v;
    return {...entry,reviewSequence:row.review_sequence,actorDisplayName:row.actor_display_name,recordedAt:new Date(row.recorded_at).toISOString()};
  });
}

export function parseCatalogueReviewSummary(value:unknown,publication:import("./synthetic-catalogue-publication").SyntheticCataloguePublication):CatalogueReviewSummary[] {
  if(!Array.isArray(value)||value.length>publication.claims.length)throw Error("Invalid catalogue assessment summary.");
  const ids=new Set(publication.claims.map(item=>item.claim.id+"-proof-v2"));
  const seen=new Set<string>();
  return value.map(row=>{
    if(!row||!catalogueReviewProofId(row.proof_id)||!ids.has(row.proof_id)||seen.has(row.proof_id)||
      !Number.isSafeInteger(row.reviewer_count)||row.reviewer_count<1||
      typeof row.disagreement!=="boolean"||typeof row.escalated!=="boolean"||typeof row.correction_proposed!=="boolean")throw Error("Invalid catalogue assessment summary.");
    seen.add(row.proof_id);
    return {proofId:row.proof_id,reviewerCount:row.reviewer_count,disagreement:row.disagreement,escalated:row.escalated,correctionProposed:row.correction_proposed};
  });
}

export async function submitCatalogueReview(session:VerifiedWebSession,cookie:string|undefined,tenantId:string,
  value:unknown,deps:ProductAccessDependencies & {reviews:CatalogueReviewRepository},now:()=>number=Date.now):Promise<SyntheticReviewResult>{
  const input=parseCatalogueReview(value);
  if(!input||!scope(tenantId))return "INVALID";
  if(session.revoked||!cookie||!/^[A-Za-z0-9_-]{40,64}$/.test(cookie)||!uuid(session.sessionRef))return "DENIED";
  try{
    const access=await authorizeClinicalWorkspace(session.principal,tenantId,input.facilityId,"clinical.evidence.review",deps,now);
    if(!access.ok||!access.access.permissions.has("clinical.patient_context.read")||!access.access.permissions.has("clinical.evidence.read"))return "DENIED";
    if(!authorizeSessionPermission(session,"clinical.evidence.review",now()).allowed)return "STEP_UP_REQUIRED";
    return await deps.reviews.appendAuthorized({...input,tenantId,membershipId:access.access.membership.membershipId,
      issuer:session.principal.issuer,subject:session.principal.subject,sessionRef:session.sessionRef,opaqueCookie:cookie});
  }catch{return "UNAVAILABLE";}
}
