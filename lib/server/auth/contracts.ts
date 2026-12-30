/**
 * A VerifiedIdentity may only be constructed by a server-side adapter after
 * cryptographic identity-token/session validation. Never accept it from a
 * request body, query string, browser storage or an unsigned cookie.
 */
export interface VerifiedIdentity {
  issuer: string;
  subject: string;
  displayName: string;
  authenticatedAt: string;
  expiresAt: string;
  assuranceLevel?: string;
  email?: string;
  emailVerified?: boolean;
  mfaAuthenticatedAt?: string;
  mfaMethod?: "TOTP" | "WEBAUTHN" | "PASSKEY";
}

export type ClinicalCapability =
  | "clinical:medication-review:read"
  | "clinical:medication-review:write";
export type MembershipStatus = "ACTIVE" | "SUSPENDED" | "REVOKED";
export interface TenantMembership {
  membershipId: string;
  issuer: string;
  subject: string;
  tenantId: string;
  status: MembershipStatus;
  role: string;
  displayName: string;
  capabilities: ClinicalCapability[];
}
export interface TenantMembershipRepository {
  findMembership(input: { issuer: string; subject: string; requestedTenantId: string }): Promise<TenantMembership | null>;
}
export interface TenantAccessContext {
  readonly principal: VerifiedIdentity;
  readonly membership: TenantMembership;
  readonly tenantId: string;
  readonly actorId: string;
  readonly displayName: string;
  readonly role: string;
  readonly capabilities: ReadonlySet<ClinicalCapability>;
}
export type TenantAccessResult =
  | { ok: true; context: TenantAccessContext }
  | { ok: false; reason: "TENANT_REQUIRED" | "MEMBERSHIP_NOT_FOUND" | "MEMBERSHIP_INACTIVE" | "MEMBERSHIP_SCOPE_MISMATCH" | "IDENTITY_INVALID" };
export type CapabilityResult = { ok: true; context: TenantAccessContext } | { ok: false; reason: "CAPABILITY_DENIED" };
