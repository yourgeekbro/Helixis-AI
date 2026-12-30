import Link from "next/link";
import { requireCurrentSession } from "../../../lib/server/auth/require-current-session";
export const dynamic = "force-dynamic";
export default async function ClinicalWorkspacePage() {
 const session = await requireCurrentSession();
 return <main className="workspace-gate"><Link className="portal-brand" href="/">helixis<span>.</span></Link><div className="portal-eyebrow">CLINICAL INTELLIGENCE</div><h1>Clinical workspace</h1><p>Signed in as {session.principal.displayName}. Clinical capabilities require an active organization membership, an explicit facility assignment and the relevant clinical permission.</p><div className="auth-blocked"><strong>Clinical access not established</strong><span>No patient, encounter or evidence endpoint is exposed by this route. Personal account creation or sign-in never grants access to hospital clinical data.</span></div><div className="workspace-links"><Link href="/dashboard">Dashboard</Link><form action="/api/auth/logout" method="post"><button className="portal-button portal-button-outline" type="submit">Sign out</button></form></div></main>;
}
