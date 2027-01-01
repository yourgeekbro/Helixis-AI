package org.helixis.saml.registry;

import java.net.URI;
import java.time.Duration;
import java.time.Instant;
import java.util.Objects;

/** Persistable metadata for one SP-initiated browser transaction. */
public record SamlAuthenticationTransaction(
        String stateDigest,
        String tenantId,
        String providerId,
        long providerVersion,
        String requestId,
        String spEntityId,
        URI acsUrl,
        String browserCorrelationDigest,
        Instant createdAt,
        Instant expiresAt) {

    public SamlAuthenticationTransaction {
        requireDigest(stateDigest, "stateDigest");
        tenantId = requireText(tenantId, "tenantId", 128);
        providerId = requireText(providerId, "providerId", 64);
        if (!providerId.matches("[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?") || providerVersion < 1) {
            throw new IllegalArgumentException("provider identity/version is invalid");
        }
        requestId = requireText(requestId, "requestId", 256);
        spEntityId = requireText(spEntityId, "spEntityId", 2048);
        Objects.requireNonNull(acsUrl, "acsUrl");
        if (!"https".equalsIgnoreCase(acsUrl.getScheme()) || acsUrl.getHost() == null
                || acsUrl.getUserInfo() != null || acsUrl.getFragment() != null) {
            throw new IllegalArgumentException("acsUrl must be an absolute HTTPS URI");
        }
        requireDigest(browserCorrelationDigest, "browserCorrelationDigest");
        Objects.requireNonNull(createdAt, "createdAt");
        Objects.requireNonNull(expiresAt, "expiresAt");
        Duration lifetime = Duration.between(createdAt, expiresAt);
        if (lifetime.isNegative() || lifetime.isZero() || lifetime.compareTo(Duration.ofMinutes(10)) > 0) {
            throw new IllegalArgumentException("SAML transaction lifetime must be positive and at most 10 minutes");
        }
    }

    static void requireDigest(String value, String field) {
        if (value == null || !value.matches("[a-f0-9]{64}")) {
            throw new IllegalArgumentException(field + " must be lowercase SHA-256 hex");
        }
    }

    static String requireText(String value, String field, int max) {
        if (value == null || value.isBlank() || value.length() > max) {
            throw new IllegalArgumentException(field + " is required and bounded");
        }
        return value;
    }
}
