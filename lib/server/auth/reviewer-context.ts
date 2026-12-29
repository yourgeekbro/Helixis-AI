import type { AuthenticatedReviewerContext } from "../../domain/clinical/review-workflow";
import type { TenantAccessContext } from "./contracts";
import { requireCapability } from "./tenant-access";

/**
 * Creates the domain service's reviewer context only after tenant membership
 * has been resolved and the required capability has been checked.
 */
export function createMedicationReviewerContext(
  access: TenantAccessContext,
): AuthenticatedReviewerContext | null {
  if (!requireCapability(access, "clinical:medication-review:write")) return null;
  return {
    actorId: access.actorId,
    displayName: access.displayName,
    role: access.role,
    tenantId: access.tenantId,
    canReviewMedicationEvidence: true,
  };
}
