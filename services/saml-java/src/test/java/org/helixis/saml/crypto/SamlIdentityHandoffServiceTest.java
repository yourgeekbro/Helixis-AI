package org.helixis.saml.crypto;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;

import org.helixis.saml.protocol.SamlVerifiedIdentitySerializer;
import org.helixis.saml.registry.SamlAuthenticationTransaction;
import org.helixis.saml.registry.SamlEncryptedIdentityHandoff;
import org.helixis.saml.registry.SamlProtocolStateStore;
import org.junit.jupiter.api.Test;

class SamlIdentityHandoffServiceTest {

    private static final String HANDOFF_CODE = "H".repeat(43);
    private static final String BROWSER_CORRELATION = "B".repeat(43);
    private static final Instant NOW = Instant.parse("2027-01-01T00:00:00Z");

    @Test
    void consumeCopiesPlaintextEnvelopeThenClearsCipherOwnedResult() throws Exception {
        byte[] identityEnvelope = (
                "{\"schemaVersion\":1,\"tenantId\":\"tenant-a\","
                        + "\"identity\":{\"subject\":\"synthetic-subject\"}}")
                .getBytes(StandardCharsets.UTF_8);
        byte[] cipherResult = identityEnvelope.clone();
        SamlEncryptedIdentityHandoff stored = storedHandoff();
        SamlIdentityEnvelopeCipher cipher = new SamlIdentityEnvelopeCipher() {
            @Override
            public SamlEncryptedIdentityHandoff encrypt(
                    String handoffCodeDigest,
                    SamlAuthenticationTransaction transaction,
                    String browserCorrelationDigest,
                    byte[] verifiedIdentityPayload,
                    Instant createdAt,
                    Instant expiresAt) {
                throw new AssertionError("consume must not encrypt");
            }

            @Override
            public byte[] decrypt(SamlEncryptedIdentityHandoff handoff) {
                assertEquals(stored, handoff);
                return cipherResult;
            }
        };
        SamlProtocolStateStore stateStore = new ConsumingStateStore(stored);
        SamlIdentityHandoffService service = new SamlIdentityHandoffService(
                stateStore,
                cipher,
                new SamlVerifiedIdentitySerializer(),
                Duration.ofSeconds(60),
                new SecureRandom(),
                Clock.fixed(NOW, ZoneOffset.UTC));

        var consumed = service.consume(
                "tenant-a", "keycloak", 7, HANDOFF_CODE, BROWSER_CORRELATION).orElseThrow();

        assertArrayEquals(identityEnvelope, consumed.identityEnvelopeJson(),
                "the defensive handoff snapshot must preserve the decrypted payload");
        assertArrayEquals(new byte[cipherResult.length], cipherResult,
                "the service must clear the cipher-returned plaintext array after snapshot creation");

        consumed.clearIdentityEnvelopeJson();
        assertArrayEquals(new byte[identityEnvelope.length], consumed.identityEnvelopeJson(),
                "the explicit clear operation must erase the service-owned snapshot");
    }

    private static SamlEncryptedIdentityHandoff storedHandoff() throws Exception {
        return new SamlEncryptedIdentityHandoff(
                sha256(HANDOFF_CODE),
                "tenant-a",
                "keycloak",
                7,
                "_" + "R".repeat(43),
                "https://helixis.example.test/saml/sp",
                URI.create("https://helixis.example.test/api/auth/saml/acs"),
                sha256(BROWSER_CORRELATION),
                "synthetic-key-reference:v1",
                new byte[32],
                new byte[12],
                new byte[16],
                new byte[64],
                NOW,
                NOW.plusSeconds(60));
    }

    private static String sha256(String value) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256")
                .digest(value.getBytes(StandardCharsets.UTF_8));
        return java.util.HexFormat.of().formatHex(digest);
    }

    private static final class ConsumingStateStore implements SamlProtocolStateStore {
        private final SamlEncryptedIdentityHandoff handoff;

        private ConsumingStateStore(SamlEncryptedIdentityHandoff handoff) {
            this.handoff = handoff;
        }

        @Override
        public void createTransaction(SamlAuthenticationTransaction transaction) {
            throw new AssertionError("consume must not create a transaction");
        }

        @Override
        public Optional<SamlAuthenticationTransaction> findOutstandingTransaction(
                String tenantId, String providerId, long providerVersion,
                String stateDigest, String browserCorrelationDigest) {
            return Optional.empty();
        }

        @Override
        public Optional<SamlAuthenticationTransaction> consumeValidatedResponse(
                String tenantId, String providerId, long providerVersion,
                String stateDigest, String browserCorrelationDigest,
                String responseIdDigest, String assertionIdDigest) {
            return Optional.empty();
        }

        @Override
        public void createHandoff(SamlEncryptedIdentityHandoff value) {
            throw new AssertionError("consume must not create a handoff");
        }

        @Override
        public Optional<SamlEncryptedIdentityHandoff> consumeHandoff(
                String tenantId, String providerId, long providerVersion,
                String handoffCodeDigest, String browserCorrelationDigest) {
            assertEquals("tenant-a", tenantId);
            assertEquals("keycloak", providerId);
            assertEquals(7, providerVersion);
            assertEquals(sha256Unchecked(HANDOFF_CODE), handoffCodeDigest);
            assertEquals(sha256Unchecked(BROWSER_CORRELATION), browserCorrelationDigest);
            return Optional.of(handoff);
        }

        private static String sha256Unchecked(String value) {
            try {
                return sha256(value);
            } catch (Exception failure) {
                throw new AssertionError("SHA-256 must be available", failure);
            }
        }
    }
}
