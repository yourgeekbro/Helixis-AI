"use client";

import Link from "next/link";
import { AlertCircle, ArrowRight, CircleHelp, FileCheck2, Plus, ShieldCheck, Sparkles, Users } from "lucide-react";
import { patients } from "@/lib/data";
import { ActivityFeed } from "./activity-feed";
import { PageHeader } from "./page-header";
import { PatientDirectory } from "./patient-directory";
import { ReconciliationQueue } from "./reconciliation-queue";
import { useWorkspace } from "./workspace-provider";

function Metric({ label, value, change, icon: Icon, tone, foot }: { label: string; value: string; change: string; icon: React.ElementType; tone: string; foot: string }) {
  return (
    <div className="metric-card">
      <div className="metric-top"><span>{label}</span><div className={`metric-icon ${tone}`}><Icon size={18} aria-hidden="true" /></div></div>
      <div className="metric-value">{value}</div>
      <div className="metric-change">{change}</div>
      <div className="metric-foot">{foot}</div>
    </div>
  );
}

export function OverviewView() {
  const { openCases, audit, briefs } = useWorkspace();
  const high = openCases.filter((c) => c.severity === "High").length;
  const reviewed = briefs.filter((b) => b.status === "Reviewed").length;

  return (
    <>
      <PageHeader
        eyebrow="TUESDAY, 29 DECEMBER 2026"
        title="Good morning, Dr. Malik"
        subtitle="Here's the clinical picture across your workspace today."
        actions={<Link href="/briefs" className="primary-btn"><Plus size={17} aria-hidden="true" /> New clinical brief</Link>}
      />

      <div className="demo-banner">
        <div className="demo-symbol"><Sparkles size={16} aria-hidden="true" /></div>
        <span><b>Demonstration workspace</b> · All patient records and activity shown are synthetic sample data.</span>
        <Link href="/evidence">Explore evidence model <ArrowRight size={14} aria-hidden="true" /></Link>
      </div>

      <div className="metrics-grid">
        <Metric label="Patients in workspace" value={String(patients.length)} change="Across 1 service line" icon={Users} tone="blue" foot="Synthetic demo cohort" />
        <Metric label="Need reconciliation" value={String(openCases.length)} change="Requires clinician review" icon={AlertCircle} tone="amber" foot={`${high} high · ${openCases.length - high} medium`} />
        <Metric label="Evidence coverage" value="92%" change="Across reviewed records" icon={ShieldCheck} tone="green" foot="Coverage is task-specific" />
        <Metric label="Briefs reviewed" value={String(reviewed).padStart(2, "0")} change="Clinician-reviewed outputs" icon={FileCheck2} tone="violet" foot="No autonomous chart writes" />
      </div>

      <div className="section-grid">
        <PatientDirectory limit={5} showViewAll />
        <ReconciliationQueue />
      </div>

      <div className="bottom-grid">
        <section className="panel activity-panel" aria-labelledby="activity-title">
          <div className="panel-header">
            <div><h2 id="activity-title">Recent activity</h2><p>Changes to the clinical evidence record.</p></div>
            <Link href="/audit" className="text-btn">View audit log <ArrowRight size={14} aria-hidden="true" /></Link>
          </div>
          <ActivityFeed events={audit.slice(0, 4)} />
        </section>
        <section className="panel integrity-panel" aria-labelledby="integrity-title">
          <div className="panel-header">
            <div><h2 id="integrity-title">Evidence integrity</h2><p>Current workspace health.</p></div>
            <div className="integrity-icon"><ShieldCheck size={18} aria-hidden="true" /></div>
          </div>
          <div className="integrity-score"><div><strong>92</strong><span>/ 100</span></div><span className="score-label">Coverage indicator</span></div>
          <div className="progress-track" role="progressbar" aria-valuenow={92} aria-valuemin={0} aria-valuemax={100} aria-label="Coverage indicator"><div style={{ width: "92%" }} /></div>
          <div className="integrity-rows">
            <div><span><i className="dot-green" aria-hidden="true" />Source links verified</span><b>98%</b></div>
            <div><span><i className="dot-blue" aria-hidden="true" />Temporal attribution</span><b>95%</b></div>
            <div><span><i className="dot-amber" aria-hidden="true" />Coverage completeness</span><b>92%</b></div>
          </div>
          <p className="integrity-note"><CircleHelp size={13} aria-hidden="true" /> Demonstration metrics only; not measured clinical performance.</p>
        </section>
      </div>
    </>
  );
}
