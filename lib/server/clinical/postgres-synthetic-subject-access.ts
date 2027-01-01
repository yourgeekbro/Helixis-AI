import type { AuthTransactionalDatabase } from "../auth/postgres-auth-repository";
import { validateSyntheticCataloguePublication } from "./synthetic-catalogue-publication";
import { validateSyntheticPublication } from "./synthetic-evidence-publication";
import { syntheticCaseAuthorizationSql, syntheticCaseParameters } from "./synthetic-case-authorization-sql";
import type { SyntheticSubject, SyntheticSubjectQuery, SyntheticSubjectRepository } from "./synthetic-subject-access";
import { parseCatalogueReviewEntries,parseCatalogueReviewSummary } from "./synthetic-catalogue-review";
import { validateReviewHistory } from "./synthetic-review";
import { validateSyntheticImportProvenance } from "../integration/synthetic-source-artifact";

export class PostgresSyntheticSubjectAccessRepository implements SyntheticSubjectRepository {
  constructor(private readonly database: AuthTransactionalDatabase) {}

  async readAuthorizedCases(input: SyntheticSubjectQuery): Promise<SyntheticSubject[]> {
    return this.database.transaction(async tx => {
      await tx.query("SELECT set_config('helixis.tenant_id',$1,true)", [input.tenantId]);
      const result = await tx.query<{
        progress: SyntheticSubject["progress"] | null;
        subject_ref: string; facility_id: string; case_code: SyntheticSubject["caseCode"];
        can_prepare:boolean; can_read_evidence: boolean; snapshot: unknown; catalogue_snapshot:unknown; review_allowed: boolean;
        history: unknown; already_reviewed: boolean; catalogue_review_allowed:boolean;catalogue_mine:unknown;catalogue_history:unknown;catalogue_summary:unknown; receipt_id:string|null;import_id:string|null;payload_digest:string|null;
      }>(`
        ${syntheticCaseAuthorizationSql}
        SELECT e.subject_ref,e.facility_id,e.case_code,e.can_prepare,e.can_read_evidence,p.snapshot,v.snapshot AS catalogue_snapshot,i.receipt_id,i.import_id,i.payload_digest,
          CASE WHEN $8::text IS NULL AND $13::boolean AND e.can_read_evidence THEN
            CASE
              WHEN e.case_code<>'MEDICATION_RECONCILIATION_V1' THEN
                COALESCE((SELECT CASE
                  WHEN NOT ($14::boolean AND e.can_review) THEN 'Published'
                  WHEN (SELECT count(*) FROM (SELECT DISTINCT ON (r.proof_id) r.outcome
                    FROM public.helixis_synthetic_catalogue_review_events r
                    WHERE r.tenant_id=e.tenant_id AND r.subject_ref=e.subject_ref AND r.actor_issuer=e.issuer AND r.actor_subject=e.subject
                    ORDER BY r.proof_id,r.review_sequence DESC) mine WHERE mine.outcome='ACKNOWLEDGED')=jsonb_array_length(catalogue.snapshot->'claims')
                  THEN 'Reviewed' ELSE 'To review' END
                  FROM public.helixis_synthetic_catalogue_publications catalogue
                  WHERE catalogue.tenant_id=e.tenant_id AND catalogue.subject_ref=e.subject_ref AND catalogue.case_code=e.case_code),'Awaiting publication')
              WHEN NOT EXISTS (SELECT 1 FROM public.helixis_synthetic_evidence_publications pub
                WHERE pub.tenant_id=e.tenant_id AND pub.subject_ref=e.subject_ref) THEN 'Awaiting publication'
              WHEN NOT ($14::boolean AND e.can_review) THEN 'Published'
              WHEN EXISTS (SELECT 1 FROM public.helixis_synthetic_review_events mine
                WHERE mine.tenant_id=e.tenant_id AND mine.subject_ref=e.subject_ref
                  AND mine.actor_issuer=e.issuer AND mine.actor_subject=e.subject) THEN 'Reviewed'
              ELSE 'To review'
            END
          END AS progress,
          (p.snapshot IS NOT NULL AND e.can_review AND e.recent_mfa AND $10::boolean) AS review_allowed,
          (p.snapshot IS NOT NULL AND $10::boolean AND e.can_review AND EXISTS (
            SELECT 1 FROM public.helixis_synthetic_review_events r
            WHERE r.tenant_id=e.tenant_id AND r.subject_ref=e.subject_ref
              AND r.actor_issuer=e.issuer AND r.actor_subject=e.subject)) AS already_reviewed,
          CASE WHEN p.snapshot IS NOT NULL AND e.can_audit AND $11::boolean THEN (
            SELECT COALESCE(jsonb_agg(to_jsonb(h) ORDER BY h.recorded_at DESC,h.request_id), '[]'::jsonb)
            FROM (SELECT request_id,actor_display_name,outcome,rationale_code,recorded_at
              FROM public.helixis_synthetic_review_events r
              WHERE r.tenant_id=e.tenant_id AND r.subject_ref=e.subject_ref
              ORDER BY recorded_at DESC,request_id LIMIT 51) h
          ) ELSE NULL END AS history,
          (v.snapshot IS NOT NULL AND e.can_review AND e.recent_mfa AND $10::boolean) AS catalogue_review_allowed,
          CASE WHEN v.snapshot IS NOT NULL AND e.can_review AND $10::boolean THEN (
            SELECT COALESCE(jsonb_agg(to_jsonb(h) ORDER BY h.proof_id),'[]'::jsonb)
            FROM (SELECT DISTINCT ON (proof_id) proof_id,request_id,review_sequence,supersedes_request_id,
              actor_display_name,outcome,rationale_code,correction_assertion_id,proposed_status,recorded_at
              FROM public.helixis_synthetic_catalogue_review_events r
              WHERE r.tenant_id=e.tenant_id AND r.subject_ref=e.subject_ref AND r.actor_issuer=e.issuer AND r.actor_subject=e.subject
              ORDER BY proof_id,review_sequence DESC) h
          ) ELSE NULL END AS catalogue_mine,
          CASE WHEN v.snapshot IS NOT NULL AND e.can_audit AND $11::boolean THEN (
            SELECT COALESCE(jsonb_agg(to_jsonb(h) ORDER BY h.recorded_at DESC,h.request_id),'[]'::jsonb)
            FROM (SELECT proof_id,request_id,review_sequence,supersedes_request_id,actor_display_name,outcome,rationale_code,correction_assertion_id,proposed_status,recorded_at
              FROM public.helixis_synthetic_catalogue_review_events r
              WHERE r.tenant_id=e.tenant_id AND r.subject_ref=e.subject_ref ORDER BY recorded_at DESC,request_id LIMIT 51) h
          ) ELSE NULL END AS catalogue_history,
          CASE WHEN v.snapshot IS NOT NULL AND e.can_audit AND $11::boolean THEN (
            SELECT COALESCE(jsonb_agg(to_jsonb(summary) ORDER BY summary.proof_id),'[]'::jsonb)
            FROM (SELECT proof_id,count(*)::int AS reviewer_count,
              count(DISTINCT jsonb_build_array(outcome,correction_assertion_id,proposed_status))>1 AS disagreement,
              bool_or(outcome='ESCALATED') AS escalated,bool_or(outcome='CORRECTION_PROPOSED') AS correction_proposed
              FROM (SELECT DISTINCT ON(proof_id,actor_issuer,actor_subject) proof_id,outcome,correction_assertion_id,proposed_status
                FROM public.helixis_synthetic_catalogue_review_events r
                WHERE r.tenant_id=e.tenant_id AND r.subject_ref=e.subject_ref
                ORDER BY proof_id,actor_issuer,actor_subject,review_sequence DESC) latest
              GROUP BY proof_id) summary
          ) ELSE NULL END AS catalogue_summary
        FROM authorized_cases e
        LEFT JOIN public.helixis_synthetic_evidence_publications p
          ON p.tenant_id=e.tenant_id AND p.subject_ref=e.subject_ref AND p.case_code=e.case_code
            AND e.can_read_evidence AND $8::text IS NOT NULL AND $9::boolean
        LEFT JOIN public.helixis_synthetic_catalogue_publications v
          ON v.tenant_id=e.tenant_id AND v.subject_ref=e.subject_ref AND v.case_code=e.case_code
            AND e.can_read_evidence AND $8::text IS NOT NULL AND $9::boolean
        LEFT JOIN public.helixis_synthetic_import_publications i ON i.tenant_id=p.tenant_id AND i.subject_ref=p.subject_ref
        WHERE NOT $12::boolean OR ($8::text IS NOT NULL AND e.can_prepare AND e.can_read_evidence AND $9::boolean)
        ORDER BY e.subject_ref LIMIT 101`,
        [...syntheticCaseParameters(input),input.includeEvidence === true,input.includeReview === true,input.includeAudit === true,input.requireEncounter === true,
          input.listEvidence === true,input.listReviews === true],
      );
      return result.rows.map(row => {
        const catalogue=row.catalogue_snapshot!=null?validateSyntheticCataloguePublication(row.catalogue_snapshot,row.case_code):null;
        const mine=catalogue&&row.catalogue_mine!=null?parseCatalogueReviewEntries(row.catalogue_mine,catalogue):null;
        if(mine&&new Set(mine.map(item=>item.proofId)).size!==mine.length)throw Error("Duplicate current catalogue reviews.");
        return ({
        subjectRef: row.subject_ref, facilityId: row.facility_id,
        caseCode: row.case_code, canReadEvidence: row.can_read_evidence === true,
        ...(row.progress ? {progress:row.progress} : {}),
        ...(row.can_prepare === true && (row.snapshot != null || row.catalogue_snapshot != null) ? {canPrepare:true} : {}),
        ...(row.snapshot != null ? {publication: validateSyntheticPublication(row.snapshot)} : {}),
        ...(catalogue ? {cataloguePublication:catalogue} : {}),
        ...(catalogue&&row.catalogue_review_allowed ? {catalogueReviewAllowed:true}:{}),
        ...(mine?{catalogueMyReviews:mine}:{}),
        ...(catalogue&&row.catalogue_history!=null?{catalogueReviewHistory:parseCatalogueReviewEntries(row.catalogue_history,catalogue)}:{}),
        ...(catalogue&&row.catalogue_summary!=null?{catalogueReviewSummary:parseCatalogueReviewSummary(row.catalogue_summary,catalogue)}:{}),
        ...(row.review_allowed ? {reviewAllowed:true} : {}),
        ...(row.already_reviewed ? {alreadyReviewed:true} : {}),
        ...(row.history != null ? {reviewHistory: validateReviewHistory(row.history)} : {}),
        ...(row.receipt_id!==null && row.receipt_id!==undefined ? {importProvenance:validateSyntheticImportProvenance({receiptId:row.receipt_id,importId:row.import_id??"",payloadDigest:row.payload_digest??""})} : {}),
      });});
    });
  }
}
