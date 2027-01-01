import type { VerifiedIdentity } from "../../server/auth/contracts";
import type {
  FacilityRecord, OrganizationRecord, OrganizationType, IdentityKey,
} from "./identity-model";
import type { OrganizationAccessContext } from "../../server/auth/organization-access";

export interface OrganizationCreationRepository {
  /** Must atomically create a PENDING_REVIEW tenant and its initial owner membership. */
  createWithOwner(input: {
    organization: OrganizationRecord;
    replayExactOwner?:boolean;
    ownerMembership: {
      issuer: string; subject: string; roleIds: string[]; facilityIds: [];
      status: "ACTIVE";
    };
  }): Promise<OrganizationRecord>;
}
export interface FacilityRepository {
  createFacility(facility: FacilityRecord, actor: { membershipId: string; issuer: string; subject: string }): Promise<FacilityRecord>;
}
export type OrganizationLifecycleErrorCode =
  | "IDENTITY_INVALID" | "EMAIL_NOT_VERIFIED" | "ORGANIZATION_NAME_INVALID"
  | "ORGANIZATION_REQUEST_CONFLICT" | "ORGANIZATION_TYPE_INVALID" | "FACILITY_PERMISSION_DENIED"
  | "FACILITY_SCOPE_INVALID" | "FACILITY_INPUT_INVALID";
export class OrganizationLifecycleError extends Error {
  constructor(public readonly code: OrganizationLifecycleErrorCode) {
    super("ORGANIZATION_LIFECYCLE_DENIED:" + code);
    this.name = "OrganizationLifecycleError";
  }
}
const validTime = (value: string) => Number.isFinite(Date.parse(value));
export async function createOrganization(
  input: { name: string; type: OrganizationType; tenantId: string; ownerRoleId: string; replayExactOwner?:boolean },
  principal: VerifiedIdentity & { email: string; emailVerified: boolean },
  repository: OrganizationCreationRepository,
  now: string,
): Promise<OrganizationRecord> {
  if (!principal?.issuer?.trim() || !principal?.subject?.trim() ||
      !validTime(principal.authenticatedAt) || !validTime(principal.expiresAt) || !validTime(now) || Date.parse(principal.expiresAt) <= Date.parse(now)) {
    throw new OrganizationLifecycleError("IDENTITY_INVALID");
  }
  if (!principal.emailVerified || !principal.email?.trim()) throw new OrganizationLifecycleError("EMAIL_NOT_VERIFIED");
  if (!input.name?.trim() || input.name.trim().length > 160 || !input.tenantId?.trim() ||
      !input.ownerRoleId?.trim()) throw new OrganizationLifecycleError("ORGANIZATION_NAME_INVALID");
  if (!["HOSPITAL", "HEALTHCARE_NETWORK", "DEVELOPER", "PARTNER"].includes(input.type)) {
    throw new OrganizationLifecycleError("ORGANIZATION_TYPE_INVALID");
  }
  if (!validTime(now)) throw new OrganizationLifecycleError("IDENTITY_INVALID");
  const owner: IdentityKey = { issuer: principal.issuer, subject: principal.subject };
  const organization: OrganizationRecord = {
    tenantId: input.tenantId, name: input.name.trim(), type: input.type,
    status: "PENDING_REVIEW", owner, createdAt: now, updatedAt: now,
  };
  return repository.createWithOwner({
    organization,
    ...(input.replayExactOwner?{replayExactOwner:true}:{}),
    ownerMembership: {
      issuer: principal.issuer, subject: principal.subject,
      roleIds: [input.ownerRoleId], facilityIds: [], status: "ACTIVE",
    },
  });
}

export async function createFacility(
  input: { facilityId: string; tenantId: string; name: string; timeZone: string },
  access: OrganizationAccessContext,
  repository: FacilityRepository,
  now: string,
): Promise<FacilityRecord> {
  if (access.tenantId !== input.tenantId || !access.permissions.has("organization.facilities.manage")) {
    throw new OrganizationLifecycleError("FACILITY_PERMISSION_DENIED");
  }
  let validTimeZone = false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: input.timeZone }).format(new Date(now)); validTimeZone = true; }
  catch { validTimeZone = false; }
  if (!input.facilityId?.trim() || input.facilityId.length > 128 || !input.name?.trim() || input.name.trim().length > 160 ||
      !input.timeZone?.trim() || input.timeZone.length > 80 || !validTime(now) || !validTimeZone) {
    throw new OrganizationLifecycleError("FACILITY_INPUT_INVALID");
  }
  const facility: FacilityRecord = {
    facilityId: input.facilityId, tenantId: input.tenantId, name: input.name.trim(),
    status: "ACTIVE", timeZone: input.timeZone, createdAt: now, updatedAt: now,
  };
  return repository.createFacility(facility, {
    membershipId: access.membership.membershipId,
    issuer: access.principal.issuer,
    subject: access.principal.subject,
  });
}
