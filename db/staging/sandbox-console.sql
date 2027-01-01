-- One-time setup in an isolated synthetic database. Run in one transaction.
-- Fail if the role already exists. Never reuse an unknown role.
CREATE ROLE helixis_console NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
  NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO helixis_console;
GRANT SELECT (tenant_id,status) ON public.helixis_organizations TO helixis_console;
GRANT SELECT (tenant_id,facility_id,status) ON public.helixis_organization_facilities TO helixis_console;
GRANT SELECT (tenant_id,membership_id,issuer,subject,status) ON public.helixis_organization_memberships TO helixis_console;
GRANT SELECT ON public.helixis_membership_facilities,public.helixis_membership_roles TO helixis_console;
GRANT SELECT (tenant_id,role_id,permissions,status) ON public.helixis_organization_roles TO helixis_console;
GRANT SELECT (session_ref,issuer,subject,session_token_digest,revoked_at,expires_at,token_expires_at) ON public.helixis_web_sessions TO helixis_console;
GRANT SELECT ON public.helixis_integration_registrations,public.helixis_integration_lifecycle_events TO helixis_console;
GRANT SELECT (tenant_id,authorization_id,to_status,state_version) ON public.helixis_institution_connection_authorization_events TO helixis_console;
GRANT SELECT (tenant_id,registration_id,authorization_id,artifact_digest,effective_at,expires_at) ON public.helixis_institution_connection_authorizations TO helixis_console;
GRANT SELECT (tenant_id,integration_registration_id,import_id,receipt_id,received_at,artifact_digest) ON public.helixis_source_receipts TO helixis_console;
GRANT SELECT (tenant_id,import_id,receipt_id,sequence,event_type) ON public.helixis_import_events TO helixis_console;
GRANT INSERT ON public.helixis_integration_lifecycle_events TO helixis_console;
