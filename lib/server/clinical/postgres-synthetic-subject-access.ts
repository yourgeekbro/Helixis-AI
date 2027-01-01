import { createHash } from "node:crypto";
import type { AuthTransactionalDatabase } from "../auth/postgres-auth-repository";
import { validateSyntheticPublication } from "./synthetic-evidence-publication";
import type { SyntheticSubject, SyntheticSubjectQuery, SyntheticSubjectRepository } from "./synthetic-subject-access";

/** Tenant-scoped, SELECT-only adapter. All authorization conditions are rechecked
 * in one SQL snapshot, including the exact live session and current role/facility. */
export class PostgresSyntheticSubjectAccessRepository implements SyntheticSubjectRepository {
  constructor(private readonly database: AuthTransactionalDatabase) {}

  async readAuthorizedCases(input: SyntheticSubjectQuery): Promise<SyntheticSubject[]> {
    const digest = createHash("sha256").update(input.opaqueCookie).digest("hex");
    return this.database.transaction(async tx => {
      await tx.query("SELECT set_config('helixis.tenant_id',$1,true)", [input.tenantId]);
      const result = await tx.query<{
        subject_ref: string; facility_id: string; case_code: SyntheticSubject["caseCode"]; can_read_evidence: boolean; snapshot: unknown;
      }>(
        `WITH eligible AS (
          SELECT m.tenant_id,m.membership_id,mf.facility_id,
            EXISTS (SELECT 1 FROM public.helixis_membership_roles mr
              JOIN public.helixis_organization_roles r ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id
              WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id
                AND r.status='ACTIVE' AND 'clinical.evidence.read'=ANY(r.permissions)) AS can_read_evidence
          FROM public.helixis_organization_memberships m
          JOIN public.helixis_organizations o ON o.tenant_id=m.tenant_id
          JOIN public.helixis_membership_facilities mf ON mf.tenant_id=m.tenant_id AND mf.membership_id=m.membership_id
          JOIN public.helixis_organization_facilities f ON f.tenant_id=mf.tenant_id AND f.facility_id=mf.facility_id
          JOIN public.helixis_web_sessions ws ON ws.issuer=m.issuer AND ws.subject=m.subject
          WHERE m.tenant_id=$1 AND mf.facility_id=$2 AND m.membership_id=$3
            AND m.issuer=$4 AND m.subject=$5 AND ws.session_ref=$6::uuid AND ws.session_token_digest=$7
            AND ws.revoked_at IS NULL AND ws.expires_at>statement_timestamp()
            AND ws.token_expires_at>statement_timestamp()
            AND o.status='ACTIVE' AND m.status='ACTIVE' AND f.status='ACTIVE'
            AND EXISTS (SELECT 1 FROM public.helixis_membership_roles mr
              JOIN public.helixis_organization_roles r ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id
              WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id
                AND r.status='ACTIVE' AND 'clinical.patient_context.read'=ANY(r.permissions))
            AND NOT EXISTS (SELECT 1 FROM public.helixis_membership_roles mr
              JOIN public.helixis_organization_roles r ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id
              WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id AND r.status<>'ACTIVE')
        )
        SELECT s.subject_ref,s.facility_id,s.case_code,e.can_read_evidence,p.snapshot
        FROM eligible e
        JOIN public.helixis_synthetic_clinical_subject_grants g
          ON g.tenant_id=e.tenant_id AND g.membership_id=e.membership_id AND g.facility_id=e.facility_id
        JOIN public.helixis_synthetic_clinical_subjects s
          ON s.tenant_id=g.tenant_id AND s.subject_ref=g.subject_ref AND s.facility_id=g.facility_id
        LEFT JOIN public.helixis_synthetic_evidence_publications p
          ON p.tenant_id=s.tenant_id AND p.subject_ref=s.subject_ref
            AND e.can_read_evidence AND $8::text IS NOT NULL AND $9::boolean
        WHERE s.status='ACTIVE' AND g.revoked_at IS NULL
          AND g.valid_from<=statement_timestamp() AND g.expires_at>statement_timestamp()
          AND ($8::text IS NULL OR s.subject_ref=$8::text)
        ORDER BY s.subject_ref LIMIT 101`,
        [input.tenantId, input.facilityId, input.membershipId, input.issuer, input.subject,
         input.sessionRef, digest, input.subjectRef ?? null, input.includeEvidence === true],
      );
      return result.rows.map(row => ({
        subjectRef: row.subject_ref, facilityId: row.facility_id,
        caseCode: row.case_code, canReadEvidence: row.can_read_evidence === true,
        ...(row.snapshot != null ? {publication: validateSyntheticPublication(row.snapshot)} : {}),
      }));
    });
  }
}
