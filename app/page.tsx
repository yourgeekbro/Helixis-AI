import Link from "next/link";
import type { Metadata } from "next";
import {
  ArrowRight, ArrowUpRight, BookOpenCheck, ChevronDown, CircleHelp,
  ClipboardCheck, FileText, FlaskConical, History, Layers3, LockKeyhole, Network,
  SearchCheck, ShieldCheck, TriangleAlert,
} from "lucide-react";
import { ClinicalWorld } from "@/components/landing/clinical-world";
import styles from "./landing.module.css";

export const metadata: Metadata = {
  description: "Navigate the Helixis interactive 3D clinical evidence exhibition. Explore synthetic medication records, reconciliation, provenance and clinician-led review.",
};

const sections = [
  { href: "#product", label: "Product" },
  { href: "#world", label: "Explore 3D" },
  { href: "#roadmap", label: "Roadmap" },
  { href: "#trust", label: "Trust" },
  { href: "#faq", label: "FAQ" },
];

const roadmap = [
  { icon: Layers3, title: "Medication evidence", status: "Synthetic evaluation", detail: "Reconciliation and review", current: true },
  { icon: FlaskConical, title: "Investigations", status: "Planned", detail: "Results and source context", current: false },
  { icon: History, title: "Patient 360", status: "Planned", detail: "Longitudinal clinical view", current: false },
  { icon: BookOpenCheck, title: "Encounter briefs", status: "Planned expansion", detail: "Broader evidence-grounded context", current: false },
  { icon: Network, title: "Hospital integrations", status: "Future", detail: "Approved system connections", current: false },
];

const faqs = [
  { question: "What can I explore today?", answer: "The public demo shows fabricated medication evidence, reconciliation, review and encounter-preparation concepts. It is a synthetic evaluation experience, not a clinical service." },
  { question: "Do I need an account for the demo?", answer: "No. You can view the synthetic demonstration without signing in. The separate invitation-only beta does not offer public self-registration." },
  { question: "Can I upload real patient records?", answer: "No. Do not enter patient records, identifiers or other sensitive information. The current demo and beta scope are synthetic only." },
  { question: "Does Helixis recommend treatments?", answer: "No. This evaluation is for source inspection and clinician review; it does not establish medical truth, prescribe or recommend medication changes." },
  { question: "When will hospital integrations be available?", answer: "Live hospital connections and clinical data access are not enabled. Future integrations require separate engineering, institution, privacy and safety approvals." },
  { question: "How do I get beta access?", answer: "Use the beta access information page. An approved identity provider and independently verified organization membership are required. Hosted participation remains subject to approval." },
];

function Brand() {
  return <Link className={styles.brand} href="/" aria-label="Helixis AI home">helixis<span>.</span><small>AI</small></Link>;
}

function EvidenceDetail() {
  return (
    <div id="evidence-example" className={styles.evidenceDetail}>
      <div className={styles.detailHeader}>
        <div><span className={styles.sectionLabel}>SOURCE INSPECTION</span><h3>Conflicting medication status</h3></div>
        <span className={styles.syntheticBadge}><i aria-hidden="true" /> Fabricated</span>
      </div>
      <p>Expand the illustrative source records. No real patient or treatment decision is involved.</p>
      <details className={styles.sourceDetails}>
        <summary>
          <span className={styles.sourceIcon}><FileText size={19} aria-hidden="true" /></span>
          <span className={styles.sourceTitle}><strong>Source A · medication list</strong><small>Recorded 28 Dec 2026</small></span>
          <span className={styles.activeTag}>Active</span>
          <ChevronDown className={styles.disclosureArrow} size={19} aria-hidden="true" />
        </summary>
        <div className={styles.sourceBody}>
          <dl><div><dt>Asserted status</dt><dd>Active</dd></div><div><dt>Effective from</dt><dd>18 Dec 2026</dd></div><div><dt>Recorded</dt><dd>28 Dec 2026</dd></div></dl>
          <p><strong>Fabricated excerpt:</strong> Active medication list entry.</p>
        </div>
      </details>
      <details className={styles.sourceDetails}>
        <summary>
          <span className={styles.sourceIcon}><FileText size={19} aria-hidden="true" /></span>
          <span className={styles.sourceTitle}><strong>Source B · discharge summary</strong><small>Recorded 21 Dec 2026</small></span>
          <span className={styles.stoppedTag}>Stopped</span>
          <ChevronDown className={styles.disclosureArrow} size={19} aria-hidden="true" />
        </summary>
        <div className={styles.sourceBody}>
          <dl><div><dt>Asserted status</dt><dd>Stopped</dd></div><div><dt>Effective from</dt><dd>20 Dec 2026</dd></div><div><dt>Recorded</dt><dd>21 Dec 2026</dd></div></dl>
          <p><strong>Fabricated excerpt:</strong> Medication stopped at discharge.</p>
        </div>
      </details>
      <details className={styles.sourceDetails}>
        <summary>
          <span className={styles.sourceIcon}><CircleHelp size={19} aria-hidden="true" /></span>
          <span className={styles.sourceTitle}><strong>Additional record source</strong><small>Coverage unavailable</small></span>
          <span className={styles.unknownTag}>Unknown</span>
          <ChevronDown className={styles.disclosureArrow} size={19} aria-hidden="true" />
        </summary>
        <div className={styles.sourceBody}><p>No content is available from this source in the example. Missing information is not proof of absence.</p></div>
      </details>
      <div className={styles.detailResult}><TriangleAlert size={21} aria-hidden="true" /><div><strong>Review required, not a guessed answer.</strong><p>The conflicting claims and unavailable source remain visible.</p></div></div>
      <Link className={styles.textLink} href="/demo/workspace/reconciliation">Open synthetic reconciliation <ArrowRight size={17} aria-hidden="true" /></Link>
    </div>
  );
}

export default function HomePage() {
  return (
    <div className={styles.landing} id="top">
      <a className={styles.skipLink} href="#main-content">Skip to content</a>
      <header className={styles.header}>
        <div className={styles.container + " " + styles.headerInner}>
          <Brand />
          <nav className={styles.navigation} aria-label="Site navigation">
            {sections.map(section => <a className={styles.navLink} href={section.href} key={section.href}>{section.label}</a>)}
          </nav>
          <nav className={styles.accountNav} aria-label="Account navigation">
            <Link className={styles.navLink} href="/sign-in">Sign in</Link>
            <Link className={styles.headerButton} href="/sign-up">Beta access <ArrowUpRight size={15} aria-hidden="true" /></Link>
          </nav>
        </div>
      </header>

      <main id="main-content" tabIndex={-1}>
        <ClinicalWorld />

        <section id="workflow-explained" className={styles.workflowSection} aria-labelledby="workflow-heading">
          <div className={styles.container}>
            <div className={styles.workflowHeading}><div><span className={styles.sectionLabel}>01 / THE EVIDENCE PATH</span><h2 id="workflow-heading">Separate records.<br /><span>A reviewable trace.</span></h2></div><p>Helixis brings evidence into one workspace so clinicians can inspect the source of each assertion before deciding what it means.</p></div>
            <div className={styles.flowFrame}>
              <div className={styles.flowMeta}><span>MEDICATION STATUS / FABRICATED CASE</span><span>ILLUSTRATED FINAL STATE</span></div>
              <ol className={styles.flowList}>
                <li><span className={styles.flowStage}>01 / INTAKE</span><h3>Fragmented records</h3><div className={styles.flowSource}><small>SOURCE A · 28 DEC</small><strong>Active · medication list</strong></div><div className={styles.flowSource}><small>SOURCE B · 21 DEC</small><strong>Stopped · discharge</strong></div><div className={styles.flowSource + " " + styles.flowUnknown}><small>SOURCE C</small><strong>Coverage unknown</strong></div></li>
                <li><span className={styles.flowStage}>02 / RECONCILE</span><h3>Link, not overwrite</h3><div className={styles.flowDiagramCenter}><div><Layers3 aria-hidden="true"/><strong>Retain source &amp; time</strong><span>Compare assertions</span></div></div></li>
                <li><span className={styles.flowStage}>03 / PROVENANCE</span><h3>Expose uncertainty</h3><div className={styles.flowTrace}><small>TRACE A · 28 DEC</small><strong>Active</strong></div><div className={styles.flowTrace + " " + styles.conflictTrace}><small>TRACE B · 21 DEC</small><strong>Stopped</strong></div><div className={styles.flowTrace + " " + styles.flowUnknown}><strong>Conflict unresolved</strong></div></li>
                <li><span className={styles.flowStage}>04 / CLINICIAN</span><h3>Review with context</h3><div className={styles.flowReview}><ClipboardCheck aria-hidden="true" size={30}/><strong>Review · document · defer</strong><small>No automated medication decision.</small></div></li>
              </ol>
              <p className={styles.flowNote}><ShieldCheck aria-hidden="true" size={16}/> Illustrative data only. Neither assertion is established as clinical truth.</p>
            </div>
          </div>
        </section>


        <div className={styles.container}>
          <aside className={styles.statusNotice} aria-labelledby="beta-status-heading">
            <div className={styles.noticeIcon}><ShieldCheck size={22} aria-hidden="true" /></div>
            <div><h2 id="beta-status-heading">Invitation-only synthetic beta.</h2><p>Approved identity and independently verified organization membership are required. Public registration and live clinical data access are not enabled.</p></div>
            <Link href="/sign-up">Access information <ArrowRight size={16} aria-hidden="true" /></Link>
          </aside>

        </div>

        <section id="product" className={styles.productSection} aria-labelledby="product-heading">
          <div className={styles.container + " " + styles.productInner}>
            <div className={styles.productCopy}>
              <span className={styles.sectionLabel}><span className={styles.currentIndicator} aria-hidden="true" /> CURRENT SYNTHETIC EVALUATION FOCUS</span>
              <h2 id="product-heading">See the record behind the claim.</h2>
              <p>Medication reconciliation starts with evidence, not an assumed answer.</p>
              <ul className={styles.detailBullets}>
                <li><FileText size={23} aria-hidden="true" /><div><strong>Source identity and timestamps</strong><span>Open the contributing assertions and their recorded context.</span></div></li>
                <li><TriangleAlert size={23} aria-hidden="true" /><div><strong>Conflicts, gaps and stale evidence</strong><span>Keep uncertainty explicit instead of treating missing facts as truth.</span></div></li>
                <li><ClipboardCheck size={23} aria-hidden="true" /><div><strong>Human review</strong><span>Review, document or defer. No automatic clinical resolution.</span></div></li>
              </ul>
              <a className={styles.textLink} href="#evidence-example">Inspect fabricated source records <ArrowRight size={17} aria-hidden="true" /></a>
            </div>
            <EvidenceDetail />
          </div>
        </section>


        <section id="roadmap" className={styles.roadmapSection} aria-labelledby="roadmap-heading">
          <div className={styles.container}>
            <div className={styles.sectionIntro}><div><span className={styles.sectionLabel}>PRODUCT DIRECTION</span><h2 id="roadmap-heading">One workspace.<br />Deliberate expansion.</h2></div><p>Medication evidence first. Broader capabilities follow engineering, independent evaluation and access approvals.</p></div>
            <ol className={styles.roadmapList}>
              {roadmap.map(({ icon: Icon, title, detail, status, current }, index) => (
                <li key={title} className={current ? styles.roadmapCurrent : undefined}><span className={styles.roadmapNumber}>0{index + 1}</span><div className={styles.roadmapIcon}><Icon size={25} aria-hidden="true" /></div><span className={current ? styles.roadmapCurrentStatus : styles.roadmapStatus}>{status}</span><h3>{title}</h3><p>{detail}</p></li>
              ))}
            </ol>
            <p className={styles.roadmapNote}><CircleHelp size={18} aria-hidden="true" /> Planned direction, not a release commitment. Illustrative screens do not establish clinical readiness.</p>
          </div>
        </section>

        <section id="trust" className={styles.trustSection} aria-labelledby="trust-heading">
          <div className={styles.container + " " + styles.trustInner}>
            <div className={styles.trustCopy}><span className={styles.sectionLabel}>TRUST AND OVERSIGHT</span><h2 id="trust-heading">Know the evidence.<br />Know the limits.</h2><p>Helixis is for synthetic evaluation only. Live patient-care use requires separate independent review, approved infrastructure and institutional authorization.</p><Link className={styles.textLink} href="/sign-up">Read beta access information <ArrowRight size={17} aria-hidden="true" /></Link></div>
            <div className={styles.trustChecklist}>
              <article><ShieldCheck size={25} aria-hidden="true" /><h3>Synthetic only</h3><p>No real patient records or identifiers.</p></article>
              <article><LockKeyhole size={25} aria-hidden="true" /><h3>Scoped access</h3><p>Approved identity, membership and permissions.</p></article>
              <article><ClipboardCheck size={25} aria-hidden="true" /><h3>Clinician review</h3><p>No autonomous treatment decisions.</p></article>
              <article><SearchCheck size={25} aria-hidden="true" /><h3>Independent gates</h3><p>No claim of clinical approval or certification.</p></article>
            </div>
          </div>
        </section>

        <section id="faq" className={styles.faqSection} aria-labelledby="faq-heading">
          <div className={styles.container + " " + styles.faqInner}>
            <div><span className={styles.sectionLabel}>COMMON QUESTIONS</span><h2 id="faq-heading">Know before<br />you explore.</h2></div>
            <div className={styles.faqList}>
              {faqs.map(({ question, answer }) => (
                <details className={styles.faqItem} key={question}><summary>{question}<ChevronDown className={styles.disclosureArrow} size={21} aria-hidden="true" /></summary><div className={styles.faqAnswer}><p>{answer}</p>{question === "How do I get beta access?" && <Link className={styles.textLink} href="/sign-up">View access information <ArrowRight size={16} aria-hidden="true" /></Link>}</div></details>
              ))}
            </div>
          </div>
        </section>

        <div className={styles.container}>
          <section className={styles.closing} aria-labelledby="closing-heading">
            <div><span className={styles.eyebrow}>EXPLORE HELIXIS</span><h2 id="closing-heading">Start with the evidence.</h2><p>See the synthetic workspace in action.</p></div>
            <div className={styles.closingActions}><Link className={styles.primaryButton} href="/demo">View synthetic product demo <ArrowRight size={18} aria-hidden="true" /></Link><Link className={styles.secondaryButton} href="/sign-up">How to get beta access</Link></div>
            <span className={styles.closingNote}>Synthetic evaluation only · Not for patient care</span>
          </section>
        </div>
      </main>

      <footer className={styles.footer}>
        <div className={styles.container}>
          <div className={styles.footerInner}>
            <div className={styles.footerBrand}><Brand /><p>Verification-first clinical intelligence.</p></div>
            <nav className={styles.footerNav} aria-label="Product"><h2>Product</h2><a href="#product">Medication evidence</a><a href="#workflow-explained">Evidence path</a><a href="#world">Explore 3D workflow</a><a href="#roadmap">Roadmap</a></nav>
            <nav className={styles.footerNav} aria-label="Resources"><h2>Resources</h2><a href="#trust">Trust and limitations</a><a href="#faq">FAQ</a><Link href="/demo">Synthetic demo</Link></nav>
            <nav className={styles.footerNav} aria-label="Access"><h2>Access</h2><Link href="/sign-in">Sign in</Link><Link href="/sign-up">Beta access</Link><Link href="/accept-invitation">Accept invitation (sign-in required)</Link></nav>
          </div>
          <div className={styles.footerBottom}><span>Helixis AI · Synthetic evaluation only · Not for patient care</span><a href="#top">Back to top <ArrowUpRight size={14} aria-hidden="true" /></a></div>
        </div>
      </footer>
    </div>
  );
}
