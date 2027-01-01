-- Identity-bound organization directory. Only a NOLOGIN, non-member
-- SECURITY DEFINER role reads the minimum metadata. No runtime role obtains
-- cross-tenant table access. Apply with the privileged migrator.
DO $role$
DECLARE role_oid oid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='helixis_organization_directory_executor') THEN
    CREATE ROLE helixis_organization_directory_executor
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  SELECT oid INTO role_oid FROM pg_roles WHERE rolname='helixis_organization_directory_executor';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE oid=role_oid AND
    (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR
     rolreplication OR rolbypassrls OR rolconfig IS NOT NULL))
    OR EXISTS (SELECT 1 FROM pg_auth_members WHERE roleid=role_oid OR member=role_oid)
    OR has_database_privilege(role_oid,current_database(),'CREATE')
    OR EXISTS (SELECT 1 FROM pg_namespace n WHERE nspname NOT LIKE 'pg_%'
      AND nspname <> 'information_schema' AND has_schema_privilege(role_oid,n.oid,'CREATE'))
  THEN
    RAISE EXCEPTION 'unsafe organization directory executor role';
  END IF;
END;
$role$;

GRANT USAGE ON SCHEMA public TO helixis_organization_directory_executor;
GRANT SELECT (session_ref,session_token_digest,issuer,subject,expires_at,revoked_at)
  ON public.helixis_web_sessions TO helixis_organization_directory_executor;
GRANT SELECT (tenant_id,issuer,subject,status)
  ON public.helixis_organization_memberships TO helixis_organization_directory_executor;
GRANT SELECT (tenant_id,name,status)
  ON public.helixis_organizations TO helixis_organization_directory_executor;

-- Existing tenant policies and FORCE RLS remain unchanged. Only the isolated
-- executor uses these extra SELECT policies. The function joins to a live session.
CREATE POLICY helixis_directory_active_memberships ON public.helixis_organization_memberships
  FOR SELECT TO helixis_organization_directory_executor USING (status='ACTIVE');
CREATE POLICY helixis_directory_active_organizations ON public.helixis_organizations
  FOR SELECT TO helixis_organization_directory_executor USING (status='ACTIVE');

CREATE FUNCTION public.helixis_list_session_organizations(p_session_ref uuid,p_token_digest text)
RETURNS TABLE (tenant_id text, organization_name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $directory$
  SELECT o.tenant_id,o.name
    FROM public.helixis_web_sessions s
    JOIN public.helixis_organization_memberships m ON m.issuer=s.issuer AND m.subject=s.subject
    JOIN public.helixis_organizations o ON o.tenant_id=m.tenant_id
   WHERE s.session_ref=p_session_ref AND s.session_token_digest=p_token_digest
     AND s.revoked_at IS NULL AND s.expires_at > now()
     AND m.status='ACTIVE' AND o.status='ACTIVE'
   ORDER BY o.name COLLATE "C",o.tenant_id COLLATE "C"
   LIMIT 101
$directory$;
ALTER FUNCTION public.helixis_list_session_organizations(uuid,text)
  OWNER TO helixis_organization_directory_executor;
REVOKE ALL ON FUNCTION public.helixis_list_session_organizations(uuid,text) FROM PUBLIC;
-- Environment-specific, approved server auth role only. Do not grant executor
-- membership or expose this function to a browser/database client:
-- GRANT EXECUTE ON FUNCTION public.helixis_list_session_organizations(uuid,text) TO helixis_auth_runtime;
