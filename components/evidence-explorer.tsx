"use client";

import { useState } from "react";
import { evidence, getPatient, patients, type EvidenceKind } from "@/lib/data";
import { PageHeader } from "./page-header";
import { StatusBadge } from "./status-badge";

const kinds: EvidenceKind[] = ["Medication", "Condition", "Observation", "Encounter"];

export function EvidenceExplorer({ initialPatientId }: { initialPatientId?: string }) {
  const [patientId, setPatientId] = useState(getPatient(initialPatientId)?.id ?? "ALL");
  const [kind, setKind] = useState<EvidenceKind | "ALL">("ALL");

  const records = evidence.filter((e) => (patientId === "ALL" || e.patientId === patientId) && (kind === "ALL" || e.kind === kind));

  return (
    <>
      <PageHeader eyebrow="EVIDENCE MODEL" title="Evidence explorer" subtitle="Every assertion carries its source, its effective time and the time it was recorded." />
      <div className="model-grid">
        <div className="model-card"><b>Source</b><p>Which system or document made the assertion.</p></div>
        <div className="model-card"><b>Effective time</b><p>When the fact was true in the patient&apos;s life.</p></div>
        <div className="model-card"><b>Recorded time</b><p>When the fact entered the record.</p></div>
      </div>
      <section className="panel" aria-labelledby="evidence-title">
        <div className="panel-header"><div><h2 id="evidence-title">Source assertions</h2><p>{records.length} records</p></div></div>
        <div className="table-tools">
          <div className="tool-selects">
            <select value={patientId} onChange={(e) => setPatientId(e.target.value)} aria-label="Filter by patient">
              <option value="ALL">All patients</option>
              {patients.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <select value={kind} onChange={(e) => setKind(e.target.value as EvidenceKind | "ALL")} aria-label="Filter by type">
              <option value="ALL">All types</option>
              {kinds.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
          </div>
        </div>
        <ul className="evidence-list">
          {records.map((r) => (
            <li key={r.id} className="evidence-row">
              <div className="evidence-main">
                <span className="queue-meta">{r.id.toUpperCase()} · {r.kind} · {getPatient(r.patientId)?.name}</span>
                <b>{r.assertion}</b>
              </div>
              <dl className="evidence-meta">
                <div><dt>Source</dt><dd>{r.source}</dd></div>
                <div><dt>Effective</dt><dd>{r.effective}</dd></div>
                <div><dt>Recorded</dt><dd>{r.recorded}</dd></div>
              </dl>
              <StatusBadge value={r.status} />
            </li>
          ))}
          {records.length === 0 && <li className="empty-state">No evidence matches these filters.</li>}
        </ul>
      </section>
    </>
  );
}
