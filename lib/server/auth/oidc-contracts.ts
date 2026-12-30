import type { VerifiedIdentity } from "./contracts";

/** Runtime configuration for an institutional OIDC relying party. */
export interface OidcClientConfiguration {
  issuerUrl: string;
  clientId: string;
  redirectUri: string;
  scopes: readonly string[];
  allowedSigningAlgorithms: readonly ("RS256" | "PS256" | "ES256" | "EdDSA")[];
  maxAuthenticationAgeSeconds: number;
}

/**
 * The raw nonce and PKCE verifier are encrypted by the transaction store.
 * Only stateDigest is used as a lookup key; nonceDigest detects ciphertext
 * corruption and the raw nonce is supplied to the OIDC library for validation.
 */
export interface OidcAuthorizationTransaction {
  stateDigest: string;
  nonceDigest: string;
  nonce: string;
  pkceVerifier: string;
  redirectUri: string;
  createdAt: string;
  expiresAt: string;
}

export interface OidcAuthorizationTransactionStore {
  save(transaction: OidcAuthorizationTransaction): Promise<void>;
  consume(stateDigest: string, now: string): Promise<OidcAuthorizationTransaction | null>;
}

export interface OidcAuthenticationAdapter {
  createAuthorizationUrl(input: {
    configuration: OidcClientConfiguration;
    transactions: OidcAuthorizationTransactionStore;
    now: string;
  }): Promise<string>;

  completeAuthorizationCallback(input: {
    configuration: OidcClientConfiguration;
    transactions: OidcAuthorizationTransactionStore;
    authorizationCode: string;
    state: string;
    authorizationResponseIssuer?: string;
    now: string;
  }): Promise<VerifiedIdentity>;
}

export type OidcConfigurationIssue =
  | "ISSUER_URL_INVALID" | "ISSUER_URL_MUST_USE_HTTPS" | "CLIENT_ID_REQUIRED"
  | "REDIRECT_URI_INVALID" | "REDIRECT_URI_MUST_USE_HTTPS" | "SCOPE_INVALID"
  | "OPENID_SCOPE_REQUIRED" | "SIGNING_ALGORITHM_REQUIRED"
  | "SIGNING_ALGORITHM_UNSUPPORTED" | "AUTHENTICATION_AGE_INVALID";

export function validateOidcClientConfiguration(
  configuration: OidcClientConfiguration,
): OidcConfigurationIssue[] {
  const issues: OidcConfigurationIssue[] = [];
  let issuer: URL | null = null;
  try { issuer = new URL(configuration.issuerUrl); }
  catch { issues.push("ISSUER_URL_INVALID"); }
  if (issuer && (issuer.protocol !== "https:" || issuer.username || issuer.password || issuer.search || issuer.hash)) {
    issues.push("ISSUER_URL_MUST_USE_HTTPS");
  }
  if (typeof configuration.clientId !== "string" || !configuration.clientId.trim()) issues.push("CLIENT_ID_REQUIRED");
  let redirect: URL | null = null;
  try { redirect = new URL(configuration.redirectUri); }
  catch { issues.push("REDIRECT_URI_INVALID"); }
  if (redirect && (redirect.protocol !== "https:" || redirect.username || redirect.password || redirect.hash)) {
    issues.push("REDIRECT_URI_MUST_USE_HTTPS");
  }
  if (!Array.isArray(configuration.scopes) || configuration.scopes.length === 0 ||
      configuration.scopes.some((scope) => typeof scope !== "string" || !scope.trim() || /\s/.test(scope))) {
    issues.push("SCOPE_INVALID");
  }
  if (!Array.isArray(configuration.scopes) || !configuration.scopes.includes("openid")) issues.push("OPENID_SCOPE_REQUIRED");
  if (!Array.isArray(configuration.allowedSigningAlgorithms) || configuration.allowedSigningAlgorithms.length === 0) {
    issues.push("SIGNING_ALGORITHM_REQUIRED");
  }
  if (Array.isArray(configuration.allowedSigningAlgorithms) &&
      configuration.allowedSigningAlgorithms.some((algorithm) => !["RS256", "PS256", "ES256", "EdDSA"].includes(algorithm))) {
    issues.push("SIGNING_ALGORITHM_UNSUPPORTED");
  }
  if (!Number.isFinite(configuration.maxAuthenticationAgeSeconds) || configuration.maxAuthenticationAgeSeconds <= 0) {
    issues.push("AUTHENTICATION_AGE_INVALID");
  }
  return [...new Set(issues)];
}
