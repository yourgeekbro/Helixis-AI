package org.helixis.saml.crypto;

import java.util.List;
import java.util.Objects;

import org.helixis.saml.registry.SamlProviderConfiguration;
import org.springframework.stereotype.Component;

/**
 * Provider-neutral adapter over the already authenticated, server-loaded SAML
 * provider registry. The registry contains only institution-approved pinned
 * IdP certificates for the immutable provider version. Certificate validity,
 * status, key usage, strength and fingerprint are checked by the verifier.
 */
@Component
public final class RegistrySamlVerificationKeyProvider implements SamlVerificationKeyProvider {

    @Override
    public List<SamlProviderConfiguration.TrustedSigningCertificate> resolveTrustedSigningCertificates(
            SamlProviderConfiguration provider) {
        Objects.requireNonNull(provider, "provider");
        List<SamlProviderConfiguration.TrustedSigningCertificate> certificates =
                List.copyOf(provider.signingCertificates());
        if (certificates.isEmpty()) {
            throw new IllegalStateException("SAML_VERIFICATION_KEY_MATERIAL_MISSING");
        }
        return certificates;
    }
}
