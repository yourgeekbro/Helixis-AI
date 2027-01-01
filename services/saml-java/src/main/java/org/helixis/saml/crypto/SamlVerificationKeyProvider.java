package org.helixis.saml.crypto;

import java.security.cert.X509Certificate;
import java.util.List;

/**
 * Resolves the institution-approved IdP signing certificates for one immutable
 * tenant/provider configuration version. Implementations must resolve trust
 * only from server-controlled, approved metadata/registry state; certificates
 * embedded in an incoming SAML message are never trust anchors.
 *
 * Missing, invalid, expired, unknown-version or unreachable key material must
 * cause resolution to fail. Implementations must not return stale/unapproved
 * material or fall back to a certificate supplied by the message.
 */
public interface SamlVerificationKeyProvider {

    /**
     * Resolve the complete approved verification set for the exact provider
     * version. An empty result is a hard failure for authentication.
     */
    List<X509Certificate> resolveTrustedSigningCertificates(
            String tenantId,
            String providerId,
            long providerVersion);
}
