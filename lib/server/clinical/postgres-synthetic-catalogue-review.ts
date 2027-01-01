import type { AuthTransactionalDatabase } from "../auth/postgres-auth-repository";
import { syntheticCaseAuthorizationSql,syntheticCaseParameters } from "./synthetic-case-authorization-sql";
import { catalogueProofId,validateSyntheticCataloguePublication } from "./synthetic-catalogue-publication";
import type { CatalogueReviewRepository,CatalogueReviewRequest } from "./synthetic-catalogue-review";
import { parseCatalogueReview } from "./synthetic-catalogue-review";
import type { SyntheticSubjectQuery } from "./synthetic-subject-access";

const authorized=`${syntheticCaseAuthorizationSql}, eligible_publication AS (
 SELECT e.*,p.snapshot FROM authorized_cases e
 JOIN public.helixis_synthetic_catalogue_publications p ON p.tenant_id=e.tenant_id AND p.subject_ref=e.subject_ref AND p.case_code=e.case_code
 WHERE $8::text IS NOT NULL AND e.can_read_evidence AND e.can_review AND e.recent_mfa
)`;
const bound=`${authorized}, reviewable AS(
 SELECT * FROM eligible_publication WHERE snapshot=$9::jsonb AND case_code=$10
)`;

export class PostgresSyntheticCatalogueReviewRepository implements CatalogueReviewRepository{
  constructor(private readonly database:AuthTransactionalDatabase){}
  async appendAuthorized(input:SyntheticSubjectQuery & CatalogueReviewRequest):Promise<"CREATED"|"REPLAYED"|"CONFLICT"|"DENIED">{
    const {facilityId,subjectRef,proofId,requestId,supersedesRequestId,outcome,rationaleCode,correctionAssertionId,proposedStatus}=input;
    if(!parseCatalogueReview({facilityId,subjectRef,proofId,requestId,supersedesRequestId,outcome,rationaleCode,correctionAssertionId,proposedStatus}))return "DENIED";
    return this.database.transaction(async tx=>{
      await tx.query("SELECT set_config('helixis.tenant_id',$1,true)",[input.tenantId]);
      const auth=syntheticCaseParameters(input);
      const selected=await tx.query<{case_code:string;snapshot:unknown}>(`${authorized} SELECT case_code,snapshot FROM eligible_publication`,auth);
      if(selected.rows.length!==1)return "DENIED";
      const row=selected.rows[0];
      const publication=validateSyntheticCataloguePublication(row.snapshot,row.case_code);
      const claim=publication.claims.find(item=>catalogueProofId(item.claim.id)===proofId);
      if(!claim)return "DENIED";
      if(correctionAssertionId){
        const original=publication.evidence.assertions.find(item=>item.id===correctionAssertionId);
        if(!original||!claim.proof.evidenceAssertionIds.includes(correctionAssertionId)||original.assertedStatus===proposedStatus)return "DENIED";
      }
      const params=[...auth,JSON.stringify(publication),row.case_code,proofId,requestId,supersedesRequestId,outcome,rationaleCode,correctionAssertionId,proposedStatus];
      // Reauthorize and bind the exact immutable publication in the INSERT itself.
      // The unique actor/proof sequence and predecessor constraints serialize
      // concurrent submissions without mutating history.
      const inserted=await tx.query<{request_id:string}>(`${bound}
        INSERT INTO public.helixis_synthetic_catalogue_review_events
          (tenant_id,subject_ref,proof_id,facility_id,membership_id,actor_issuer,actor_subject,actor_display_name,
           request_id,review_sequence,supersedes_request_id,outcome,rationale_code,correction_assertion_id,proposed_status)
        SELECT e.tenant_id,e.subject_ref,$11,e.facility_id,e.membership_id,e.issuer,e.subject,e.display_name,
          $12::uuid,COALESCE(previous.review_sequence,0)+1,$13::uuid,$14,$15,$16,$17
        FROM reviewable e LEFT JOIN LATERAL(
          SELECT review_sequence,request_id FROM public.helixis_synthetic_catalogue_review_events r
          WHERE r.tenant_id=e.tenant_id AND r.subject_ref=e.subject_ref AND r.proof_id=$11 AND r.actor_issuer=e.issuer AND r.actor_subject=e.subject
          ORDER BY review_sequence DESC LIMIT 1
        ) previous ON true
        WHERE previous.request_id IS NOT DISTINCT FROM $13::uuid
        ON CONFLICT DO NOTHING RETURNING request_id`,params);
      if(inserted.rows.length===1)return "CREATED";
      // A lost-response retry is safe, even after a later review supersedes it.
      // Only the exact same actor, request, proof and payload may replay.
      const existing=await tx.query<{request_id:string|null;proof_id:string|null;supersedes_request_id:string|null;
        outcome:string|null;rationale_code:string|null;correction_assertion_id:string|null;proposed_status:string|null}>(`${bound}
        SELECT r.request_id,r.proof_id,r.supersedes_request_id,r.outcome,r.rationale_code,r.correction_assertion_id,r.proposed_status
        FROM reviewable e LEFT JOIN public.helixis_synthetic_catalogue_review_events r
          ON r.tenant_id=e.tenant_id AND r.subject_ref=e.subject_ref AND r.actor_issuer=e.issuer AND r.actor_subject=e.subject AND r.request_id=$11::uuid`,
        [...auth,JSON.stringify(publication),row.case_code,requestId]);
      if(!existing.rows.length)return "DENIED";
      const x=existing.rows[0];
      return x.request_id===requestId&&x.proof_id===proofId&&x.supersedes_request_id===supersedesRequestId&&x.outcome===outcome&&
        x.rationale_code===rationaleCode&&x.correction_assertion_id===correctionAssertionId&&x.proposed_status===proposedStatus?"REPLAYED":"CONFLICT";
    });
  }
}
