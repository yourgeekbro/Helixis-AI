package org.helixis.saml.crypto;

import java.security.cert.X509Certificate;
import java.util.List;

/**
 * Explicit unavailable-backend implementation. Wire this when no institution-
 * approved verification-key backend is configured; it never supplies a
 * development certificate or trusts message-embedded key material.
 */
public final class FailClosedSamlVerificationKeyProvider implements SamlVerificationKeyProvider {

    @Override
    public List<X509Certificate> resolveTrustedSigningCertificates(
            String tenantId,
            String providerId,
            long providerVersion) {
        throw new IllegalStateException("SAML_VERIFICATION_KEY_BACKEND_UNAVAILABLE");
    }
}
