import type { IdentityKey } from "../../domain/identity/identity-model";
import type { VerifiedIdentity } from "./contracts";
import { normalizeEmail } from "../../domain/identity/identity-model";

export interface AccountProviderRegistration {
  status: "VERIFICATION_REQUIRED";
  identity: IdentityKey;
}
export type AccountProviderSignIn =
  | { status: "AUTHENTICATED"; identity: VerifiedIdentity }
  | { status: "MFA_REQUIRED"; challengeRef: string };

export interface AccountAuthenticationProvider {
  /** Provider handles password hashing, credential policy and account uniqueness. */
  register(input: { email: string; displayName: string; password: string }): Promise<AccountProviderRegistration>;
  /** Returned identity must have been cryptographically verified by the provider adapter. */
  signIn(input: { email: string; password: string }): Promise<AccountProviderSignIn>;\n  completeMfaChallenge(input: { challengeRef: string; verificationCode: string }): Promise<{ status: "AUTHENTICATED"; identity: VerifiedIdentity }>;
  verifyEmail(input: { token: string }): Promise<IdentityKey>;
  requestPasswordRecovery(input: { email: string }): Promise<void>;
  completePasswordRecovery(input: { token: string; newPassword: string }): Promise<void>;
  signOut(input: { sessionRef: string }): Promise<void>;
}

export type AccountLifecycleErrorCode =
  | "INPUT_INVALID"
  | "PASSWORD_POLICY_FAILED"
  | "VERIFICATION_TOKEN_INVALID"
  | "RECOVERY_TOKEN_INVALID"
  | "AUTHENTICATION_FAILED";

export class AccountLifecycleError extends Error {
  constructor(public readonly code: AccountLifecycleErrorCode) {
    super("ACCOUNT_LIFECYCLE_DENIED:" + code);
    this.name = "AccountLifecycleError";
  }
}

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function validateEmail(email: string): string {
  const normalized = normalizeEmail(email);
  if (normalized.length > 254 || !emailPattern.test(normalized)) {
    throw new AccountLifecycleError("INPUT_INVALID");
  }
  return normalized;
}
function validatePassword(password: string): void {
  if (typeof password !== "string" || password.length < 12 || password.length > 1024) {
    throw new AccountLifecycleError("PASSWORD_POLICY_FAILED");
  }
}

export class AccountLifecycleService {
  constructor(private readonly provider: AccountAuthenticationProvider) {}

  async register(input: { email: string; displayName: string; password: string }): Promise<AccountProviderRegistration> {
    const email = validateEmail(input.email);
    if (typeof input.displayName !== "string" || !input.displayName.trim() || input.displayName.trim().length > 120) {
      throw new AccountLifecycleError("INPUT_INVALID");
    }
    validatePassword(input.password);
    return this.provider.register({ email, displayName: input.displayName.trim(), password: input.password });
  }

  async signIn(input: { email: string; password: string }): Promise<AccountProviderSignIn> {
    let email: string;
    try { email = validateEmail(input.email); validatePassword(input.password); }
    catch { throw new AccountLifecycleError("AUTHENTICATION_FAILED"); }
    return this.provider.signIn({ email, password: input.password });
  }

  async completeMfaChallenge(input: { challengeRef: string; verificationCode: string }): Promise<{ status: "AUTHENTICATED"; identity: VerifiedIdentity }> {\n    if (!input.challengeRef || input.challengeRef.length > 512 || !input.verificationCode || input.verificationCode.length > 256) {\n      throw new AccountLifecycleError("AUTHENTICATION_FAILED");\n    }\n    return this.provider.completeMfaChallenge(input);\n  }\n\n  async verifyEmail(token: string): Promise<IdentityKey> {
    if (typeof token !== "string" || token.length < 20 || token.length > 4096) {
      throw new AccountLifecycleError("VERIFICATION_TOKEN_INVALID");
    }
    return this.provider.verifyEmail({ token });
  }

  /** Always returns accepted to avoid disclosing whether an email has an account. */
  async requestPasswordRecovery(emailInput: string): Promise<{ accepted: true }> {
    try { await this.provider.requestPasswordRecovery({ email: validateEmail(emailInput) }); }
    catch { /* keep the external response indistinguishable */ }
    return { accepted: true };
  }

  async completePasswordRecovery(input: { token: string; newPassword: string }): Promise<{ completed: true }> {
    if (typeof input.token !== "string" || input.token.length < 20 || input.token.length > 4096) {
      throw new AccountLifecycleError("RECOVERY_TOKEN_INVALID");
    }
    validatePassword(input.newPassword);
    await this.provider.completePasswordRecovery(input);
    return { completed: true };
  }

  async signOut(sessionRef: string): Promise<void> {
    if (!sessionRef || sessionRef.length > 512) throw new AccountLifecycleError("INPUT_INVALID");
    await this.provider.signOut({ sessionRef });
  }
}
