import {
  validateOidcClientConfiguration,
  type OidcClientConfiguration,
} from "./oidc-contracts";

export type OidcClientAuthentication = "client_secret_basic" | "client_secret_post" | "none";
export interface OidcInfrastructureConfiguration {
  appOrigin: string;
  databaseUrl: string;
  transactionEncryptionKey: string;
  transactionTtlSeconds: number;
  sessionTtlSeconds: number;
  acceptedMfaAmrValues: readonly string[];
}
export interface OidcRuntimeConfiguration extends OidcClientConfiguration, OidcInfrastructureConfiguration {
  clientAuthentication: OidcClientAuthentication;
  clientSecret?: string;
}
export interface InstitutionOidcRuntimeInput {
  tenantId: string;
  providerId: string;
  configuration: OidcClientConfiguration;
  clientAuthentication: OidcClientAuthentication;
  clientSecret?: string;
}
export class OidcRuntimeConfigurationError extends Error {
  constructor(public readonly code: string) {
    super("OIDC_RUNTIME_CONFIGURATION_INVALID:" + code);
    this.name = "OidcRuntimeConfigurationError";
  }
}
function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new OidcRuntimeConfigurationError("MISSING_" + key);
  return value;
}
function boundedInteger(value: string | undefined, fallback: number, min: number, max: number, code: string): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw new OidcRuntimeConfigurationError(code);
  return parsed;
}
function parseAmr(value: string | undefined): string[] {
  if (!value?.trim()) return [];
  const items = value.split(",").map((item) => item.trim()).filter(Boolean);
  if (items.length > 20 || items.some((item) => item.length > 64) || new Set(items).size !== items.length) {
    throw new OidcRuntimeConfigurationError("MFA_AMR_VALUES_INVALID");
  }
  return items;
}
function validateAppOrigin(value: string): string {
  let url: URL;
  try { url = new URL(value); }
  catch { throw new OidcRuntimeConfigurationError("APP_ORIGIN_INVALID"); }
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new OidcRuntimeConfigurationError("APP_ORIGIN_MUST_BE_HTTPS_ORIGIN");
  }
  return url.origin;
}
function validateDatabaseUrl(value: string, nodeEnvironment: string | undefined): string {
  let url: URL;
  try { url = new URL(value); }
  catch { throw new OidcRuntimeConfigurationError("DATABASE_URL_INVALID"); }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || !url.username || !url.password) {
    throw new OidcRuntimeConfigurationError("DATABASE_URL_INVALID");
  }
  const local = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  const localDevelopment = local && nodeEnvironment !== "production";
  const sslMode = url.searchParams.get("sslmode");
  if (!localDevelopment && !["require", "verify-ca", "verify-full"].includes(sslMode ?? "")) {
    throw new OidcRuntimeConfigurationError("DATABASE_TLS_REQUIRED");
  }
  return value;
}

export function loadOidcInfrastructureConfiguration(env: NodeJS.ProcessEnv = process.env): OidcInfrastructureConfiguration {
  const appOrigin = validateAppOrigin(required(env, "HELIXIS_APP_ORIGIN"));
  const databaseUrl = validateDatabaseUrl(required(env, "HELIXIS_DATABASE_URL"), env.NODE_ENV);
  const transactionEncryptionKey = required(env, "HELIXIS_OIDC_TRANSACTION_ENCRYPTION_KEY");
  const keyBytes = /^[a-f0-9]{64}$/i.test(transactionEncryptionKey)
    ? Buffer.from(transactionEncryptionKey, "hex")
    : Buffer.from(transactionEncryptionKey, "base64");
  if (keyBytes.length !== 32) throw new OidcRuntimeConfigurationError("TRANSACTION_ENCRYPTION_KEY_MUST_BE_256_BIT");
  return {
    appOrigin,
    databaseUrl,
    transactionEncryptionKey,
    transactionTtlSeconds: boundedInteger(env.HELIXIS_OIDC_TRANSACTION_TTL_SECONDS, 300, 60, 600, "TRANSACTION_TTL_INVALID"),
    sessionTtlSeconds: boundedInteger(env.HELIXIS_SESSION_TTL_SECONDS, 28800, 300, 43200, "SESSION_TTL_INVALID"),
    acceptedMfaAmrValues: parseAmr(env.HELIXIS_OIDC_MFA_AMR_VALUES),
  };
}

/** Legacy single-issuer runtime retained for existing deployments during migration. */
export function loadOidcRuntimeConfiguration(env: NodeJS.ProcessEnv = process.env): OidcRuntimeConfiguration {
  const infrastructure = loadOidcInfrastructureConfiguration(env);
  const issuerUrl = required(env, "HELIXIS_OIDC_ISSUER_URL");
  const clientId = required(env, "HELIXIS_OIDC_CLIENT_ID");
  const redirectUri = required(env, "HELIXIS_OIDC_REDIRECT_URI");
  const clientAuthentication = (env.HELIXIS_OIDC_CLIENT_AUTH_METHOD?.trim() || "client_secret_basic") as OidcClientAuthentication;
  if (!["client_secret_basic", "client_secret_post", "none"].includes(clientAuthentication)) {
    throw new OidcRuntimeConfigurationError("CLIENT_AUTH_METHOD_UNSUPPORTED");
  }
  const clientSecret = env.HELIXIS_OIDC_CLIENT_SECRET?.trim();
  if (clientAuthentication !== "none" && !clientSecret) throw new OidcRuntimeConfigurationError("CLIENT_SECRET_REQUIRED");
  if (clientAuthentication === "none" && clientSecret) throw new OidcRuntimeConfigurationError("PUBLIC_CLIENT_MUST_NOT_HAVE_SECRET");
  const scopes = (env.HELIXIS_OIDC_SCOPES?.trim() || "openid profile email").split(/\s+/).filter(Boolean);
  const allowedSigningAlgorithms = (env.HELIXIS_OIDC_ALLOWED_ALGORITHMS?.trim() || "RS256")
    .split(",").map((value) => value.trim()).filter(Boolean) as OidcClientConfiguration["allowedSigningAlgorithms"][number][];
  const maxAuthenticationAgeSeconds = boundedInteger(env.HELIXIS_OIDC_MAX_AUTH_AGE_SECONDS, 900, 60, 86400, "MAX_AUTH_AGE_INVALID");
  const configuration: OidcClientConfiguration = {
    issuerUrl, clientId, redirectUri, scopes, allowedSigningAlgorithms, maxAuthenticationAgeSeconds,
  };
  const issues = validateOidcClientConfiguration(configuration);
  if (issues.length) throw new OidcRuntimeConfigurationError(issues.join(","));
  const callback = new URL(redirectUri);
  if (callback.origin !== infrastructure.appOrigin || callback.pathname !== "/api/auth/oidc/callback" ||
      callback.search || callback.hash) throw new OidcRuntimeConfigurationError("REDIRECT_URI_NOT_CANONICAL_CALLBACK");
  return { ...configuration, ...infrastructure, clientAuthentication, ...(clientSecret ? { clientSecret } : {}) };
}

/** Construct a provider-specific runtime only from a validated tenant-scoped database record. */
export function buildInstitutionOidcRuntimeConfiguration(
  input: InstitutionOidcRuntimeInput,
  infrastructure: OidcInfrastructureConfiguration,
): OidcRuntimeConfiguration {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(input.tenantId) ||
      !/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(input.providerId)) {
    throw new OidcRuntimeConfigurationError("PROVIDER_SCOPE_INVALID");
  }
  if (!["client_secret_basic", "client_secret_post", "none"].includes(input.clientAuthentication)) {
    throw new OidcRuntimeConfigurationError("CLIENT_AUTH_METHOD_UNSUPPORTED");
  }
  if (input.clientAuthentication === "none") {
    if (input.clientSecret !== undefined) throw new OidcRuntimeConfigurationError("PUBLIC_CLIENT_MUST_NOT_HAVE_SECRET");
  } else if (typeof input.clientSecret !== "string" || input.clientSecret.length === 0) {
    throw new OidcRuntimeConfigurationError("CLIENT_SECRET_REQUIRED");
  }
  const issues = validateOidcClientConfiguration(input.configuration);
  if (issues.length) throw new OidcRuntimeConfigurationError(issues.join(","));
  const callback = new URL(input.configuration.redirectUri);
  const expectedPath = "/api/auth/oidc/callback/" +
    encodeURIComponent(input.tenantId) + "/" + encodeURIComponent(input.providerId);
  if (callback.origin !== infrastructure.appOrigin || callback.pathname !== expectedPath ||
      callback.search || callback.hash) {
    throw new OidcRuntimeConfigurationError("REDIRECT_URI_PROVIDER_SCOPE_MISMATCH");
  }
  return {
    ...input.configuration,
    scopes: [...input.configuration.scopes],
    allowedSigningAlgorithms: [...input.configuration.allowedSigningAlgorithms],
    ...infrastructure,
    clientAuthentication: input.clientAuthentication,
    ...(input.clientSecret !== undefined ? { clientSecret: input.clientSecret } : {}),
  };
}
