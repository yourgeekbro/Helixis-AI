package org.helixis.saml.crypto;

import java.util.List;

import org.helixis.saml.registry.SamlProviderConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.stereotype.Component;

/** Default when no approved verification-key backend is configured. */
@Component
@ConditionalOnMissingBean(SamlVerificationKeyProvider.class)
public final class FailClosedSamlVerificationKeyProvider implements SamlVerificationKeyProvider {

    @Override
    public List<SamlProviderConfiguration.TrustedSigningCertificate> resolveTrustedSigningCertificates(
            SamlProviderConfiguration provider) {
        throw new IllegalStateException("SAML_VERIFICATION_KEY_BACKEND_UNAVAILABLE");
    }
}
