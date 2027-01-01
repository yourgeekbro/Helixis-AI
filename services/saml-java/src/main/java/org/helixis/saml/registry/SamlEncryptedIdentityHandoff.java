package org.helixis.saml.registry;

import java.time.Duration;
import java.time.Instant;
import java.net.URI;
import java.util.Arrays;
import java.util.Objects;

/** Encrypted, one-time handoff payload; plaintext identity is never stored here. */
public record SamlEncryptedIdentityHandoff(
        String handoffCodeDigest,
        String tenantId,
        String providerId,
        long providerVersion,
        String authnRequestId,
        String spEntityId,
        URI acsUrl,
        String browserCorrelationDigest,
        String encryptionKeyId,
        byte[] wrappedDataKey,
        byte[] encryptionNonce,
        byte[] authenticationTag,
        byte[] encryptedIdentity,
        Instant createdAt,
        Instant expiresAt) {

    public SamlEncryptedIdentityHandoff {
        SamlAuthenticationTransaction.requireDigest(handoffCodeDigest, "handoffCodeDigest");
        tenantId = SamlAuthenticationTransaction.requireText(tenantId, "tenantId", 128);
        providerId = SamlAuthenticationTransaction.requireText(providerId, "providerId", 64);
        if (providerVersion < 1) {
            throw new IllegalArgumentException("providerVersion must be positive");
        }
        authnRequestId = SamlAuthenticationTransaction.requireText(authnRequestId, "authnRequestId", 256);
        if (!authnRequestId.matches("_[A-Za-z0-9_-]{43}")) {
            throw new IllegalArgumentException("authnRequestId is invalid");
        }
        spEntityId = SamlAuthenticationTransaction.requireText(spEntityId, "spEntityId", 2048);
        if (!URI.create(spEntityId).isAbsolute()) {
            throw new IllegalArgumentException("spEntityId must be an absolute URI");
        }
        Objects.requireNonNull(acsUrl, "acsUrl");
        if (!"https".equalsIgnoreCase(acsUrl.getScheme()) || acsUrl.getHost() == null
                || acsUrl.getUserInfo() != null || acsUrl.getFragment() != null) {
            throw new IllegalArgumentException("acsUrl must be an absolute HTTPS URI");
        }
        SamlAuthenticationTransaction.requireDigest(browserCorrelationDigest, "browserCorrelationDigest");
        encryptionKeyId = SamlAuthenticationTransaction.requireText(encryptionKeyId, "encryptionKeyId", 128);
        wrappedDataKey = Objects.requireNonNull(wrappedDataKey, "wrappedDataKey").clone();
        encryptionNonce = Objects.requireNonNull(encryptionNonce, "encryptionNonce").clone();
        authenticationTag = Objects.requireNonNull(authenticationTag, "authenticationTag").clone();
        encryptedIdentity = Objects.requireNonNull(encryptedIdentity, "encryptedIdentity").clone();
        if (wrappedDataKey.length < 32 || wrappedDataKey.length > 4096
                || encryptionNonce.length != 12 || authenticationTag.length != 16
                || encryptedIdentity.length < 32 || encryptedIdentity.length > 16384) {
            throw new IllegalArgumentException("Encrypted handoff envelope has invalid bounds");
        }
        Objects.requireNonNull(createdAt, "createdAt");
        Objects.requireNonNull(expiresAt, "expiresAt");
        Duration lifetime = Duration.between(createdAt, expiresAt);
        if (lifetime.isNegative() || lifetime.isZero() || lifetime.compareTo(Duration.ofMinutes(2)) > 0) {
            throw new IllegalArgumentException("Handoff lifetime must be positive and at most 2 minutes");
        }
    }

    @Override
    public byte[] wrappedDataKey() {
        return wrappedDataKey.clone();
    }

    @Override
    public byte[] encryptionNonce() {
        return encryptionNonce.clone();
    }

    @Override
    public byte[] authenticationTag() {
        return authenticationTag.clone();
    }

    @Override
    public byte[] encryptedIdentity() {
        return encryptedIdentity.clone();
    }
}
