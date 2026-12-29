import Link from "next/link";
import { requireCurrentSession } from "../../lib/server/auth/require-current-session";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
 const session = await requireCurrentSession();
 return <main className="workspace-gate"><Link className="portal-brand" href="/">helixis<span>.</span></Link>
  <div className="portal-eyebrow">SHARED ORGANIZATION DASHBOARD</div>
  <h1>Welcome to Helixis</h1>
  <p>You are signed in as {session.principal.displayName}. One personal identity can hold separate memberships across several organizations.</p>
  <div className="auth-blocked"><strong>Organization membership is not yet connected</strong><span>A valid personal sign-in does not grant hospital or facility access. Organization membership, role permissions and facility assignments must be resolved from the authoritative directory before protected workspace data is shown.</span></div>
  <div className="workspace-links"><Link href="/sign-in">Account</Link><Link href="/demo">Synthetic clinical demo</Link>
   <form action="/api/auth/logout" method="post"><button className="portal-button portal-button-outline" type="submit">Sign out</button></form>
  </div>
 </main>;
}
