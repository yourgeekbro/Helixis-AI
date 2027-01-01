import type { AuthTransactionalDatabase } from "../auth/postgres-auth-repository";
import type { SyntheticSubjectQuery } from "./synthetic-subject-access";
import { syntheticCaseAuthorizationSql, syntheticCaseParameters } from "./synthetic-case-authorization-sql";
import { expectedSyntheticPublication } from "./synthetic-evidence-publication";
import type { SyntheticReviewRepository, SyntheticReviewRequest } from "./synthetic-review";

// The actual INSERT rechecks the exact live session, MFA, grant, permissions,
// and exact fixed publication in the same SQL statement. No raw clinical grants.
const eligiblePublication = `${syntheticCaseAuthorizationSql}, reviewable AS (
  SELECT e.*,p.proof_id FROM authorized_cases e
  JOIN public.helixis_synthetic_evidence_publications p
    ON p.tenant_id=e.tenant_id AND p.subject_ref=e.subject_ref
  WHERE $8::text IS NOT NULL AND e.can_read_evidence AND e.can_review AND e.recent_mfa
    AND e.case_code='MEDICATION_RECONCILIATION_V1' AND p.case_code=e.case_code AND p.snapshot=$9::jsonb
)`;

export class PostgresSyntheticReviewRepository implements SyntheticReviewRepository {
  constructor(private readonly database:AuthTransactionalDatabase) {}
  async appendAuthorized(input:SyntheticSubjectQuery & SyntheticReviewRequest):Promise<"CREATED"|"REPLAYED"|"CONFLICT"|"DENIED"> {
    return this.database.transaction(async tx=>{
      await tx.query("SELECT set_config('helixis.tenant_id',$1,true)",[input.tenantId]);
      const params=[...syntheticCaseParameters(input),JSON.stringify(expectedSyntheticPublication())];
      const inserted=await tx.query<{request_id:string}>(`${eligiblePublication}
        INSERT INTO public.helixis_synthetic_review_events
          (tenant_id,subject_ref,proof_id,facility_id,membership_id,actor_issuer,actor_subject,actor_display_name,request_id,outcome,rationale_code)
        SELECT tenant_id,subject_ref,proof_id,facility_id,membership_id,issuer,subject,display_name,$10::uuid,$11,$12
        FROM reviewable WHERE true ON CONFLICT DO NOTHING RETURNING request_id`,[...params,input.requestId,input.outcome,input.rationaleCode]);
      if (inserted.rows.length===1) return "CREATED";
      // A concurrent winner is visible in the following READ COMMITTED
      // statement. Reauthorize before reading existing own review metadata.
      const existing=await tx.query<{request_id:string|null;outcome:string|null;rationale_code:string|null}>(`${eligiblePublication}
        SELECT r.request_id,r.outcome,r.rationale_code FROM reviewable e
        LEFT JOIN public.helixis_synthetic_review_events r ON r.tenant_id=e.tenant_id AND r.subject_ref=e.subject_ref
          AND r.actor_issuer=e.issuer AND r.actor_subject=e.subject`,params);
      if (!existing.rows.length) return "DENIED";
      const row=existing.rows[0];
      return row.request_id===input.requestId && row.outcome===input.outcome && row.rationale_code===input.rationaleCode
        ? "REPLAYED" : "CONFLICT";
    });
  }
}
