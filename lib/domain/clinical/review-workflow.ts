import type { ReconciliationDecision } from "./medication";
import type { MedicationReconciliationGroup } from "./reconciliation";

export interface AuthenticatedReviewerContext {
  /** Values must be populated by trusted server authentication middleware. */
  actorId: string;
  displayName: string;
  role: string;
  tenantId: string;
  canReviewMedicationEvidence: boolean;
}

export interface RecordReviewRequest {
  medicationGroupKey: string;
  outcome: ReconciliationDecision["outcome"];
  rationale: string;
  referencedAssertionIds: string[];
  idempotencyKey: string;
  supersedesDecisionId?: string;
}

export interface ReviewDecisionRepository {
  /**
   * Atomically append a decision or return the existing decision for the same
   * tenant/idempotency key. Implementations must reject key reuse with a
   * different request fingerprint and must never update/delete prior records.
   */
  appendIfAbsent(input: {
    tenantId: string;
    medicationGroupKey: string;
    idempotencyKey: string;
    requestFingerprint: string;
    decision: ReconciliationDecision;
  }): Promise<{ created: boolean; decision: ReconciliationDecision }>;
}

export interface RecordReviewDependencies {
  repository: ReviewDecisionRepository;
  now: () => string;
  createDecisionId: () => string;
}

export type RecordReviewResult =
  | { ok: true; created: boolean; decision: ReconciliationDecision }
  | { ok: false; issues: string[] };

function fingerprint(request: RecordReviewRequest, actorId: string): string {
  // Stable field order; assertion references are sorted because their order
  // does not change the meaning of a review decision.
  return JSON.stringify({
    actorId,
    medicationGroupKey: request.medicationGroupKey,
    outcome: request.outcome,
    rationale: request.rationale.trim(),
    referencedAssertionIds: [...request.referencedAssertionIds].sort(),
    supersedesDecisionId: request.supersedesDecisionId ?? null,
  });
}

/**
 * Records a review decision using server-derived identity and tenant scope.
 * This is a service contract; production use still requires a real auth
 * boundary and a transactional, durable repository implementation.
 */
export async function recordClinicianReview(
  request: RecordReviewRequest,
  reviewer: AuthenticatedReviewerContext,
  group: MedicationReconciliationGroup,
  dependencies: RecordReviewDependencies,
): Promise<RecordReviewResult> {
  const issues: string[] = [];
  if (!reviewer.actorId.trim()) issues.push("Authenticated reviewer id is required.");
  if (!reviewer.displayName.trim()) issues.push("Authenticated reviewer display name is required.");
  if (!reviewer.role.trim()) issues.push("Authenticated reviewer role is required.");
  if (!reviewer.tenantId.trim()) issues.push("Authenticated tenant scope is required.");
  if (!reviewer.canReviewMedicationEvidence) issues.push("Reviewer is not authorized to record medication reviews.");
  if (!request.idempotencyKey.trim()) issues.push("An idempotency key is required.");
  if (!request.medicationGroupKey.trim() || request.medicationGroupKey !== group.groupKey) {
    issues.push("Requested medication group does not match the supplied reconciliation group.");
  }
  if (!["ACCEPTED", "REJECTED", "DEFERRED"].includes(request.outcome)) {
    issues.push("Review outcome is invalid.");
  }
  if (!request.rationale.trim()) issues.push("Review rationale is required.");
  if (request.referencedAssertionIds.length === 0) {
    issues.push("At least one source assertion must be referenced.");
  }
  if (new Set(request.referencedAssertionIds).size !== request.referencedAssertionIds.length) {
    issues.push("Referenced assertion ids must be unique.");
  }
  const groupAssertionIds = new Set(group.assertions.map((assertion) => assertion.id));
  for (const assertionId of request.referencedAssertionIds) {
    if (!groupAssertionIds.has(assertionId)) {
      issues.push(`Assertion ${assertionId} is not part of the requested medication group.`);
    }
  }
  if (request.supersedesDecisionId) {
    const prior = group.review.decisions.find((decision) => decision.id === request.supersedesDecisionId);
    if (!prior) issues.push("The decision being superseded must exist in this medication group.");
  }
  const decidedAt = dependencies.now();
  if (!Number.isFinite(Date.parse(decidedAt))) issues.push("Server clock returned an invalid timestamp.");
  if (issues.length > 0) return { ok: false, issues };

  const decision: ReconciliationDecision = {
    id: dependencies.createDecisionId(),
    medicationDisplay: group.medication.display,
    outcome: request.outcome,
    actor: {
      id: reviewer.actorId,
      displayName: reviewer.displayName,
      role: reviewer.role,
    },
    decidedAt,
    rationale: request.rationale.trim(),
    referencedAssertionIds: [...request.referencedAssertionIds],
    ...(request.supersedesDecisionId ? { supersedesDecisionId: request.supersedesDecisionId } : {}),
  };

  const result = await dependencies.repository.appendIfAbsent({
    tenantId: reviewer.tenantId,
    medicationGroupKey: request.medicationGroupKey,
    idempotencyKey: request.idempotencyKey,
    requestFingerprint: fingerprint(request, reviewer.actorId),
    decision,
  });
  return { ok: true, created: result.created, decision: result.decision };
}
