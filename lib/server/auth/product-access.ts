import type { VerifiedIdentity } from "./contracts";
import type { Permission } from "../../domain/identity/identity-model";
import {
  resolveOrganizationAccess, type OrganizationMembershipRepository,
  type OrganizationRoleRepository, type OrganizationAccessContext,
} from "./organization-access";

export interface ProductAccessDependencies {
  memberships: OrganizationMembershipRepository;
  roles: OrganizationRoleRepository;
}
export type ProductAccessDenial =
  | "IDENTITY_INVALID" | "TENANT_REQUIRED" | "ORGANIZATION_INACTIVE" | "MEMBERSHIP_NOT_FOUND"
  | "MEMBERSHIP_INACTIVE" | "MEMBERSHIP_SCOPE_MISMATCH" | "FACILITY_SCOPE_DENIED"
  | "ROLE_RESOLUTION_INVALID" | "PRODUCT_PERMISSION_DENIED";

export type ProductAccessResult =
  | { ok: true; access: OrganizationAccessContext; permission: Permission }
  | { ok: false; reason: ProductAccessDenial };

const INTEGRATION_PERMISSIONS = new Set<Permission>([
  "integration.registry.read", "integration.registry.manage", "integration.connection.authorize",
  "integration.credentials.rotate", "integration.sync.read", "integration.audit.read",
  "integration.metadata.read", "developer.sandbox.manage",
]);
const CLINICAL_PERMISSIONS = new Set<Permission>([
  "clinical.patient_context.read", "clinical.encounter.prepare",
  "clinical.evidence.read", "clinical.evidence.review", "clinical.audit.read",
]);

async function authorize(
  principal: VerifiedIdentity, tenantId: string, facilityId: string | undefined,
  permission: Permission, allowed: Set<Permission>, deps: ProductAccessDependencies,
  now: () => number,
): Promise<ProductAccessResult> {
  if (!allowed.has(permission)) return { ok: false, reason: "PRODUCT_PERMISSION_DENIED" };
  const resolved = await resolveOrganizationAccess(principal, tenantId, facilityId, deps.memberships, deps.roles, now);
  if (!resolved.ok) return resolved;
  if (!resolved.context.permissions.has(permission)) return { ok: false, reason: "PRODUCT_PERMISSION_DENIED" };
  if (facilityId && !resolved.context.facilityIds.has(facilityId)) return { ok: false, reason: "FACILITY_SCOPE_DENIED" };
  return { ok: true, access: resolved.context, permission };
}

export function authorizeIntegrationConsole(
  principal: VerifiedIdentity, tenantId: string, facilityId: string | undefined,
  permission: Permission, deps: ProductAccessDependencies, now: () => number = Date.now,
): Promise<ProductAccessResult> {
  if ((permission === "integration.connection.authorize" || permission === "integration.credentials.rotate") && !facilityId?.trim()) {
    return Promise.resolve({ ok: false, reason: "FACILITY_SCOPE_DENIED" });
  }
  return authorize(principal, tenantId, facilityId, permission, INTEGRATION_PERMISSIONS, deps, now);
}

export function authorizeClinicalWorkspace(
  principal: VerifiedIdentity, tenantId: string, facilityId: string,
  permission: Permission, deps: ProductAccessDependencies, now: () => number = Date.now,
): Promise<ProductAccessResult> {
  if (!facilityId?.trim()) return Promise.resolve({ ok: false, reason: "FACILITY_SCOPE_DENIED" });
  return authorize(principal, tenantId, facilityId, permission, CLINICAL_PERMISSIONS, deps, now);
}
