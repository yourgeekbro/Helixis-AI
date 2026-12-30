import {
  validateOidcClientConfiguration,
  type OidcClientConfiguration,
} from "./oidc-contracts";

export type OidcProviderStatus = "ENABLED" | "DISABLED" | "PENDING_APPROVAL";
export type OidcClientAuthenticationMethod =
  | "client_secret_basic"
  | "client_secret_post"
  | "none";

/**
 * A trusted, institution-scoped OIDC relying-party registration.
 *
 * The registry stores a secret-manager reference, never the client secret
 * itself. It is deliberately separate from tenant membership and permissions.
 */
export interface InstitutionOidcProvider {
  providerId: string;
  tenantId: string;
  displayName: string;
  status: OidcProviderStatus;
  configuration: OidcClientConfiguration;
  clientAuthentication: OidcClientAuthenticationMethod;
  clientSecretReference?: string;
}

export interface OidcProviderRegistry {
  findProvider(input: {
    tenantId: string;
    providerId: string;
  }): Promise<InstitutionOidcProvider | null>;
}

export type OidcProviderRegistryIssue =
  | "PROVIDER_RECORD_INVALID"
  | "PROVIDER_ID_INVALID"
  | "TENANT_ID_INVALID"
  | "DISPLAY_NAME_INVALID"
  | "PROVIDER_STATUS_INVALID"
  | "CLIENT_AUTHENTICATION_INVALID"
  | "CLIENT_SECRET_REFERENCE_REQUIRED"
  | "CLIENT_SECRET_REFERENCE_UNEXPECTED"
  | "CLIENT_SECRET_REFERENCE_INVALID"
  | "CLIENT_SECRET_MUST_NOT_BE_STORED"
  | "OIDC_CONFIGURATION_INVALID"
  | "REDIRECT_URI_PROVIDER_SCOPE_MISMATCH"
  | "DUPLICATE_TENANT_PROVIDER_ID"
  | "DUPLICATE_TENANT_ISSUER";

export type OidcProviderResolution =
  | { ok: true; provider: InstitutionOidcProvider }
  | {
      ok: false;
      reason:
        | "REQUEST_SCOPE_INVALID"
        | "PROVIDER_NOT_FOUND"
        | "PROVIDER_DISABLED"
        | "PROVIDER_CONFIGURATION_INVALID"
        | "REGISTRY_SCOPE_MISMATCH"
        | "REGISTRY_UNAVAILABLE";
    };

const providerIdPattern = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const clientAuthenticationMethods = new Set<OidcClientAuthenticationMethod>([
  "client_secret_basic",
  "client_secret_post",
  "none",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validTenantId(value: unknown): value is string {
  return typeof value === "string" &&
    value === value.trim() &&
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
}

function validProviderId(value: unknown): value is string {
  return typeof value === "string" &&
    value.length <= 64 &&
    providerIdPattern.test(value);
}

/** Validates a single provider record before it can be placed in a registry. */
export function validateInstitutionOidcProvider(
  value: unknown,
): OidcProviderRegistryIssue[] {
  if (!isRecord(value)) return ["PROVIDER_RECORD_INVALID"];

  const issues: OidcProviderRegistryIssue[] = [];
  if (!validProviderId(value.providerId)) issues.push("PROVIDER_ID_INVALID");
  if (!validTenantId(value.tenantId)) issues.push("TENANT_ID_INVALID");
  if (
    typeof value.displayName !== "string" ||
    value.displayName !== value.displayName.trim() ||
    value.displayName.length === 0 ||
    value.displayName.length > 120
  ) {
    issues.push("DISPLAY_NAME_INVALID");
  }
  if (value.status !== "ENABLED" && value.status !== "DISABLED" && value.status !== "PENDING_APPROVAL") {
    issues.push("PROVIDER_STATUS_INVALID");
  }
  if (
    typeof value.clientAuthentication !== "string" ||
    !clientAuthenticationMethods.has(value.clientAuthentication as OidcClientAuthenticationMethod)
  ) {
    issues.push("CLIENT_AUTHENTICATION_INVALID");
  }

  if ("clientSecret" in value) issues.push("CLIENT_SECRET_MUST_NOT_BE_STORED");
  if (isRecord(value.configuration) && "clientSecret" in value.configuration) {
    issues.push("CLIENT_SECRET_MUST_NOT_BE_STORED");
  }

  const clientAuthentication = value.clientAuthentication;
  const secretReference = value.clientSecretReference;
  if (clientAuthentication === "none") {
    if (secretReference !== undefined && secretReference !== null) {
      issues.push("CLIENT_SECRET_REFERENCE_UNEXPECTED");
    }
  } else if (typeof secretReference !== "string" || !secretReference.trim()) {
    issues.push("CLIENT_SECRET_REFERENCE_REQUIRED");
  } else if (!/^env:HELIXIS_OIDC_PROVIDER_SECRET_[A-Z0-9_]{1,100}$/.test(secretReference)) {
    issues.push("CLIENT_SECRET_REFERENCE_INVALID");
  }

  if (!isRecord(value.configuration)) {
    issues.push("OIDC_CONFIGURATION_INVALID");
  } else {
    const configurationIssues = validateOidcClientConfiguration(
      value.configuration as unknown as OidcClientConfiguration,
    );
    if (configurationIssues.length > 0) issues.push("OIDC_CONFIGURATION_INVALID");

    if (
      validTenantId(value.tenantId) &&
      validProviderId(value.providerId) &&
      typeof value.configuration.redirectUri === "string"
    ) {
      try {
        const redirect = new URL(value.configuration.redirectUri);
        const expectedPath =
          "/api/auth/oidc/callback/" +
          encodeURIComponent(value.tenantId) +
          "/" +
          encodeURIComponent(value.providerId);
        if (redirect.pathname !== expectedPath || redirect.search || redirect.hash) {
          issues.push("REDIRECT_URI_PROVIDER_SCOPE_MISMATCH");
        }
      } catch {
        // The general OIDC configuration validator reports malformed URLs.
      }
    }
  }

  return [...new Set(issues)];
}

/**
 * Validates the complete trusted registry.
 *
 * A tenant can register one provider ID per entry and one client registration
 * per issuer. The same issuer may serve multiple tenants, but each tenant's
 * mapping is explicit and independently configured.
 */
export function validateOidcProviderRegistry(
  providers: readonly unknown[],
): OidcProviderRegistryIssue[] {
  if (!Array.isArray(providers)) return ["PROVIDER_RECORD_INVALID"];

  const issues: OidcProviderRegistryIssue[] = [];
  const providerKeys = new Set<string>();
  const tenantIssuers = new Set<string>();

  providers.forEach((provider, index) => {
    const providerIssues = validateInstitutionOidcProvider(provider);
    for (const issue of providerIssues) issues.push(issue);

    if (!isRecord(provider)) return;
    const tenantId = provider.tenantId;
    const providerId = provider.providerId;
    const configuration = provider.configuration;

    if (validTenantId(tenantId) && validProviderId(providerId)) {
      const providerKey = JSON.stringify([tenantId, providerId]);
      if (providerKeys.has(providerKey)) issues.push("DUPLICATE_TENANT_PROVIDER_ID");
      providerKeys.add(providerKey);
    }

    if (
      validTenantId(tenantId) &&
      isRecord(configuration) &&
      typeof configuration.issuerUrl === "string"
    ) {
      const issuerKey = JSON.stringify([tenantId, configuration.issuerUrl]);
      if (tenantIssuers.has(issuerKey)) issues.push("DUPLICATE_TENANT_ISSUER");
      tenantIssuers.add(issuerKey);
    }

    // Keep the index in the validation path without exposing secret values.
    void index;
  });

  return [...new Set(issues)];
}

function copyProvider(provider: InstitutionOidcProvider): InstitutionOidcProvider {
  return {
    ...provider,
    configuration: {
      ...provider.configuration,
      scopes: [...provider.configuration.scopes],
      allowedSigningAlgorithms: [...provider.configuration.allowedSigningAlgorithms],
    },
  };
}

/**
 * Immutable in-memory registry for local development and deterministic tests.
 * Production persistence and secret resolution are separate adapters.
 */
export class StaticOidcProviderRegistry implements OidcProviderRegistry {
  private readonly providers = new Map<string, Map<string, InstitutionOidcProvider>>();

  constructor(providers: readonly InstitutionOidcProvider[]) {
    const issues = validateOidcProviderRegistry(providers);
    if (issues.length > 0) {
      throw new Error("OIDC_PROVIDER_REGISTRY_INVALID:" + issues.join(","));
    }

    for (const provider of providers) {
      let tenantProviders = this.providers.get(provider.tenantId);
      if (!tenantProviders) {
        tenantProviders = new Map<string, InstitutionOidcProvider>();
        this.providers.set(provider.tenantId, tenantProviders);
      }
      tenantProviders.set(provider.providerId, copyProvider(provider));
    }
  }

  async findProvider(input: {
    tenantId: string;
    providerId: string;
  }): Promise<InstitutionOidcProvider | null> {
    const provider = this.providers.get(input.tenantId)?.get(input.providerId);
    return provider ? copyProvider(provider) : null;
  }
}

/**
 * Resolve only a provider already registered for the requested tenant.
 * Callers must never supply an issuer URL or discovery URL from the browser.
 */
export async function resolveOidcProvider(
  registry: OidcProviderRegistry,
  input: { tenantId: string; providerId: string },
): Promise<OidcProviderResolution> {
  if (!validTenantId(input.tenantId) || !validProviderId(input.providerId)) {
    return { ok: false, reason: "REQUEST_SCOPE_INVALID" };
  }

  let provider: InstitutionOidcProvider | null;
  try {
    provider = await registry.findProvider({
      tenantId: input.tenantId,
      providerId: input.providerId,
    });
  } catch {
    return { ok: false, reason: "REGISTRY_UNAVAILABLE" };
  }

  if (!provider) return { ok: false, reason: "PROVIDER_NOT_FOUND" };
  if (provider.tenantId !== input.tenantId || provider.providerId !== input.providerId) {
    return { ok: false, reason: "REGISTRY_SCOPE_MISMATCH" };
  }

  if (validateInstitutionOidcProvider(provider).length > 0) {
    return { ok: false, reason: "PROVIDER_CONFIGURATION_INVALID" };
  }
  if (provider.status !== "ENABLED") return { ok: false, reason: "PROVIDER_DISABLED" };

  return { ok: true, provider: copyProvider(provider) };
}
