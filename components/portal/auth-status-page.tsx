import Link from "next/link";

type Mode = "sign-in" | "sign-up" | "forgot-password" | "verify-email" | "accept-invitation";
const content: Record<Mode, { title: string; description: string; notice: string; primary: string; secondary: string; secondaryHref: string }> = {
  "sign-in": { title:"Welcome back", description:"Sign in once to access every organization and product capability granted to your account.", notice:"No identity provider is configured for this environment. Passwords are never collected by this page.", primary:"Sign-in unavailable", secondary:"Create a Helixis account", secondaryHref:"/sign-up" },
  "sign-up": { title:"Create your Helixis account", description:"One personal account can belong to multiple organizations. Membership and facility permissions are granted separately.", notice:"Self-registration is controlled by the institution's selected identity provider. This environment has not enabled registration.", primary:"Registration unavailable", secondary:"Already have an account? Sign in", secondaryHref:"/sign-in" },
  "forgot-password": { title:"Recover your account", description:"Password recovery is handled by the configured identity provider and must not reveal whether an email is registered.", notice:"Password recovery is provided by your identity provider. It is not exposed as a local Helixis password form.", primary:"Recovery unavailable", secondary:"Return to sign in", secondaryHref:"/sign-in" },
  "verify-email": { title:"Verify your email", description:"Email verification is required before organization creation or invitation acceptance.", notice:"Email verification is managed by the configured identity provider.", primary:"Verification unavailable", secondary:"Return to sign in", secondaryHref:"/sign-in" },
  "accept-invitation": { title:"Accept an organization invitation", description:"Accepting an invitation requires a verified email matching the invitation and creates scoped organization membership.", notice:"Invitation acceptance requires a verified account and a durable organization invitation service.", primary:"Invitation acceptance unavailable", secondary:"Sign in to continue", secondaryHref:"/sign-in" },
};
export function AuthStatusPage({ mode, oidcStartHref }: { mode: Mode; oidcStartHref?: string }) {
  const item = content[mode];
  const startHref = mode === "sign-in" && typeof oidcStartHref === "string"
    ? oidcStartHref
    : undefined;
  return <main className="auth-page">
    <div className="auth-card">
      <Link className="portal-brand auth-brand" href="/">helixis<span>.</span></Link>
      <div className="portal-eyebrow">HELIXIS ACCOUNT</div>
      <h1>{item.title}</h1><p>{item.description}</p>
      {startHref ? <>
        <div className="auth-blocked" role="status"><strong>Institutional sign-in enabled</strong><span>Authentication is delegated to your organization&apos;s configured OpenID Connect provider. Helixis never receives or stores your identity-provider password.</span></div>
        <Link className="portal-button auth-sso-button" href={startHref}>Continue with institutional sign-in</Link>
      </> : <>
        <div className="auth-blocked" role="status"><strong>{mode === "sign-up" ? "Self-registration unavailable" : mode === "sign-in" ? "Identity provider not configured" : "Identity provider action required"}</strong><span>{item.notice}</span></div>
        <fieldset disabled className="auth-fields" aria-label="Authentication form unavailable">
          {mode === "sign-up" && <label>Full name<input autoComplete="name" placeholder="Your full name" /></label>}
          {mode !== "verify-email" && mode !== "accept-invitation" && <label>Email address<input type="email" autoComplete="email" placeholder="you@organization.com" /></label>}
          {(mode === "sign-in" || mode === "sign-up") && <label>Password<input type="password" autoComplete={mode === "sign-in" ? "current-password" : "new-password"} placeholder="Password" /></label>}
          <button type="button" disabled>{item.primary}</button>
        </fieldset>
      </>}
      <Link className="auth-secondary" href={item.secondaryHref}>{item.secondary}</Link>
      {mode === "sign-in" && <Link className="auth-muted-link" href="/forgot-password">Forgot password?</Link>}
      <div className="auth-footnote">Your personal account does not grant access to hospital data. Organization membership and facility-level permissions are independently verified for every protected request.</div>
    </div>
    <Link className="auth-back" href="/">← Back to Helixis</Link>
  </main>;
}
