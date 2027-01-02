import Link from "next/link";
import {
  ArrowRight, ArrowUpRight, CheckCircle2, CircleHelp, ClipboardCheck,
  FileText, Layers3, ShieldCheck, TriangleAlert,
} from "lucide-react";
import styles from "./landing.module.css";

const capabilities = [
  {
    icon: Layers3,
    number: "01",
    title: "Reconcile medication evidence",
    detail: "Compare medication assertions across available records and inspect where source evidence agrees or conflicts.",
  },
  {
    icon: FileText,
    number: "02",
    title: "See the evidence behind a claim",
    detail: "Open the contributing records, timestamps and coverage checks. Missing or stale evidence stays visible.",
  },
  {
    icon: ClipboardCheck,
    number: "03",
    title: "Keep clinicians in control",
    detail: "Review the evidence and document a decision or defer when information is incomplete. Prepare for an encounter without assuming clinical truth.",
  },
];

function EvidencePreview() {
  return (
    <figure className={styles.preview} aria-labelledby="preview-caption">
      <div className={styles.previewHeader}>
        <div className={styles.previewIdentity}>
          <div className={styles.previewMark}><Layers3 size={19} aria-hidden="true" /></div>
          <div><strong>Clinical Intelligence</strong><small>Medication evidence workspace</small></div>
        </div>
        <span className={styles.syntheticBadge}><i /> Synthetic example</span>
      </div>
      <div className={styles.previewBody}>
        <div className={styles.previewLabel}>MEDICATION RECONCILIATION</div>
        <div className={styles.previewTitle}>
          <div><h2>Conflicting medication status</h2><p>Illustrative sample case</p></div>
          <span className={styles.conflictBadge}><TriangleAlert size={14} aria-hidden="true" /> Conflicted</span>
        </div>
        <div className={styles.assertions}>
          <div className={styles.assertion}>
            <FileText size={18} aria-hidden="true" />
            <div><strong>Source A · medication record</strong><span>Recorded in available history</span></div>
            <span className={styles.activeTag}>Active</span>
          </div>
          <div className={styles.assertion}>
            <FileText size={18} aria-hidden="true" />
            <div><strong>Source B · medication record</strong><span>Recorded in available history</span></div>
            <span className={styles.stoppedTag}>Stopped</span>
          </div>
          <div className={styles.assertion}>
            <CircleHelp size={18} aria-hidden="true" />
            <div><strong>Additional record source</strong><span>Not available for this example</span></div>
            <span className={styles.unknownTag}>Unknown</span>
          </div>
        </div>
        <div className={styles.reviewPanel}>
          <ShieldCheck size={20} aria-hidden="true" />
          <div><strong>Clinician review required</strong><p>Conflicting and unavailable evidence remains visible. No medication change is recommended.</p></div>
        </div>
      </div>
      <figcaption id="preview-caption" className={styles.previewCaption}>
        Illustrative synthetic records, not a patient chart.
        <Link href="/demo">Explore the demo <ArrowUpRight size={14} aria-hidden="true" /></Link>
      </figcaption>
    </figure>
  );
}

export default function HomePage() {
  return (
    <div className={styles.landing}>
      <a className={styles.skipLink} href="#main-content">Skip to content</a>
      <header className={styles.header}>
        <div className={styles.container + " " + styles.headerInner}>
          <Link className={styles.brand} href="/" aria-label="Helixis AI home">helixis<span>.</span><small>AI</small></Link>
          <nav className={styles.navigation} aria-label="Main navigation">
            <Link className={styles.navLink} href="/sign-in">Sign in</Link>
            <Link className={styles.headerButton} href="/sign-up">Beta access <ArrowUpRight size={16} aria-hidden="true" /></Link>
          </nav>
        </div>
      </header>

      <main id="main-content">
        <section className={styles.hero} aria-labelledby="hero-heading">
          <div className={styles.container + " " + styles.heroInner}>
            <div className={styles.heroCopy}>
              <div className={styles.eyebrow}><span /> HELIXIS CLINICAL INTELLIGENCE WORKSPACE</div>
              <h1 id="hero-heading">Clarity in the record.<br /><span>Confidence in the evidence.</span></h1>
              <p className={styles.introduction}>Clinical information can be fragmented, incomplete or contradictory. Helixis brings medication evidence together for clinician-led review, with sources, uncertainty and conflicts kept in view.</p>
              <div className={styles.actions}>
                <Link className={styles.primaryButton} href="/demo">View synthetic product demo <ArrowRight size={18} aria-hidden="true" /></Link>
                <Link className={styles.secondaryButton} href="/sign-up">How to get beta access</Link>
              </div>
              <div className={styles.heroNote}><CheckCircle2 size={17} aria-hidden="true" /> Explore fabricated clinical scenarios without entering patient data.</div>
            </div>
            <EvidencePreview />
          </div>
        </section>

        <div className={styles.container}>
          <aside className={styles.statusNotice} aria-labelledby="beta-status-heading">
            <div className={styles.noticeIcon}><ShieldCheck size={22} aria-hidden="true" /></div>
            <div>
              <h2 id="beta-status-heading">Invitation-only synthetic beta.</h2>
              <p>Beta access requires an approved identity provider and independently verified organization membership. Public registration and live clinical data access are not enabled. The demo is not for clinical decision-making.</p>
            </div>
            <Link href="/sign-up">Access information <ArrowRight size={16} aria-hidden="true" /></Link>
          </aside>

          <section className={styles.capabilities} aria-labelledby="capabilities-heading">
            <div className={styles.sectionHeading}>
              <span className={styles.sectionLabel}>VERIFICATION FIRST</span>
              <h2 id="capabilities-heading">From fragmented records to a reviewable clinical context.</h2>
              <p>One workspace, designed to help clinicians understand what available evidence supports, what conflicts and what remains unknown.</p>
            </div>
            <div className={styles.featureGrid}>
              {capabilities.map(({ icon: Icon, number, title, detail }) => (
                <article className={styles.featureCard} key={number}>
                  <div className={styles.featureTop}><span className={styles.featureIcon}><Icon size={24} aria-hidden="true" /></span><span className={styles.featureNumber}>{number}</span></div>
                  <h3>{title}</h3><p>{detail}</p>
                </article>
              ))}
            </div>
          </section>

          <section className={styles.closing} aria-labelledby="closing-heading">
            <div><span className={styles.sectionLabel}>EXPLORE HELIXIS</span><h2 id="closing-heading">Start with the evidence.</h2><p>See how a synthetic medication conflict is surfaced for review.</p></div>
            <Link className={styles.primaryButton} href="/demo">View synthetic product demo <ArrowRight size={18} aria-hidden="true" /></Link>
          </section>
        </div>
      </main>

      <footer className={styles.footer}>
        <div className={styles.container + " " + styles.footerInner}>
          <div><Link className={styles.brand} href="/" aria-label="Helixis AI home">helixis<span>.</span><small>AI</small></Link><p>Verification-first clinical intelligence.</p></div>
          <p>Synthetic evaluation only · Not for patient care</p>
          <nav aria-label="Footer navigation"><Link href="/demo">Demo</Link><Link href="/sign-in">Sign in</Link><Link href="/sign-up">Beta access</Link></nav>
        </div>
      </footer>
    </div>
  );
}
