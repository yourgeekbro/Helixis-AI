"use client";

import Link from "next/link";
import { AlertTriangle, ArrowRight, CheckCircle2, CircleHelp } from "lucide-react";
import { getPatient } from "@/lib/data";
import { useWorkspace } from "./workspace-provider";

export function ReconciliationQueue() {
  const { openCases } = useWorkspace();

  return (
    <section className="panel reconciliation-panel" aria-labelledby="queue-title">
      <div className="panel-header">
        <div>
          <div className="panel-title-row"><h2 id="queue-title">Reconciliation queue</h2><span className="count-pill">{openCases.length} open</span></div>
          <p>Conflicts and gaps that need a human decision.</p>
        </div>
      </div>
      <div className="queue-list">
        {openCases.map((c) => (
          <div className="queue-item" key={c.id}>
            <div className={`severity-mark severity-${c.severity.toLowerCase()}`} aria-label={`${c.severity} severity`}>
              {c.severity === "High" ? <AlertTriangle size={16} /> : <CircleHelp size={16} />}
            </div>
            <div className="queue-content">
              <div className="queue-meta"><span>{c.id}</span><span aria-hidden="true">·</span><span>{c.age}</span></div>
              <b>{c.title}</b>
              <span className="queue-patient">{getPatient(c.patientId)?.name} · {c.type}</span>
              <p>{c.detail}</p>
              <Link className="review-link" href={`/demo/workspace/reconciliation?case=${c.id}`}>Review case <ArrowRight size={13} aria-hidden="true" /></Link>
            </div>
          </div>
        ))}
        {openCases.length === 0 && <div className="all-clear"><CheckCircle2 size={20} aria-hidden="true" /> All demonstration cases reviewed.</div>}
      </div>
      <div className="panel-footer">
        <span>Human review required</span>
        <Link href="/demo/workspace/reconciliation">Open worklist <ArrowRight size={14} aria-hidden="true" /></Link>
      </div>
    </section>
  );
}
