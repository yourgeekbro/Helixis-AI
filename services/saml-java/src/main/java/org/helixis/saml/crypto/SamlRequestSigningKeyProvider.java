package org.helixis.saml.crypto;

/**
 * Provider-neutral SP Redirect signing boundary. Implementations resolve the
 * approved institution key for the exact tenant/provider/version and perform
 * RSA-SHA256 signing inside the approved cryptographic boundary. Private-key
 * bytes and PrivateKey objects must never be returned to this application.
 */
public interface SamlRequestSigningKeyProvider {

    byte[] signRedirectQuery(
            String tenantId,
            String providerId,
            long providerVersion,
            byte[] signingInput);
}
