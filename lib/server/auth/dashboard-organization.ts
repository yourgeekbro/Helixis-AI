import type { VerifiedIdentity } from "./contracts";
import type { OrganizationRecord, FacilityRecord, Permission } from "../../domain/identity/identity-model";
import { resolveOrganizationAccess, type OrganizationMembershipRepository, type OrganizationRoleRepository } from "./organization-access";

type Overview = {
  tenantId: string;
  name: string;
  type: OrganizationRecord["type"];
  status: OrganizationRecord["status"];
  facilities: Array<{ facilityId: string; name: string; status: FacilityRecord["status"]; timeZone: string }>;
};
export interface DashboardOrganizationRepository extends OrganizationMembershipRepository, OrganizationRoleRepository {
  getOrganizationOverview(tenantId: string): Promise<Overview | null>;
}

export type DashboardOrganizationResult =
  | { ok: false; reason: "DENIED" | "UNAVAILABLE" }
  | { ok: true; tenantId: string; name: string; facilities: Array<{ facilityId: string; name: string }>; administration: boolean; integration: boolean; clinical: boolean };

/** A selector is not authority. Only an existing verified user's active membership
 * permits retrieval of the selected organization's minimal dashboard projection. */
export async function resolveDashboardOrganization(
  principal: VerifiedIdentity,
  tenantId: string,
  repository: DashboardOrganizationRepository,
  now: () => number = Date.now,
): Promise<DashboardOrganizationResult> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(tenantId)) return { ok: false, reason: "DENIED" };
  try {
    const access = await resolveOrganizationAccess(principal, tenantId, undefined, repository, repository, now);
    if (!access.ok) return { ok: false, reason: "DENIED" };
    const overview = await repository.getOrganizationOverview(tenantId);
    if (!overview || overview.tenantId !== tenantId || overview.status !== "ACTIVE") return { ok: false, reason: "DENIED" };
    const permissions = access.context.permissions;
    const hasAny = (values: Permission[]) => values.some(value => permissions.has(value));
    return {
      ok: true,
      tenantId,
      name: overview.name,
      facilities: overview.facilities
        .filter(f => f.status === "ACTIVE" && access.context.facilityIds.has(f.facilityId))
        .map(f => ({ facilityId: f.facilityId, name: f.name })),
      administration: hasAny(["organization.members.manage", "organization.roles.manage", "organization.facilities.manage", "organization.identity_providers.manage", "organization.audit.read", "organization.profile.manage"]),
      integration: hasAny(["integration.registry.read", "integration.registry.manage", "integration.connection.authorize", "integration.credentials.rotate", "integration.sync.read", "integration.audit.read", "integration.metadata.read", "developer.sandbox.manage"]),
      clinical: permissions.has("clinical.patient_context.read"),
    };
  } catch {
    return { ok: false, reason: "UNAVAILABLE" };
  }
}
