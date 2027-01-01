import type { VerifiedWebSession } from "../auth/session-security";
import { authorizeSessionPermission } from "../auth/session-security";
import { authorizeClinicalWorkspace, type ProductAccessDependencies } from "../auth/product-access";
import { syntheticSubjectRef, type SyntheticSubjectQuery } from "./synthetic-subject-access";

export type SyntheticReviewOutcome = "ACKNOWLEDGED" | "DEFERRED";
export type SyntheticReviewRationale = "CONFLICTING_SOURCES" | "INCOMPLETE_COVERAGE";
export type SyntheticReviewRequest = {facilityId:string;subjectRef:string;requestId:string;outcome:SyntheticReviewOutcome;rationaleCode:SyntheticReviewRationale};
export type SyntheticReviewHistoryEntry = {requestId:string;actorDisplayName:string;outcome:SyntheticReviewOutcome;rationaleCode:SyntheticReviewRationale;recordedAt:string};
export type SyntheticReviewResult = "CREATED" | "REPLAYED" | "CONFLICT" | "DENIED" | "STEP_UP_REQUIRED" | "INVALID" | "UNAVAILABLE";
export interface SyntheticReviewRepository {
  appendAuthorized(input:SyntheticSubjectQuery & SyntheticReviewRequest):Promise<"CREATED"|"REPLAYED"|"CONFLICT"|"DENIED">;
}

const scopeId = (value: unknown): value is string => typeof value==="string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
const uuid = (value: unknown): value is string => typeof value==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const outcome = (value: unknown): value is SyntheticReviewOutcome => value==="ACKNOWLEDGED" || value==="DEFERRED";
const rationale = (value: unknown): value is SyntheticReviewRationale => value==="CONFLICTING_SOURCES" || value==="INCOMPLETE_COVERAGE";

export function parseSyntheticReview(value:unknown):SyntheticReviewRequest|null {
  if (!value || typeof value!=="object" || Array.isArray(value)) return null;
  const v=value as Record<string,unknown>;
  if (Object.keys(v).length!==5 || !scopeId(v.facilityId) || !syntheticSubjectRef(v.subjectRef) ||
      !uuid(v.requestId) || !outcome(v.outcome) || !rationale(v.rationaleCode)) return null;
  return {facilityId:v.facilityId,subjectRef:v.subjectRef,requestId:v.requestId,outcome:v.outcome,rationaleCode:v.rationaleCode};
}

export function validateReviewHistory(value:unknown):SyntheticReviewHistoryEntry[] {
  if (!Array.isArray(value) || value.length>51) throw Error("Invalid synthetic review history.");
  return value.map(row=>{
    if (!row || typeof row!=="object" || !uuid(row.request_id) ||
      typeof row.actor_display_name!=="string" || !row.actor_display_name.trim() || row.actor_display_name.length>160 ||
      !outcome(row.outcome) || !rationale(row.rationale_code) || typeof row.recorded_at!=="string" ||
      !Number.isFinite(Date.parse(row.recorded_at))) throw Error("Invalid synthetic review history entry.");
    return {requestId:row.request_id,actorDisplayName:row.actor_display_name,outcome:row.outcome,
      rationaleCode:row.rationale_code,recordedAt:new Date(row.recorded_at).toISOString()};
  });
}

export async function submitSyntheticReview(session:VerifiedWebSession,cookie:string|undefined,tenantId:string,
  value:unknown,deps:ProductAccessDependencies & {reviews:SyntheticReviewRepository}, now:()=>number=Date.now):Promise<SyntheticReviewResult> {
  const input=parseSyntheticReview(value);
  if (!input || !scopeId(tenantId)) return "INVALID";
  if (session.revoked || !cookie || !/^[A-Za-z0-9_-]{40,64}$/.test(cookie) || !uuid(session.sessionRef)) return "DENIED";
  try {
    const access=await authorizeClinicalWorkspace(session.principal,tenantId,input.facilityId,"clinical.evidence.review",deps,now);
    if (!access.ok || !access.access.permissions.has("clinical.patient_context.read") ||
        !access.access.permissions.has("clinical.evidence.read")) return "DENIED";
    if (!authorizeSessionPermission(session,"clinical.evidence.review",now()).allowed) return "STEP_UP_REQUIRED";
    return await deps.reviews.appendAuthorized({...input,tenantId,membershipId:access.access.membership.membershipId,
      issuer:session.principal.issuer,subject:session.principal.subject,sessionRef:session.sessionRef,opaqueCookie:cookie});
  } catch {return "UNAVAILABLE";}
}
