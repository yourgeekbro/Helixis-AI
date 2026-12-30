import Link from "next/link";

const features = [
  { title: "One account", detail: "A single personal identity for every Helixis capability and organization membership." },
  { title: "Integration platform", detail: "Hospital-owned connections, certified connectors, scoped credentials and sync operations." },
  { title: "Clinical intelligence", detail: "Facility-scoped patient context, evidence reconciliation and encounter preparation." },
];

export default function HomePage() {
  return (
    <main className="portal-landing">
      <header className="portal-header">
        <Link className="portal-brand" href="/">helixis<span>.</span></Link>
        <nav><Link href="/sign-in">Sign in</Link><Link className="portal-button portal-button-outline" href="/sign-up">Create account</Link></nav>
      </header>
      <section className="portal-hero">
        <div className="portal-eyebrow">ONE IDENTITY · TWO PRODUCT AREAS · SHARED TRUST MODEL</div>
        <h1>Healthcare integrations and clinical intelligence, together.</h1>
        <p>One Helixis account connects the people, organizations and facilities behind your authorized integrations and clinical workspace.</p>
        <div className="portal-actions"><Link className="portal-button" href="/sign-up">Create your account</Link><Link className="portal-button portal-button-light" href="/sign-in">Sign in</Link></div>
        <div className="portal-notice"><strong>Account service not connected in this environment.</strong><span>Registration and sign-in screens are prepared, but credentials are not accepted until an identity provider is selected and configured.</span></div>
      </section>
      <section className="portal-feature-grid">
        {features.map((feature) => <article key={feature.title}><h2>{feature.title}</h2><p>{feature.detail}</p></article>)}
      </section>
      <footer className="portal-footer"><span>Helixis AI</span><span>Secure identity · organization membership · least-privilege access</span><Link href="/demo">View synthetic product demo</Link></footer>
    </main>
  );
}
