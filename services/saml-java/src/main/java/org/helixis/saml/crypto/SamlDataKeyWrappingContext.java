package org.helixis.saml.crypto;

import java.util.Objects;

/**
 * Explicit scope for a data-key wrapping operation. The purpose is separate
 * from the identity of the key backend and prevents an adapter from receiving
 * an unscoped, globally selected current key.
 */
public record SamlDataKeyWrappingContext(
        String tenantId,
        String providerId,
        long providerVersion,
        Purpose purpose) {

    public enum Purpose {
        IDENTITY_HANDOFF
    }

    public SamlDataKeyWrappingContext {
        if (tenantId == null || !tenantId.matches("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")) {
            throw new IllegalArgumentException("SAML data-key wrapping tenant scope is invalid");
        }
        if (providerId == null || !providerId.matches("[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?")) {
            throw new IllegalArgumentException("SAML data-key wrapping provider scope is invalid");
        }
        if (providerVersion < 1) {
            throw new IllegalArgumentException("SAML data-key wrapping provider version must be positive");
        }
        Objects.requireNonNull(purpose, "purpose");
    }
}
