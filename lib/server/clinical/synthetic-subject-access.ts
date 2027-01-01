import { prepareCatalogueEncounter, prepareEncounter } from "./synthetic-encounter";
import { authorizeSessionPermission, type VerifiedWebSession } from "../auth/session-security";
import type { CatalogueReviewEntry,CatalogueReviewSummary } from "./synthetic-catalogue-review";
import type { SyntheticReviewHistoryEntry } from "./synthetic-review";
import { validateSyntheticImportProvenance, type SyntheticImportProvenance } from "../integration/synthetic-source-artifact";
import type { ProductAccessDependencies } from "../auth/product-access";
import { authorizeClinicalWorkspace } from "../auth/product-access";
import { isStoredClaimSupportCurrent, reconcileMedicationEvidence } from "../../domain/clinical/reconciliation";
import { validateSyntheticPublication, syntheticEvaluationTime, syntheticStaleAfterMs, syntheticProofId, type SyntheticEvidencePublication } from "./synthetic-evidence-publication";
import { catalogueProofId, isSyntheticCatalogueCaseCode, validateSyntheticCataloguePublication, type SyntheticCatalogueCaseCode, type SyntheticCataloguePublication } from "./synthetic-catalogue-publication";
import { syntheticCatalogueStaleAfterMs } from "../../domain/clinical/fixtures/synthetic-case-catalogue";
import type { ClaimProof } from "../../domain/clinical/claim-proof";
import type { MedicationReconciliationResult } from "../../domain/clinical/reconciliation";

export const syntheticCaseCode = "MEDICATION_RECONCILIATION_V1" as const;
export const syntheticSubjectRef = (value: unknown): value is string =>
  typeof value === "string" && value.length===46 && /^synthetic-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const scopeId = (value: unknown): value is string =>
  typeof value === "string" && value.trim()===value && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);

export type CaseProgress = "Awaiting publication" | "Published" | "To review" | "Reviewed";
export type SyntheticSubject = { progress?: CaseProgress; subjectRef: string; facilityId: string; caseCode: typeof syntheticCaseCode | SyntheticCatalogueCaseCode; canReadEvidence: boolean; canPrepare?:boolean; publication?: SyntheticEvidencePublication; cataloguePublication?: SyntheticCataloguePublication; reviewAllowed?: boolean; alreadyReviewed?: boolean; reviewHistory?: SyntheticReviewHistoryEntry[]; catalogueReviewAllowed?:boolean;catalogueMyReviews?:CatalogueReviewEntry[];catalogueReviewHistory?:CatalogueReviewEntry[];catalogueReviewSummary?:CatalogueReviewSummary[]; importProvenance?: SyntheticImportProvenance };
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
  | { ok: true; encounterAllowed:boolean; encounter:ReturnType<typeof prepareEncounter>|ReturnType<typeof prepareCatalogueEncounter>|null; cases: SyntheticSubject[]; truncated: boolean; reconciliation: MedicationReconciliationResult | null; evidenceState: "NOT_REQUESTED" | "DENIED" | "UNPUBLISHED" | "PUBLISHED"; proof: ClaimProof | null; proofId: string | null; proofs: Array<{proofId:string;proof:ClaimProof;currentSupport:boolean}>; reviewAllowed: boolean; alreadyReviewed: boolean; reviewHistory: SyntheticReviewHistoryEntry[] | null; catalogueReviewAllowed:boolean;catalogueMyReviews:CatalogueReviewEntry[];catalogueReviewHistory:CatalogueReviewEntry[]|null;catalogueReviewSummary:CatalogueReviewSummary[]|null; importProvenance: SyntheticImportProvenance | null };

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
        (item.caseCode !== syntheticCaseCode && !isSyntheticCatalogueCaseCode(item.caseCode)) || (input.subjectRef !== undefined && item.subjectRef !== input.subjectRef))) {
      return { ok: false, reason: "DENIED" };
    }
    if (input.subjectRef !== undefined && cases.length !== 1) return { ok: false, reason: "DENIED" };

    const permitted = input.subjectRef !== undefined && cases[0]?.canReadEvidence === true &&
      access.access.permissions.has("clinical.evidence.read");
    const encounterAllowed = permitted && mayPrepare && cases[0].canPrepare === true;
    if (requested && !encounterAllowed) return {ok:false,reason:"DENIED"};
    const selected=permitted ? cases[0] : null;
    if (selected && ((selected.caseCode===syntheticCaseCode && selected.cataloguePublication) ||
        (selected.caseCode!==syntheticCaseCode && selected.publication))) throw Error("Wrong publication version.");
    const publication = selected?.publication ? validateSyntheticPublication(selected.publication) : null;
    const catalogue = selected?.cataloguePublication
      ? validateSyntheticCataloguePublication(selected.cataloguePublication,selected.caseCode) : null;
    const evidence = publication?.evidence ?? catalogue?.evidence;
    const evidenceState = !input.subjectRef ? "NOT_REQUESTED" : !permitted ? "DENIED" : !evidence ? "UNPUBLISHED" : "PUBLISHED";
    const reconciliation = evidence ? reconcileMedicationEvidence({
      assertions: evidence.assertions, coverage: evidence.coverage,
      coveragePlans: (catalogue?.claims.map(item=>item.claim) ?? (publication?[publication.claim]:[])).map(claim=>({
        medication:claim.medication,requirements:claim.coverageRequirements,
      })),
      policy: catalogue ? {asOf:catalogue.evaluatedAt,staleAfterMs:syntheticCatalogueStaleAfterMs}
        : {asOf:syntheticEvaluationTime,staleAfterMs:syntheticStaleAfterMs},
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
    const catalogueReviewer=!!catalogue && access.access.permissions.has("clinical.evidence.review");
    const catalogueReviewAllowed=catalogueReviewer&&cases[0].catalogueReviewAllowed===true&&authorizeSessionPermission(session,"clinical.evidence.review",now()).allowed;
    const catalogueMyReviews=catalogueReviewer?cases[0].catalogueMyReviews??[]:[];
    const catalogueReviewHistory=catalogue&&access.access.permissions.has("clinical.audit.read")?cases[0].catalogueReviewHistory??null:null;
    const catalogueReviewSummary=catalogue&&access.access.permissions.has("clinical.audit.read")?cases[0].catalogueReviewSummary??null:null;
    const encounter = requested && reconciliation
      ? catalogue ? prepareCatalogueEncounter(catalogue,reconciliation)
        : publication ? prepareEncounter(publication,reconciliation) : null : null;
    const stored=publication ? [{proofId:syntheticProofId,proof:publication.proof}]
      : catalogue ? catalogue.claims.map(item=>({proofId:catalogueProofId(item.claim.id),proof:item.proof})) : [];
    const proofs=stored.map(item=>({...item,currentSupport:!!reconciliation&&isStoredClaimSupportCurrent(item.proof,reconciliation)}));
    return {ok:true,encounter,encounterAllowed:encounterAllowed && !!evidence,cases:safeCases,truncated:cases.length>100,reconciliation,evidenceState,
      proof:publication?.proof ?? null,proofId:publication ? syntheticProofId : null,proofs,reviewAllowed,alreadyReviewed,reviewHistory,catalogueReviewAllowed,catalogueMyReviews,catalogueReviewHistory,catalogueReviewSummary,
      importProvenance:publication && cases[0].importProvenance ? validateSyntheticImportProvenance(cases[0].importProvenance) : null};
  } catch {
    return { ok: false, reason: "UNAVAILABLE" };
  }
}
