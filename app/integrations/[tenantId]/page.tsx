import Link from "next/link";
export default function IntegrationConsolePage() {
 return <main className="workspace-gate"><Link className="portal-brand" href="/">helixis<span>.</span></Link><div className="portal-eyebrow">INTEGRATION CONSOLE</div><h1>Manage authorized connections</h1><p>Connectors, API credentials, webhooks and synchronization are controlled by separate integration permissions and facility scope.</p><div className="auth-blocked"><strong>Integration authorization required</strong><span>No connection or credential operation is exposed by this placeholder route. Server-side authorization is required before any future API is added.</span></div><div className="workspace-links"><Link href="/sign-in">Sign in</Link><Link href="/dashboard">Dashboard</Link></div></main>;
}
