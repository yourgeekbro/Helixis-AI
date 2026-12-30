"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, CircleHelp, RotateCcw } from "lucide-react";
import { cases, getPatient, type CaseDecision } from "@/lib/data";
import { PageHeader } from "./page-header";
import { useWorkspace } from "./workspace-provider";

export function ReconciliationWorklist({ initialCaseId }: { initialCaseId?: string }) {
  const { decisions, openCases, resolveCase, reopenCase, openPatient } = useWorkspace();
  const [selectedId, setSelectedId] = useState(cases.some((c) => c.id === initialCaseId) ? initialCaseId! : cases[0].id);
  const [outcome, setOutcome] = useState<CaseDecision["outcome"] | "">("");
  const [rationale, setRationale] = useState("");
  const [error, setError] = useState("");

  const selected = cases.find((c) => c.id === selectedId)!;
  const decision = decisions[selected.id];
  const patient = getPatient(selected.patientId)!;

  const select = (id: string) => {
    setSelectedId(id);
    setOutcome("");
    setRationale("");
    setError("");
    document.getElementById("case-detail")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!outcome) return setError("Choose an outcome before recording the decision.");
    if (rationale.trim().length < 10) return setError("Add a short clinical rationale (at least 10 characters).");
    resolveCase(selected.id, outcome, rationale.trim());
    setError("");
    const next = openCases.find((c) => c.id !== selected.id);
    if (next) select(next.id);
  };

  const outcomes: CaseDecision["outcome"][] = [
    `Accept first source`,
    `Accept second source`,
    "Defer — needs more evidence",
  ];

  return (
    <>
      <PageHeader eyebrow="HUMAN REVIEW" title="Reconciliation" subtitle="Compare conflicting source assertions and record a clinician decision. Nothing is written back to the chart." />
      <div className="worklist-grid">
        <section className="panel" aria-labelledby="worklist-title">
          <div className="panel-header">
            <div><div className="panel-title-row"><h2 id="worklist-title">Worklist</h2><span className="count-pill">{openCases.length} open</span></div><p>Select a case to review.</p></div>
          </div>
          <ul className="case-list">
            {cases.map((c) => {
              const done = !!decisions[c.id];
              return (
                <li key={c.id}>
                  <button type="button" className={`case-row ${c.id === selectedId ? "selected" : ""}`} onClick={() => select(c.id)} aria-pressed={c.id === selectedId}>
                    <div className={`severity-mark ${done ? "severity-done" : `severity-${c.severity.toLowerCase()}`}`} aria-hidden="true">
                      {done ? <CheckCircle2 size={16} /> : c.severity === "High" ? <AlertTriangle size={16} /> : <CircleHelp size={16} />}
                    </div>
                    <div className="case-row-copy">
                      <span className="queue-meta">{c.id} · {done ? "Reviewed" : `${c.severity} · ${c.age}`}</span>
                      <b>{c.title}</b>
                      <span>{getPatient(c.patientId)?.name}</span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="panel case-detail" id="case-detail" aria-labelledby="case-title">
          <div className="panel-header">
            <div>
              <span className="queue-meta">{selected.id} · {selected.type} · {selected.severity} severity</span>
              <h2 id="case-title">{selected.title}</h2>
              <p>
                <button type="button" className="link-btn" onClick={() => openPatient(patient.id)}>{patient.name}</button> · {patient.mrn}
              </p>
            </div>
          </div>
          <div className="source-compare">
            {selected.sources.map((s, i) => (
              <div className="source-card" key={s.source}>
                <span className="source-label">SOURCE {i + 1}</span>
                <b>{s.source}</b>
                <p>{s.assertion}</p>
                <span className="source-time">Recorded {s.recorded}</span>
              </div>
            ))}
          </div>

          {decision ? (
            <div className="decision-recorded">
              <CheckCircle2 size={18} aria-hidden="true" />
              <div>
                <b>{decision.outcome}</b>
                <p>{decision.rationale}</p>
                <span>Recorded at {decision.time} by Dr. Ibrahim Malik</span>
              </div>
              <button type="button" className="secondary-btn" onClick={() => reopenCase(selected.id)}><RotateCcw size={14} aria-hidden="true" /> Reopen</button>
            </div>
          ) : (
            <form className="decision-form" onSubmit={submit} noValidate>
              <fieldset>
                <legend>Decision</legend>
                {outcomes.map((o, i) => (
                  <label key={o} className={`radio-card ${outcome === o ? "checked" : ""}`}>
                    <input type="radio" name="outcome" value={o} checked={outcome === o} onChange={() => setOutcome(o)} />
                    <span>{o}{i < 2 && <em> — {selected.sources[i].source}</em>}</span>
                  </label>
                ))}
              </fieldset>
              <label className="field">
                <span>Clinical rationale</span>
                <textarea value={rationale} onChange={(e) => setRationale(e.target.value)} rows={3} maxLength={500} placeholder="e.g. Confirmed with patient that metformin was stopped at discharge." />
              </label>
              {error && <p className="form-error" role="alert">{error}</p>}
              <div className="form-actions">
                <button type="submit" className="primary-btn">Record decision</button>
              </div>
            </form>
          )}
        </section>
      </div>
    </>
  );
}
