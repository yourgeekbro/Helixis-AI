package org.helixis.saml.crypto;

import java.util.List;
import java.util.Objects;

import org.helixis.saml.registry.SamlProviderConfiguration;

/**
 * Immutable result of a verification-key lookup. The tenant, provider and
 * configuration version are part of the lookup result so stale or cross-scope
 * key sets are rejected before any assertion can be trusted.
 */
public record SamlVerificationKeySet(
        String tenantId,
        String providerId,
        long providerVersion,
        List<SamlProviderConfiguration.TrustedSigningCertificate> certificates) {

    public SamlVerificationKeySet {
        if (tenantId == null || tenantId.isBlank() || tenantId.length() > 128) {
            throw new IllegalArgumentException("SAML verification key tenant is invalid");
        }
        if (providerId == null || !providerId.matches("[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?")) {
            throw new IllegalArgumentException("SAML verification key provider is invalid");
        }
        if (providerVersion < 1) {
            throw new IllegalArgumentException("SAML verification key provider version must be positive");
        }
        certificates = List.copyOf(Objects.requireNonNull(certificates, "certificates"));
    }
}
