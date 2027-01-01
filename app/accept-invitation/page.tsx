import Link from "next/link";
import { requireCurrentSession } from "../../lib/server/auth/require-current-session";
import { InvitationAcceptanceForm } from "../../components/organization/invitation-acceptance-form";

export const dynamic = "force-dynamic";
export const metadata = { referrer: "no-referrer" as const };

export default async function AcceptInvitationPage() {
  const { principal } = await requireCurrentSession();
  const verified = principal.emailVerified === true && Boolean(principal.email?.trim());
  return <main className="auth-page">
    <div className="auth-card">
      <Link className="portal-brand auth-brand" href="/">helixis<span>.</span></Link>
      <h1>Accept an organization invitation</h1>
      <p>Enter the organization identifier and one-time token shared by your administrator. Your signed-in identity must match the invitation.</p>
      <p>Signed in as {principal.displayName}{verified ? " (" + principal.email + ")" : ""}.</p>
      {verified ? <InvitationAcceptanceForm /> : <div className="auth-blocked" role="status">
        <strong>Verified email required</strong><span>Verify your email with your identity provider, then sign in again. An unverified account cannot accept an invitation.</span>
      </div>}
      <Link className="auth-secondary" href="/dashboard">Return to dashboard</Link>
    </div>
  </main>;
}
