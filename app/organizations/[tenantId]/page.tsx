import Link from "next/link";
export default function OrganizationPage() {
 return <main className="workspace-gate"><Link className="portal-brand" href="/">helixis<span>.</span></Link><div className="portal-eyebrow">ORGANIZATION CONTROL PLANE</div><h1>Organization workspace</h1><p>Organization details, facilities, members, developer access and audit views require an active server-resolved membership.</p><div className="auth-blocked"><strong>Access not established</strong><span>A tenant ID in the URL is only a selector. It is never proof of membership or authorization.</span></div><div className="workspace-links"><Link href="/sign-in">Sign in</Link><Link href="/dashboard">Dashboard</Link></div></main>;
}
