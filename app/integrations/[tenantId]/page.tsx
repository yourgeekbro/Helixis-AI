import Link from "next/link";
import { requireCurrentSession } from "../../../lib/server/auth/require-current-session";
export const dynamic = "force-dynamic";
export default async function IntegrationConsolePage() {
 const session = await requireCurrentSession();
 return <main className="workspace-gate"><Link className="portal-brand" href="/">helixis<span>.</span></Link><div className="portal-eyebrow">INTEGRATION CONSOLE</div><h1>Manage authorized connections</h1><p>Signed in as {session.principal.displayName}. Connector, API credential, webhook and synchronization operations require a separately authorized integration role.</p><div className="auth-blocked"><strong>Integration authorization required</strong><span>Personal sign-in alone does not authorize an integration connection. No connection, credential or synchronization operation is exposed by this placeholder route.</span></div><div className="workspace-links"><Link href="/dashboard">Dashboard</Link><form action="/api/auth/logout" method="post"><button className="portal-button portal-button-outline" type="submit">Sign out</button></form></div></main>;
}
