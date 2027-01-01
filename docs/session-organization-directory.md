# Session-bound organization discovery

The authenticated dashboard lists the current person's active organization memberships. This is a read-only control-plane projection (tenant identifier and display name), not authorization, clinical access or an institution-wide directory. A selected tenant is checked again using the existing tenant-scoped authorization repository; permissions and facilities are not derived from the directory.

## Database boundary

Migration `0036_session_organization_directory.sql` adds a narrowly scoped SECURITY DEFINER function owned by a dedicated NOLOGIN, NOSUPERUSER, NOINHERIT, NOBYPASSRLS executor with no role memberships. Existing forced RLS and ordinary tenant policies are unchanged. Only the executor has additional active-row SELECT policies on organizations and memberships and minimal column SELECT privileges on those tables and sessions. The function explicitly joins the active membership and active organization to the exact active session reference and token digest. Its search path is fixed and relation names schema-qualified. It returns at most 101 rows; the dashboard displays 100 and indicates truncation. No identity provider groups, email matches, or role claims are used.

The server hashes the cookie from the actual current request; no user-supplied issuer, subject or session reference is accepted. The runtime auth database role is trusted server infrastructure and already has session-table access; this function does not claim resistance to a compromised server database role. A revoked/expired session or mismatched reference/digest sees no rows. A directory failure displays a generic message and retains the independently authorized known-tenant entry path.

## Provisioning and verification

After approved migration application and schema verification, a DBA must grant EXECUTE on `public.helixis_list_session_organizations(uuid,text)` to the actual approved server auth runtime role only. PUBLIC has no EXECUTE. Do not grant executor role membership, broad cross-tenant table privileges, or browser/client access. No environment is provisioned by the repository change. Verify the runtime role cannot list organizations or memberships without its existing tenant scope; review role membership, ownership, grants and RLS before deployment.

Synthetic tests cover two active memberships, unrelated subject, same subject with a different issuer, inactive membership/organization, revoked/expired sessions, mismatched session pair, stale tenant GUC, missing cookie, bounded projection and database failure. CI and database migration verification must pass before merge. Independent SAML gates and all clinical/institutional activation gates remain unchanged.
