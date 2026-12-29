import Link from "next/link";
export default function DashboardPage() {
 return <main className="workspace-gate"><Link className="portal-brand" href="/">helixis<span>.</span></Link><div className="portal-eyebrow">SHARED ORGANIZATION DASHBOARD</div><h1>Your Helixis workspace</h1><p>Organization membership, facility access and product permissions will appear here after a verified sign-in.</p><div className="auth-blocked"><strong>Sign-in is not connected</strong><span>This page does not infer identity, organization membership or permissions from URL parameters or browser state.</span></div><div className="workspace-links"><Link href="/sign-in">Sign in</Link><Link href="/sign-up">Create account</Link><Link href="/demo">Synthetic clinical demo</Link></div></main>;
}
