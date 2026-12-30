export type ClinicalStatus = "SUPPORTED" | "CONFLICTED" | "PARTIAL" | "STALE";

export const statusLabels: Record<ClinicalStatus, string> = {
  SUPPORTED: "Supported",
  CONFLICTED: "Conflicted",
  PARTIAL: "Partial",
  STALE: "Stale",
};

export type Patient = {
  id: string;
  initials: string;
  name: string;
  age: number;
  sex: string;
  mrn: string;
  department: string;
  lastVisit: string;
  lastVisitOrder: number;
  status: ClinicalStatus;
  summary: string;
};

export const patients: Patient[] = [
  { id: "p1", initials: "AK", name: "Ahmed Khan", age: 62, sex: "Male", mrn: "HX-20481", department: "General Medicine", lastVisit: "Today, 09:42", lastVisitOrder: 5, status: "CONFLICTED", summary: "Medication status differs between discharge note and active medication list." },
  { id: "p2", initials: "SF", name: "Sara Farooq", age: 48, sex: "Female", mrn: "HX-19832", department: "General Medicine", lastVisit: "Today, 09:18", lastVisitOrder: 4, status: "SUPPORTED", summary: "Recent investigation history is consistent across available sources." },
  { id: "p3", initials: "UM", name: "Usman Malik", age: 71, sex: "Male", mrn: "HX-18756", department: "General Medicine", lastVisit: "Yesterday", lastVisitOrder: 3, status: "PARTIAL", summary: "Previous facility records are unavailable for the requested period." },
  { id: "p4", initials: "ZN", name: "Zainab Noor", age: 35, sex: "Female", mrn: "HX-21309", department: "General Medicine", lastVisit: "Yesterday", lastVisitOrder: 2, status: "STALE", summary: "Last verified medication reconciliation is older than the configured freshness window." },
  { id: "p5", initials: "RH", name: "Rashid Hussain", age: 58, sex: "Male", mrn: "HX-17642", department: "General Medicine", lastVisit: "24 Dec 2026", lastVisitOrder: 1, status: "SUPPORTED", summary: "No unresolved discrepancies in the reviewed evidence set." },
];

export function getPatient(id: string | null | undefined) {
  return patients.find((p) => p.id === id);
}

export type SourceAssertion = { source: string; assertion: string; recorded: string };

export type ReconciliationCase = {
  id: string;
  title: string;
  patientId: string;
  detail: string;
  type: "Medication" | "Temporal" | "Coverage";
  severity: "High" | "Medium";
  age: string;
  sources: SourceAssertion[];
};

export const cases: ReconciliationCase[] = [
  {
    id: "RC-0284", title: "Metformin — medication status mismatch", patientId: "p1",
    detail: "Discharge note indicates stopped · Medication list indicates active", type: "Medication", severity: "High", age: "18m ago",
    sources: [
      { source: "Discharge note (demo)", assertion: "Metformin 500 mg BD — stopped on discharge", recorded: "22 Dec 2026, 16:10" },
      { source: "Active medication list (demo)", assertion: "Metformin 500 mg BD — active", recorded: "29 Dec 2026, 09:24" },
    ],
  },
  {
    id: "RC-0281", title: "Lisinopril — conflicting effective dates", patientId: "p1",
    detail: "Two source records disagree on the active-from date", type: "Temporal", severity: "Medium", age: "2h ago",
    sources: [
      { source: "Clinic letter (demo)", assertion: "Lisinopril 10 mg OD — started 03 Nov 2026", recorded: "04 Nov 2026, 11:02" },
      { source: "Pharmacy dispense (demo)", assertion: "Lisinopril 10 mg OD — first dispensed 18 Nov 2026", recorded: "18 Nov 2026, 14:37" },
    ],
  },
  {
    id: "RC-0277", title: "Incomplete prior facility history", patientId: "p3",
    detail: "External source query returned partial history coverage", type: "Coverage", severity: "Medium", age: "Yesterday",
    sources: [
      { source: "Prior facility query (demo)", assertion: "Records returned for 2024–2025 only", recorded: "28 Dec 2026, 17:51" },
      { source: "Referral letter (demo)", assertion: "Mentions admission in 2023 at prior facility", recorded: "20 Dec 2026, 10:15" },
    ],
  },
];

export type CaseDecision = {
  outcome: "Accept first source" | "Accept second source" | "Defer — needs more evidence";
  rationale: string;
  time: string;
};

export type AuditKind = "snapshot" | "discrepancy" | "import" | "decision" | "brief";

export type AuditEvent = {
  id: string;
  kind: AuditKind;
  title: string;
  detail: string;
  actor: string;
  time: string;
  tag: string;
};

export const seedAudit: AuditEvent[] = [
  { id: "a3", kind: "snapshot", title: "Evidence snapshot created", detail: "Sara Farooq · Encounter preparation", actor: "System", time: "09:42 AM", tag: "Snapshot v12" },
  { id: "a2", kind: "discrepancy", title: "Medication discrepancy detected", detail: "Ahmed Khan · Metformin status", actor: "System", time: "09:31 AM", tag: "Review needed" },
  { id: "a1", kind: "import", title: "Investigation results imported", detail: "Usman Malik · Laboratory observations", actor: "System", time: "Yesterday", tag: "4 records" },
];

export type EvidenceKind = "Medication" | "Condition" | "Observation" | "Encounter";

export type EvidenceRecord = {
  id: string;
  patientId: string;
  kind: EvidenceKind;
  assertion: string;
  source: string;
  effective: string;
  recorded: string;
  status: ClinicalStatus;
};

export const evidence: EvidenceRecord[] = [
  { id: "e1", patientId: "p1", kind: "Medication", assertion: "Metformin 500 mg BD", source: "Active medication list", effective: "Ongoing", recorded: "29 Dec 2026", status: "CONFLICTED" },
  { id: "e2", patientId: "p1", kind: "Medication", assertion: "Lisinopril 10 mg OD", source: "Pharmacy dispense", effective: "From 18 Nov 2026", recorded: "18 Nov 2026", status: "CONFLICTED" },
  { id: "e3", patientId: "p1", kind: "Condition", assertion: "Type 2 diabetes mellitus", source: "Problem list", effective: "Since 2019", recorded: "12 Mar 2025", status: "SUPPORTED" },
  { id: "e4", patientId: "p1", kind: "Observation", assertion: "HbA1c 7.4% (ref < 6.5%)", source: "Laboratory", effective: "20 Dec 2026", recorded: "20 Dec 2026", status: "SUPPORTED" },
  { id: "e5", patientId: "p2", kind: "Observation", assertion: "TSH 2.1 mIU/L (ref 0.4–4.0)", source: "Laboratory", effective: "27 Dec 2026", recorded: "27 Dec 2026", status: "SUPPORTED" },
  { id: "e6", patientId: "p2", kind: "Encounter", assertion: "OPD follow-up — General Medicine", source: "Hospital record", effective: "29 Dec 2026", recorded: "29 Dec 2026", status: "SUPPORTED" },
  { id: "e7", patientId: "p3", kind: "Encounter", assertion: "Admission at prior facility", source: "Referral letter", effective: "2023 (unverified)", recorded: "20 Dec 2026", status: "PARTIAL" },
  { id: "e8", patientId: "p3", kind: "Observation", assertion: "eGFR 52 mL/min/1.73m²", source: "Laboratory", effective: "28 Dec 2026", recorded: "28 Dec 2026", status: "SUPPORTED" },
  { id: "e9", patientId: "p4", kind: "Medication", assertion: "Levothyroxine 50 mcg OD", source: "Medication reconciliation", effective: "Ongoing", recorded: "02 Jun 2026", status: "STALE" },
  { id: "e10", patientId: "p5", kind: "Condition", assertion: "Essential hypertension", source: "Problem list", effective: "Since 2021", recorded: "24 Dec 2026", status: "SUPPORTED" },
];

export type BriefClaim = { text: string; evidenceId?: string; status: ClinicalStatus };

export type Brief = {
  id: string;
  patientId: string;
  created: string;
  status: "Draft" | "Reviewed";
  claims: BriefClaim[];
};

export function buildBriefClaims(patientId: string): BriefClaim[] {
  const patient = getPatient(patientId);
  const records = evidence.filter((e) => e.patientId === patientId);
  const claims: BriefClaim[] = records.map((r) => ({
    text: `${r.kind}: ${r.assertion} (${r.source}, ${r.effective})`,
    evidenceId: r.id,
    status: r.status,
  }));
  if (patient && patient.status !== "SUPPORTED") {
    claims.push({ text: `Unresolved: ${patient.summary}`, status: patient.status });
  }
  if (claims.length === 0) {
    claims.push({ text: "No source-linked evidence available for this patient in the demo set.", status: "PARTIAL" });
  }
  return claims;
}

export const seedBriefs: Brief[] = [
  { id: "BR-1042", patientId: "p2", created: "Today, 09:44", status: "Reviewed", claims: buildBriefClaims("p2") },
  { id: "BR-1039", patientId: "p5", created: "24 Dec 2026", status: "Reviewed", claims: buildBriefClaims("p5") },
];
