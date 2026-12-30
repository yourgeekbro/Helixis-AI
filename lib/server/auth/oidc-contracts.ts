import type { VerifiedIdentity } from "./contracts";

/**
 * Runtime configuration for an institutional OIDC relying party.
 * Values must come from deployment configuration/secret management, never
 * from a browser request or committed environment-specific credentials.
 */
export interface OidcClientConfiguration {
  issuerUrl: string;
  clientId: string;
  redirectUri: string;
  scopes: readonly string[];
  allowedSigningAlgorithms: readonly ("RS256" | "PS256" | "ES256" | "EdDSA")[];
  maxAuthenticationAgeSeconds: number;
}

/**
 * State stored server-side for one authorization attempt. Store only a
 * cryptographic digest of state/nonce as lookup/comparison values; the PKCE
 * verifier is secret material and must be encrypted or otherwise protected.
 */
export interface OidcAuthorizationTransaction {
  stateDigest: string;
  nonceDigest: string;
  pkceVerifier: string;
  redirectUri: string;
  createdAt: string;
  expiresAt: string;
}

/**
 * consume must be atomic and one-time: concurrent/replayed callbacks may
 * produce at most one successful consumption. Implementations must expire
 * abandoned transactions and must not log state, nonce, or PKCE values.
 */
export interface OidcAuthorizationTransactionStore {
  save(transaction: OidcAuthorizationTransaction): Promise<void>;
  consume(stateDigest: string, now: string): Promise<OidcAuthorizationTransaction | null>;
}

/**
 * Provider adapter boundary. Implementations must perform OIDC discovery and
 * cryptographic ID-token validation server-side, including issuer, audience,
 * signature/algorithm, exp/iat/nbf, nonce, and authentication assurance checks.
 * A VerifiedIdentity may be returned only after every configured check passes.
 */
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
    now: string;
  }): Promise<VerifiedIdentity>;
}

export type OidcConfigurationIssue =
  | "ISSUER_URL_INVALID"
  | "ISSUER_URL_MUST_USE_HTTPS"
  | "CLIENT_ID_REQUIRED"
  | "REDIRECT_URI_INVALID"
  | "REDIRECT_URI_MUST_USE_HTTPS"
  | "SCOPE_INVALID"
  | "OPENID_SCOPE_REQUIRED"
  | "SIGNING_ALGORITHM_REQUIRED"
  | "SIGNING_ALGORITHM_UNSUPPORTED"
  | "AUTHENTICATION_AGE_INVALID";

/**
 * Validates deployment configuration shape only. This does not discover an
 * issuer, validate metadata/JWKS, verify tokens, or establish authentication.
 */
export function validateOidcClientConfiguration(
  configuration: OidcClientConfiguration,
): OidcConfigurationIssue[] {
  const issues: OidcConfigurationIssue[] = [];

  let issuer: URL | null = null;
  try {
    issuer = new URL(configuration.issuerUrl);
  } catch {
    issues.push("ISSUER_URL_INVALID");
  }
  if (issuer && (issuer.protocol !== "https:" || issuer.username || issuer.password || issuer.search || issuer.hash)) {
    issues.push("ISSUER_URL_MUST_USE_HTTPS");
  }

  if (!configuration.clientId.trim()) {
    issues.push("CLIENT_ID_REQUIRED");
  }

  let redirect: URL | null = null;
  try {
    redirect = new URL(configuration.redirectUri);
  } catch {
    issues.push("REDIRECT_URI_INVALID");
  }
  if (redirect && (redirect.protocol !== "https:" || redirect.username || redirect.password || redirect.hash)) {
    issues.push("REDIRECT_URI_MUST_USE_HTTPS");
  }

  if (
    configuration.scopes.length === 0 ||
    configuration.scopes.some((scope) => !scope.trim() || /\s/.test(scope))
  ) {
    issues.push("SCOPE_INVALID");
  }
  if (!configuration.scopes.includes("openid")) {
    issues.push("OPENID_SCOPE_REQUIRED");
  }

  if (configuration.allowedSigningAlgorithms.length === 0) {
    issues.push("SIGNING_ALGORITHM_REQUIRED");
  }
  if (
    configuration.allowedSigningAlgorithms.some(
      (algorithm) => !["RS256", "PS256", "ES256", "EdDSA"].includes(algorithm),
    )
  ) {
    issues.push("SIGNING_ALGORITHM_UNSUPPORTED");
  }

  if (
    !Number.isFinite(configuration.maxAuthenticationAgeSeconds) ||
    configuration.maxAuthenticationAgeSeconds <= 0
  ) {
    issues.push("AUTHENTICATION_AGE_INVALID");
  }

  return [...new Set(issues)];
}
