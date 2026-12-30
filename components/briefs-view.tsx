"use client";

import { useState } from "react";
import { CheckCircle2, FileText, Plus } from "lucide-react";
import { getPatient, patients } from "@/lib/data";
import { PageHeader } from "./page-header";
import { StatusBadge } from "./status-badge";
import { useWorkspace } from "./workspace-provider";

export function BriefsView({ initialPatientId }: { initialPatientId?: string }) {
  const { briefs, createBrief, markBriefReviewed } = useWorkspace();
  const [patientId, setPatientId] = useState(getPatient(initialPatientId)?.id ?? patients[0].id);
  const [selectedId, setSelectedId] = useState<string | null>(briefs[0]?.id ?? null);
  const selected = briefs.find((b) => b.id === selectedId) ?? briefs[0];

  const onCreate = (e: React.FormEvent) => {
    e.preventDefault();
    setSelectedId(createBrief(patientId));
  };

  return (
    <>
      <PageHeader eyebrow="CLINICIAN-REVIEWED OUTPUTS" title="Clinical briefs" subtitle="Draft a source-linked brief from the evidence record, then review it before use." />
      <form className="panel brief-composer" onSubmit={onCreate}>
        <label className="field">
          <span>Patient</span>
          <select value={patientId} onChange={(e) => setPatientId(e.target.value)}>
            {patients.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.mrn}</option>)}
          </select>
        </label>
        <button type="submit" className="primary-btn"><Plus size={16} aria-hidden="true" /> Draft brief</button>
      </form>

      <div className="worklist-grid">
        <section className="panel" aria-labelledby="briefs-title">
          <div className="panel-header"><div><h2 id="briefs-title">All briefs</h2><p>{briefs.length} in this session</p></div></div>
          <ul className="case-list">
            {briefs.map((b) => (
              <li key={b.id}>
                <button type="button" className={`case-row ${selected?.id === b.id ? "selected" : ""}`} onClick={() => setSelectedId(b.id)} aria-pressed={selected?.id === b.id}>
                  <div className={`severity-mark ${b.status === "Reviewed" ? "severity-done" : "severity-medium"}`} aria-hidden="true"><FileText size={16} /></div>
                  <div className="case-row-copy">
                    <span className="queue-meta">{b.id} · {b.created}</span>
                    <b>{getPatient(b.patientId)?.name}</b>
                    <span>{b.status}</span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </section>

        {selected && (
          <section className="panel case-detail" aria-labelledby="brief-title">
            <div className="panel-header">
              <div>
                <span className="queue-meta">{selected.id} · {selected.created}</span>
                <h2 id="brief-title">Brief — {getPatient(selected.patientId)?.name}</h2>
                <p>Every statement links back to a source assertion.</p>
              </div>
              <span className={`brief-status ${selected.status === "Reviewed" ? "reviewed" : ""}`}>{selected.status}</span>
            </div>
            <ol className="claim-list">
              {selected.claims.map((c, i) => (
                <li key={i}>
                  <p>{c.text}</p>
                  <div className="claim-meta"><StatusBadge value={c.status} />{c.evidenceId && <span>Evidence {c.evidenceId.toUpperCase()}</span>}</div>
                </li>
              ))}
            </ol>
            <div className="form-actions">
              {selected.status === "Draft" ? (
                <button type="button" className="primary-btn" onClick={() => markBriefReviewed(selected.id)}><CheckCircle2 size={16} aria-hidden="true" /> Mark as reviewed</button>
              ) : (
                <span className="reviewed-note"><CheckCircle2 size={15} aria-hidden="true" /> Clinician-reviewed</span>
              )}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
