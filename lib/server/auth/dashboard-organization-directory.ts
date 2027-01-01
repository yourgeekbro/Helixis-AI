import { createHash } from "node:crypto";
import type { VerifiedWebSession } from "./session-security";
import type { AuthTransactionalDatabase } from "./postgres-auth-repository";

export type DashboardOrganizationDirectory =
  | { ok: true; organizations: Array<{ tenantId: string; name: string }>; truncated: boolean }
  | { ok: false };

/** Server only: the cookie is from the current request, never a selector or
 * client-supplied issuer/subject. The database independently rechecks the live
 * session and active membership. This projection is not authorization. */
export async function listDashboardOrganizations(
  session: VerifiedWebSession,
  opaqueCookie: string | undefined,
  database: AuthTransactionalDatabase,
): Promise<DashboardOrganizationDirectory> {
  if (session.revoked || !opaqueCookie || !/^[A-Za-z0-9_-]{40,64}$/.test(opaqueCookie) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(session.sessionRef)) {
    return { ok: false };
  }
  try {
    const digest = createHash("sha256").update(opaqueCookie).digest("hex");
    const { rows } = await database.query<{ tenant_id: string; organization_name: string }>(
      "SELECT tenant_id,organization_name FROM public.helixis_list_session_organizations($1::uuid,$2::text)",
      [session.sessionRef, digest],
    );
    return {
      ok: true,
      organizations: rows.slice(0, 100).map(row => ({ tenantId: row.tenant_id, name: row.organization_name })),
      truncated: rows.length > 100,
    };
  } catch {
    return { ok: false };
  }
}
