import { createHash } from "node:crypto";
import * as oidc from "openid-client";
import type { VerifiedIdentity } from "./contracts";
import type {
  OidcAuthorizationTransaction,
  OidcAuthorizationTransactionStore,
  OidcAuthenticationAdapter,
  OidcClientConfiguration,
} from "./oidc-contracts";
import type { OidcRuntimeConfiguration } from "./oidc-runtime-config";

type DiscoveredClient = Awaited<ReturnType<typeof oidc.discovery>>;
const discoveredClients = new Map<string, Promise<DiscoveredClient>>();
const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const canonicalTime = (value: string) => new Date(Date.parse(value)).toISOString();

function clientCacheKey(config: OidcRuntimeConfiguration): string {
  return sha256([config.issuerUrl, config.clientId, config.clientAuthentication, config.clientSecret ?? ""].join("\0"));
}
async function getDiscoveredClient(config: OidcRuntimeConfiguration): Promise<DiscoveredClient> {
  const key = clientCacheKey(config);
  const cached = discoveredClients.get(key);
  if (cached) return cached;
  const pending = (async () => {
    const metadata = config.clientSecret ? { client_secret: config.clientSecret } : undefined;
    let auth: oidc.ClientAuth;
    if (config.clientAuthentication === "client_secret_basic") {
      if (!config.clientSecret) throw new Error("OIDC_CLIENT_SECRET_REQUIRED");
      auth = oidc.ClientSecretBasic(config.clientSecret);
    } else if (config.clientAuthentication === "client_secret_post") {
      if (!config.clientSecret) throw new Error("OIDC_CLIENT_SECRET_REQUIRED");
      auth = oidc.ClientSecretPost(config.clientSecret);
    } else {
      auth = oidc.None();
    }
    const client = await oidc.discovery(new URL(config.issuerUrl), config.clientId, metadata, auth);
    if (client.serverMetadata().issuer !== config.issuerUrl) throw new Error("OIDC_ISSUER_MISMATCH");
    return client;
  })();
  discoveredClients.set(key, pending);
  try { return await pending; }
  catch (error) { discoveredClients.delete(key); throw error; }
}

/** Reject disallowed JOSE algorithms before asking the OIDC library to verify the signed token. */
export function validateIdTokenSigningAlgorithm(token: string, allowlist: readonly string[]): string {
  const segments = token.split(".");
  if (segments.length !== 3 || !segments[0]) throw new Error("OIDC_ID_TOKEN_MALFORMED");
  let header: unknown;
  try { header = JSON.parse(Buffer.from(segments[0], "base64url").toString("utf8")); }
  catch { throw new Error("OIDC_ID_TOKEN_HEADER_INVALID"); }
  if (!header || typeof header !== "object" || Array.isArray(header)) throw new Error("OIDC_ID_TOKEN_HEADER_INVALID");
  const algorithm = (header as { alg?: unknown }).alg;
  if (typeof algorithm !== "string" || algorithm === "none" || !allowlist.includes(algorithm)) {
    throw new Error("OIDC_ID_TOKEN_ALGORITHM_NOT_ALLOWED");
  }
  return algorithm;
}

/**
 * Only call after openid-client has successfully validated the ID-token signature,
 * issuer, audience, expiry, nonce, state, PKCE and max_age checks.
 */
export function mapVerifiedOidcClaims(
  claims: Record<string, unknown>,
  configuration: OidcRuntimeConfiguration,
  now: string,
): VerifiedIdentity {
  const audience = typeof claims.aud === "string"
    ? [claims.aud]
    : Array.isArray(claims.aud) ? claims.aud.filter((v): v is string => typeof v === "string") : [];
  if (claims.iss !== configuration.issuerUrl || !audience.includes(configuration.clientId) ||
      (typeof claims.azp === "string" && claims.azp !== configuration.clientId) ||
      (audience.length > 1 && claims.azp !== configuration.clientId) ||
      typeof claims.sub !== "string" || !claims.sub.trim() || claims.sub.length > 512) {
    throw new Error("OIDC_IDENTITY_CLAIMS_INVALID");
  }
  const issuedAt = typeof claims.iat === "number" ? claims.iat : NaN;
  const expiresAt = typeof claims.exp === "number" ? claims.exp : NaN;
  const authTime = typeof claims.auth_time === "number" ? claims.auth_time : NaN;
  const nowMs = Date.parse(now);
  if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) || !Number.isFinite(authTime) ||
      expiresAt * 1000 <= nowMs || issuedAt * 1000 > nowMs + 60000 ||
      authTime * 1000 > nowMs + 60000 ||
      nowMs - authTime * 1000 > configuration.maxAuthenticationAgeSeconds * 1000 + 60000) {
    throw new Error("OIDC_AUTHENTICATION_TIME_INVALID");
  }
  const expIso = new Date(expiresAt * 1000).toISOString();
  const authIso = new Date(authTime * 1000).toISOString();
  const email = typeof claims.email === "string" && claims.email.length <= 254
    ? claims.email.trim().toLowerCase() : undefined;
  const emailVerified = typeof claims.email_verified === "boolean" ? claims.email_verified : false;
  const displayClaim = typeof claims.name === "string" ? claims.name.trim() : "";
  const subject = claims.sub;
  const displayName = (displayClaim || email || subject).slice(0, 160);
  if (!displayName) throw new Error("OIDC_DISPLAY_NAME_REQUIRED");

  const amr = Array.isArray(claims.amr) ? claims.amr.filter((v): v is string => typeof v === "string") : [];
  const acceptedAmr = amr.find((value) => configuration.acceptedMfaAmrValues.includes(value));
  const mfaMethod = acceptedAmr === "otp" || acceptedAmr === "totp"
    ? "TOTP"
    : acceptedAmr === "hwk" || acceptedAmr === "fido" || acceptedAmr === "webauthn"
      ? "WEBAUTHN"
      : acceptedAmr === "passkey" ? "PASSKEY" : undefined;
  const acr = typeof claims.acr === "string" ? claims.acr : undefined;

  return {
    issuer: configuration.issuerUrl,
    subject,
    displayName,
    authenticatedAt: authIso,
    expiresAt: expIso,
    ...(acr ? { assuranceLevel: acr } : {}),
    ...(email ? { email } : {}),
    emailVerified,
    ...(mfaMethod ? { mfaAuthenticatedAt: authIso, mfaMethod } : {}),
  };
}

/** Server-only Authorization Code + PKCE implementation using openid-client v6. */
export class OpenIdClientAuthenticationAdapter implements OidcAuthenticationAdapter {
  constructor(private readonly runtime: OidcRuntimeConfiguration) {}

  async createAuthorizationUrl(input: {
    configuration: OidcClientConfiguration;
    transactions: OidcAuthorizationTransactionStore;
    now: string;
  }): Promise<string> {
    if (input.configuration.issuerUrl !== this.runtime.issuerUrl ||
        input.configuration.clientId !== this.runtime.clientId ||
        input.configuration.redirectUri !== this.runtime.redirectUri) throw new Error("OIDC_CONFIGURATION_MISMATCH");
    const client = await getDiscoveredClient(this.runtime);
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const verifier = oidc.randomPKCECodeVerifier();
    const challenge = await oidc.calculatePKCECodeChallenge(verifier);
    const createdAt = canonicalTime(input.now);
    const transaction: OidcAuthorizationTransaction = {
      stateDigest: sha256(state),
      nonceDigest: sha256(nonce),
      nonce,
      pkceVerifier: verifier,
      redirectUri: this.runtime.redirectUri,
      createdAt,
      expiresAt: new Date(Date.parse(createdAt) + this.runtime.transactionTtlSeconds * 1000).toISOString(),
    };
    await input.transactions.save(transaction);
    return oidc.buildAuthorizationUrl(client, {
      response_type: "code",
      redirect_uri: this.runtime.redirectUri,
      scope: this.runtime.scopes.join(" "),
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: "S256",
      max_age: String(this.runtime.maxAuthenticationAgeSeconds),
    }).href;
  }

  async completeAuthorizationCallback(input: {
    configuration: OidcClientConfiguration;
    transactions: OidcAuthorizationTransactionStore;
    authorizationCode: string;
    state: string;
    authorizationResponseIssuer?: string;
    now: string;
  }): Promise<VerifiedIdentity> {
    if (input.configuration.issuerUrl !== this.runtime.issuerUrl ||
        input.configuration.clientId !== this.runtime.clientId ||
        input.configuration.redirectUri !== this.runtime.redirectUri) throw new Error("OIDC_CONFIGURATION_MISMATCH");
    if (!input.authorizationCode || input.authorizationCode.length > 4096 ||
        !input.state || input.state.length > 512) throw new Error("OIDC_CALLBACK_INVALID");
    if (input.authorizationResponseIssuer && input.authorizationResponseIssuer !== this.runtime.issuerUrl) {
      throw new Error("OIDC_AUTHORIZATION_RESPONSE_ISSUER_MISMATCH");
    }
    const transaction = await input.transactions.consume(sha256(input.state), input.now);
    if (!transaction) throw new Error("OIDC_TRANSACTION_INVALID_OR_REPLAYED");
    if (transaction.redirectUri !== this.runtime.redirectUri ||
        sha256(transaction.nonce) !== transaction.nonceDigest ||
        !transaction.pkceVerifier || !transaction.nonce) throw new Error("OIDC_TRANSACTION_CORRUPT");

    const client = await getDiscoveredClient(this.runtime);
    const callbackUrl = new URL(this.runtime.redirectUri);
    callbackUrl.searchParams.set("code", input.authorizationCode);
    callbackUrl.searchParams.set("state", input.state);
    if (input.authorizationResponseIssuer) callbackUrl.searchParams.set("iss", input.authorizationResponseIssuer);

    const tokens = await oidc.authorizationCodeGrant(client, callbackUrl, {
      pkceCodeVerifier: transaction.pkceVerifier,
      expectedState: input.state,
      expectedNonce: transaction.nonce,
      maxAge: this.runtime.maxAuthenticationAgeSeconds,
    });
    if (!tokens.id_token) throw new Error("OIDC_ID_TOKEN_REQUIRED");
    validateIdTokenSigningAlgorithm(tokens.id_token, this.runtime.allowedSigningAlgorithms);
    const verifiedClaims = tokens.claims() as Record<string, unknown>;
    return mapVerifiedOidcClaims(verifiedClaims, this.runtime, canonicalTime(input.now));
  }
}
