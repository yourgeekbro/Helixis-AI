-- Synthetic-only clinical case access. No real subject identifiers or EHR mapping.
-- Apply via privileged migrator. Provision cases/grants separately in a disposable
-- synthetic environment; no default cases, grants, or runtime write privileges.
CREATE TABLE public.helixis_synthetic_clinical_subjects (
  tenant_id text NOT NULL,
  facility_id text NOT NULL,
  subject_ref text NOT NULL CHECK (subject_ref ~ '^synthetic-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  case_code text NOT NULL CHECK (case_code IN ('MEDICATION_RECONCILIATION_V1')),
  status text NOT NULL CHECK (status IN ('ACTIVE','RETIRED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,subject_ref),
  UNIQUE (tenant_id,subject_ref,facility_id),
  FOREIGN KEY (tenant_id,facility_id)
    REFERENCES public.helixis_organization_facilities(tenant_id,facility_id)
);

CREATE TABLE public.helixis_synthetic_clinical_subject_grants (
  tenant_id text NOT NULL,
  subject_ref text NOT NULL,
  facility_id text NOT NULL,
  membership_id text NOT NULL,
  valid_from timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > valid_from AND expires_at <= valid_from + interval '30 days'),
  revoked_at timestamptz,
  PRIMARY KEY (tenant_id,subject_ref,membership_id),
  FOREIGN KEY (tenant_id,subject_ref,facility_id)
    REFERENCES public.helixis_synthetic_clinical_subjects(tenant_id,subject_ref,facility_id),
  FOREIGN KEY (tenant_id,membership_id,facility_id)
    REFERENCES public.helixis_membership_facilities(tenant_id,membership_id,facility_id)
    ON DELETE CASCADE
);
-- Removing facility scope removes the synthetic grants. Reassigning the facility
-- cannot resurrect them; an explicit new case grant is required.
CREATE INDEX helixis_synthetic_subject_grants_member_idx
  ON public.helixis_synthetic_clinical_subject_grants(tenant_id,membership_id,facility_id,subject_ref);

ALTER TABLE public.helixis_synthetic_clinical_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.helixis_synthetic_clinical_subjects FORCE ROW LEVEL SECURITY;
CREATE POLICY helixis_synthetic_subject_tenant ON public.helixis_synthetic_clinical_subjects
  USING (tenant_id=current_setting('helixis.tenant_id',true))
  WITH CHECK (tenant_id=current_setting('helixis.tenant_id',true));
ALTER TABLE public.helixis_synthetic_clinical_subject_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.helixis_synthetic_clinical_subject_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY helixis_synthetic_subject_grant_tenant ON public.helixis_synthetic_clinical_subject_grants
  USING (tenant_id=current_setting('helixis.tenant_id',true))
  WITH CHECK (tenant_id=current_setting('helixis.tenant_id',true));
REVOKE ALL ON public.helixis_synthetic_clinical_subjects,
  public.helixis_synthetic_clinical_subject_grants FROM PUBLIC;
-- Explicit staging-only grant to the approved non-owner auth runtime role:
-- GRANT SELECT ON public.helixis_synthetic_clinical_subjects,
--   public.helixis_synthetic_clinical_subject_grants TO helixis_auth_runtime;
-- No INSERT/UPDATE/DELETE/TRUNCATE or role ownership for web runtime.
