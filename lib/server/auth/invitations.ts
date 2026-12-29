import { createHash, randomBytes } from "node:crypto";
import type { OrganizationAccessContext } from "./organization-access";
import type { VerifiedIdentity } from "./contracts";
import type { OrganizationMembership } from "../../domain/identity/identity-model";

export interface OrganizationInvitation {
  invitationId: string;
  tenantId: string;
  normalizedEmail: string;
  roleIds: string[];
  facilityIds: string[];
  tokenDigest: string;
  expiresAt: string;
  status: "PENDING" | "ACCEPTED" | "REVOKED" | "EXPIRED";
  invitedBy: string;
}
export interface InvitationRepository {
  createInvitation(input: OrganizationInvitation): Promise<void>;
  /** Must atomically check one-time token digest/expiry/email and append the membership. */
  consumeInvitation(input: {
    tenantId: string; tokenDigest: string; normalizedEmail: string; acceptedAt: string;
  }): Promise<{ status: "ACCEPTED"; membership: OrganizationMembership } | { status: "NOT_FOUND" | "EXPIRED" | "EMAIL_MISMATCH" | "ALREADY_USED" }>;
}
export interface InvitationResult { invitation: OrganizationInvitation; token: string; }
export class InvitationError extends Error {
  constructor(public readonly code: string) { super("INVITATION_DENIED:" + code); this.name = "InvitationError"; }
}
export function digestInvitationToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export async function createOrganizationInvitation(
  input: { invitationId: string; email: string; roleIds: string[]; facilityIds: string[]; expiresAt: string },
  access: OrganizationAccessContext,
  repository: InvitationRepository,
  now: string,
): Promise<InvitationResult> {
  if (!access.permissions.has("organization.members.manage")) throw new InvitationError("PERMISSION_DENIED");
  const normalizedEmail = input.email.trim().toLowerCase();
  if (typeof input.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) || normalizedEmail.length > 254 ||
      !input.invitationId?.trim() || !Array.isArray(input.roleIds) || !input.roleIds.length ||
      input.roleIds.some((id) => typeof id !== "string" || !id.trim()) || new Set(input.roleIds).size !== input.roleIds.length ||
      !Array.isArray(input.facilityIds) || new Set(input.facilityIds).size !== input.facilityIds.length ||
      input.facilityIds.some((id) => !access.facilityIds.has(id)) ||
      !Number.isFinite(Date.parse(input.expiresAt)) || Date.parse(input.expiresAt) <= Date.parse(now) ||
      Date.parse(input.expiresAt) > Date.parse(now) + 14 * 24 * 60 * 60 * 1000) {
    throw new InvitationError("INPUT_INVALID");
  }
  const token = randomBytes(32).toString("base64url");
  const invitation: OrganizationInvitation = {
    invitationId: input.invitationId, tenantId: access.tenantId, normalizedEmail,
    roleIds: [...input.roleIds], facilityIds: [...input.facilityIds],
    tokenDigest: digestInvitationToken(token), expiresAt: input.expiresAt,
    status: "PENDING", invitedBy: access.principal.issuer + "|" + access.principal.subject,
  };
  await repository.createInvitation(invitation);
  return { invitation, token };
}

export async function acceptOrganizationInvitation(
  input: { tenantId: string; token: string; acceptedAt: string },
  principal: VerifiedIdentity & { email: string; emailVerified: boolean },
  repository: InvitationRepository,
): Promise<OrganizationMembership> {
  if (!principal.emailVerified || !principal.email?.trim()) throw new InvitationError("VERIFIED_EMAIL_REQUIRED");
  if (!input.token || input.token.length > 256 || !Number.isFinite(Date.parse(input.acceptedAt))) throw new InvitationError("INPUT_INVALID");
  const result = await repository.consumeInvitation({
    tenantId: input.tenantId, tokenDigest: digestInvitationToken(input.token),
    normalizedEmail: principal.email.trim().toLowerCase(), acceptedAt: input.acceptedAt,
  });
  if (result.status !== "ACCEPTED") throw new InvitationError(result.status);
  if (result.membership.issuer !== principal.issuer || result.membership.subject !== principal.subject ||
      result.membership.tenantId !== input.tenantId || result.membership.status !== "ACTIVE") {
    throw new InvitationError("MEMBERSHIP_SCOPE_MISMATCH");
  }
  return result.membership;
}
