import Link from "next/link";
import { cookies } from "next/headers";
import { getPostgresAuthDatabase } from "../../lib/server/auth/postgres-auth-runtime";
import { listDashboardOrganizations, type DashboardOrganizationDirectory } from "../../lib/server/auth/dashboard-organization-directory";
import { requireCurrentSession, HELIXIS_SESSION_COOKIE } from "../../lib/server/auth/require-current-session";
import { getPostgresOrganizationAccessRepository } from "../../lib/server/auth/postgres-authorization-runtime";
import { resolveDashboardOrganization, type DashboardOrganizationResult } from "../../lib/server/auth/dashboard-organization";

export const dynamic = "force-dynamic";

export default async function DashboardPage({ searchParams }: {
  searchParams: Promise<{ tenantId?: string | string[] }>;
}) {
  const [session, params] = await Promise.all([requireCurrentSession(), searchParams]);
  const tenantId = typeof params.tenantId === "string" ? params.tenantId : undefined;
  let directory: DashboardOrganizationDirectory = { ok: false };
  try {
    const cookie = (await cookies()).get(HELIXIS_SESSION_COOKIE)?.value;
    directory = await listDashboardOrganizations(session, cookie, getPostgresAuthDatabase());
  } catch {
    // A missing migration/grant or unavailable directory does not authorize access.
  }
  let selected: DashboardOrganizationResult | undefined;
  if (params.tenantId !== undefined) {
    if (!tenantId) {
      selected = { ok: false, reason: "DENIED" };
    } else {
      try {
        selected = await resolveDashboardOrganization(session.principal, tenantId, getPostgresOrganizationAccessRepository());
      } catch {
        selected = { ok: false, reason: "UNAVAILABLE" };
      }
    }
  }
  return <main className="workspace-gate">
    <Link className="portal-brand" href="/">helixis<span>.</span></Link>
    <div className="portal-eyebrow">SHARED ORGANIZATION DASHBOARD</div>
    <h1>Welcome to Helixis</h1>
    <p>Signed in as {session.principal.displayName}. Choose an organization from your active memberships, or enter an identifier supplied by your administrator. A selection never grants membership.</p>
    <section aria-label="Your organizations">
      <h2>Your organizations</h2>
      {!directory.ok ? <p role="status">Organization directory unavailable. You can still enter a known identifier.</p> :
        directory.organizations.length === 0 ? <p>No active organization memberships found. Contact your administrator to get access.</p> :
        <ul className="workspace-links">{directory.organizations.map(org =>
          <li key={org.tenantId}><Link href={"/dashboard?tenantId=" + encodeURIComponent(org.tenantId)}>{org.name}</Link></li>
        )}</ul>}
      {directory.ok && directory.truncated && <p>Showing the first 100 organizations. Enter a known identifier to open another.</p>}
    </section>
    <div className="workspace-links"><Link href="/accept-invitation">Accept an invitation</Link><Link href="/organization-onboarding">Request an organization</Link></div>
    <form action="/dashboard" method="get" className="dashboard-organization-form">
      <label htmlFor="tenant-id">Organization identifier</label>
      <div><input id="tenant-id" name="tenantId" maxLength={128} required placeholder="Organization ID" defaultValue={selected?.ok ? selected.tenantId : ""} />
        <button className="portal-button" type="submit">Open organization</button></div>
    </form>
    {selected && !selected.ok && <div className="auth-blocked" role="status">
      <strong>{selected.reason === "UNAVAILABLE" ? "Organization directory unavailable" : "Organization access not available"}</strong>
      <span>No organization information has been loaded. Check your identifier and contact your administrator if necessary.</span>
    </div>}
    {selected?.ok && <section className="dashboard-organization-result" aria-label="Selected organization">
      <h2>{selected.name}</h2>
      <p>Active membership verified. Access is checked again at each destination.</p>
      <div className="workspace-links">
        {selected.administration && <Link href={"/organizations/" + encodeURIComponent(selected.tenantId)}>Organization administration</Link>}
      </div>
      <h3>Assigned active facilities</h3>
      {selected.facilities.length === 0 ? <p>No active facility assignments.</p> :
        <ul>{selected.facilities.map(facility => <li key={facility.facilityId}>{facility.name}
          {selected.integration && <Link href={"/integrations/" + encodeURIComponent(selected.tenantId) + "?facilityId=" + encodeURIComponent(facility.facilityId)}>Integration console</Link>}
          {selected.clinical && <Link href={"/clinical/" + encodeURIComponent(selected.tenantId) + "?facilityId=" + encodeURIComponent(facility.facilityId)}>Synthetic clinical workspace</Link>}
        </li>)}</ul>}
      <div className="auth-blocked"><strong>Live data access remains disabled</strong><span>No live patient or integration data is exposed. Synthetic clinical cases require their own facility and case grants.</span></div>
    </section>}
    <div className="workspace-links"><Link href="/sign-in">Account</Link><Link href="/demo">Synthetic clinical demo</Link>
      <form action="/api/auth/logout" method="post"><button className="portal-button portal-button-outline" type="submit">Sign out</button></form>
    </div>
  </main>;
}
