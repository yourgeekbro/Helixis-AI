package org.helixis.saml.crypto;

/**
 * Explicit no-backend default. It never generates, loads or returns private
 * key material; absent approved signing infrastructure rejects the request.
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
