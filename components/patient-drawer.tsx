"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { CalendarDays, FileText, FlaskConical, HeartPulse, Pill, ShieldCheck, X } from "lucide-react";
import { getPatient } from "@/lib/data";
import { StatusBadge } from "./status-badge";
import { useWorkspace } from "./workspace-provider";

function ContextItem({ icon: Icon, title, value, state }: { icon: React.ElementType; title: string; value: string; state: string }) {
  return (
    <div className="context-item">
      <div className="context-icon"><Icon size={17} aria-hidden="true" /></div>
      <div className="context-copy"><b>{title}</b><span>{value}</span></div>
      <span className="context-state">{state}</span>
    </div>
  );
}

export function PatientDrawer() {
  const { selectedPatientId, closePatient, openCases } = useWorkspace();
  const patient = getPatient(selectedPatientId);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!patient) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closePatient(); };
    document.addEventListener("keydown", onKey);
    document.body.classList.add("scroll-locked");
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.classList.remove("scroll-locked");
    };
  }, [patient, closePatient]);

  if (!patient) return null;

  const patientCases = openCases.filter((c) => c.patientId === patient.id);
  const hasMedicationConflict = patientCases.some((c) => c.type === "Medication" || c.type === "Temporal");

  return (
    <div className="drawer-backdrop" onClick={closePatient}>
      <aside
        className="patient-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-patient-name"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-top">
          <span>CLINICAL CONTEXT</span>
          <button ref={closeRef} className="icon-btn" onClick={closePatient} aria-label="Close patient panel"><X size={19} /></button>
        </div>
        <div className="drawer-patient">
          <div className={`avatar avatar-large avatar-${patient.id}`}>{patient.initials}</div>
          <div>
            <h2 id="drawer-patient-name">{patient.name}</h2>
            <p>{patient.age} yrs · {patient.sex} · {patient.mrn}</p>
            <StatusBadge value={patient.status} />
          </div>
        </div>
        <div className="drawer-section">
          <div className="drawer-section-title">RECONCILED STATE <span>DEMO DATA</span></div>
          <div className="state-callout"><StatusBadge value={patient.status} /><p>{patient.summary}</p></div>
          {patientCases.length > 0 && (
            <Link href="/demo/workspace/reconciliation" className="drawer-inline-link" onClick={closePatient}>
              {patientCases.length} open reconciliation {patientCases.length === 1 ? "case" : "cases"} — review now
            </Link>
          )}
        </div>
        <div className="drawer-section">
          <div className="drawer-section-title">CLINICAL CONTEXT</div>
          <ContextItem icon={Pill} title="Medication history" value={hasMedicationConflict ? "Unresolved medication conflict" : "No verified active discrepancy"} state={hasMedicationConflict ? "Review required" : "Source-linked"} />
          <ContextItem icon={HeartPulse} title="Conditions & allergies" value="Available records require clinician confirmation" state="Reviewable" />
          <ContextItem icon={FlaskConical} title="Investigations" value="Recent observations available in sample record" state="Source-linked" />
          <ContextItem icon={CalendarDays} title="Prior encounters" value="Encounter history is time-stamped" state="Coverage varies" />
        </div>
        <div className="drawer-section">
          <div className="drawer-section-title">SOURCE COVERAGE</div>
          <div className="coverage-line"><span>Hospital record (demo)</span><b className="coverage-complete">Complete</b></div>
          <div className="coverage-line"><span>Prior facility history</span><b className="coverage-partial">Partial</b></div>
          <div className="coverage-line"><span>External records</span><b className="coverage-unknown">Not connected</b></div>
          <p className="drawer-disclaimer">An unavailable or incomplete source is not evidence that a condition, medication or event does not exist.</p>
        </div>
        <div className="drawer-actions">
          <Link href={`/demo/workspace/evidence?patient=${patient.id}`} className="secondary-btn" onClick={closePatient}>
            <ShieldCheck size={15} aria-hidden="true" /> View evidence
          </Link>
          <Link href={`/demo/workspace/briefs?patient=${patient.id}`} className="primary-btn" onClick={closePatient}>
            <FileText size={16} aria-hidden="true" /> Prepare clinical brief
          </Link>
        </div>
      </aside>
    </div>
  );
}
