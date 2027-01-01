import { ClinicalShell } from "../../components/clinical/clinical-shell";
import styles from "../../components/clinical/clinical.module.css";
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
  return <ClinicalShell name={session.principal.displayName} current="Dashboard">
    <div className={styles.kicker}>Workspace overview</div>
    <h1>{selected?.ok ? selected.name : "Your dashboard"}</h1>
    <p>{selected?.ok ? "Choose an assigned facility to continue." : "Select an active organization or accept an invitation to get started."}</p>
    {selected && !selected.ok && <div className="auth-blocked" role="status">
      <strong>{selected.reason==="UNAVAILABLE" ? "Organization directory unavailable" : "Organization access not available"}</strong>
      <span>Check the identifier or contact your administrator.</span>
    </div>}
    {selected?.ok && <section className={styles.panel} aria-label="Selected organization">
      <div className={styles.actions}>
        <h2>Assigned active facilities</h2>
        {selected.administration && <Link href={"/organizations/"+encodeURIComponent(selected.tenantId)}>Organization administration</Link>}
      </div>
      {!selected.facilities.length && <p>No active facility assignments.</p>}
      {selected.facilities.map(facility=>{
        const scope=encodeURIComponent(selected.tenantId)+"?facilityId="+encodeURIComponent(facility.facilityId);
        return <div key={facility.facilityId} className={styles.facility}>
          <strong>{facility.name}</strong>
          {selected.integration && <Link href={"/integrations/"+scope}>Integration console</Link>}
          {selected.clinical && <Link prefetch={false} className={styles.primary} href={"/clinical/"+scope}>Synthetic clinical workspace</Link>}
        </div>;
      })}
    </section>}
    <div className={styles.split}>
      <section className={styles.panel}>
        <h2>Your organizations</h2>
        {!directory.ok ? <p role="status">Directory unavailable. Enter a known identifier below.</p> :
          directory.organizations.length===0 ? <p>No active memberships found.</p> :
          <ul className={styles.rows}>{directory.organizations.map(org=>
            <li key={org.tenantId}><Link href={"/dashboard?tenantId="+encodeURIComponent(org.tenantId)}
              aria-current={selected?.ok && selected.tenantId===org.tenantId?"true":undefined}>{org.name}<span>→</span></Link></li>
          )}</ul>}
        {directory.ok && directory.truncated && <p>Showing the first 100 organizations.</p>}
        <details><summary>Open by organization identifier</summary>
          <form action="/dashboard" method="get" className={styles.tools}>
            <input aria-label="Organization identifier" name="tenantId" maxLength={128} required placeholder="Organization ID"/>
            <button type="submit">Open</button>
          </form>
        </details>
      </section>
      <section className={styles.panel}>
        <h2>Access and invitations</h2>
        <p>Clinical cases require a separate assignment. Live data access remains disabled.</p>
        <div className={styles.actions}><Link href="/accept-invitation">Accept an invitation</Link>
          <Link href="/organization-onboarding">Request an organization</Link></div>
      </section>
    </div>
    <div className={styles.actions}><Link href="/sign-in">Account</Link><Link href="/demo">Public synthetic demo ↗</Link></div>
  </ClinicalShell>;
}
