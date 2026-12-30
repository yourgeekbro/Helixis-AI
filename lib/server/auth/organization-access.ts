import type { VerifiedIdentity } from "./contracts";
import type {
  OrganizationMembership, OrganizationRole, Permission,
} from "../../domain/identity/identity-model";
import { validateRolePermissions } from "../../domain/identity/identity-model";

export interface OrganizationMembershipRepository {
  findMembership(input: { issuer: string; subject: string; tenantId: string }): Promise<{
    membership: OrganizationMembership;
    organizationStatus: "PENDING_REVIEW" | "ACTIVE" | "SUSPENDED" | "CLOSED";
  } | null>;
  /** Production repositories should also verify the current facility lifecycle state. */
  isFacilityActive?(input: { tenantId: string; facilityId: string }): Promise<boolean>;
}
export interface OrganizationRoleRepository {
  findRoles(input: { tenantId: string; roleIds: string[] }): Promise<OrganizationRole[]>;
}
export interface OrganizationAccessContext {
  readonly principal: VerifiedIdentity;
  readonly membership: OrganizationMembership;
  readonly tenantId: string;
  readonly facilityIds: ReadonlySet<string>;
  readonly permissions: ReadonlySet<Permission>;
}
export type OrganizationAccessResult =
  | { ok: true; context: OrganizationAccessContext }
  | { ok: false; reason: "IDENTITY_INVALID" | "TENANT_REQUIRED" | "ORGANIZATION_INACTIVE" | "MEMBERSHIP_NOT_FOUND" | "MEMBERSHIP_INACTIVE" | "MEMBERSHIP_SCOPE_MISMATCH" | "FACILITY_SCOPE_DENIED" | "ROLE_RESOLUTION_INVALID" };

function validIdentity(principal: VerifiedIdentity, now: number): boolean {
  return !!principal && !!principal.issuer?.trim() && !!principal.subject?.trim() &&
    !!principal.displayName?.trim() &&
    Number.isFinite(Date.parse(principal.authenticatedAt)) &&
    Date.parse(principal.authenticatedAt) <= now &&
    Number.isFinite(Date.parse(principal.expiresAt)) && Date.parse(principal.expiresAt) > now;
}

export async function resolveOrganizationAccess(
  principal: VerifiedIdentity,
  tenantId: string,
  facilityId: string | undefined,
  memberships: OrganizationMembershipRepository,
  roles: OrganizationRoleRepository,
  now: () => number = Date.now,
): Promise<OrganizationAccessResult> {
  if (!validIdentity(principal, now())) return { ok: false, reason: "IDENTITY_INVALID" };
  if (!tenantId?.trim()) return { ok: false, reason: "TENANT_REQUIRED" };
  const result = await memberships.findMembership({ issuer: principal.issuer, subject: principal.subject, tenantId });
  if (!result) return { ok: false, reason: "MEMBERSHIP_NOT_FOUND" };
  if (result.organizationStatus !== "ACTIVE") return { ok: false, reason: "ORGANIZATION_INACTIVE" };
  const member = result.membership;
  if (member.status !== "ACTIVE") return { ok: false, reason: "MEMBERSHIP_INACTIVE" };
  if (member.issuer !== principal.issuer || member.subject !== principal.subject || member.tenantId !== tenantId ||
      !member.membershipId?.trim() || !Array.isArray(member.roleIds) || !Array.isArray(member.facilityIds) ||
      new Set(member.roleIds).size !== member.roleIds.length || new Set(member.facilityIds).size !== member.facilityIds.length) {
    return { ok: false, reason: "MEMBERSHIP_SCOPE_MISMATCH" };
  }
  if (facilityId) {
    if (!member.facilityIds.includes(facilityId)) return { ok: false, reason: "FACILITY_SCOPE_DENIED" };
    if (memberships.isFacilityActive && !(await memberships.isFacilityActive({ tenantId, facilityId }))) {
      return { ok: false, reason: "FACILITY_SCOPE_DENIED" };
    }
  }
  const roleRecords = await roles.findRoles({ tenantId, roleIds: member.roleIds });
  if (!Array.isArray(roleRecords) || roleRecords.length !== member.roleIds.length ||
      roleRecords.some((role) => role.tenantId !== tenantId || role.status !== "ACTIVE" || !member.roleIds.includes(role.roleId) || !validateRolePermissions(role.permissions))) {
    return { ok: false, reason: "ROLE_RESOLUTION_INVALID" };
  }
  const permissionSet = new Set<Permission>();
  for (const role of roleRecords) for (const permission of role.permissions) permissionSet.add(permission);
  return {
    ok: true,
    context: {
      principal, membership: member, tenantId,
      facilityIds: new Set(member.facilityIds), permissions: permissionSet,
    },
  };
}

export function requireOrganizationPermission(
  access: OrganizationAccessContext,
  permission: Permission,
): boolean {
  return access.permissions.has(permission);
}
