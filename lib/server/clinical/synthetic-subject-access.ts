import type { VerifiedWebSession } from "../auth/session-security";
import type { ProductAccessDependencies } from "../auth/product-access";
import { authorizeClinicalWorkspace } from "../auth/product-access";
import { reconcileMedicationEvidence } from "../../domain/clinical/reconciliation";
import { syntheticMedicationAssertions, partialMedicationCoverage } from "../../domain/clinical/fixtures/medication-evidence";
import type { MedicationReconciliationResult } from "../../domain/clinical/reconciliation";

export const syntheticCaseCode = "MEDICATION_RECONCILIATION_V1" as const;
export const syntheticSubjectRef = (value: unknown): value is string =>
  typeof value === "string" && /^synthetic-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const scopeId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);

export type SyntheticSubject = { subjectRef: string; facilityId: string; caseCode: typeof syntheticCaseCode; canReadEvidence: boolean };
export interface SyntheticSubjectQuery {
  tenantId: string; facilityId: string; membershipId: string;
  issuer: string; subject: string; sessionRef: string; opaqueCookie: string;
  subjectRef?: string;
}
export interface SyntheticSubjectRepository {
  readAuthorizedCases(input: SyntheticSubjectQuery): Promise<SyntheticSubject[]>;
}
export type SyntheticWorkspaceResult =
  | { ok: false; reason: "DENIED" | "UNAVAILABLE" }
  | { ok: true; cases: SyntheticSubject[]; truncated: boolean; reconciliation: MedicationReconciliationResult | null };

/** The session/cookie must come from the authenticated server request. No real
 * subject mapping, evidence table reads, or clinical decision writes occur here. */
export async function resolveSyntheticClinicalWorkspace(
  session: VerifiedWebSession,
  opaqueCookie: string | undefined,
  input: { tenantId: string; facilityId: string; subjectRef?: string },
  dependencies: ProductAccessDependencies & { subjects: SyntheticSubjectRepository },
  now: () => number = Date.now,
): Promise<SyntheticWorkspaceResult> {
  if (!scopeId(input.tenantId) || !scopeId(input.facilityId) ||
      (input.subjectRef !== undefined && !syntheticSubjectRef(input.subjectRef)) ||
      session.revoked || !opaqueCookie || !/^[A-Za-z0-9_-]{40,64}$/.test(opaqueCookie) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(session.sessionRef)) {
    return { ok: false, reason: "DENIED" };
  }
  try {
    const access = await authorizeClinicalWorkspace(session.principal, input.tenantId, input.facilityId,
      "clinical.patient_context.read", dependencies, now);
    if (!access.ok) return { ok: false, reason: "DENIED" };
    const cases = await dependencies.subjects.readAuthorizedCases({
      ...input, membershipId: access.access.membership.membershipId,
      issuer: session.principal.issuer, subject: session.principal.subject,
      sessionRef: session.sessionRef, opaqueCookie,
    });
    if (cases.some(item => item.facilityId !== input.facilityId || !syntheticSubjectRef(item.subjectRef) ||
        item.caseCode !== syntheticCaseCode || (input.subjectRef !== undefined && item.subjectRef !== input.subjectRef))) {
      return { ok: false, reason: "DENIED" };
    }
    if (input.subjectRef !== undefined && cases.length !== 1) return { ok: false, reason: "DENIED" };

    // Fixed historical fixture clock makes the demonstration reproducible.
    // This is computed only for a specifically granted case with BOTH permissions.
    const reconciliation = input.subjectRef && cases[0]?.canReadEvidence === true &&
      access.access.permissions.has("clinical.evidence.read")
      ? reconcileMedicationEvidence({
          assertions: syntheticMedicationAssertions,
          coverage: [partialMedicationCoverage],
          policy: { asOf: "2026-12-29T08:00:00.000Z", staleAfterMs: 30 * 24 * 60 * 60 * 1000 },
        })
      : null;
    return { ok: true, cases: cases.slice(0, 100), truncated: cases.length > 100, reconciliation };
  } catch {
    return { ok: false, reason: "UNAVAILABLE" };
  }
}
