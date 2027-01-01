package org.helixis.saml.crypto;

import java.util.List;
import java.util.Objects;

import org.helixis.saml.registry.SamlProviderConfiguration;
import org.springframework.stereotype.Component;
import org.springframework.context.annotation.Primary;

/** Provider-neutral adapter over the authenticated, server-loaded provider registry. */
@Component
@Primary
public final class RegistrySamlVerificationKeyProvider implements SamlVerificationKeyProvider {
    @Override
    public SamlVerificationKeySet resolveTrustedSigningKeys(SamlProviderConfiguration provider) {
        Objects.requireNonNull(provider, "provider");
        List<SamlProviderConfiguration.TrustedSigningCertificate> certificates =
                List.copyOf(provider.signingCertificates());
        if (certificates.isEmpty()) {
            throw new IllegalStateException("SAML_VERIFICATION_KEY_MATERIAL_MISSING");
        }
        return new SamlVerificationKeySet(
                provider.tenantId(), provider.providerId(), provider.version(), certificates);
    }
}
