import Link from "next/link";
import { requireCurrentSession } from "../../../lib/server/auth/require-current-session";
export const dynamic = "force-dynamic";
export default async function OrganizationPage() {
 const session = await requireCurrentSession();
 return <main className="workspace-gate"><Link className="portal-brand" href="/">helixis<span>.</span></Link><div className="portal-eyebrow">ORGANIZATION CONTROL PLANE</div><h1>Organization workspace</h1><p>Signed in as {session.principal.displayName}. Organization details, facilities, members, developer access and audit views require an active server-resolved membership.</p><div className="auth-blocked"><strong>Organization membership not resolved</strong><span>The tenant ID in the URL is only a selector. No organization content is returned until the authoritative membership and permissions service confirms access.</span></div><div className="workspace-links"><Link href="/dashboard">Dashboard</Link><form action="/api/auth/logout" method="post"><button className="portal-button portal-button-outline" type="submit">Sign out</button></form></div></main>;
}
