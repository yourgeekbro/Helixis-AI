import { createHash } from "node:crypto";
import type { MedicationAssertion, CoverageRecord } from "../../domain/clinical/medication";
import { proveMedicationStatusClaim } from "../../domain/clinical/claim-proof";
import { expectedSyntheticPublication, syntheticEvaluationTime, syntheticStaleAfterMs, validateSyntheticPublication, type SyntheticEvidencePublication } from "../clinical/synthetic-evidence-publication";

// Versioned, data-only local source artifact. No external artifact execution,
// transport, credential retrieval, arbitrary input or real subject identifiers.
const artifact = {
  schema: "helixis.synthetic-medication-source.v1",
  publisher: "helixis-builtin-synthetic",
  integration: "medication-fixture",
  version: "1.0.0",
  payload: {
    capturedAt: "2026-12-29T08:00:00.000Z",
    records: [
      { id:"assertion-metformin-discharge",sourceId:"source-discharge-01",sourceKind:"DISCHARGE_NOTE",sourceLabel:"Synthetic discharge summary",
        display:"Metformin",strength:"500 mg",form:"tablet",status:"STOPPED",effectiveFrom:"2026-12-20T00:00:00.000Z",recordedAt:"2026-12-21T09:15:00.000Z" },
      { id:"assertion-metformin-list",sourceId:"source-med-list-01",sourceKind:"EHR_MEDICATION_LIST",sourceLabel:"Synthetic medication list",
        display:"Metformin",strength:"500 mg",form:"tablet",status:"ACTIVE",effectiveFrom:"2026-12-18T00:00:00.000Z",recordedAt:"2026-12-28T10:30:00.000Z" },
    ],
    coverage: {id:"coverage-medications-partial-demo",sourceId:"source-med-list-01",scope:"MEDICATION_HISTORY",
      periodStart:"2026-01-01T00:00:00.000Z",periodEnd:"2026-12-29T00:00:00.000Z",completeness:"PARTIAL",
      limitations:["Prior facility records were not available in this synthetic example."]},
  },
} as const;
const artifactBytes = JSON.stringify(artifact);
export const sha256 = (bytes:string) => "sha256:"+createHash("sha256").update(bytes,"utf8").digest("hex");
export const syntheticSourceContract = Object.freeze({
  publisherRef:artifact.publisher,integrationRef:artifact.integration,connectorVersion:artifact.version,
  artifactDigest:sha256(artifactBytes),capabilityId:"synthetic.medication.read",
  scope:"synthetic/medication.read",resourceType:"SyntheticMedicationEvidence",
  credentialReference:"synthetic-local-no-credential",credentialVersion:"v1",
  payloadMediaType:"application/vnd.helixis.synthetic-medication+json",
});

export function readSyntheticSourceArtifact(bytes = artifactBytes): {
  publication:SyntheticEvidencePublication; payloadDigest:string;
} {
  // Exact byte allowlist is intentional: this adapter cannot ingest arbitrary
  // JSON, even structurally valid JSON with patient data or other fixture versions.
  if (typeof bytes!=="string" || bytes!==artifactBytes) throw Error("SYNTHETIC_ARTIFACT_MISMATCH");
  const decoded=JSON.parse(bytes) as typeof artifact;
  const payload=decoded.payload;
  const assertions:MedicationAssertion[]=payload.records.map(r=>({
    id:r.id,medication:{display:r.display,strength:r.strength,form:r.form},assertedStatus:r.status,
    temporal:{effectiveFrom:r.effectiveFrom,effectiveTo:null,recordedAt:r.recordedAt},
    source:{id:r.sourceId,kind:r.sourceKind,displayName:r.sourceLabel,organization:"Synthetic Demonstration Facility",
      sourceRecordId:"DEMO-"+r.sourceId,capturedAt:payload.capturedAt},
  }));
  const coverage:CoverageRecord[]=[{...payload.coverage,queriedAt:payload.capturedAt,limitations:[...payload.coverage.limitations]}];
  const claim=expectedSyntheticPublication().claim;
  const proof=proveMedicationStatusClaim({claim,assertions,coverage,policy:{evaluatedAt:syntheticEvaluationTime,staleAfterMs:syntheticStaleAfterMs}});
  const publication=validateSyntheticPublication({evidence:{sources:assertions.map(r=>r.source),assertions,coverage},claim,proof});
  return {publication,payloadDigest:sha256(JSON.stringify(payload))};
}

export interface SyntheticImportProvenance {receiptId:string;importId:string;payloadDigest:string}
export function validateSyntheticImportProvenance(value:SyntheticImportProvenance):SyntheticImportProvenance {
  if (!/^synthetic-receipt-[0-9a-f]{64}$/.test(value.receiptId) ||
      value.importId!=="synthetic-import-"+value.receiptId.slice("synthetic-receipt-".length) ||
      value.payloadDigest!==readSyntheticSourceArtifact().payloadDigest) throw Error("SYNTHETIC_IMPORT_PROVENANCE_INVALID");
  return value;
}
