package org.helixis.saml.crypto;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import java.util.Objects;
import java.util.Optional;

import org.helixis.saml.config.SamlServiceProperties;
import org.helixis.saml.protocol.SamlVerifiedIdentity;
import org.helixis.saml.protocol.SamlVerifiedIdentitySerializer;
import org.helixis.saml.registry.SamlAuthenticationTransaction;
import org.helixis.saml.registry.SamlEncryptedIdentityHandoff;
import org.helixis.saml.registry.SamlProtocolStateStore;

/**
 * Issues and consumes opaque, browser-bound, one-time SAML identity handoffs.
 * The raw code is returned only to the private caller and is never persisted.
 */
public final class SamlIdentityHandoffService {

    private static final int CODE_BYTES = 32;

    private final SamlProtocolStateStore stateStore;
    private final SamlIdentityEnvelopeCipher envelopeCipher;
    private final SamlVerifiedIdentitySerializer serializer;
    private final SecureRandom secureRandom;
    private final Clock clock;
    private final Duration handoffTtl;

    public SamlIdentityHandoffService(
            SamlProtocolStateStore stateStore,
            SamlIdentityEnvelopeCipher envelopeCipher,
            SamlVerifiedIdentitySerializer serializer,
            SamlServiceProperties properties) {
        this(stateStore, envelopeCipher, serializer, properties.handoffTtl(),
                new SecureRandom(), Clock.systemUTC());
    }

    SamlIdentityHandoffService(
            SamlProtocolStateStore stateStore,
            SamlIdentityEnvelopeCipher envelopeCipher,
            SamlVerifiedIdentitySerializer serializer,
            Duration handoffTtl,
            SecureRandom secureRandom,
            Clock clock) {
        this.stateStore = Objects.requireNonNull(stateStore, "stateStore");
        this.envelopeCipher = Objects.requireNonNull(envelopeCipher, "envelopeCipher");
        this.serializer = Objects.requireNonNull(serializer, "serializer");
        this.secureRandom = Objects.requireNonNull(secureRandom, "secureRandom");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.handoffTtl = Objects.requireNonNull(handoffTtl, "handoffTtl");
        if (handoffTtl.isZero() || handoffTtl.isNegative()
                || handoffTtl.compareTo(Duration.ofMinutes(2)) > 0) {
            throw new IllegalArgumentException("SAML handoff TTL must be positive and at most 2 minutes");
        }
    }

    public String issue(
            SamlAuthenticationTransaction transaction,
            String browserCorrelationValue,
            SamlVerifiedIdentity identity) {
        Objects.requireNonNull(transaction, "transaction");
        Objects.requireNonNull(identity, "identity");
        requireCorrelation(browserCorrelationValue);

        byte[] randomCode = new byte[CODE_BYTES];
        secureRandom.nextBytes(randomCode);
        String rawCode = Base64.getUrlEncoder().withoutPadding().encodeToString(randomCode);
        java.util.Arrays.fill(randomCode, (byte) 0);

        byte[] payload = serializer.serialize(transaction, identity);
        try {
            String handoffDigest = sha256(rawCode);
            String correlationDigest = sha256(browserCorrelationValue);
            Instant createdAt = clock.instant();
            SamlEncryptedIdentityHandoff encrypted = envelopeCipher.encrypt(
                    handoffDigest, transaction, correlationDigest, payload,
                    createdAt, createdAt.plus(handoffTtl));
            stateStore.createHandoff(encrypted);
            return rawCode;
        } finally {
            java.util.Arrays.fill(payload, (byte) 0);
        }
    }

    public Optional<ConsumedHandoff> consume(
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
        Optional<SamlEncryptedIdentityHandoff> consumed = stateStore.consumeHandoff(
                tenantId, providerId, providerVersion, handoffDigest, correlationDigest);
        if (consumed.isEmpty()) {
            return Optional.empty();
        }

        SamlEncryptedIdentityHandoff handoff = consumed.get();
        byte[] decryptedEnvelope = envelopeCipher.decrypt(handoff);
        if (decryptedEnvelope == null) {
            throw new IllegalStateException("SAML identity envelope decryption returned no payload");
        }
        try {
            return Optional.of(new ConsumedHandoff(
                    handoff.tenantId(),
                    handoff.providerId(),
                    handoff.providerVersion(),
                    handoff.authnRequestId(),
                    handoff.spEntityId(),
                    handoff.acsUrl().toString(),
                    decryptedEnvelope));
        } finally {
            Arrays.fill(decryptedEnvelope, (byte) 0);
        }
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

    public record ConsumedHandoff(
            String tenantId,
            String providerId,
            long providerVersion,
            String authnRequestId,
            String spEntityId,
            String acsUrl,
            byte[] identityEnvelopeJson) {
        public ConsumedHandoff {
            identityEnvelopeJson = Objects.requireNonNull(
                    identityEnvelopeJson, "identityEnvelopeJson").clone();
        }

        @Override
        public byte[] identityEnvelopeJson() {
            return identityEnvelopeJson.clone();
        }

        /**
         * Clear this service-owned snapshot after the private controller has
         * transferred one defensive copy to its response DTO. Idempotent.
         */
        public void clearIdentityEnvelopeJson() {
            Arrays.fill(identityEnvelopeJson, (byte) 0);
        }
    }
}
