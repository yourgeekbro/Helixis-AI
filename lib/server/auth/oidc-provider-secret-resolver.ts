export interface OidcProviderClientSecretResolver {
  resolve(reference: string): Promise<string>;
}

/** Zero-cost local/deployment adapter; a future secret manager can implement this interface. */
export class EnvironmentOidcProviderClientSecretResolver
implements OidcProviderClientSecretResolver {
  constructor(private readonly environment: NodeJS.ProcessEnv = process.env) {}

  async resolve(reference: string): Promise<string> {
    const match = /^env:(HELIXIS_OIDC_PROVIDER_SECRET_[A-Z0-9_]{1,100})$/.exec(reference);
    if (!match) throw new Error("OIDC_PROVIDER_SECRET_REFERENCE_UNSUPPORTED");
    const secret = this.environment[match[1]];
    if (typeof secret !== "string" || secret.length === 0) {
      throw new Error("OIDC_PROVIDER_SECRET_UNAVAILABLE");
    }
    return secret;
  }
}
