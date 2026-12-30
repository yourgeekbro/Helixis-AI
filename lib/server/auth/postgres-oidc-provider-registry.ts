import type { InstitutionOidcProvider, OidcProviderRegistry } from "./oidc-provider-registry";
import type { AuthTransactionalDatabase } from "./postgres-auth-repository";

interface ProviderRegistrationRow {
  tenant_id: string;
  provider_id: string;
  display_name: string;
  status: string;
  issuer_url: string;
  client_id: string;
  redirect_uri: string;
  scopes: string[];
  allowed_signing_algorithms: string[];
  max_authentication_age_seconds: number;
  client_authentication: string;
  client_secret_reference: string | null;
}

/** Read-only adapter for the institution-controlled OIDC provider registry. */
export class PostgresOidcProviderRegistry implements OidcProviderRegistry {
  constructor(private readonly database: AuthTransactionalDatabase) {}

  async findProvider(input: {
    tenantId: string;
    providerId: string;
  }): Promise<InstitutionOidcProvider | null> {
    if (!input.tenantId?.trim() || !input.providerId?.trim()) return null;

    return this.database.transaction(async (tx) => {
      await tx.query(
        "SELECT set_config('helixis.oidc_provider_tenant_id', $1, true)",
        [input.tenantId],
      );
      const result = await tx.query<ProviderRegistrationRow>(
        `SELECT tenant_id, provider_id, display_name, status, issuer_url,
                client_id, redirect_uri, scopes, allowed_signing_algorithms,
                max_authentication_age_seconds, client_authentication,
                client_secret_reference
           FROM helixis_oidc_provider_registrations
          WHERE tenant_id = $1 AND provider_id = $2`,
        [input.tenantId, input.providerId],
      );
      const row = result.rows[0];
      if (!row) return null;

      return {
        tenantId: row.tenant_id,
        providerId: row.provider_id,
        displayName: row.display_name,
        status: row.status as InstitutionOidcProvider["status"],
        configuration: {
          issuerUrl: row.issuer_url,
          clientId: row.client_id,
          redirectUri: row.redirect_uri,
          scopes: Array.isArray(row.scopes) ? [...row.scopes] : row.scopes,
          allowedSigningAlgorithms: Array.isArray(row.allowed_signing_algorithms)
            ? [...row.allowed_signing_algorithms] as InstitutionOidcProvider["configuration"]["allowedSigningAlgorithms"][number][]
            : row.allowed_signing_algorithms as InstitutionOidcProvider["configuration"]["allowedSigningAlgorithms"],
          maxAuthenticationAgeSeconds: row.max_authentication_age_seconds,
        },
        clientAuthentication: row.client_authentication as InstitutionOidcProvider["clientAuthentication"],
        ...(row.client_secret_reference ? { clientSecretReference: row.client_secret_reference } : {}),
      };
    });
  }
}
