import Link from "next/link";

type Mode = "sign-in"|"sign-up"|"forgot-password"|"verify-email"|"accept-invitation";
const content:Record<Mode,{title:string;description:string;notice:string;secondary:string;secondaryHref:string}>={
  "sign-in":{title:"Welcome back",description:"Sign in through your approved organization identity provider. Access to each institution and facility is verified separately.",
    notice:"No default identity provider is available for this environment. Use the organization and provider identifiers from your beta administrator.",
    secondary:"How to get beta access",secondaryHref:"/sign-up"},
  "sign-up":{title:"Invitation-only beta access",description:"The closed synthetic beta does not offer public self-registration. First arrange an approved personal identity with the institution or beta administrator.",
    notice:"After your identity provider verifies your email, sign in and accept the organization invitation supplied privately by your administrator. Organization owners may request independent platform review; activation is not automatic.",
    secondary:"Sign in with an approved identity",secondaryHref:"/sign-in"},
  "forgot-password":{title:"Recover your institutional account",description:"Helixis does not receive your identity-provider password or manage your MFA devices.",
    notice:"Use the account-recovery or MFA recovery options provided by your institution's identity provider or contact its authorized IT administrator. Never send passwords, recovery codes or one-time authentication codes to Helixis or share an invitation token with support.",
    secondary:"Return to sign in",secondaryHref:"/sign-in"},
  "verify-email":{title:"Verify your email",description:"A verified identity-provider email is required to request an organization or accept an invitation.",
    notice:"Verify your email through your approved identity provider, then sign in again. Helixis does not issue its own verification codes.",
    secondary:"Return to sign in",secondaryHref:"/sign-in"},
  "accept-invitation":{title:"Accept an organization invitation",description:"A verified email matching the invitation is required to create scoped membership.",
    notice:"Sign in using the identity provider specified by your administrator. Enter the privately supplied organization identifier and one-time token only on the invitation acceptance page.",
    secondary:"Sign in to continue",secondaryHref:"/sign-in"},
};
export function AuthStatusPage({mode,oidcStartHref,institutionSelectionRequested=false}:{
  mode:Mode;oidcStartHref?:string;institutionSelectionRequested?:boolean;
}){
  const item=content[mode];
  const startHref=mode==="sign-in"&&typeof oidcStartHref==="string"?oidcStartHref:undefined;
  return <main className="auth-page">
    <div className="auth-card">
      <Link className="portal-brand auth-brand" href="/">helixis<span>.</span></Link>
      <div className="portal-eyebrow">HELIXIS · CLOSED SYNTHETIC BETA</div>
      <h1>{item.title}</h1><p>{item.description}</p>
      {startHref?<div>
        <div className="auth-blocked" role="status"><strong>{institutionSelectionRequested?"Institutional sign-in selected":"Configured sign-in available"}</strong>
          <span>The server verifies the selected OpenID Connect registration before authentication. Helixis never collects your provider password.</span></div>
        <Link className="portal-button auth-sso-button" href={startHref}>Continue with institutional sign-in</Link>
      </div>:<div className="auth-blocked" role="status">
        <strong>{mode==="sign-in"?(institutionSelectionRequested?"Institution selection incomplete or unavailable":"Choose institutional sign-in"):
          mode==="sign-up"?"Public registration is closed":"Identity-provider action required"}</strong>
        <span>{item.notice}</span>
      </div>}
      {mode==="sign-in"&&<>
        <form className="auth-fields onboarding-fields" method="get" action="/sign-in">
          <h2>Use your institution</h2>
          <label>Organization identifier<input name="tenantId" required maxLength={128} pattern="[A-Za-z0-9][A-Za-z0-9._\\-]{0,127}" autoComplete="off" /></label>
          <label>Identity provider identifier<input name="providerId" required maxLength={64} pattern="[a-z0-9](?:[a-z0-9\\-]{0,62}[a-z0-9])?" autoComplete="off" /></label>
          <button className="portal-button portal-button-outline" type="submit">Select identity provider</button>
        </form>
        <p>Use the identifiers supplied by your administrator. For security, institutional providers are not exposed in a public directory.</p>
      </>}
      <Link className="auth-secondary" href={item.secondaryHref}>{item.secondary}</Link>
      {mode==="sign-in"&&<Link className="auth-muted-link" href="/forgot-password">Password or MFA recovery</Link>}
      {mode==="sign-up"&&<Link className="auth-muted-link" href="/accept-invitation">Already signed in? Accept your invitation</Link>}
      <div className="auth-footnote">A personal identity does not grant access to hospital data. Organization membership, facility permissions and clinical access are verified independently.</div>
    </div>
    <Link className="auth-back" href="/">← Back to Helixis</Link>
  </main>;
}
