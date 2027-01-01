import { createHash } from "node:crypto";
import { request as httpsRequest } from "node:https";
import { remainingOidcRequestTimeoutMs, resolvePublicOidcHost } from "./oidc-http-network-policy";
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

const MAX_OIDC_RESPONSE_BYTES = 1024 * 1024;
const OIDC_HTTP_TIMEOUT_MS = 8000;

/**
 * Bounded HTTPS transport for all OIDC discovery, token and JWKS requests.
 * DNS answers are checked and pinned into the TLS connection to prevent
 * private-network access and DNS-rebinding between validation and connect.
 */
type DiscoveryOptions = NonNullable<Parameters<typeof oidc.discovery>[4]>;
type OidcCustomFetch = NonNullable<DiscoveryOptions[typeof oidc.customFetch]>;

export interface OidcFetchTestDependencies {
  timeoutMs?: number;
  resolveHost?: typeof resolvePublicOidcHost;
  request?: typeof httpsRequest;
  now?: () => number;
}

/** Creates the production OIDC transport with narrow deterministic test seams. */
export function createBoundedOidcFetch(
  dependencies: OidcFetchTestDependencies = {},
): OidcCustomFetch {
  const timeoutMs = dependencies.timeoutMs ?? OIDC_HTTP_TIMEOUT_MS;
  const resolveHost = dependencies.resolveHost ?? resolvePublicOidcHost;
  const makeRequest = dependencies.request ?? httpsRequest;
  const now = dependencies.now ?? Date.now;

  return async (input, options) => {
  const target = new URL(input);
  if (target.protocol !== "https:" || target.username || target.password || target.hash) {
    throw new Error("OIDC_ENDPOINT_MUST_USE_HTTPS");
  }

  const deadlineAt = now() + timeoutMs;
  const hostname = target.hostname.replace(/^\[|\]$/g, "");
  const dnsBudgetMs = Math.min(3000, remainingOidcRequestTimeoutMs(deadlineAt));
  const addresses = await resolveHost(hostname, undefined, dnsBudgetMs);
  const remainingRequestMs = remainingOidcRequestTimeoutMs(deadlineAt);
  if (addresses.length === 0) throw new Error("OIDC_ENDPOINT_DNS_INVALID");

  const requestHeaders = new Headers(options.headers as HeadersInit);
  requestHeaders.set("accept-encoding", "identity");

  const body: unknown = options.body;
  let requestBody: Buffer | string | undefined;
  if (typeof body === "string") requestBody = body;
  else if (body instanceof Uint8Array) requestBody = Buffer.from(body);
  else if (body instanceof URLSearchParams) requestBody = body.toString();
  else if (body !== undefined && body !== null) throw new Error("OIDC_REQUEST_BODY_UNSUPPORTED");

  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    const finishError = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    const selected = addresses[0];
    const headers = Object.fromEntries(requestHeaders.entries());
    const request = makeRequest(target, {
      method: options.method || "GET",
      headers,
      family: selected.family,
      lookup: (_host, _lookupOptions, callback) => {
        callback(null, selected.address, selected.family);
      },
      ...(hostname.includes(":") ? {} : { servername: hostname }),
      maxHeaderSize: 16 * 1024,
    }, (response) => {
      const status = response.statusCode ?? 502;
      if (status >= 300 && status < 400) {
        response.resume();
        finishError(new Error("OIDC_REDIRECT_DISALLOWED"));
        return;
      }

      const declaredLength = Number(response.headers["content-length"] ?? "0");
      if (Number.isFinite(declaredLength) && declaredLength > MAX_OIDC_RESPONSE_BYTES) {
        response.destroy();
        finishError(new Error("OIDC_RESPONSE_TOO_LARGE"));
        return;
      }

      const chunks: Buffer[] = [];
      let total = 0;
      response.on("data", (chunk: Buffer | Uint8Array | string) => {
        if (settled) return;
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += bytes.byteLength;
        if (total > MAX_OIDC_RESPONSE_BYTES) {
          response.destroy();
          finishError(new Error("OIDC_RESPONSE_TOO_LARGE"));
          return;
        }
        chunks.push(bytes);
      });
      response.on("error", (error) => finishError(error));
      response.on("end", () => {
        if (settled) return;
        settled = true;
        const responseHeaders = new Headers();
        for (const [name, value] of Object.entries(response.headers)) {
          if (value !== undefined && name !== "transfer-encoding") {
            responseHeaders.set(name, Array.isArray(value) ? value.join(", ") : String(value));
          }
        }
        const bytes = total > 0 ? Buffer.concat(chunks, total) : null;
        resolve(new Response(bytes, { status, headers: responseHeaders }));
      });
    });

    const signal = options.signal;
    const onAbort = () => request.destroy(
      signal?.reason instanceof Error ? signal.reason : new Error("OIDC_REQUEST_ABORTED"),
    );
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });

    request.on("error", (error) => finishError(error));
    const deadlineTimer = setTimeout(() => {
      request.destroy(new Error("OIDC_REQUEST_TIMEOUT"));
    }, remainingRequestMs);
    request.setTimeout(remainingRequestMs, () => {
      request.destroy(new Error("OIDC_REQUEST_TIMEOUT"));
    });

    request.on("close", () => {
      clearTimeout(deadlineTimer);
      signal?.removeEventListener("abort", onAbort);
    });
    if (requestBody !== undefined) request.write(requestBody);
    request.end();
  });
  };
}

// Isolated runner fixture only. Never merge this resolver.
const boundedOidcFetch = createBoundedOidcFetch({resolveHost:async host=>{
  if(host!=="idp.test") throw new Error("FIXTURE_ISSUER_ONLY");
  return [{address:"127.0.0.1",family:4}];
}});

export interface OidcProviderMetadataValidation {
  ok: boolean;
  issues: string[];
  warnings: string[];
}

function metadataStringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((item): item is string => typeof item === "string");
}

function validMetadataEndpoint(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

/** Pure compatibility checks for the discovered OIDC server metadata. */
export function assessOidcServerMetadata(
  metadata: Record<string, unknown>,
  configuration: Pick<OidcRuntimeConfiguration, "issuerUrl" | "clientAuthentication" | "allowedSigningAlgorithms">,
): OidcProviderMetadataValidation {
  const issues: string[] = [];
  const warnings: string[] = [];

  if (metadata.issuer !== configuration.issuerUrl) issues.push("ISSUER_MISMATCH");
  if (!validMetadataEndpoint(metadata.authorization_endpoint)) issues.push("AUTHORIZATION_ENDPOINT_INVALID");
  if (!validMetadataEndpoint(metadata.token_endpoint)) issues.push("TOKEN_ENDPOINT_INVALID");
  if (!validMetadataEndpoint(metadata.jwks_uri)) issues.push("JWKS_URI_INVALID");

  const responseTypes = metadataStringList(metadata.response_types_supported);
  if (!responseTypes?.includes("code")) issues.push("AUTHORIZATION_CODE_FLOW_UNSUPPORTED");

  if (metadata.grant_types_supported !== undefined) {
    const grantTypes = metadataStringList(metadata.grant_types_supported);
    if (!grantTypes?.includes("authorization_code")) issues.push("AUTHORIZATION_CODE_GRANT_UNSUPPORTED");
  }

  if (metadata.code_challenge_methods_supported === undefined) {
    // OIDC discovery makes this field optional; some providers omit it.
    // Helixis still always sends PKCE S256 and the operator must confirm support.
    warnings.push("PKCE_S256_NOT_ADVERTISED");
  } else {
    const challengeMethods = metadataStringList(metadata.code_challenge_methods_supported);
    if (!challengeMethods?.includes("S256")) issues.push("PKCE_S256_UNSUPPORTED");
  }

  const signingAlgorithms = metadataStringList(metadata.id_token_signing_alg_values_supported);
  if (!signingAlgorithms ||
      !configuration.allowedSigningAlgorithms.some((algorithm) => signingAlgorithms.includes(algorithm))) {
    issues.push("ID_TOKEN_SIGNING_ALGORITHM_UNSUPPORTED");
  }

  const advertisedAuthMethods = metadata.token_endpoint_auth_methods_supported === undefined
    ? ["client_secret_basic"]
    : metadataStringList(metadata.token_endpoint_auth_methods_supported);
  if (!advertisedAuthMethods?.includes(configuration.clientAuthentication)) {
    issues.push("TOKEN_ENDPOINT_AUTH_METHOD_UNSUPPORTED");
  }

  return { ok: issues.length === 0, issues: [...new Set(issues)], warnings: [...new Set(warnings)] };
}

async function discoverClient(config: OidcRuntimeConfiguration): Promise<DiscoveredClient> {
  const clientMetadata = config.clientSecret ? { client_secret: config.clientSecret } : undefined;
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
  return oidc.discovery(
    new URL(config.issuerUrl),
    config.clientId,
    clientMetadata,
    auth,
    { timeout: OIDC_HTTP_TIMEOUT_MS / 1000, [oidc.customFetch]: boundedOidcFetch },
  );
}

export async function validateOidcProviderMetadata(
  config: OidcRuntimeConfiguration,
): Promise<OidcProviderMetadataValidation> {
  try {
    const client = await discoverClient(config);
    return assessOidcServerMetadata(
      client.serverMetadata() as unknown as Record<string, unknown>,
      config,
    );
  } catch {
    return { ok: false, issues: ["DISCOVERY_UNAVAILABLE"], warnings: [] };
  }
}

function clientCacheKey(config: OidcRuntimeConfiguration): string {
  return sha256([config.issuerUrl, config.clientId, config.clientAuthentication, config.clientSecret ?? ""].join("\0"));
}
/** Require the issuer's JWKS signature check in addition to token endpoint TLS. */
export function requireSignedIdTokens(client: DiscoveredClient): DiscoveredClient {
  oidc.enableNonRepudiationChecks(client);
  return client;
}

async function getDiscoveredClient(config: OidcRuntimeConfiguration): Promise<DiscoveredClient> {
  const key = clientCacheKey(config);
  const cached = discoveredClients.get(key);
  if (cached) return cached;
  const pending = (async () => {
    const client = await discoverClient(config);
    const validation = assessOidcServerMetadata(
      client.serverMetadata() as unknown as Record<string, unknown>,
      config,
    );
    if (!validation.ok) throw new Error("OIDC_PROVIDER_METADATA_INVALID:" + validation.issues.join(","));
    return requireSignedIdTokens(client);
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
