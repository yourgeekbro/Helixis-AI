/**
 * Provider-neutral contracts for a future server authentication adapter.
 *
 * Only an adapter that has validated the token/session cryptographically may
 * construct VerifiedIdentity. Never deserialize this shape directly from a
 * request body, query string, or unsigned cookie.
 */
export interface VerifiedIdentity {
  issuer: string;
  subject: string;
  displayName: string;
  authenticatedAt: string;
  expiresAt: string;
  assuranceLevel?: string;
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

/**
 * Implementations must query an authoritative server-side membership store.
 * requestedTenantId is only an untrusted tenant selector; it is not proof of
 * membership and must be checked against the verified issuer + subject.
 */
export interface TenantMembershipRepository {
  findMembership(input: {
    issuer: string;
    subject: string;
    requestedTenantId: string;
  }): Promise<TenantMembership | null>;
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
  | {
      ok: false;
      reason:
        | "TENANT_REQUIRED"
        | "MEMBERSHIP_NOT_FOUND"
        | "MEMBERSHIP_INACTIVE"
        | "MEMBERSHIP_SCOPE_MISMATCH"
        | "IDENTITY_INVALID";
    };

export type CapabilityResult =
  | { ok: true; context: TenantAccessContext }
  | { ok: false; reason: "CAPABILITY_DENIED" };
