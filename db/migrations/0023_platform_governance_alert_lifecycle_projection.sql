-- P72: derive governance-alert lifecycle state without mutating immutable source alerts.
-- A RESOLVED projection means a P71 resolution record exists; it is not a clinical safety assertion.

CREATE OR REPLACE VIEW public.helixis_platform_governance_alert_lifecycle
WITH (security_barrier=true) AS
SELECT
  alert.alert_id,
  alert.alert_type,
  alert.severity,
  alert.dedupe_key,
  alert.subject_reference,
  alert.summary,
  alert.created_at,
  alert.acknowledged_at,
  alert.acknowledged_by_issuer,
  alert.acknowledged_by_subject,
  alert.status AS source_status,
  CASE WHEN resolution.resolution_id IS NOT NULL
    THEN 'RESOLVED'
    ELSE alert.status
  END AS lifecycle_status,
  resolution.resolution_id,
  resolution.resolution_type,
  resolution.resolver_issuer,
  resolution.resolver_subject,
  resolution.occurred_at AS resolved_at,
  resolution.followup_id,
  resolution.verification_id
FROM public.helixis_platform_governance_alert_outbox AS alert
LEFT JOIN public.helixis_platform_governance_alert_resolutions AS resolution
  ON resolution.alert_id=alert.alert_id;

COMMENT ON VIEW public.helixis_platform_governance_alert_lifecycle IS
  'Read-only derived governance lifecycle projection. RESOLVED is derived from an append-only P71 resolution record; source alert status and history are not mutated. Not a clinical safety determination.';

GRANT SELECT ON public.helixis_platform_governance_alert_lifecycle
  TO helixis_platform_governance_executor;
REVOKE ALL ON public.helixis_platform_governance_alert_lifecycle FROM PUBLIC;
