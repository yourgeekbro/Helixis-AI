import {
  buildInstitutionOidcRuntimeConfiguration,
  loadOidcInfrastructureConfiguration,
  type OidcInfrastructureConfiguration,
  type OidcRuntimeConfiguration,
} from "./oidc-runtime-config";
import { EnvironmentOidcProviderClientSecretResolver } from "./oidc-provider-secret-resolver";
import { getPostgresOidcProviderRegistry } from "./postgres-auth-runtime";
import { resolveOidcProvider, type InstitutionOidcProvider } from "./oidc-provider-registry";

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
