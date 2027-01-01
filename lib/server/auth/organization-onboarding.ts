import { normalizedOrganizationName } from "./beta-identity-key";
import { randomUUID } from "node:crypto";
import { createOrganization, OrganizationLifecycleError, type OrganizationCreationRepository } from "../../domain/identity/organization-lifecycle";
import type { OrganizationRecord, OrganizationType } from "../../domain/identity/identity-model";
import type { VerifiedIdentity } from "./contracts";

export const isOrganizationId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
export const isInvitationToken = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);

export type OrganizationOnboardingStatus = Pick<OrganizationRecord, "tenantId" | "name" | "type" | "status">;
export interface OrganizationOnboardingRepository extends OrganizationCreationRepository {
  findOwnedOrganizationStatus(input: { tenantId: string; issuer: string; subject: string }): Promise<OrganizationOnboardingStatus | null>;
}

export async function submitOrganizationRequest(
  value: unknown,
  principal: VerifiedIdentity,
  repository: OrganizationCreationRepository,
  now = new Date().toISOString(),
): Promise<OrganizationOnboardingStatus> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new OrganizationLifecycleError("ORGANIZATION_NAME_INVALID");
  }
  const input = value as Record<string, unknown>;
  if (Object.keys(input).length !== 2 || typeof input.name !== "string" || typeof input.type !== "string") {
    throw new OrganizationLifecycleError("ORGANIZATION_NAME_INVALID");
  }
  if (principal.emailVerified !== true || !principal.email?.trim()) {
    throw new OrganizationLifecycleError("EMAIL_NOT_VERIFIED");
  }
  const tenantId = randomUUID();
  const record = await createOrganization(
    { name: input.name, type: input.type as OrganizationType, tenantId, ownerRoleId: "organization-owner", replayExactOwner:true },
    { ...principal, email: principal.email, emailVerified: true },
    repository, now,
  );
  if (!isOrganizationId(record.tenantId) || !["PENDING_REVIEW","ACTIVE","SUSPENDED","CLOSED"].includes(record.status) ||
      normalizedOrganizationName(record.name)!==normalizedOrganizationName(input.name)||record.type!==input.type||
      record.owner.issuer !== principal.issuer || record.owner.subject !== principal.subject) {
    throw new Error("ORGANIZATION_CREATION_SCOPE_MISMATCH");
  }
  return { tenantId: record.tenantId, name: record.name, type: record.type, status: record.status };
}

export async function readOwnedOrganizationStatus(
  tenantId: string,
  principal: VerifiedIdentity,
  repository: Pick<OrganizationOnboardingRepository, "findOwnedOrganizationStatus">,
): Promise<OrganizationOnboardingStatus | null> {
  if (!isOrganizationId(tenantId) || !principal.issuer?.trim() || !principal.subject?.trim()) return null;
  const result = await repository.findOwnedOrganizationStatus({ tenantId, issuer: principal.issuer, subject: principal.subject });
  if (!result || result.tenantId !== tenantId) return null;
  return { tenantId: result.tenantId, name: result.name, type: result.type, status: result.status };
}
