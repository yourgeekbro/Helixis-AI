/**
 * Shared person, organization, facility, membership and permission model.
 * Personal identity is issuer+subject; tenant membership is a separate, revocable grant.
 */
export type IdentityKey = { issuer: string; subject: string };
export type OrganizationType = "HOSPITAL" | "HEALTHCARE_NETWORK" | "DEVELOPER" | "PARTNER";
export type OrganizationStatus = "PENDING_REVIEW" | "ACTIVE" | "SUSPENDED" | "CLOSED";
export type FacilityStatus = "ACTIVE" | "SUSPENDED" | "CLOSED";
export type MembershipStatus = "INVITED" | "ACTIVE" | "SUSPENDED" | "REVOKED";
export interface IdentityProfile extends IdentityKey {
  email: string; normalizedEmail: string; emailVerified: boolean; displayName: string;
  accountStatus: "ACTIVE" | "LOCKED" | "CLOSED"; createdAt: string; updatedAt: string;
}
export interface OrganizationRecord {
  tenantId: string; name: string; type: OrganizationType; status: OrganizationStatus;
  owner: IdentityKey; createdAt: string; updatedAt: string;
}
export interface FacilityRecord {
  facilityId: string; tenantId: string; name: string; status: FacilityStatus;
  timeZone: string; createdAt: string; updatedAt: string;
}
export interface OrganizationMembership {
  membershipId: string; tenantId: string; issuer: string; subject: string; status: MembershipStatus;
  roleIds: string[]; facilityIds: string[]; invitedBy: string | null; joinedAt: string | null;
  createdAt: string; updatedAt: string;
}
export const PERMISSIONS = [
  "platform.operations.manage",
  "organization.profile.manage",
  "organization.members.manage",
  "organization.facilities.manage",
  "organization.roles.manage",
  "organization.identity_providers.manage",
  "organization.audit.read",
  "billing.manage",
  "integration.registry.read",
  "integration.registry.manage",
  "integration.connection.authorize",
  "integration.credentials.rotate",
  "integration.sync.read",
  "integration.audit.read",
  "integration.metadata.read",
  "developer.sandbox.manage",
  "clinical.patient_context.read",
  "clinical.encounter.prepare",
  "clinical.evidence.read",
  "clinical.evidence.review",
  "clinical.audit.read",
] as const;
export type Permission = (typeof PERMISSIONS)[number];
export type TenantSystemRole = "ORGANIZATION_OWNER" | "ORGANIZATION_ADMIN" | "INTEGRATION_ADMIN" | "DEVELOPER" | "CLINICIAN" | "CLINICAL_REVIEWER" | "AUDITOR";
export interface OrganizationRole {
  roleId: string; tenantId: string; name: string; permissions: Permission[];
  systemRole?: TenantSystemRole; systemManaged: boolean; status: "ACTIVE" | "RETIRED";
}
export const SYSTEM_ROLE_PERMISSIONS: Record<TenantSystemRole, readonly Permission[]> = {
  ORGANIZATION_OWNER: [
    "organization.profile.manage", "organization.members.manage", "organization.facilities.manage",
    "organization.roles.manage", "organization.identity_providers.manage",
    "organization.audit.read", "billing.manage", "integration.registry.read",
  ],
  ORGANIZATION_ADMIN: [
    "organization.profile.manage", "organization.members.manage", "organization.facilities.manage",
    "organization.roles.manage", "organization.identity_providers.manage", "organization.audit.read",
  ],
  INTEGRATION_ADMIN: [
    "integration.registry.read", "integration.registry.manage", "integration.connection.authorize",
    "integration.credentials.rotate", "integration.sync.read", "integration.audit.read",
  ],
  DEVELOPER: ["integration.metadata.read", "developer.sandbox.manage"],
  CLINICIAN: ["clinical.patient_context.read", "clinical.encounter.prepare", "clinical.evidence.read"],
  CLINICAL_REVIEWER: [
    "clinical.patient_context.read", "clinical.encounter.prepare",
    "clinical.evidence.read", "clinical.evidence.review",
  ],
  AUDITOR: ["organization.audit.read", "integration.audit.read", "clinical.audit.read"],
};
const permissionSet = new Set<string>(PERMISSIONS);
export function validateRolePermissions(permissions: unknown): permissions is Permission[] {
  return Array.isArray(permissions) &&
    permissions.every((permission) => typeof permission === "string" && permissionSet.has(permission)) &&
    new Set(permissions).size === permissions.length;
}
export function normalizeEmail(email: string): string { return email.trim().toLowerCase(); }
export function validIdentityKey(value: IdentityKey): boolean {
  return !!value && typeof value.issuer === "string" && value.issuer.trim().length > 0 &&
    typeof value.subject === "string" && value.subject.trim().length > 0;
}
