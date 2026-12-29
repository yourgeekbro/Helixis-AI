import type { VerifiedIdentity } from "./contracts";
import type { Permission } from "../../domain/identity/identity-model";

export interface VerifiedWebSession {
  sessionRef: string;
  principal: VerifiedIdentity;
  issuedAt: string;
  expiresAt: string;
  lastAuthenticatedAt: string;
  mfaAuthenticatedAt?: string;
  mfaMethod?: "TOTP" | "WEBAUTHN" | "PASSKEY";
  revoked: boolean;
}
export interface WebSessionProvider {
  /** Must verify the opaque cookie/session with the configured identity provider. */
  resolveSession(opaqueCookie: string): Promise<VerifiedWebSession | null>;
  revokeSession(sessionRef: string): Promise<void>;
  revokeIdentitySessions(identity: { issuer: string; subject: string }): Promise<void>;
}
export type SessionResult =
  | { ok: true; session: VerifiedWebSession }
  | { ok: false; reason: "SESSION_REQUIRED" | "SESSION_INVALID" | "SESSION_EXPIRED" | "SESSION_REVOKED" };
export const WEB_SESSION_COOKIE_POLICY = {
  httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", domain: undefined,
};

export async function requireWebSession(
  opaqueCookie: string | undefined,
  provider: WebSessionProvider,
  now: () => number = Date.now,
): Promise<SessionResult> {
  if (!opaqueCookie) return { ok: false, reason: "SESSION_REQUIRED" };
  if (opaqueCookie.length > 8192) return { ok: false, reason: "SESSION_INVALID" };
  const session = await provider.resolveSession(opaqueCookie);
  if (!session || !session.sessionRef?.trim() || !session.principal?.issuer?.trim() || !session.principal?.subject?.trim() ||
      !Number.isFinite(Date.parse(session.issuedAt)) || !Number.isFinite(Date.parse(session.expiresAt)) ||
      !Number.isFinite(Date.parse(session.lastAuthenticatedAt)) ||\n      !session.principal?.issuer?.trim() || !session.principal?.subject?.trim() ||\n      !Number.isFinite(Date.parse(session.principal.authenticatedAt)) || Date.parse(session.principal.authenticatedAt) > now() ||\n      !Number.isFinite(Date.parse(session.principal.expiresAt)) || Date.parse(session.principal.expiresAt) <= now()) return { ok: false, reason: "SESSION_INVALID" };
  if (session.revoked) return { ok: false, reason: "SESSION_REVOKED" };
  if (Date.parse(session.expiresAt) <= now()) return { ok: false, reason: "SESSION_EXPIRED" };
  if (Date.parse(session.issuedAt) > now() || Date.parse(session.lastAuthenticatedAt) > now()) {
    return { ok: false, reason: "SESSION_INVALID" };
  }
  return { ok: true, session };
}

const STEP_UP_PERMISSIONS = new Set<Permission>([
  "organization.roles.manage", "integration.credentials.rotate",
  "integration.connection.authorize", "clinical.evidence.review",
  "platform.operations.manage",
]);
export function permissionRequiresStepUp(permission: Permission): boolean {
  return STEP_UP_PERMISSIONS.has(permission);
}
export function hasRecentMfa(session: VerifiedWebSession, nowMs: number, maxAgeMs = 10 * 60 * 1000): boolean {
  if (!session.mfaAuthenticatedAt || !session.mfaMethod) return false;
  const at = Date.parse(session.mfaAuthenticatedAt);
  return Number.isFinite(at) && at <= nowMs && nowMs - at <= maxAgeMs;
}
export function authorizeSessionPermission(
  session: VerifiedWebSession,
  permission: Permission,
  nowMs: number,
): { allowed: true } | { allowed: false; reason: "STEP_UP_REQUIRED" } {
  if (permissionRequiresStepUp(permission) && !hasRecentMfa(session, nowMs)) {
    return { allowed: false, reason: "STEP_UP_REQUIRED" };
  }
  return { allowed: true };
}


export interface MfaProviderAdapter {
  beginEnrollment(identity: { issuer: string; subject: string }): Promise<{ enrollmentRef: string; method: "TOTP" | "WEBAUTHN" | "PASSKEY" }>;
  completeEnrollment(input: { enrollmentRef: string; verificationResponse: string }): Promise<{ enabled: true; method: "TOTP" | "WEBAUTHN" | "PASSKEY" }>;
  beginChallenge(identity: { issuer: string; subject: string }): Promise<{ challengeRef: string }>;
  completeChallenge(input: { challengeRef: string; verificationResponse: string }): Promise<{ verified: true; authenticatedAt: string }>;
  disableFactor(input: { factorRef: string; recentMfaAuthenticatedAt: string }): Promise<void>;
}
