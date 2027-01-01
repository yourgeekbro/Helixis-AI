package org.helixis.saml.registry;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Objects;
import java.util.Optional;

import org.helixis.saml.config.SamlServiceProperties;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * Creates and consumes short-lived SP-initiated browser transactions.
 * Protocol validation must complete before consumeValidatedResponse is called.
 */
@Service
public final class SamlAuthenticationTransactionService {

    private static final int RANDOM_BYTES = 32;

    private final SamlProtocolStateStore stateStore;
    private final Duration transactionTtl;
    private final SecureRandom secureRandom;
    private final Clock clock;

    @Autowired
    public SamlAuthenticationTransactionService(
            SamlProtocolStateStore stateStore,
            SamlServiceProperties properties) {
        this(stateStore, properties.transactionTtl(), new SecureRandom(), Clock.systemUTC());
    }

    SamlAuthenticationTransactionService(
            SamlProtocolStateStore stateStore,
            Duration transactionTtl,
            SecureRandom secureRandom,
            Clock clock) {
        this.stateStore = Objects.requireNonNull(stateStore, "stateStore");
        this.transactionTtl = Objects.requireNonNull(transactionTtl, "transactionTtl");
        this.secureRandom = Objects.requireNonNull(secureRandom, "secureRandom");
        this.clock = Objects.requireNonNull(clock, "clock");
        if (transactionTtl.isZero() || transactionTtl.isNegative()
                || transactionTtl.compareTo(Duration.ofMinutes(10)) > 0) {
            throw new IllegalArgumentException("SAML transaction TTL must be positive and at most 10 minutes");
        }
    }

    public StartedTransaction start(
            SamlProviderConfiguration provider,
            String browserCorrelationValue) {
        Objects.requireNonNull(provider, "provider");
        requireCorrelation(browserCorrelationValue);
        String relayState = randomToken();
        String requestId = "_" + randomToken();
        Instant createdAt = clock.instant();
        SamlAuthenticationTransaction transaction = new SamlAuthenticationTransaction(
                sha256(relayState),
                provider.tenantId(),
                provider.providerId(),
                provider.version(),
                requestId,
                provider.spEntityId(),
                provider.assertionConsumerServiceUrl(),
                sha256(browserCorrelationValue),
                createdAt,
                createdAt.plus(transactionTtl));
        stateStore.createTransaction(transaction);
        return new StartedTransaction(
                requestId,
                relayState,
                provider.tenantId(),
                provider.providerId(),
                provider.version(),
                createdAt,
                provider.idpSsoUrl(),
                provider.idpSsoBinding(),
                provider.spEntityId(),
                provider.assertionConsumerServiceUrl());
    }

    public Optional<SamlAuthenticationTransaction> findOutstanding(
            String tenantId,
            String providerId,
            long providerVersion,
            String relayState,
            String browserCorrelationValue) {
        requireOpaqueValue(relayState, "relayState");
        requireCorrelation(browserCorrelationValue);
        return stateStore.findOutstandingTransaction(
                tenantId, providerId, providerVersion,
                sha256(relayState), sha256(browserCorrelationValue));
    }

    /**
     * Call only after signature, issuer, destination, audience, recipient,
     * time, correlation and assertion-count checks have all succeeded.
     */
    public Optional<SamlAuthenticationTransaction> consumeValidatedResponse(
            String tenantId,
            String providerId,
            long providerVersion,
            String relayState,
            String browserCorrelationValue,
            String responseId,
            String assertionId) {
        requireOpaqueValue(relayState, "relayState");
        requireCorrelation(browserCorrelationValue);
        requireOpaqueValue(responseId, "responseId");
        requireOpaqueValue(assertionId, "assertionId");
        return stateStore.consumeValidatedResponse(
                tenantId,
                providerId,
                providerVersion,
                sha256(relayState),
                sha256(browserCorrelationValue),
                sha256(responseId),
                sha256(assertionId));
    }

    private String randomToken() {
        byte[] bytes = new byte[RANDOM_BYTES];
        secureRandom.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        java.util.Arrays.fill(bytes, (byte) 0);
        return token;
    }

    private static String sha256(String value) {
        try {
            return java.util.HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is unavailable", impossible);
        }
    }

    private static void requireCorrelation(String value) {
        if (value == null || value.length() < 32 || value.length() > 256) {
            throw new IllegalArgumentException("Browser correlation value is outside the allowed bounds");
        }
    }

    private static void requireOpaqueValue(String value, String field) {
        if (value == null || value.isBlank() || value.length() > 4096) {
            throw new IllegalArgumentException(field + " is required and bounded");
        }
    }

    public record StartedTransaction(
            String requestId,
            String relayState,
            String tenantId,
            String providerId,
            long providerVersion,
            Instant createdAt,
            java.net.URI idpSsoUrl,
            SamlProviderConfiguration.Binding idpSsoBinding,
            String spEntityId,
            java.net.URI assertionConsumerServiceUrl) {}
}
