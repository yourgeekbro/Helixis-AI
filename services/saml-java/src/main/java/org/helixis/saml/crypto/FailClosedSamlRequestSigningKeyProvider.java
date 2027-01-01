package org.helixis.saml.crypto;

/**
 * Explicit default used when no institution-approved signing backend is
 * configured. It never generates or loads an application-held private key.
 */
public final class FailClosedSamlRequestSigningKeyProvider implements SamlRequestSigningKeyProvider {

    @Override
    public byte[] signRedirectQuery(
            String tenantId,
            String providerId,
            long providerVersion,
            byte[] signingInput) {
        throw new IllegalStateException("SAML_REQUEST_SIGNING_KEY_BACKEND_UNAVAILABLE");
    }
}
