import type {
  ClinicalState, CoverageRecord, MedicationAssertion, MedicationStatusAssertion, SourceKind,
} from "../medication";
import type { MedicationStatusClaim, ProofStatus } from "../claim-proof";

export const syntheticCatalogueVersion = "MEDICATION_CATALOGUE_V2" as const;
export const syntheticCatalogueAsOf = "2026-12-29T12:00:00.000Z";
export const syntheticCatalogueStaleAfterMs = 30 * 24 * 60 * 60 * 1000;

export type SyntheticScenario =
  | "CONSISTENT" | "CONFLICT" | "COVERAGE" | "STALE"
  | "DUPLICATE" | "TEMPORAL_CHANGE" | "MULTI_MEDICATION";

type KnownStatus = Exclude<MedicationStatusAssertion, "UNKNOWN">;
type CoverageMode = CoverageRecord["completeness"] | "MISSING";
type AssertionRecipe = {
  status: MedicationStatusAssertion;
  kind: SourceKind;
  start?: string;
  end?: string;
  recorded?: string;
  coverage?: CoverageMode;
  duplicateOf?: number;
};

type GroupRecipe = {
  medication: string;
  expectedStatus: KnownStatus;
  assessment: ClinicalState;
  proof: ProofStatus;
  duplicates?: number;
  assertions: readonly AssertionRecipe[];
};

type CaseRecipe = {
  id: string;
  scenario: SyntheticScenario;
  label: string;
  groups: readonly GroupRecipe[];
};

export interface SyntheticCatalogueCase {
  id: string;
  scenario: SyntheticScenario;
  label: string;
  assertions: MedicationAssertion[];
  coverage: CoverageRecord[];
  expectations: Array<{
    claim: MedicationStatusClaim;
    assessment: ClinicalState;
    proof: ProofStatus;
    duplicateClusters: number;
  }>;
}

const active = (kind: SourceKind = "EHR_MEDICATION_LIST"): AssertionRecipe => ({status: "ACTIVE", kind});
const stopped = (kind: SourceKind = "DISCHARGE_NOTE"): AssertionRecipe => ({status: "STOPPED", kind});
const held = (kind: SourceKind = "PRESCRIPTION"): AssertionRecipe => ({status: "ON_HOLD", kind});

const group = (
  medication: string, expectedStatus: KnownStatus, assessment: ClinicalState,
  proof: ProofStatus, assertions: readonly AssertionRecipe[], duplicates = 0,
): GroupRecipe => ({medication, expectedStatus, assessment, proof, assertions, duplicates});

const consistent = (name: string, status: KnownStatus, ...assertions: AssertionRecipe[]) =>
  group(name, status, "SUPPORTED", "PROVEN", assertions);
const conflicted = (name: string, ...assertions: AssertionRecipe[]) =>
  group(name, "ACTIVE", "CONFLICTED", "CONFLICTED", assertions);
const incomplete = (name: string, ...assertions: AssertionRecipe[]) =>
  group(name, "ACTIVE", "PARTIAL", "PARTIAL", assertions);
const stale = (name: string, ...assertions: AssertionRecipe[]) =>
  group(name, "ACTIVE", "STALE", "STALE", assertions);
const duplicate = (name: string, status: KnownStatus, original: AssertionRecipe) =>
  group(name, status, "SUPPORTED", "PROVEN",
    [original, {...original, duplicateOf: 0}], 1);

const old = "2026-10-01T09:00:00.000Z";
const change = "2026-12-22T00:00:00.000Z";
const prior = "2026-12-01T00:00:00.000Z";
const recorded = "2026-12-28T09:00:00.000Z";

// Expected outcomes are specified independently of the reconciliation/proof
// implementations. These are hypothetical source reports, not prescribing
// recommendations, and none of the identifiers refer to real people.
const recipes: readonly CaseRecipe[] = [
  {id: "CAT-01", scenario: "CONSISTENT", label: "Two aligned active reports", groups: [consistent("Metformin", "ACTIVE", active(), active("PATIENT_OR_CAREGIVER_REPORT"))]},
  {id: "CAT-02", scenario: "CONSISTENT", label: "Two aligned stopped reports", groups: [consistent("Lisinopril", "STOPPED", stopped(), stopped("EHR_MEDICATION_LIST"))]},
  {id: "CAT-03", scenario: "CONSISTENT", label: "Two aligned held reports", groups: [consistent("Amlodipine", "ON_HOLD", held(), held("DISCHARGE_NOTE"))]},
  {id: "CAT-04", scenario: "CONSISTENT", label: "Three aligned source reports", groups: [consistent("Atorvastatin", "ACTIVE", active(), active("PRESCRIPTION"), active("PHARMACY_DISPENSE"))]},
  {id: "CAT-05", scenario: "CONSISTENT", label: "Single current source with complete declared coverage", groups: [consistent("Levothyroxine", "ACTIVE", active("PRESCRIPTION"))]},
  {id: "CAT-06", scenario: "CONFLICT", label: "Discharge and list disagree", groups: [conflicted("Metformin", stopped(), active())]},
  {id: "CAT-07", scenario: "CONFLICT", label: "Hold versus active report", groups: [conflicted("Amlodipine", held(), active())]},
  {id: "CAT-08", scenario: "CONFLICT", label: "Patient report differs from list", groups: [conflicted("Losartan", active(), stopped("PATIENT_OR_CAREGIVER_REPORT"))]},
  {id: "CAT-09", scenario: "CONFLICT", label: "Three distinct statuses", groups: [conflicted("Furosemide", active(), stopped(), held())]},
  {id: "CAT-10", scenario: "CONFLICT", label: "One disagreeing source among three", groups: [conflicted("Atorvastatin", active(), active("PRESCRIPTION"), stopped())]},
  {id: "CAT-11", scenario: "COVERAGE", label: "No coverage record", groups: [incomplete("Metformin", {...active(), coverage: "MISSING"})]},
  {id: "CAT-12", scenario: "COVERAGE", label: "Explicit partial source coverage", groups: [incomplete("Amlodipine", {...active(), coverage: "PARTIAL"})]},
  {id: "CAT-13", scenario: "COVERAGE", label: "Source unavailable", groups: [incomplete("Losartan", {...active(), coverage: "UNAVAILABLE"})]},
  {id: "CAT-14", scenario: "COVERAGE", label: "Source not queried", groups: [incomplete("Atorvastatin", {...active(), coverage: "NOT_QUERIED"})]},
  {id: "CAT-15", scenario: "COVERAGE", label: "Unknown status with incomplete coverage", groups: [incomplete("Levothyroxine", {status: "UNKNOWN", kind: "PATIENT_OR_CAREGIVER_REPORT", coverage: "PARTIAL"})]},
  {id: "CAT-16", scenario: "STALE", label: "Old medication list", groups: [stale("Metformin", {...active(), start: old, recorded: old})]},
  {id: "CAT-17", scenario: "STALE", label: "Old prescription record", groups: [stale("Losartan", {...active("PRESCRIPTION"), start: old, recorded: old})]},
  {id: "CAT-18", scenario: "STALE", label: "Two agreeing but old sources", groups: [stale("Atorvastatin", {...active(), start: old, recorded: old}, {...active("EXTERNAL_RECORD"), start: old, recorded: old})]},
  {id: "CAT-19", scenario: "STALE", label: "Old patient-reported status", groups: [stale("Levothyroxine", {...active("PATIENT_OR_CAREGIVER_REPORT"), start: old, recorded: old})]},
  {id: "CAT-20", scenario: "DUPLICATE", label: "Duplicate active list assertion", groups: [duplicate("Metformin", "ACTIVE", active())]},
  {id: "CAT-21", scenario: "DUPLICATE", label: "Duplicate stopped discharge assertion", groups: [duplicate("Lisinopril", "STOPPED", stopped())]},
  {id: "CAT-22", scenario: "DUPLICATE", label: "Duplicate held prescription assertion", groups: [duplicate("Amlodipine", "ON_HOLD", held())]},
  {id: "CAT-23", scenario: "TEMPORAL_CHANGE", label: "Active then stopped", groups: [consistent("Metformin", "STOPPED", {...active(), start: prior, end: change}, {...stopped(), start: change})]},
  {id: "CAT-24", scenario: "TEMPORAL_CHANGE", label: "Stopped then active", groups: [consistent("Losartan", "ACTIVE", {...stopped(), start: prior, end: change}, {...active(), start: change})]},
  {id: "CAT-25", scenario: "TEMPORAL_CHANGE", label: "Held then active", groups: [consistent("Amlodipine", "ACTIVE", {...held(), start: prior, end: change}, {...active(), start: change})]},
  {id: "CAT-26", scenario: "TEMPORAL_CHANGE", label: "Active then held", groups: [consistent("Furosemide", "ON_HOLD", {...active(), start: prior, end: change}, {...held(), start: change})]},
  {id: "CAT-27", scenario: "MULTI_MEDICATION", label: "Two separate aligned medications", groups: [consistent("Metformin", "ACTIVE", active()), consistent("Losartan", "STOPPED", stopped())]},
  {id: "CAT-28", scenario: "MULTI_MEDICATION", label: "One conflict and one aligned group", groups: [conflicted("Metformin", active(), stopped()), consistent("Atorvastatin", "ACTIVE", active())]},
  {id: "CAT-29", scenario: "MULTI_MEDICATION", label: "Three separate medication statuses", groups: [consistent("Amlodipine", "ON_HOLD", held()), consistent("Levothyroxine", "ACTIVE", active()), consistent("Lisinopril", "STOPPED", stopped())]},
  {id: "CAT-30", scenario: "MULTI_MEDICATION", label: "Duplicate and independently aligned medication", groups: [duplicate("Metformin", "ACTIVE", active()), consistent("Furosemide", "ON_HOLD", held())]},
];

const periodStart = "2026-09-01T00:00:00.000Z";
const periodEnd = syntheticCatalogueAsOf;

function materialize(recipe: CaseRecipe): SyntheticCatalogueCase {
  const assertions: MedicationAssertion[] = [];
  const coverage: CoverageRecord[] = [];
  const expectations: SyntheticCatalogueCase["expectations"] = [];

  recipe.groups.forEach((item, groupIndex) => {
    const prefix = `${recipe.id}-g${groupIndex + 1}`;
    const medication = {display: item.medication};
    const groupAssertions: MedicationAssertion[] = [];
    item.assertions.forEach((spec, index) => {
      const id = `${prefix}-a${index + 1}`;
      if (spec.duplicateOf !== undefined) {
        const original = groupAssertions[spec.duplicateOf];
        if (!original) throw new Error("Synthetic duplicate must reference an earlier assertion.");
        groupAssertions.push({...original, id, medication: {...original.medication},
          temporal: {...original.temporal}, source: {...original.source}});
        return;
      }
      const sourceId = `${prefix}-s${index + 1}`;
      const recordedAt = spec.recorded ?? recorded;
      groupAssertions.push({
        id, medication: {...medication}, assertedStatus: spec.status,
        temporal: {effectiveFrom: spec.start ?? prior, effectiveTo: spec.end ?? null, recordedAt},
        source: {id: sourceId, kind: spec.kind, displayName: `Fabricated ${spec.kind.toLowerCase().replace(/_/g, " ")}`,
          organization: "Synthetic Catalogue Facility", sourceRecordId: `${sourceId}-record`, capturedAt: recordedAt},
      });
      const completeness = spec.coverage ?? "COMPLETE";
      if (completeness !== "MISSING") {
        coverage.push({id: `${sourceId}-coverage`, sourceId, scope: "MEDICATION_HISTORY",
          periodStart, periodEnd, completeness, queriedAt: syntheticCatalogueAsOf,
          limitations: completeness === "COMPLETE" ? [] : [`Fabricated ${completeness.toLowerCase()} source coverage.`]});
      }
    });
    assertions.push(...groupAssertions);
    expectations.push({
      claim: {id: `${prefix}-claim`, medication, expectedStatus: item.expectedStatus,
        asOf: syntheticCatalogueAsOf, evidenceAssertionIds: groupAssertions.map(a => a.id),
        coverageRequirements: [{sourceIds: [...new Set(groupAssertions.map(a => a.source.id))],
          scope: "MEDICATION_HISTORY", periodStart, periodEnd}]},
      assessment: item.assessment, proof: item.proof, duplicateClusters: item.duplicates ?? 0,
    });
  });
  return {id: recipe.id, scenario: recipe.scenario, label: recipe.label, assertions, coverage, expectations};
}

/** Returns a fresh, deterministic catalogue. Not registered or provisioned by
 * the runtime; the existing V1 publication and authorization boundary is unchanged. */
export function createSyntheticCaseCatalogue(): SyntheticCatalogueCase[] {
  return recipes.map(materialize);
}
