import { prepareEncounter } from "./synthetic-encounter";
import { authorizeSessionPermission, type VerifiedWebSession } from "../auth/session-security";
import type { SyntheticReviewHistoryEntry } from "./synthetic-review";
import { validateSyntheticImportProvenance, type SyntheticImportProvenance } from "../integration/synthetic-source-artifact";
import type { ProductAccessDependencies } from "../auth/product-access";
import { authorizeClinicalWorkspace } from "../auth/product-access";
import { reconcileMedicationEvidence } from "../../domain/clinical/reconciliation";
import { validateSyntheticPublication, syntheticEvaluationTime, syntheticStaleAfterMs, syntheticProofId, type SyntheticEvidencePublication } from "./synthetic-evidence-publication";
import type { ClaimProof } from "../../domain/clinical/claim-proof";
import type { MedicationReconciliationResult } from "../../domain/clinical/reconciliation";

export const syntheticCaseCode = "MEDICATION_RECONCILIATION_V1" as const;
export const syntheticSubjectRef = (value: unknown): value is string =>
  typeof value === "string" && /^synthetic-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const scopeId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);

export type CaseProgress = "Awaiting publication" | "Published" | "To review" | "Reviewed";
export type SyntheticSubject = { progress?: CaseProgress; subjectRef: string; facilityId: string; caseCode: typeof syntheticCaseCode; canReadEvidence: boolean; canPrepare?:boolean; publication?: SyntheticEvidencePublication; reviewAllowed?: boolean; alreadyReviewed?: boolean; reviewHistory?: SyntheticReviewHistoryEntry[]; importProvenance?: SyntheticImportProvenance };
export interface SyntheticSubjectQuery {
  tenantId: string; facilityId: string; membershipId: string;
  issuer: string; subject: string; sessionRef: string; opaqueCookie: string;
  subjectRef?: string; listEvidence?: boolean; listReviews?: boolean; includeEvidence?: boolean; includeReview?: boolean; includeAudit?: boolean; requireEncounter?:boolean;
}
export interface SyntheticSubjectRepository {
  readAuthorizedCases(input: SyntheticSubjectQuery): Promise<SyntheticSubject[]>;
}
export type SyntheticWorkspaceResult =
  | { ok: false; reason: "DENIED" | "UNAVAILABLE" }
  | { ok: true; encounterAllowed:boolean; encounter:ReturnType<typeof prepareEncounter>|null; cases: SyntheticSubject[]; truncated: boolean; reconciliation: MedicationReconciliationResult | null; evidenceState: "NOT_REQUESTED" | "DENIED" | "UNPUBLISHED" | "PUBLISHED"; proof: ClaimProof | null; proofId: string | null; reviewAllowed: boolean; alreadyReviewed: boolean; reviewHistory: SyntheticReviewHistoryEntry[] | null; importProvenance: SyntheticImportProvenance | null };

/** The session/cookie must come from the authenticated server request. No real
 * subject mapping, raw evidence table reads, or clinical decision writes occur here. */
export async function resolveSyntheticClinicalWorkspace(
  session: VerifiedWebSession,
  opaqueCookie: string | undefined,
  input: { tenantId: string; facilityId: string; subjectRef?: string; purpose?: "ENCOUNTER" },
  dependencies: ProductAccessDependencies & { subjects: SyntheticSubjectRepository },
  now: () => number = Date.now,
): Promise<SyntheticWorkspaceResult> {
  const requested = input.purpose === "ENCOUNTER";
  if ((requested && !input.subjectRef) || !scopeId(input.tenantId) || !scopeId(input.facilityId) ||
      (input.subjectRef !== undefined && !syntheticSubjectRef(input.subjectRef)) ||
      session.revoked || !opaqueCookie || !/^[A-Za-z0-9_-]{40,64}$/.test(opaqueCookie) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(session.sessionRef)) {
    return { ok: false, reason: "DENIED" };
  }
  try {
    const access = await authorizeClinicalWorkspace(session.principal, input.tenantId, input.facilityId,
      "clinical.patient_context.read", dependencies, now);
    if (!access.ok) return { ok: false, reason: "DENIED" };
    const mayPrepare = access.access.permissions.has("clinical.encounter.prepare") && access.access.permissions.has("clinical.evidence.read");
    if (requested && !mayPrepare) return {ok:false,reason:"DENIED"};
    const cases = await dependencies.subjects.readAuthorizedCases({
      tenantId:input.tenantId, facilityId:input.facilityId, subjectRef:input.subjectRef,
      ...(requested ? {requireEncounter:true} : {}), membershipId: access.access.membership.membershipId,
      issuer: session.principal.issuer, subject: session.principal.subject,
      sessionRef: session.sessionRef, opaqueCookie,
      ...(input.subjectRef === undefined ? {
        listEvidence: access.access.permissions.has("clinical.evidence.read"),
        listReviews: access.access.permissions.has("clinical.evidence.review"),
      } : {}),
      includeEvidence: input.subjectRef !== undefined && access.access.permissions.has("clinical.evidence.read"),
      includeReview: input.subjectRef !== undefined && access.access.permissions.has("clinical.evidence.review"),
      includeAudit: input.subjectRef !== undefined && access.access.permissions.has("clinical.audit.read"),
    });
    if (cases.some(item => item.facilityId !== input.facilityId || !syntheticSubjectRef(item.subjectRef) ||
        item.caseCode !== syntheticCaseCode || (input.subjectRef !== undefined && item.subjectRef !== input.subjectRef))) {
      return { ok: false, reason: "DENIED" };
    }
    if (input.subjectRef !== undefined && cases.length !== 1) return { ok: false, reason: "DENIED" };

    const permitted = input.subjectRef !== undefined && cases[0]?.canReadEvidence === true &&
      access.access.permissions.has("clinical.evidence.read");
    const encounterAllowed = permitted && mayPrepare && cases[0].canPrepare === true;
    if (requested && !encounterAllowed) return {ok:false,reason:"DENIED"};
    const publication = permitted && cases[0].publication
      ? validateSyntheticPublication(cases[0].publication) : null;
    const evidenceState = !input.subjectRef ? "NOT_REQUESTED" : !permitted ? "DENIED" : !publication ? "UNPUBLISHED" : "PUBLISHED";
    const reconciliation = publication ? reconcileMedicationEvidence({
      assertions: publication.evidence.assertions, coverage: publication.evidence.coverage,
      policy: {asOf: syntheticEvaluationTime, staleAfterMs: syntheticStaleAfterMs},
    }) : null;
    // Never return a raw publication in the case listing or denied result.
    const safeCases = cases.slice(0,100).map(item => {
      const canReadEvidence = item.canReadEvidence && access.access.permissions.has("clinical.evidence.read");
      const canReview = access.access.permissions.has("clinical.evidence.review");
      const progress = item.progress === "Reviewed" || item.progress === "To review"
        ? canReview ? item.progress : "Published" : item.progress;
      return {
        subjectRef:item.subjectRef, facilityId:item.facilityId, caseCode:item.caseCode, canReadEvidence,
        ...(input.subjectRef === undefined && canReadEvidence && progress ? {progress} : {}),
      };
    });
    const reviewer = publication !== null && access.access.permissions.has("clinical.evidence.review");
    const reviewAllowed = reviewer && cases[0].reviewAllowed === true && authorizeSessionPermission(session,"clinical.evidence.review",now()).allowed;
    const alreadyReviewed = reviewer && cases[0].alreadyReviewed === true;
    const reviewHistory = publication && access.access.permissions.has("clinical.audit.read") ? cases[0].reviewHistory ?? null : null;
    const encounter = requested && publication && reconciliation ? prepareEncounter(publication,reconciliation) : null;
    return {ok:true,encounter,encounterAllowed:encounterAllowed && !!publication,cases:safeCases,truncated:cases.length>100,reconciliation,evidenceState,
      proof:publication?.proof ?? null,proofId:publication ? syntheticProofId : null,reviewAllowed,alreadyReviewed,reviewHistory,
      importProvenance:publication && cases[0].importProvenance ? validateSyntheticImportProvenance(cases[0].importProvenance) : null};
  } catch {
    return { ok: false, reason: "UNAVAILABLE" };
  }
}
