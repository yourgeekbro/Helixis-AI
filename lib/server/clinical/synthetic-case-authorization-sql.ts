import { createHash } from "node:crypto";
import type { SyntheticSubjectQuery } from "./synthetic-subject-access";

// Shared read/write security predicate. Parameters 1–8 are tenant, facility,
// member, issuer, subject, session UUID, cookie digest, selected synthetic ref.
export const syntheticCaseAuthorizationSql = `WITH eligible AS (
          SELECT m.tenant_id,m.membership_id,mf.facility_id, ws.issuer,ws.subject,ws.display_name,
            (ws.mfa_authenticated_at BETWEEN statement_timestamp()-interval '10 minutes' AND statement_timestamp()
              AND ws.mfa_method IN ('TOTP','WEBAUTHN','PASSKEY')) IS TRUE AS recent_mfa,
            EXISTS (SELECT 1 FROM public.helixis_membership_roles mr
              JOIN public.helixis_organization_roles r ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id
              WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id
                AND r.status='ACTIVE' AND 'clinical.encounter.prepare'=ANY(r.permissions)) AS can_prepare,
            EXISTS (SELECT 1 FROM public.helixis_membership_roles mr
              JOIN public.helixis_organization_roles r ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id
              WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id
                AND r.status='ACTIVE' AND 'clinical.evidence.review'=ANY(r.permissions)) AS can_review,
            EXISTS (SELECT 1 FROM public.helixis_membership_roles mr
              JOIN public.helixis_organization_roles r ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id
              WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id
                AND r.status='ACTIVE' AND 'clinical.audit.read'=ANY(r.permissions)) AS can_audit,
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
        ), authorized_cases AS (
        SELECT e.*,s.subject_ref,s.case_code
        FROM eligible e
        JOIN public.helixis_synthetic_clinical_subject_grants g
          ON g.tenant_id=e.tenant_id AND g.membership_id=e.membership_id AND g.facility_id=e.facility_id
        JOIN public.helixis_synthetic_clinical_subjects s
          ON s.tenant_id=g.tenant_id AND s.subject_ref=g.subject_ref AND s.facility_id=g.facility_id
        WHERE s.status='ACTIVE' AND g.revoked_at IS NULL
          AND g.valid_from<=statement_timestamp() AND g.expires_at>statement_timestamp()
          AND ($8::text IS NULL OR s.subject_ref=$8::text)
        )`;

export function syntheticCaseParameters(input: SyntheticSubjectQuery): unknown[] {
  return [input.tenantId,input.facilityId,input.membershipId,input.issuer,input.subject,
    input.sessionRef,createHash("sha256").update(input.opaqueCookie).digest("hex"),input.subjectRef ?? null];
}
