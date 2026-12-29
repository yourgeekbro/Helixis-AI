import Link from "next/link";
export default function ClinicalWorkspacePage() {
 return <main className="workspace-gate"><Link className="portal-brand" href="/">helixis<span>.</span></Link><div className="portal-eyebrow">CLINICAL INTELLIGENCE</div><h1>Clinical workspace</h1><p>Clinical capabilities require active organization membership, an explicit facility assignment and the relevant clinical permission.</p><div className="auth-blocked"><strong>Clinical access not established</strong><span>No patient, encounter or evidence endpoint is exposed by this placeholder route. Personal account creation alone never grants clinical data access.</span></div><div className="workspace-links"><Link href="/sign-in">Sign in</Link><Link href="/dashboard">Dashboard</Link></div></main>;
}
