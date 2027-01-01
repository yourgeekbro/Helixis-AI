"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { reconcileMedicationEvidence } from "../../lib/domain/clinical/reconciliation";
import type { ReconciliationDecision } from "../../lib/domain/clinical/medication";
import { proveMedicationStatusClaim } from "../../lib/domain/clinical/claim-proof";
import { completeMedicationCoverage, syntheticMedicationAssertions } from "../../lib/domain/clinical/fixtures/medication-evidence";
import {
  Activity, AlertCircle, AlertTriangle, ArrowRight, Bell, CalendarDays, CheckCircle2,
  ChevronDown, ChevronRight, CircleHelp, FileCheck2, FileText, FlaskConical, HeartPulse,
  LayoutDashboard, Menu, MoreHorizontal, Pill, Plus, Search, Settings2, ShieldCheck,
  SlidersHorizontal, Sparkles, Users, X
} from "lucide-react";

type Patient = {
  id: string; initials: string; name: string; age: number; sex: string; mrn: string;
  department: string; lastVisit: string; status: "SUPPORTED" | "CONFLICTED" | "PARTIAL" | "STALE";
  issues: number; summary: string;
};

const patients: Patient[] = [
  { id:"p1", initials:"AK", name:"Ahmed Khan", age:62, sex:"Male", mrn:"HX-20481", department:"General Medicine", lastVisit:"Today, 09:42", status:"CONFLICTED", issues:2, summary:"Medication status differs between discharge note and active medication list." },
  { id:"p2", initials:"SF", name:"Sara Farooq", age:48, sex:"Female", mrn:"HX-19832", department:"General Medicine", lastVisit:"Today, 09:18", status:"SUPPORTED", issues:0, summary:"Recent investigation history is consistent across available sources." },
  { id:"p3", initials:"UM", name:"Usman Malik", age:71, sex:"Male", mrn:"HX-18756", department:"General Medicine", lastVisit:"Yesterday", status:"PARTIAL", issues:1, summary:"Previous facility records are unavailable for the requested period." },
  { id:"p4", initials:"ZN", name:"Zainab Noor", age:35, sex:"Female", mrn:"HX-21309", department:"General Medicine", lastVisit:"Yesterday", status:"STALE", issues:1, summary:"Last verified medication reconciliation is older than the configured freshness window." },
  { id:"p5", initials:"RH", name:"Rashid Hussain", age:58, sex:"Male", mrn:"HX-17642", department:"General Medicine", lastVisit:"24 Dec 2026", status:"SUPPORTED", issues:0, summary:"No unresolved discrepancies in the reviewed evidence set." },
];

const cases = [
  { id:"RC-0284", title:"Metformin — medication status mismatch", patient:"Ahmed Khan", detail:"Discharge note indicates stopped · Medication list indicates active", type:"Medication", severity:"High", age:"18m ago" },
  { id:"RC-0281", title:"Lisinopril — conflicting effective dates", patient:"Ahmed Khan", detail:"Two source records disagree on the active-from date", type:"Temporal", severity:"Medium", age:"2h ago" },
  { id:"RC-0277", title:"Incomplete prior facility history", patient:"Usman Malik", detail:"External source query returned partial history coverage", type:"Coverage", severity:"Medium", age:"Yesterday" },
];

// Fabricated, patient-linked demonstration evidence. Never use this fixture pattern
// as a substitute for an authorized, server-side clinical data integration.
const demoMedicationCoverage = syntheticMedicationAssertions.map((assertion, index) => ({
  ...completeMedicationCoverage,
  id: `coverage-demo-${index + 1}`,
  sourceId: assertion.source.id,
  periodStart: "2026-12-01T00:00:00.000Z",
  periodEnd: "2026-12-30T00:00:00.000Z",
  queriedAt: "2026-12-29T10:00:00.000Z",
}));
const demoMedicationProof = proveMedicationStatusClaim({
  claim: {
    id: "claim-demo-metformin-status",
    medication: { display: "Metformin", strength: "500 mg", form: "tablet" },
    expectedStatus: "ACTIVE",
    asOf: "2026-12-29T11:00:00.000Z",
    evidenceAssertionIds: syntheticMedicationAssertions.map((assertion) => assertion.id),
    coverageRequirements: [{
      sourceIds: syntheticMedicationAssertions.map((assertion) => assertion.source.id),
      scope: "MEDICATION_HISTORY",
      periodStart: "2026-12-01T00:00:00.000Z",
      periodEnd: "2026-12-30T00:00:00.000Z",
    }],
  },
  assertions: syntheticMedicationAssertions,
  coverage: demoMedicationCoverage,
  policy: { evaluatedAt: "2026-12-29T12:00:00.000Z", staleAfterMs: 30 * 24 * 60 * 60 * 1000 },
});

function Status({ value }: { value: Patient["status"] }) {
  const labels = { SUPPORTED:"Supported", CONFLICTED:"Conflicted", PARTIAL:"Partial", STALE:"Stale" };
  return <span className={`status status-${value.toLowerCase()}`}><i />{labels[value]}</span>;
}

export default function Home() {
  const [activeNav, setActiveNav] = useState("Overview");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All patients");
  const [selected, setSelected] = useState<Patient>(patients[0]);
  const [showPatient, setShowPatient] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const resolved: string[] = [];
  const [mobileNav, setMobileNav] = useState(false);
  const [demoReviewDecisions, setDemoReviewDecisions] = useState<ReconciliationDecision[]>([]);
  const [reviewOutcome, setReviewOutcome] = useState<ReconciliationDecision["outcome"]>("DEFERRED");
  const [reviewRationale, setReviewRationale] = useState("");

  const reviewedDemoReconciliation = useMemo(() => reconcileMedicationEvidence({
    assertions: syntheticMedicationAssertions,
    coverage: demoMedicationCoverage,
    decisions: demoReviewDecisions,
    policy: { asOf: "2026-12-29T11:00:00.000Z", staleAfterMs: 30 * 24 * 60 * 60 * 1000 },
  }), [demoReviewDecisions]);
  const demoMetforminGroup = reviewedDemoReconciliation.groups[0];

  const recordDemoReview = () => {
    const rationale = reviewRationale.trim();
    if (!rationale) return;
    const previousDecision = demoReviewDecisions[demoReviewDecisions.length - 1];
    const decision: ReconciliationDecision = {
      id: `demo-review-${Date.now()}`,
      medicationDisplay: "Metformin",
      outcome: reviewOutcome,
      actor: { id: "demo-clinician-01", displayName: "Dr. Ibrahim Malik", role: "Consultant physician" },
      decidedAt: new Date().toISOString(),
      rationale,
      referencedAssertionIds: syntheticMedicationAssertions.map((assertion) => assertion.id),
      ...(previousDecision ? { supersedesDecisionId: previousDecision.id } : {}),
    };
    setDemoReviewDecisions((current) => [...current, decision]);
    setReviewRationale("");
  };

  const filteredPatients = useMemo(() => patients.filter(p => {
    const matches = [p.name,p.mrn,p.department].join(" ").toLowerCase().includes(query.toLowerCase());
    const statusMatch = filter === "All patients" || p.status === filter.toUpperCase();
    return matches && statusMatch;
  }), [query, filter]);

  const openPatient = (p: Patient) => { setSelected(p); setShowPatient(true); };

  return (
    <main className="app-shell">
      <aside className={`sidebar ${mobileNav ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark"><Activity size={21} strokeWidth={2.2}/></div>
          <div><div className="brand-name">helixis<span>.</span></div><div className="brand-caption">CLINICAL INTELLIGENCE</div></div>
          <button className="icon-btn sidebar-close" onClick={() => setMobileNav(false)} aria-label="Close menu"><X size={18}/></button>
        </div>
        <div className="workspace-switch"><div className="workspace-icon">GM</div><div className="workspace-copy"><b>General Medicine</b><span>Clinical workspace</span></div><ChevronDown size={15}/></div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="nav-list">
          {[
            {name:"Overview",icon:LayoutDashboard},
            {name:"Patients",icon:Users,count:"24"},
            {name:"Reconciliation",icon:GitIcon,count:"3"},
            {name:"Clinical briefs",icon:FileText},
            {name:"Evidence explorer",icon:ShieldCheck},
          ].map(item => <button key={item.name} onClick={() => {setActiveNav(item.name);setMobileNav(false);}} className={`nav-item ${activeNav===item.name?"active":""}`}><item.icon size={18}/><span>{item.name}</span>{item.count&&<em>{item.count}</em>}</button>)}
        </nav>
        <div className="nav-label nav-label-lower">MANAGEMENT</div>
        <nav className="nav-list">
          <button className="nav-item" onClick={() => setActiveNav("Audit log")}><FileCheck2 size={18}/><span>Audit log</span></button>
          <button className="nav-item" onClick={() => setActiveNav("Settings")}><Settings2 size={18}/><span>Settings</span></button>
        </nav>
        <div className="sidebar-bottom">
          <div className="secure-card"><div className="secure-icon"><ShieldCheck size={16}/></div><div><b>Evidence-first by design</b><span>Every finding stays traceable.</span></div></div>
          <div className="profile-row"><div className="avatar avatar-user">IM</div><div className="profile-copy"><b>Dr. Ibrahim Malik (demo)</b><span>Fictional clinician</span></div><MoreHorizontal size={18}/></div>
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar">
          <div className="topbar-left"><button className="icon-btn mobile-menu" onClick={()=>setMobileNav(true)} aria-label="Open menu"><Menu size={20}/></button><div className="breadcrumb">Workspace <ChevronRight size={14}/> <b>{activeNav}</b></div></div>
          <div className="topbar-actions"><div className="system-status"><span/>Synthetic demo</div><button className="icon-btn notification-btn" onClick={()=>setShowNotifications(!showNotifications)} aria-label="Notifications"><Bell size={18}/><i/></button><div className="top-avatar">IM</div></div>
          {showNotifications&&<div className="notification-pop"><b>Notifications</b><p><AlertTriangle size={15}/> 3 reconciliation items need review.</p><p><CheckCircle2 size={15}/> Sample evidence status — not a live service check.</p></div>}
        </header>

        <div className="content">
          <div className="page-heading">
            <div><div className="eyebrow"><span className="eyebrow-dot"/> TUESDAY, 29 DECEMBER 2026</div><h1>Good morning, Dr. Malik <span>✳</span></h1><p className="page-subtitle">Here’s the clinical picture across your workspace today.</p></div>
            <button className="primary-btn" onClick={()=>openPatient(patients[0])}><Plus size={17}/> New clinical brief</button>
          </div>

          <div className="demo-banner"><div className="demo-symbol"><Sparkles size={16}/></div><span><b>Demonstration workspace</b> · All patient records and activity shown are synthetic sample data.</span><button onClick={()=>setActiveNav("Evidence explorer")}>Explore evidence model <ArrowRight size={14}/></button><Link href="/demo/workspace" className="text-btn">Open routed demo workspace <ArrowRight size={14}/></Link><Link href="/" className="text-btn">Exit demo</Link></div>

          <div className="metrics-grid">
            <Metric label="Patients in workspace" value="24" change="Across 1 service line" icon={Users} tone="blue" foot="5 shown in this view"/>
            <Metric label="Need reconciliation" value={String(3-resolved.length)} change="Requires clinician review" icon={AlertCircle} tone="amber" foot="2 high · 1 medium"/>
            <Metric label="Evidence coverage" value="92%" change="Across reviewed records" icon={ShieldCheck} tone="green" foot="Coverage is task-specific"/>
            <Metric label="Briefs reviewed today" value="08" change="Clinician-reviewed outputs" icon={FileCheck2} tone="violet" foot="No autonomous chart writes"/>
          </div>

          <div className="section-grid">
            <section className="panel patient-panel">
              <div className="panel-header"><div><h2>Patient workspace</h2><p>Find a patient and inspect their reconciled clinical state.</p></div><button className="text-btn" onClick={()=>setActiveNav("Patients")}>View all <ArrowRight size={15}/></button></div>
              <div className="table-tools"><div className="search-box"><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search name or patient ID..."/><kbd>⌘ K</kbd></div><select value={filter} onChange={e=>setFilter(e.target.value)} aria-label="Filter patients"><option>All patients</option><option>SUPPORTED</option><option>CONFLICTED</option><option>PARTIAL</option><option>STALE</option></select><button className="filter-btn" aria-label="More filters"><SlidersHorizontal size={16}/></button></div>
              <div className="patient-table-wrap"><table className="patient-table"><thead><tr><th>PATIENT</th><th>LAST ENCOUNTER</th><th>CLINICAL STATE</th><th>OPEN ITEMS</th><th></th></tr></thead><tbody>
                {filteredPatients.map(p=><tr key={p.id} onClick={()=>openPatient(p)}><td><div className="patient-cell"><div className={`avatar avatar-${p.id}`}>{p.initials}</div><div><b>{p.name}</b><span>{p.age} yrs · {p.sex} <i/> {p.mrn}</span></div></div></td><td className="last-visit">{p.lastVisit}</td><td><Status value={p.status}/></td><td><span className={`issue-count ${p.issues?"has-issues":""}`}>{p.issues}</span></td><td><ChevronRight size={16} className="row-chevron"/></td></tr>)}
                {filteredPatients.length===0&&<tr><td colSpan={5} className="empty-state">No patients match your search.</td></tr>}
              </tbody></table></div>
              <div className="panel-footer"><span>Showing {filteredPatients.length} of 24 patients</span><button onClick={()=>setActiveNav("Patients")}>Open patient directory <ArrowRight size={14}/></button></div>
            </section>

            <section className="panel reconciliation-panel">
              <div className="panel-header"><div><div className="panel-title-row"><h2>Reconciliation queue</h2><span className="count-pill">{3-resolved.length} open</span></div><p>Conflicts and gaps that need a human decision.</p></div><button className="icon-btn" aria-label="Queue options"><MoreHorizontal size={19}/></button></div>
              <div className="queue-list">
                {cases.filter(c=>!resolved.includes(c.id)).map(c=><div className="queue-item" key={c.id}><div className={`severity-mark severity-${c.severity.toLowerCase()}`}>{c.severity==="High"?<AlertTriangle size={16}/>:<CircleHelp size={16}/>}</div><div className="queue-content"><div className="queue-meta"><span>{c.id}</span><span>·</span><span>{c.age}</span></div><b>{c.title}</b><span className="queue-patient">{c.patient} · {c.type}</span><p>{c.detail}</p><button className="review-link" onClick={()=>openPatient(patients.find(p=>p.name===c.patient)||patients[0])}>Review case <ArrowRight size={13}/></button></div></div>)}
                {resolved.length===3&&<div className="all-clear"><CheckCircle2 size={20}/> All demonstration cases reviewed.</div>}
              </div>
              <div className="panel-footer"><span>Human review required</span><button onClick={()=>setActiveNav("Reconciliation")}>Open worklist <ArrowRight size={14}/></button></div>
            </section>
          </div>

          <div className="bottom-grid">
            <section className="panel activity-panel"><div className="panel-header"><div><h2>Recent activity</h2><p>Changes to the clinical evidence record.</p></div><button className="text-btn">View audit log <ArrowRight size={14}/></button></div><div className="activity-list">
              <ActivityRow icon={FileCheck2} color="green" title="Evidence snapshot created" desc="Sara Farooq · Encounter preparation" time="09:42 AM" tag="Snapshot v12"/>
              <ActivityRow icon={AlertTriangle} color="amber" title="Medication discrepancy detected" desc="Ahmed Khan · Metformin status" time="09:31 AM" tag="Review needed"/>
              <ActivityRow icon={FlaskConical} color="blue" title="Investigation results imported" desc="Usman Malik · Laboratory observations" time="Yesterday" tag="4 records"/>
            </div></section>
            <section className="panel integrity-panel"><div className="panel-header"><div><h2>Evidence integrity</h2><p>Current workspace health.</p></div><div className="integrity-icon"><ShieldCheck size={18}/></div></div><div className="integrity-score"><div><strong>92</strong><span>/ 100</span></div><span className="score-label">Coverage indicator</span></div><div className="progress-track"><div style={{width:"92%"}}/></div><div className="integrity-rows"><div><span><i className="dot-green"/>Source links verified</span><b>98%</b></div><div><span><i className="dot-blue"/>Temporal attribution</span><b>95%</b></div><div><span><i className="dot-amber"/>Coverage completeness</span><b>92%</b></div></div><p className="integrity-note"><CircleHelp size={13}/> Demonstration metrics only; not measured clinical performance.</p></section>
          </div>
          <footer className="app-footer"><span>HELIXIS CLINICAL INTELLIGENCE <i/> BUILD 0.1.0</span><span><ShieldCheck size={13}/> Read-only demonstration · Clinician remains in control</span></footer>
        </div>
      </section>

      {showPatient&&<div className="drawer-backdrop" onClick={()=>setShowPatient(false)}><aside className="patient-drawer" onClick={e=>e.stopPropagation()}><div className="drawer-top"><span>CLINICAL CONTEXT</span><button className="icon-btn" onClick={()=>setShowPatient(false)} aria-label="Close patient panel"><X size={19}/></button></div><div className="drawer-patient"><div className="avatar avatar-large">{selected.initials}</div><div><h2>{selected.name}</h2><p>{selected.age} yrs · {selected.sex} · {selected.mrn}</p><Status value={selected.status}/></div></div><div className="drawer-section"><div className="drawer-section-title">RECONCILED STATE <span>DEMO DATA</span></div><div className="state-callout"><Status value={selected.status}/><p>{selected.summary}</p></div></div>
          {selected.id==="p1" ? <div className="drawer-section">
            <div className="drawer-section-title">EVIDENCE-BOUND OUTPUT <span>SYNTHETIC PROOF</span></div>
            <div className="proof-card">
              <div className="proof-card-heading"><span>Medication status claim</span><ProofStatus value={demoMedicationProof.status}/></div>
              <p className="proof-statement">{demoMedicationProof.statement}</p>
              <div className="proof-summary-row"><span>Reconciliation state</span><Status value={demoMetforminGroup.assessment.state}/></div>
              <div className="proof-summary-row"><span>Human review</span><b>{demoMetforminGroup.review.coverage.replaceAll("_"," ")}</b></div>
              <div className="proof-check-list">
                {[
                  ["All medication assertions cited", demoMedicationProof.checks.evidenceComplete],
                  ["Source provenance valid", demoMedicationProof.checks.provenanceValid],
                  ["Temporal context valid", demoMedicationProof.checks.temporalContextValid],
                  ["Required source coverage complete", demoMedicationProof.checks.sourceCoverageComplete],
                  ["Evidence within freshness window", demoMedicationProof.checks.evidenceFresh],
                  ["Effective assertions agree", demoMedicationProof.checks.assertionsAgree],
                  ["Expected status supported", demoMedicationProof.checks.expectedStatusSupported],
                ].map(([label, passed])=><div className="proof-check-row" key={String(label)}><span>{String(label)}</span><b className={passed?"proof-pass":"proof-fail"}>{passed?"Pass":"Flag"}</b></div>)}
              </div>
              <div className="proof-reasons"><b>Why this claim is not supported</b>{demoMedicationProof.reasons.map(reason=><p key={reason}><AlertTriangle size={13}/>{reason}</p>)}</div>
              <div className="demo-review-form">
                <div className="demo-review-heading"><b>Clinician review</b><span>LOCAL DEMO ONLY</span></div>
                <label htmlFor="demo-review-outcome">Review outcome</label>
                <select id="demo-review-outcome" value={reviewOutcome} onChange={(event)=>setReviewOutcome(event.target.value as ReconciliationDecision["outcome"])}>
                  <option value="ACCEPTED">Accept reviewed evidence</option>
                  <option value="REJECTED">Reject reviewed evidence</option>
                  <option value="DEFERRED">Defer decision</option>
                </select>
                <label htmlFor="demo-review-rationale">Review rationale</label>
                <textarea id="demo-review-rationale" value={reviewRationale} onChange={(event)=>setReviewRationale(event.target.value)} rows={3} placeholder="Describe what was reviewed and why..." />
                <button className="secondary-btn" disabled={!reviewRationale.trim()} onClick={recordDemoReview}>Record demo review</button>
                <p>Decision is held in component memory for this browser session only. It is not saved to a server, EHR, or durable audit log.</p>
                {demoMetforminGroup.review.decisions.length>0&&<div className="demo-review-latest"><b>Latest recorded demo decision</b><span>{demoMetforminGroup.review.decisions[demoMetforminGroup.review.decisions.length-1].outcome} · {demoMetforminGroup.review.decisions[demoMetforminGroup.review.decisions.length-1].actor.displayName}</span></div>}
              </div>
            </div>
            <div className="drawer-section-title evidence-list-heading">INSPECTABLE SOURCE ASSERTIONS <span>{demoMedicationProof.evidenceSources.length} SOURCES</span></div>
            <div className="proof-source-list">
              {demoMedicationProof.evidenceSources.map(source=><div className="proof-source" key={source.assertionId}>
                <div className="proof-source-top"><b>{source.sourceDisplayName}</b><span className={`assertion-status assertion-${source.assertedStatus.toLowerCase()}`}>{source.assertedStatus.replaceAll("_"," ")}</span></div>
                <span>{source.sourceKind.replaceAll("_"," ")} · Record {source.sourceRecordId}</span>
                <small>Effective from {source.effectiveFrom.slice(0,10)} · Recorded {source.recordedAt.slice(0,10)}</small>
                <small>Assertion ID: {source.assertionId}</small>
              </div>)}
            </div>
            <p className="drawer-disclaimer">A PROVEN result means supported under the declared evidence contract only. It does not prove adherence, clinical appropriateness, or medical truth. This example is fabricated.</p>
          </div> : <div className="drawer-section">
            <div className="drawer-section-title">EVIDENCE-BOUND OUTPUT <span>NOT WIRED</span></div>
            <p className="drawer-disclaimer">This synthetic patient has no patient-specific medication proof fixture in the current demonstration build. No evidence state is inferred from another patient&apos;s example.</p>
          </div>}<div className="drawer-section"><div className="drawer-section-title">CLINICAL CONTEXT</div><ContextItem icon={Pill} title="Medication history" value={selected.status==="CONFLICTED"?"1 unresolved status conflict":"No verified active discrepancy"} state={selected.status==="CONFLICTED"?"Review required":"Source-linked"}/><ContextItem icon={HeartPulse} title="Conditions & allergies" value="Available records require clinician confirmation" state="Reviewable"/><ContextItem icon={FlaskConical} title="Investigations" value="Recent observations available in sample record" state="Source-linked"/><ContextItem icon={CalendarDays} title="Prior encounters" value="Encounter history is time-stamped" state="Coverage varies"/></div><div className="drawer-section"><div className="drawer-section-title">SOURCE COVERAGE</div><div className="coverage-line"><span>Hospital record (demo)</span><b className="coverage-complete">Complete</b></div><div className="coverage-line"><span>Prior facility history</span><b className="coverage-partial">Partial</b></div><div className="coverage-line"><span>External records</span><b className="coverage-unknown">Not connected</b></div><p className="drawer-disclaimer">An unavailable or incomplete source is not evidence that a condition, medication or event does not exist.</p></div><div className="drawer-actions"><button className="secondary-btn" onClick={()=>setShowPatient(false)}>Close</button><button className="primary-btn" onClick={()=>{setShowPatient(false);setActiveNav("Clinical briefs");}}><FileText size={16}/> Prepare clinical brief</button></div></aside></div>}
    </main>
  );
}

function ProofStatus({value}:{value:"PROVEN"|"CONFLICTED"|"PARTIAL"|"STALE"|"UNPROVEN"}) {
  const labels = {PROVEN:"Proven",CONFLICTED:"Conflicted",PARTIAL:"Partial",STALE:"Stale",UNPROVEN:"Unproven"};
  return <span className={`proof-status proof-${value.toLowerCase()}`}><i/>{labels[value]}</span>;
}
function GitIcon({size=18}:{size?:number}) { return <Activity size={size}/>; }
function Metric({label,value,change,icon:Icon,tone,foot}:{label:string;value:string;change:string;icon:React.ElementType;tone:string;foot:string}) {
  return <div className="metric-card"><div className="metric-top"><span>{label}</span><div className={`metric-icon ${tone}`}><Icon size={18}/></div></div><div className="metric-value">{value}</div><div className="metric-change">{change}</div><div className="metric-foot">{foot}</div></div>;
}
function ActivityRow({icon:Icon,color,title,desc,time,tag}:{icon:React.ElementType;color:string;title:string;desc:string;time:string;tag:string}) {
  return <div className="activity-row"><div className={`activity-icon ${color}`}><Icon size={16}/></div><div className="activity-copy"><b>{title}</b><span>{desc}</span></div><span className="activity-tag">{tag}</span><time>{time}</time></div>;
}
function ContextItem({icon:Icon,title,value,state}:{icon:React.ElementType;title:string;value:string;state:string}) {
  return <div className="context-item"><div className="context-icon"><Icon size={17}/></div><div className="context-copy"><b>{title}</b><span>{value}</span></div><span className="context-state">{state}</span></div>;
}
