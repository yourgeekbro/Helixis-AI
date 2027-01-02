import Link from "next/link";
import type { Metadata } from "next";
import {
  ArrowRight, ArrowUpRight, BookOpenCheck, CheckCircle2, ChevronDown, CircleHelp,
  ClipboardCheck, FileText, FlaskConical, History, Layers3, LockKeyhole, Network,
  SearchCheck, ShieldCheck, Stethoscope, TriangleAlert,
} from "lucide-react";
import { EvidenceFlow } from "@/components/landing/evidence-flow";
import styles from "./landing.module.css";

export const metadata: Metadata = {
  description: "Explore the Helixis verification-first clinical intelligence workspace through synthetic medication evidence, source inspection and clinician-led review.",
};

const sections = [
  { href: "#product", label: "Product" },
  { href: "#workflow", label: "How it works" },
  { href: "#roadmap", label: "Roadmap" },
  { href: "#trust", label: "Trust" },
  { href: "#faq", label: "FAQ" },
];

const steps = [
  { icon: SearchCheck, title: "Open a case", detail: "Start with an assigned synthetic case or explore the public demonstration." },
  { icon: Layers3, title: "Inspect the evidence", detail: "Compare assertions, sources, dates and coverage. See what conflicts or remains unknown." },
  { icon: ClipboardCheck, title: "Review or defer", detail: "Explore a clinician decision in the demo without writing to a patient chart." },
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

function WorkflowComparison() {
  return (
    <div className={styles.comparison} role="group" aria-label="Illustrative workflow comparison">
      <div className={styles.comparisonColumn}>
        <span className={styles.comparisonLabel}>FRAGMENTED RECORDS</span>
        <div className={styles.fragmentStack}>
          <div><FileText size={18} aria-hidden="true" /> Medication list <span>Active</span></div>
          <div><FileText size={18} aria-hidden="true" /> Discharge summary <span>Stopped</span></div>
          <div><CircleHelp size={18} aria-hidden="true" /> Other record <span>Unavailable</span></div>
        </div>
        <p>Find and compare separate records.</p>
      </div>
      <div className={styles.comparisonArrow}><ArrowRight size={23} aria-hidden="true" /></div>
      <div className={styles.comparisonColumn + " " + styles.comparisonOrganized}>
        <span className={styles.comparisonLabel}>HELIXIS REVIEW WORKSPACE</span>
        <div className={styles.organizedRows}>
          <div><Layers3 size={18} aria-hidden="true" /><span>Source-linked evidence</span><CheckCircle2 size={17} aria-hidden="true" /></div>
          <div><TriangleAlert size={18} aria-hidden="true" /><span>Conflict kept visible</span><b>Review</b></div>
          <div><CircleHelp size={18} aria-hidden="true" /><span>Missing coverage</span><b>Unknown</b></div>
        </div>
        <p>Compare assertions in one review view.</p>
      </div>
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
        <section className={styles.hero} aria-labelledby="hero-heading">
          <div className={styles.container + " " + styles.heroInner}>
            <div className={styles.heroCopy}>
              <div className={styles.eyebrow}><span aria-hidden="true" /> HELIXIS CLINICAL INTELLIGENCE WORKSPACE</div>
              <h1 id="hero-heading">Clarity in the record.<br /><span>Confidence in the evidence.</span></h1>
              <p className={styles.introduction}>From fragmented medication records to source-linked evidence and clinician-led review. See what agrees, what conflicts and what remains unknown.</p>
              <div className={styles.actions}>
                <Link className={styles.primaryButton} href="/demo">View synthetic product demo <ArrowRight size={18} aria-hidden="true" /></Link>
                <Link className={styles.secondaryButton} href="/sign-up">How to get beta access</Link>
              </div>
              <div className={styles.heroNote}><CheckCircle2 size={17} aria-hidden="true" /> Synthetic evaluation only. No patient data or clinical decisions.</div>
            </div>
            <EvidenceFlow />
          </div>
        </section>

        <div className={styles.container}>
          <aside className={styles.statusNotice} aria-labelledby="beta-status-heading">
            <div className={styles.noticeIcon}><ShieldCheck size={22} aria-hidden="true" /></div>
            <div><h2 id="beta-status-heading">Invitation-only synthetic beta.</h2><p>Approved identity and independently verified organization membership are required. Public registration and live clinical data access are not enabled.</p></div>
            <Link href="/sign-up">Access information <ArrowRight size={16} aria-hidden="true" /></Link>
          </aside>

          <section className={styles.problemSection} aria-labelledby="problem-heading">
            <div className={styles.sectionIntro}>
              <div><span className={styles.sectionLabel}>THE PROBLEM</span><h2 id="problem-heading">Less searching.<br />More evidence in view.</h2></div>
              <p>Fragmented records create review work. Helixis is designed to bring the available evidence into one workspace while preserving uncertainty. Time and effort savings remain evaluation goals, not measured results.</p>
            </div>
            <WorkflowComparison />
            <div className={styles.comparisonFoot}><span><CheckCircle2 size={17} aria-hidden="true" /> Organize the search, not the clinical decision.</span><span>Illustrative workflow · no measured time-saving claim</span></div>
          </section>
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
              <Link className={styles.textLink} href="/demo">Explore the synthetic product demo <ArrowRight size={17} aria-hidden="true" /></Link>
            </div>
            <EvidenceDetail />
          </div>
        </section>

        <section id="workflow" className={styles.workflowSection} aria-labelledby="workflow-heading">
          <div className={styles.container}>
            <div className={styles.centerHeading}><span className={styles.sectionLabel}>HOW IT WORKS</span><h2 id="workflow-heading">One review journey. Three steps.</h2><p>Explore the intended clinician workflow with fabricated records.</p></div>
            <ol className={styles.workflowSteps}>
              {steps.map(({ icon: Icon, title, detail }, index) => (
                <li key={title}><span className={styles.stepNumber}>0{index + 1}</span><div className={styles.stepVisual}><Icon size={32} aria-hidden="true" /></div><h3>{title}</h3><p>{detail}</p></li>
              ))}
            </ol>
            <div className={styles.workflowAction}><Link className={styles.darkButton} href="/demo">Try the synthetic workflow <ArrowRight size={17} aria-hidden="true" /></Link><span>No account required for the public demo.</span></div>
          </div>
        </section>

        <section className={styles.audienceSection} aria-labelledby="audience-heading">
          <div className={styles.container + " " + styles.audienceInner}>
            <div><span className={styles.eyebrow}>DESIGNED AROUND CLINICIANS</span><h2 id="audience-heading">Care teams first.<br />Institutions in the loop.</h2></div>
            <div className={styles.audienceGroups}>
              <article><Stethoscope size={27} aria-hidden="true" /><div><h3>Clinicians</h3><p>Evaluate clearer source inspection and review workflows.</p></div></article>
              <article><ShieldCheck size={27} aria-hidden="true" /><div><h3>Institutional teams</h3><p>Evaluate scoped access, traceability and usability.</p></div></article>
              <p>Intended evaluation goals, not validated clinical outcomes.</p>
            </div>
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
            <nav className={styles.footerNav} aria-label="Product"><h2>Product</h2><a href="#product">Medication evidence</a><a href="#workflow">How it works</a><a href="#roadmap">Roadmap</a></nav>
            <nav className={styles.footerNav} aria-label="Resources"><h2>Resources</h2><a href="#trust">Trust and limitations</a><a href="#faq">FAQ</a><Link href="/demo">Synthetic demo</Link></nav>
            <nav className={styles.footerNav} aria-label="Access"><h2>Access</h2><Link href="/sign-in">Sign in</Link><Link href="/sign-up">Beta access</Link><Link href="/accept-invitation">Accept invitation (sign-in required)</Link></nav>
          </div>
          <div className={styles.footerBottom}><span>Helixis AI · Synthetic evaluation only · Not for patient care</span><a href="#top">Back to top <ArrowUpRight size={14} aria-hidden="true" /></a></div>
        </div>
      </footer>
    </div>
  );
}
