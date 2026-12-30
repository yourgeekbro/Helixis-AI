"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import {
  buildBriefClaims, cases, getPatient, seedAudit, seedBriefs,
  type AuditEvent, type Brief, type CaseDecision,
} from "@/lib/data";

export type WorkspaceSettings = {
  freshnessDays: number;
  notifyConflicts: boolean;
  notifyStale: boolean;
};

type WorkspaceContextValue = {
  decisions: Record<string, CaseDecision>;
  openCases: typeof cases;
  audit: AuditEvent[];
  briefs: Brief[];
  settings: WorkspaceSettings;
  selectedPatientId: string | null;
  openPatient: (id: string) => void;
  closePatient: () => void;
  resolveCase: (caseId: string, outcome: CaseDecision["outcome"], rationale: string) => void;
  reopenCase: (caseId: string) => void;
  createBrief: (patientId: string) => string;
  markBriefReviewed: (briefId: string) => void;
  updateSettings: (patch: Partial<WorkspaceSettings>) => void;
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function nowLabel() {
  return new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [decisions, setDecisions] = useState<Record<string, CaseDecision>>({});
  const [audit, setAudit] = useState<AuditEvent[]>(seedAudit);
  const [briefs, setBriefs] = useState<Brief[]>(seedBriefs);
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);
  const [settings, setSettings] = useState<WorkspaceSettings>({ freshnessDays: 90, notifyConflicts: true, notifyStale: true });

  const log = useCallback((event: Omit<AuditEvent, "id" | "time" | "actor">) => {
    setAudit((prev) => [{ ...event, id: crypto.randomUUID(), time: nowLabel(), actor: "Dr. Ibrahim Malik" }, ...prev]);
  }, []);

  const resolveCase = useCallback<WorkspaceContextValue["resolveCase"]>((caseId, outcome, rationale) => {
    const item = cases.find((c) => c.id === caseId);
    if (!item) return;
    setDecisions((prev) => ({ ...prev, [caseId]: { outcome, rationale, time: nowLabel() } }));
    log({ kind: "decision", title: `Reconciliation decision recorded · ${caseId}`, detail: `${getPatient(item.patientId)?.name} · ${outcome}`, tag: "Clinician decision" });
  }, [log]);

  const reopenCase = useCallback((caseId: string) => {
    setDecisions((prev) => {
      const next = { ...prev };
      delete next[caseId];
      return next;
    });
    log({ kind: "discrepancy", title: `Reconciliation case reopened · ${caseId}`, detail: "Decision withdrawn for further review", tag: "Reopened" });
  }, [log]);

  const createBrief = useCallback((patientId: string) => {
    const id = `BR-${Math.floor(1100 + Math.random() * 8900)}`;
    setBriefs((prev) => [{ id, patientId, created: `Today, ${nowLabel()}`, status: "Draft", claims: buildBriefClaims(patientId) }, ...prev]);
    log({ kind: "brief", title: `Clinical brief drafted · ${id}`, detail: `${getPatient(patientId)?.name} · Awaiting clinician review`, tag: "Draft" });
    return id;
  }, [log]);

  const markBriefReviewed = useCallback((briefId: string) => {
    setBriefs((prev) => prev.map((b) => (b.id === briefId ? { ...b, status: "Reviewed" } : b)));
    log({ kind: "brief", title: `Clinical brief reviewed · ${briefId}`, detail: "Marked as clinician-reviewed", tag: "Reviewed" });
  }, [log]);

  const value = useMemo<WorkspaceContextValue>(() => ({
    decisions,
    openCases: cases.filter((c) => !decisions[c.id]),
    audit,
    briefs,
    settings,
    selectedPatientId,
    openPatient: setSelectedPatientId,
    closePatient: () => setSelectedPatientId(null),
    resolveCase,
    reopenCase,
    createBrief,
    markBriefReviewed,
    updateSettings: (patch) => setSettings((prev) => ({ ...prev, ...patch })),
  }), [decisions, audit, briefs, settings, selectedPatientId, resolveCase, reopenCase, createBrief, markBriefReviewed]);

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used within WorkspaceProvider");
  return ctx;
}
