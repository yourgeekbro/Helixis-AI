import Link from "next/link";
import { requireCurrentSession } from "../../lib/server/auth/require-current-session";
import { OrganizationOnboardingForm } from "../../components/organization/organization-onboarding-form";

export const dynamic = "force-dynamic";
export const metadata = { referrer: "no-referrer" as const };

export default async function OrganizationOnboardingPage() {
  const { principal } = await requireCurrentSession();
  const verified = principal.emailVerified === true && Boolean(principal.email?.trim());
  return <main className="auth-page">
    <div className="auth-card">
      <Link className="portal-brand auth-brand" href="/">helixis<span>.</span></Link>
      <h1>Organization onboarding</h1>
      <p>Submit a request for independent platform review. A request does not activate an organization or authorize access to clinical data.</p>
      <p>Signed in as {principal.displayName}.</p>
      <p>After submission, keep the identifier and check your request status here. Only an independent platform decision may activate a verified organization.</p>
      {!verified && <div className="auth-blocked" role="status"><strong>Verified email required</strong><span>Verify your email through your identity provider before submitting an organization request.</span></div>}
      <OrganizationOnboardingForm canSubmit={verified} />
      <Link className="auth-secondary" href="/dashboard">Return to dashboard</Link>
    </div>
  </main>;
}
