import {
  buildInstitutionOidcRuntimeConfiguration,
  loadOidcInfrastructureConfiguration,
  type OidcInfrastructureConfiguration,
  type OidcRuntimeConfiguration,
} from "./oidc-runtime-config";
import { EnvironmentOidcProviderClientSecretResolver } from "./oidc-provider-secret-resolver";
import { getPostgresOidcProviderRegistry } from "./postgres-auth-runtime";
import { resolveOidcProvider, validateInstitutionOidcProvider, type InstitutionOidcProvider } from "./oidc-provider-registry";

export interface InstitutionOidcRuntimeResult {
  provider: InstitutionOidcProvider;
  runtime: OidcRuntimeConfiguration;
  infrastructure: OidcInfrastructureConfiguration;
}

export async function loadInstitutionOidcRuntime(
  input: { tenantId: string; providerId: string },
  infrastructure = loadOidcInfrastructureConfiguration(),
  environment: NodeJS.ProcessEnv = process.env,
): Promise<InstitutionOidcRuntimeResult> {
  const registry = getPostgresOidcProviderRegistry(infrastructure);
  const resolution = await resolveOidcProvider(registry, input);
  if (!resolution.ok) throw new Error("OIDC_INSTITUTION_PROVIDER_UNAVAILABLE");

  const provider = resolution.provider;
  const clientSecret = provider.clientSecretReference
    ? await new EnvironmentOidcProviderClientSecretResolver(environment).resolve(provider.clientSecretReference)
    : undefined;
  const runtime = buildInstitutionOidcRuntimeConfiguration({
    tenantId: provider.tenantId,
    providerId: provider.providerId,
    configuration: provider.configuration,
    clientAuthentication: provider.clientAuthentication,
    ...(clientSecret !== undefined ? { clientSecret } : {}),
  }, infrastructure);
  return { provider, runtime, infrastructure };
}


/**
 * Load a registered provider for an administrator's metadata preflight.
 * Unlike sign-in resolution, this permits DISABLED/PENDING_APPROVAL records.
 * It still reads only the exact tenant/provider pair from the trusted registry.
 */
export async function loadInstitutionOidcRuntimeForValidation(
  input: { tenantId: string; providerId: string },
  infrastructure = loadOidcInfrastructureConfiguration(),
  environment: NodeJS.ProcessEnv = process.env,
): Promise<InstitutionOidcRuntimeResult> {
  const registry = getPostgresOidcProviderRegistry(infrastructure);
  const provider = await registry.findProvider(input);
  if (!provider) throw new Error("OIDC_PROVIDER_NOT_FOUND");
  const issues = validateInstitutionOidcProvider(provider);
  if (issues.length > 0) throw new Error("OIDC_PROVIDER_CONFIGURATION_INVALID");

  const clientSecret = provider.clientSecretReference
    ? await new EnvironmentOidcProviderClientSecretResolver(environment).resolve(provider.clientSecretReference)
    : undefined;
  const runtime = buildInstitutionOidcRuntimeConfiguration({
    tenantId: provider.tenantId,
    providerId: provider.providerId,
    configuration: provider.configuration,
    clientAuthentication: provider.clientAuthentication,
    ...(clientSecret !== undefined ? { clientSecret } : {}),
  }, infrastructure);
  return { provider, runtime, infrastructure };
}
