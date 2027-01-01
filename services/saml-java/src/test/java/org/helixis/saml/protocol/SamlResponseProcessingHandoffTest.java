package org.helixis.saml.protocol;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.security.Key;
import java.security.KeyStore;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import javax.crypto.Cipher;

import org.helixis.saml.config.SamlServiceProperties;
import org.helixis.saml.crypto.AesGcmSamlIdentityEnvelopeCipher;
import org.helixis.saml.crypto.SamlIdentityHandoffService;
import org.helixis.saml.crypto.SamlDataKeyWrappingContext;
import org.helixis.saml.crypto.SamlDataKeyWrappingProvider;
import org.helixis.saml.crypto.SamlWrappedDataKey;
import org.helixis.saml.protocol.SyntheticSamlFixtures.SignatureMode;
import org.helixis.saml.registry.SamlAuthenticationTransaction;
import org.helixis.saml.registry.SamlAuthenticationTransactionService;
import org.helixis.saml.registry.SamlEncryptedIdentityHandoff;
import org.helixis.saml.registry.SamlProtocolStateStore;
import org.helixis.saml.registry.SamlProviderRegistry;
import org.junit.jupiter.api.BeforeAll;
import org.opensaml.core.config.InitializationService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;

class SamlResponseProcessingHandoffTest {
    private static SyntheticSamlFixtures fixtures;

    @BeforeAll
    static void setUp() throws Exception {
        // Each test class must initialize OpenSAML independently; relying on
        // another test class's execution order makes the suite nondeterministic.
        InitializationService.initialize();
        fixtures = SyntheticSamlFixtures.create();
    }

    @Test
    void validatesResponseConsumesReplayStateAndIssuesBrowserBoundOneTimeHandoff() throws Exception {
        var properties = new SamlServiceProperties(
                true, 262144, 196608, Duration.ofMinutes(5), Duration.ofSeconds(60));
        var store = new InMemorySamlProtocolStateStore();
        var transactions = new SamlAuthenticationTransactionService(store, properties);
        String browserCorrelation = "b".repeat(43);
        var started = transactions.start(fixtures.provider(), browserCorrelation);
        var outstanding = transactions.findOutstanding(
                SyntheticSamlFixtures.TENANT_ID, SyntheticSamlFixtures.PROVIDER_ID,
                fixtures.provider().version(), started.relayState(), browserCorrelation).orElseThrow();

        var handoffService = new SamlIdentityHandoffService(
                store,
                new AesGcmSamlIdentityEnvelopeCipher(new RsaTestKeyWrapper(fixtures)),
                new SamlVerifiedIdentitySerializer(),
                properties);
        DefaultListableBeanFactory beanFactory = new DefaultListableBeanFactory();
        beanFactory.registerSingleton("samlIdentityHandoffService", handoffService);
        ObjectProvider<SamlIdentityHandoffService> handoffProvider =
                beanFactory.getBeanProvider(SamlIdentityHandoffService.class);

        SamlProviderRegistry registry = (tenantId, providerId) ->
                SyntheticSamlFixtures.TENANT_ID.equals(tenantId)
                        && SyntheticSamlFixtures.PROVIDER_ID.equals(providerId)
                        ? Optional.of(fixtures.provider()) : Optional.empty();
        var service = new SamlResponseProcessingService(
                registry,
                new SamlPostBindingDecoder(properties),
                transactions,
                new HardenedSamlXmlParser(properties),
                new SamlResponseSignatureVerifier(
                        new org.helixis.saml.crypto.SamlVerificationCertificateResolver(
                                fixtures::verificationKeySet)),
                new SamlResponseSemanticValidator(),
                handoffProvider,
                Clock.systemUTC());

        Instant now = Instant.now();
        byte[] signedXml = fixtures.responseXml(
                outstanding, now, SignatureMode.ASSERTION, null, null, null, null);
        String form = "SAMLResponse=" + java.net.URLEncoder.encode(
                Base64.getEncoder().encodeToString(signedXml), StandardCharsets.UTF_8)
                + "&RelayState=" + java.net.URLEncoder.encode(started.relayState(), StandardCharsets.UTF_8);
        var result = service.processPostResponse(
                SyntheticSamlFixtures.TENANT_ID, SyntheticSamlFixtures.PROVIDER_ID,
                browserCorrelation, form.getBytes(StandardCharsets.UTF_8));

        assertEquals(fixtures.provider().version(), result.providerVersion());
        assertTrue(result.oneTimeHandoffCode().matches("[A-Za-z0-9_-]{43}"));

        assertTrue(handoffService.consume(
                SyntheticSamlFixtures.TENANT_ID, SyntheticSamlFixtures.PROVIDER_ID,
                result.providerVersion(), result.oneTimeHandoffCode(), "c".repeat(43)).isEmpty(),
                "a different browser correlation must not consume the handoff");

        var consumed = handoffService.consume(
                SyntheticSamlFixtures.TENANT_ID, SyntheticSamlFixtures.PROVIDER_ID,
                result.providerVersion(), result.oneTimeHandoffCode(), browserCorrelation).orElseThrow();
        String envelope = new String(consumed.identityEnvelopeJson(), StandardCharsets.UTF_8);
        assertTrue(envelope.contains("\"issuer\":\"" + SyntheticSamlFixtures.IDP_ENTITY + "\""));
        assertTrue(envelope.contains("\"displayName\":\"Federated user\""));
        assertFalse(envelope.contains("tenant-admin"));
        assertFalse(envelope.contains("clinical.patient_context.read"));
        assertTrue(handoffService.consume(
                SyntheticSamlFixtures.TENANT_ID, SyntheticSamlFixtures.PROVIDER_ID,
                result.providerVersion(), result.oneTimeHandoffCode(), browserCorrelation).isEmpty(),
                "a handoff code must be one-time");

        assertTrue(assertThrows(IllegalArgumentException.class, () ->
                service.processPostResponse(
                        SyntheticSamlFixtures.TENANT_ID, SyntheticSamlFixtures.PROVIDER_ID,
                        browserCorrelation, form.getBytes(StandardCharsets.UTF_8))) != null,
                "the consumed request cannot be replayed");
    }

    private static final class RsaTestKeyWrapper implements SamlDataKeyWrappingProvider {
        private final SyntheticSamlFixtures fixtures;

        private RsaTestKeyWrapper(SyntheticSamlFixtures fixtures) {
            this.fixtures = fixtures;
        }

        @Override
        public SamlWrappedDataKey wrap(SamlDataKeyWrappingContext context, byte[] plaintextDataKey) {
            requireHandoffContext(context);
            try {
                Cipher cipher = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
                cipher.init(Cipher.ENCRYPT_MODE, fixtures.certificate().getPublicKey());
                return new SamlWrappedDataKey(
                        "ephemeral-test-key:v1", cipher.doFinal(plaintextDataKey));
            } catch (Exception failure) {
                throw new IllegalStateException("Synthetic test data-key wrap failed", failure);
            }
        }

        @Override
        public byte[] unwrap(SamlDataKeyWrappingContext context, SamlWrappedDataKey wrappedDataKey) {
            requireHandoffContext(context);
            if (!"ephemeral-test-key:v1".equals(wrappedDataKey.keyReference())) {
                throw new IllegalStateException("Unexpected synthetic test key reference");
            }
            try {
                java.security.PrivateKey privateKey = fixtures.privateKey();
                Cipher cipher = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
                cipher.init(Cipher.DECRYPT_MODE, privateKey);
                return cipher.doFinal(wrappedDataKey.wrappedKey());
            } catch (Exception failure) {
                throw new IllegalStateException("Synthetic test data-key unwrap failed", failure);
            }
        }

        private void requireHandoffContext(SamlDataKeyWrappingContext context) {
            assertEquals(SyntheticSamlFixtures.TENANT_ID, context.tenantId());
            assertEquals(SyntheticSamlFixtures.PROVIDER_ID, context.providerId());
            assertEquals(fixtures.provider().version(), context.providerVersion());
            assertEquals(SamlDataKeyWrappingContext.Purpose.IDENTITY_HANDOFF, context.purpose());
        }
    }

    private static final class InMemorySamlProtocolStateStore implements SamlProtocolStateStore {
        private final Map<String, SamlAuthenticationTransaction> transactions = new HashMap<>();
        private final Map<String, SamlEncryptedIdentityHandoff> handoffs = new HashMap<>();
        private final Set<String> responseReplay = new HashSet<>();
        private final Set<String> assertionReplay = new HashSet<>();

        @Override
        public synchronized void createTransaction(SamlAuthenticationTransaction transaction) {
            if (transactions.putIfAbsent(transaction.stateDigest(), transaction) != null) {
                throw new IllegalStateException("duplicate synthetic RelayState digest");
            }
        }

        @Override
        public synchronized Optional<SamlAuthenticationTransaction> findOutstandingTransaction(
                String tenantId, String providerId, long providerVersion,
                String stateDigest, String browserCorrelationDigest) {
            SamlAuthenticationTransaction value = transactions.get(stateDigest);
            if (value == null || !value.tenantId().equals(tenantId)
                    || !value.providerId().equals(providerId)
                    || value.providerVersion() != providerVersion
                    || !value.browserCorrelationDigest().equals(browserCorrelationDigest)
                    || !value.expiresAt().isAfter(Instant.now())) {
                return Optional.empty();
            }
            return Optional.of(value);
        }

        @Override
        public synchronized Optional<SamlAuthenticationTransaction> consumeValidatedResponse(
                String tenantId, String providerId, long providerVersion,
                String stateDigest, String browserCorrelationDigest,
                String responseIdDigest, String assertionIdDigest) {
            Optional<SamlAuthenticationTransaction> found = findOutstandingTransaction(
                    tenantId, providerId, providerVersion, stateDigest, browserCorrelationDigest);
            if (found.isEmpty() || responseReplay.contains(responseIdDigest)
                    || assertionReplay.contains(assertionIdDigest)) {
                return Optional.empty();
            }
            responseReplay.add(responseIdDigest);
            assertionReplay.add(assertionIdDigest);
            transactions.remove(stateDigest);
            return found;
        }

        @Override
        public synchronized void createHandoff(SamlEncryptedIdentityHandoff handoff) {
            if (handoffs.putIfAbsent(handoff.handoffCodeDigest(), handoff) != null) {
                throw new IllegalStateException("duplicate synthetic handoff digest");
            }
        }

        @Override
        public synchronized Optional<SamlEncryptedIdentityHandoff> consumeHandoff(
                String tenantId, String providerId, long providerVersion,
                String handoffCodeDigest, String browserCorrelationDigest) {
            SamlEncryptedIdentityHandoff handoff = handoffs.get(handoffCodeDigest);
            if (handoff == null || !handoff.tenantId().equals(tenantId)
                    || !handoff.providerId().equals(providerId)
                    || handoff.providerVersion() != providerVersion
                    || !handoff.browserCorrelationDigest().equals(browserCorrelationDigest)
                    || !handoff.expiresAt().isAfter(Instant.now())) {
                return Optional.empty();
            }
            handoffs.remove(handoffCodeDigest);
            return Optional.of(handoff);
        }
    }
}
