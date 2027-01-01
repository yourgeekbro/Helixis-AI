package org.helixis.saml.crypto;

import java.util.List;

import org.helixis.saml.registry.SamlProviderConfiguration;

/**
 * Resolves institution-approved IdP signing certificates for one immutable,
 * server-loaded tenant/provider configuration version. Implementations must
 * never trust certificates embedded in an incoming SAML message.
 *
 * Missing, invalid, expired, unknown-version or unreachable key material must
 * cause resolution or subsequent certificate validation to fail. Implementors
 * must not return stale/unapproved material or use a fallback trust source.
 */
public interface SamlVerificationKeyProvider {

    /** Resolve the complete approved verification set for the exact provider. */
    List<SamlProviderConfiguration.TrustedSigningCertificate> resolveTrustedSigningCertificates(
            SamlProviderConfiguration provider);
}
