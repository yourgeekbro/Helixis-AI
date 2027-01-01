package org.helixis.saml.crypto;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Objects;
import java.util.Optional;

import org.helixis.saml.registry.SamlEncryptedIdentityHandoff;
import org.helixis.saml.config.SamlServiceProperties;
import org.helixis.saml.registry.SamlProtocolStateStore;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.stereotype.Service;

/**
 * Issues and consumes opaque, browser-bound, one-time SAML identity handoffs.
 * The raw code is returned only to the private caller and is never persisted.
 */
@Service
@ConditionalOnBean(SamlIdentityEnvelopeCipher.class)
public final class SamlIdentityHandoffService {

    private static final int CODE_BYTES = 32;

    private final SamlProtocolStateStore stateStore;
    private final SamlIdentityEnvelopeCipher envelopeCipher;
    private final SecureRandom secureRandom;
    private final Clock clock;
    private final Duration handoffTtl;

    public SamlIdentityHandoffService(
            SamlProtocolStateStore stateStore,
            SamlIdentityEnvelopeCipher envelopeCipher,
            SamlServiceProperties properties) {
        this(stateStore, envelopeCipher, properties.handoffTtl(),
                new SecureRandom(), Clock.systemUTC());
    }

    SamlIdentityHandoffService(
            SamlProtocolStateStore stateStore,
            SamlIdentityEnvelopeCipher envelopeCipher,
            Duration handoffTtl,
            SecureRandom secureRandom,
            Clock clock) {
        this.stateStore = Objects.requireNonNull(stateStore, "stateStore");
        this.envelopeCipher = Objects.requireNonNull(envelopeCipher, "envelopeCipher");
        this.secureRandom = Objects.requireNonNull(secureRandom, "secureRandom");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.handoffTtl = Objects.requireNonNull(handoffTtl, "handoffTtl");
        if (handoffTtl.isZero() || handoffTtl.isNegative()
                || handoffTtl.compareTo(Duration.ofMinutes(2)) > 0) {
            throw new IllegalArgumentException("SAML handoff TTL must be positive and at most 2 minutes");
        }
    }

    public String issue(
            String tenantId,
            String providerId,
            long providerVersion,
            String browserCorrelationValue,
            byte[] verifiedIdentityPayload) {
        requireCorrelation(browserCorrelationValue);
        Objects.requireNonNull(verifiedIdentityPayload, "verifiedIdentityPayload");

        byte[] randomCode = new byte[CODE_BYTES];
        secureRandom.nextBytes(randomCode);
        String rawCode = Base64.getUrlEncoder().withoutPadding().encodeToString(randomCode);
        java.util.Arrays.fill(randomCode, (byte) 0);

        String handoffDigest = sha256(rawCode);
        String correlationDigest = sha256(browserCorrelationValue);
        Instant createdAt = clock.instant();
        SamlEncryptedIdentityHandoff encrypted = envelopeCipher.encrypt(
                handoffDigest, tenantId, providerId, providerVersion,
                correlationDigest, verifiedIdentityPayload,
                createdAt, createdAt.plus(handoffTtl));
        stateStore.createHandoff(encrypted);
        return rawCode;
    }

    public Optional<byte[]> consume(
            String tenantId,
            String providerId,
            long providerVersion,
            String rawHandoffCode,
            String browserCorrelationValue) {
        if (rawHandoffCode == null || rawHandoffCode.length() != 43
                || !rawHandoffCode.matches("[A-Za-z0-9_-]{43}")) {
            return Optional.empty();
        }
        requireCorrelation(browserCorrelationValue);
        String handoffDigest = sha256(rawHandoffCode);
        String correlationDigest = sha256(browserCorrelationValue);
        return stateStore.consumeHandoff(
                        tenantId, providerId, providerVersion,
                        handoffDigest, correlationDigest)
                .map(envelopeCipher::decrypt);
    }

    private static String sha256(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8));
            return java.util.HexFormat.of().formatHex(digest);
        } catch (java.security.NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is unavailable", impossible);
        }
    }

    private static void requireCorrelation(String value) {
        if (value == null || value.length() < 32 || value.length() > 256) {
            throw new IllegalArgumentException("Browser correlation value is outside the allowed bounds");
        }
    }
}
