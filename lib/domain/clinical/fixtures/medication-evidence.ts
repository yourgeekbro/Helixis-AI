import type { CoverageRecord, MedicationAssertion } from "../medication";

/** Fabricated examples only. These are not patient records or clinical guidance. */
const capturedAt = "2026-12-29T08:00:00.000Z";

const source = (id: string, kind: MedicationAssertion["source"]["kind"], displayName: string) => ({
  id,
  kind,
  displayName,
  organization: "Synthetic Demonstration Facility",
  sourceRecordId: `DEMO-${id}`,
  capturedAt,
});

export const syntheticMedicationAssertions: MedicationAssertion[] = [
  {
    id: "assertion-metformin-discharge",
    medication: { display: "Metformin", strength: "500 mg", form: "tablet" },
    assertedStatus: "STOPPED",
    temporal: {
      effectiveFrom: "2026-12-20T00:00:00.000Z",
      effectiveTo: null,
      recordedAt: "2026-12-21T09:15:00.000Z",
    },
    source: source("source-discharge-01", "DISCHARGE_NOTE", "Synthetic discharge summary"),
    sourceText: "Medication stopped at discharge (fabricated fixture).",
  },
  {
    id: "assertion-metformin-list",
    medication: { display: "Metformin", strength: "500 mg", form: "tablet" },
    assertedStatus: "ACTIVE",
    temporal: {
      effectiveFrom: "2026-12-18T00:00:00.000Z",
      effectiveTo: null,
      recordedAt: "2026-12-28T10:30:00.000Z",
    },
    source: source("source-med-list-01", "EHR_MEDICATION_LIST", "Synthetic medication list"),
    sourceText: "Active medication list entry (fabricated fixture).",
  },
];

export const completeMedicationCoverage: CoverageRecord = {
  id: "coverage-medications-demo",
  sourceId: "source-med-list-01",
  scope: "MEDICATION_HISTORY",
  periodStart: "2026-01-01T00:00:00.000Z",
  periodEnd: "2026-12-29T00:00:00.000Z",
  completeness: "COMPLETE",
  queriedAt: capturedAt,
  limitations: [],
};

export const partialMedicationCoverage: CoverageRecord = {
  ...completeMedicationCoverage,
  id: "coverage-medications-partial-demo",
  completeness: "PARTIAL",
  limitations: ["Prior facility records were not available in this synthetic example."],
};
