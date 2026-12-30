import type {
  ClinicalCapability,
  TenantAccessContext,
  TenantAccessResult,
  TenantMembershipRepository,
  VerifiedIdentity,
} from "./contracts";

function validTimestamp(value: string, nowMs: number): boolean {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && timestamp <= nowMs;
}

/**
 * Resolves one active tenant membership for a previously verified identity.
 * A tenant selector supplied by the client is never trusted without this
 * authoritative lookup and exact scope comparison.
 */
export async function resolveTenantAccess(
  principal: VerifiedIdentity,
  requestedTenantId: string,
  memberships: TenantMembershipRepository,
  now: () => number = Date.now,
): Promise<TenantAccessResult> {
  if (!requestedTenantId.trim()) return { ok: false, reason: "TENANT_REQUIRED" };
  if (
    !principal.issuer.trim() ||
    !principal.subject.trim() ||
    !principal.displayName.trim() ||
    !validTimestamp(principal.authenticatedAt, now()) ||
    !Number.isFinite(Date.parse(principal.expiresAt)) ||
    Date.parse(principal.expiresAt) <= now()
  ) {
    return { ok: false, reason: "IDENTITY_INVALID" };
  }

  const membership = await memberships.findMembership({
    issuer: principal.issuer,
    subject: principal.subject,
    requestedTenantId,
  });
  if (!membership) return { ok: false, reason: "MEMBERSHIP_NOT_FOUND" };
  if (membership.status !== "ACTIVE") return { ok: false, reason: "MEMBERSHIP_INACTIVE" };
  if (
    membership.issuer !== principal.issuer ||
    membership.subject !== principal.subject ||
    membership.tenantId !== requestedTenantId ||
    !membership.membershipId.trim() ||
    !membership.role.trim() ||
    !membership.displayName.trim()
  ) {
    return { ok: false, reason: "MEMBERSHIP_SCOPE_MISMATCH" };
  }

  const context: TenantAccessContext = {
    principal,
    membership,
    tenantId: membership.tenantId,
    actorId: membership.issuer + "|" + membership.subject,
    displayName: membership.displayName,
    role: membership.role,
    capabilities: new Set(membership.capabilities),
  };
  return { ok: true, context };
}

export function requireCapability(
  context: TenantAccessContext,
  capability: ClinicalCapability,
): boolean {
  return context.capabilities.has(capability);
}
