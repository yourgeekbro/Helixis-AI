import Link from "next/link";

type Mode = "sign-in" | "sign-up" | "forgot-password" | "verify-email" | "accept-invitation";
const content: Record<Mode, { title: string; description: string; notice: string; primary: string; secondary: string; secondaryHref: string }> = {
  "sign-in": { title:"Welcome back", description:"Sign in once to access every organization and product capability granted to your account.", notice:"Secure authentication is not connected in this environment. No password is collected or submitted.", primary:"Sign-in unavailable", secondary:"Create a Helixis account", secondaryHref:"/sign-up" },
  "sign-up": { title:"Create your Helixis account", description:"One personal account can belong to multiple organizations. Membership and facility permissions are granted separately.", notice:"Account registration is not enabled until an identity provider is selected, configured and validated.", primary:"Registration unavailable", secondary:"Already have an account? Sign in", secondaryHref:"/sign-in" },
  "forgot-password": { title:"Recover your account", description:"Password recovery is handled by the configured identity provider and must not reveal whether an email is registered.", notice:"Password recovery is not connected in this environment.", primary:"Recovery unavailable", secondary:"Return to sign in", secondaryHref:"/sign-in" },
  "verify-email": { title:"Verify your email", description:"Email verification is required before organization creation or invitation acceptance.", notice:"Email verification is not connected in this environment. Verification tokens are not accepted here.", primary:"Verification unavailable", secondary:"Return to sign in", secondaryHref:"/sign-in" },
  "accept-invitation": { title:"Accept an organization invitation", description:"Accepting an invitation requires a verified email matching the invitation and creates scoped organization membership.", notice:"Invitation acceptance is not enabled until the identity provider and membership repository are configured.", primary:"Invitation acceptance unavailable", secondary:"Sign in to continue", secondaryHref:"/sign-in" },
};
export function AuthStatusPage({ mode }: { mode: Mode }) {
  const item = content[mode];
  return <main className="auth-page">
    <div className="auth-card">
      <Link className="portal-brand auth-brand" href="/">helixis<span>.</span></Link>
      <div className="portal-eyebrow">HELIXIS ACCOUNT</div>
      <h1>{item.title}</h1><p>{item.description}</p>
      <div className="auth-blocked" role="status"><strong>Authentication provider not configured</strong><span>{item.notice}</span></div>
      <fieldset disabled className="auth-fields" aria-label="Authentication form unavailable">
        {mode === "sign-up" && <label>Full name<input autoComplete="name" placeholder="Your full name" /></label>}
        {mode !== "verify-email" && mode !== "accept-invitation" && <label>Email address<input type="email" autoComplete="email" placeholder="you@organization.com" /></label>}
        {(mode === "sign-in" || mode === "sign-up") && <label>Password<input type="password" autoComplete={mode === "sign-in" ? "current-password" : "new-password"} placeholder="Password" /></label>}
        <button type="button" disabled>{item.primary}</button>
      </fieldset>
      <Link className="auth-secondary" href={item.secondaryHref}>{item.secondary}</Link>
      {mode === "sign-in" && <Link className="auth-muted-link" href="/forgot-password">Forgot password?</Link>}
      <div className="auth-footnote">Your personal account does not grant access to hospital data. Organization membership and facility-level permissions are independently verified for every protected request.</div>
    </div>
    <Link className="auth-back" href="/">← Back to Helixis</Link>
  </main>;
}
