package org.helixis.saml.crypto;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

import org.helixis.saml.registry.SamlAuthenticationTransaction;
import org.helixis.saml.registry.SamlEncryptedIdentityHandoff;
import org.junit.jupiter.api.Test;

/**
 * Consumer-side contract tests for the provider-neutral handoff wrapping SPI.
 *
 * The in-memory providers below are deliberately non-cryptographic test
 * doubles. They prove scope/reference/failure behavior at the application
 * boundary; they are not key-wrapping implementations or production examples.
 */
class SamlDataKeyWrappingProviderConformanceTest {

    private static final SamlDataKeyWrappingContext EXPECTED_CONTEXT =
            new SamlDataKeyWrappingContext(
                    "tenant-a",
                    "keycloak",
                    7,
                    SamlDataKeyWrappingContext.Purpose.IDENTITY_HANDOFF);
    private static final byte[] IDENTITY_PAYLOAD =
            ("synthetic verified identity payload with enough bytes for the "
                    + "minimum encrypted-envelope length").getBytes(StandardCharsets.UTF_8);
    private static final Instant CREATED_AT = Instant.parse("2030-01-01T00:00:00Z");
    private static final Instant EXPIRES_AT = CREATED_AT.plusSeconds(60);

    @Test
    void unwrapUsesExactPersistedReferenceAndOriginalScopeAfterRotation() {
        var provider = new ScopedTestProvider(EXPECTED_CONTEXT);
        var cipher = new AesGcmSamlIdentityEnvelopeCipher(provider);
        SamlEncryptedIdentityHandoff handoff = encrypt(cipher);

        assertEquals("synthetic-test-key:v1", handoff.encryptionKeyId());
        provider.rotateTo("synthetic-test-key:v2");

        byte[] plaintext = cipher.decrypt(handoff);

        assertArrayEquals(IDENTITY_PAYLOAD, plaintext);
        assertEquals(EXPECTED_CONTEXT, provider.lastWrapContext);
        assertEquals(EXPECTED_CONTEXT, provider.lastUnwrapContext);
        assertEquals("synthetic-test-key:v1", provider.lastUnwrapReference,
                "historical unwrap must use the immutable reference stored with the ciphertext");
        assertEquals("synthetic-test-key:v2", provider.activeReference,
                "the fixture has rotated, but the old reference remains explicit");
    }

    @Test
    void revokedHistoricalReferenceFailsWithoutSubstitutingCurrentKey() {
        var provider = new ScopedTestProvider(EXPECTED_CONTEXT);
        var cipher = new AesGcmSamlIdentityEnvelopeCipher(provider);
        SamlEncryptedIdentityHandoff handoff = encrypt(cipher);

        provider.rotateTo("synthetic-test-key:v2");
        provider.revoke("synthetic-test-key:v1");

        IllegalStateException failure = assertThrows(
                IllegalStateException.class, () -> cipher.decrypt(handoff));

        assertTrue(failure.getMessage().contains("TEST_KEY_REFERENCE_REJECTED"));
        assertEquals("synthetic-test-key:v1", provider.lastUnwrapReference);
        assertEquals("synthetic-test-key:v2", provider.activeReference);
    }

    @Test
    void unknownReferenceFailsInsteadOfResolvingTheActiveKey() {
        var provider = new ScopedTestProvider(EXPECTED_CONTEXT);
        var cipher = new AesGcmSamlIdentityEnvelopeCipher(provider);
        SamlEncryptedIdentityHandoff original = encrypt(cipher);
        provider.rotateTo("synthetic-test-key:v2");

        SamlEncryptedIdentityHandoff altered = copy(
                original, original.tenantId(), original.providerId(),
                original.providerVersion(), "unknown-test-key:v99");

        IllegalStateException failure = assertThrows(
                IllegalStateException.class, () -> cipher.decrypt(altered));

        assertTrue(failure.getMessage().contains("TEST_KEY_REFERENCE_REJECTED"));
        assertEquals("unknown-test-key:v99", provider.lastUnwrapReference);
    }

    @Test
    void gcmAuthenticationRejectsScopeVersionAndKeyReferenceTampering() {
        var provider = new ScopeBlindTestProvider();
        var cipher = new AesGcmSamlIdentityEnvelopeCipher(provider);
        SamlEncryptedIdentityHandoff original = encrypt(cipher);

        // This intentionally over-permissive test double returns the same DEK
        // regardless of requested scope/reference. AES-GCM associated data must
        // independently prevent ciphertext substitution across these fields.
        assertThrows(IllegalStateException.class, () -> cipher.decrypt(copy(
                original, "tenant-b", original.providerId(),
                original.providerVersion(), original.encryptionKeyId())));
        assertThrows(IllegalStateException.class, () -> cipher.decrypt(copy(
                original, original.tenantId(), "other-provider",
                original.providerVersion(), original.encryptionKeyId())));
        assertThrows(IllegalStateException.class, () -> cipher.decrypt(copy(
                original, original.tenantId(), original.providerId(),
                original.providerVersion() + 1, original.encryptionKeyId())));
        assertThrows(IllegalStateException.class, () -> cipher.decrypt(copy(
                original, original.tenantId(), original.providerId(),
                original.providerVersion(), "synthetic-test-key:v2")));
    }

    @Test
    void unavailableBackendFailsAtTheCipherBoundaryForWrapAndUnwrap() {
        var availableForFixture = new AesGcmSamlIdentityEnvelopeCipher(
                new ScopedTestProvider(EXPECTED_CONTEXT));
        SamlEncryptedIdentityHandoff handoff = encrypt(availableForFixture);
        var unavailable = new AesGcmSamlIdentityEnvelopeCipher(
                new FailClosedSamlDataKeyWrappingProvider());

        assertThrows(IllegalStateException.class, () -> encrypt(unavailable));
        assertThrows(IllegalStateException.class, () -> unavailable.decrypt(handoff));
    }

    @Test
    void backendReturningNonAes256DataKeyCannotReleaseIdentity() {
        var creator = new AesGcmSamlIdentityEnvelopeCipher(
                new ScopedTestProvider(EXPECTED_CONTEXT));
        SamlEncryptedIdentityHandoff handoff = encrypt(creator);
        SamlDataKeyWrappingProvider invalidKeyProvider = new SamlDataKeyWrappingProvider() {
            @Override
            public SamlWrappedDataKey wrap(
                    SamlDataKeyWrappingContext context, byte[] plaintextDataKey) {
                throw new AssertionError("decrypt must not invoke wrap");
            }

            @Override
            public byte[] unwrap(
                    SamlDataKeyWrappingContext context, SamlWrappedDataKey wrappedDataKey) {
                assertEquals(EXPECTED_CONTEXT, context);
                return new byte[16];
            }
        };

        IllegalStateException failure = assertThrows(
                IllegalStateException.class,
                () -> new AesGcmSamlIdentityEnvelopeCipher(invalidKeyProvider).decrypt(handoff));

        assertTrue(failure.getMessage().contains("invalid AES data key"));
    }

    @Test
    void wrapProviderInputBufferIsClearedAfterSuccessfulCall() {
        byte[][] observedInput = new byte[1][];
        SamlDataKeyWrappingProvider provider = new SamlDataKeyWrappingProvider() {
            @Override
            public SamlWrappedDataKey wrap(
                    SamlDataKeyWrappingContext context, byte[] plaintextDataKey) {
                assertEquals(EXPECTED_CONTEXT, context);
                observedInput[0] = plaintextDataKey;
                return new SamlWrappedDataKey("synthetic-buffer-key:v1", new byte[32]);
            }

            @Override
            public byte[] unwrap(
                    SamlDataKeyWrappingContext context, SamlWrappedDataKey wrappedDataKey) {
                throw new AssertionError("encrypt must not invoke unwrap");
            }
        };

        encrypt(new AesGcmSamlIdentityEnvelopeCipher(provider));

        assertArrayEquals(new byte[32], observedInput[0],
                "the caller must clear the borrowed wrap buffer after success");
    }

    @Test
    void wrapProviderInputBufferIsClearedWhenProviderThrows() {
        byte[][] observedInput = new byte[1][];
        SamlDataKeyWrappingProvider provider = new SamlDataKeyWrappingProvider() {
            @Override
            public SamlWrappedDataKey wrap(
                    SamlDataKeyWrappingContext context, byte[] plaintextDataKey) {
                observedInput[0] = plaintextDataKey;
                throw new IllegalStateException("TEST_WRAP_DENIED");
            }

            @Override
            public byte[] unwrap(
                    SamlDataKeyWrappingContext context, SamlWrappedDataKey wrappedDataKey) {
                throw new AssertionError("encrypt must not invoke unwrap");
            }
        };

        assertThrows(IllegalStateException.class,
                () -> encrypt(new AesGcmSamlIdentityEnvelopeCipher(provider)));

        assertArrayEquals(new byte[32], observedInput[0],
                "the caller must clear the borrowed wrap buffer after failure");
    }

    @Test
    void unwrapReturnedDataKeyBufferIsClearedAfterSuccessfulDecrypt() {
        var provider = new ScopedTestProvider(EXPECTED_CONTEXT);
        var cipher = new AesGcmSamlIdentityEnvelopeCipher(provider);
        SamlEncryptedIdentityHandoff handoff = encrypt(cipher);

        assertArrayEquals(IDENTITY_PAYLOAD, cipher.decrypt(handoff));
        assertArrayEquals(new byte[32], provider.lastUnwrapOutput,
                "the caller must clear the provider-owned return buffer after success");
    }

    @Test
    void unwrapReturnedDataKeyBufferIsClearedWhenGcmAuthenticationFails() {
        var provider = new ScopedTestProvider(EXPECTED_CONTEXT);
        var cipher = new AesGcmSamlIdentityEnvelopeCipher(provider);
        SamlEncryptedIdentityHandoff original = encrypt(cipher);
        byte[] corruptedCiphertext = original.encryptedIdentity();
        corruptedCiphertext[0] ^= 0x01;
        SamlEncryptedIdentityHandoff corrupted = withCiphertext(original, corruptedCiphertext);

        assertThrows(IllegalStateException.class, () -> cipher.decrypt(corrupted));
        assertArrayEquals(new byte[32], provider.lastUnwrapOutput,
                "the caller must clear the unwrapped key even when GCM authentication fails");
    }

    private static SamlEncryptedIdentityHandoff encrypt(AesGcmSamlIdentityEnvelopeCipher cipher) {
        return cipher.encrypt(
                "c".repeat(64),
                transaction(),
                "d".repeat(64),
                IDENTITY_PAYLOAD,
                CREATED_AT,
                EXPIRES_AT);
    }

    private static SamlAuthenticationTransaction transaction() {
        return new SamlAuthenticationTransaction(
                "a".repeat(64),
                "tenant-a",
                "keycloak",
                7,
                "_" + "R".repeat(43),
                "https://helixis.example.test/saml",
                URI.create("https://helixis.example.test/api/auth/saml/acs/tenant-a/keycloak"),
                "b".repeat(64),
                CREATED_AT.minusSeconds(10),
                CREATED_AT.plusSeconds(300));
    }

    private static SamlEncryptedIdentityHandoff withCiphertext(
            SamlEncryptedIdentityHandoff original,
            byte[] ciphertext) {
        return new SamlEncryptedIdentityHandoff(
                original.handoffCodeDigest(),
                original.tenantId(),
                original.providerId(),
                original.providerVersion(),
                original.authnRequestId(),
                original.spEntityId(),
                original.acsUrl(),
                original.browserCorrelationDigest(),
                original.encryptionKeyId(),
                original.wrappedDataKey(),
                original.encryptionNonce(),
                original.authenticationTag(),
                ciphertext,
                original.createdAt(),
                original.expiresAt());
    }

    private static SamlEncryptedIdentityHandoff copy(
            SamlEncryptedIdentityHandoff original,
            String tenantId,
            String providerId,
            long providerVersion,
            String keyReference) {
        return new SamlEncryptedIdentityHandoff(
                original.handoffCodeDigest(),
                tenantId,
                providerId,
                providerVersion,
                original.authnRequestId(),
                original.spEntityId(),
                original.acsUrl(),
                original.browserCorrelationDigest(),
                keyReference,
                original.wrappedDataKey(),
                original.encryptionNonce(),
                original.authenticationTag(),
                original.encryptedIdentity(),
                original.createdAt(),
                original.expiresAt());
    }

    /**
     * Non-cryptographic in-memory fixture that models immutable key versions,
     * exact operation scope, rotation and revocation. Never use in production.
     */
    private static final class ScopedTestProvider implements SamlDataKeyWrappingProvider {
        private final SamlDataKeyWrappingContext expectedContext;
        private final Map<String, byte[]> dataKeys = new HashMap<>();
        private final Map<String, byte[]> wrappingTokens = new HashMap<>();
        private final Set<String> revokedReferences = new HashSet<>();
        private String activeReference = "synthetic-test-key:v1";
        private String lastUnwrapReference;
        private SamlDataKeyWrappingContext lastWrapContext;
        private SamlDataKeyWrappingContext lastUnwrapContext;
        private byte[] lastUnwrapOutput;
        private long sequence;

        private ScopedTestProvider(SamlDataKeyWrappingContext expectedContext) {
            this.expectedContext = expectedContext;
        }

        @Override
        public SamlWrappedDataKey wrap(
                SamlDataKeyWrappingContext context, byte[] plaintextDataKey) {
            requireContext(context);
            if (plaintextDataKey == null || plaintextDataKey.length != 32) {
                throw new IllegalStateException("TEST_INVALID_DATA_KEY");
            }
            lastWrapContext = context;
            byte[] token = token(activeReference + ":" + (++sequence));
            dataKeys.put(activeReference, plaintextDataKey.clone());
            wrappingTokens.put(activeReference, token.clone());
            return new SamlWrappedDataKey(activeReference, token);
        }

        @Override
        public byte[] unwrap(
                SamlDataKeyWrappingContext context, SamlWrappedDataKey wrappedDataKey) {
            lastUnwrapContext = context;
            lastUnwrapReference = wrappedDataKey.keyReference();
            requireContext(context);
            String reference = wrappedDataKey.keyReference();
            byte[] storedKey = dataKeys.get(reference);
            byte[] storedToken = wrappingTokens.get(reference);
            if (revokedReferences.contains(reference)
                    || storedKey == null
                    || storedToken == null
                    || !MessageDigest.isEqual(storedToken, wrappedDataKey.wrappedKey())) {
                throw new IllegalStateException("TEST_KEY_REFERENCE_REJECTED");
            }
            lastUnwrapOutput = storedKey.clone();
            return lastUnwrapOutput;
        }

        private void requireContext(SamlDataKeyWrappingContext context) {
            if (!expectedContext.equals(context)) {
                throw new IllegalStateException("TEST_KEY_SCOPE_REJECTED");
            }
        }

        private void rotateTo(String immutableReference) {
            activeReference = immutableReference;
        }

        private void revoke(String immutableReference) {
            revokedReferences.add(immutableReference);
        }
    }

    /**
     * Deliberately scope-blind fixture used only to prove that AES-GCM
     * associated data independently binds tenant/provider/version/reference.
     */
    private static final class ScopeBlindTestProvider implements SamlDataKeyWrappingProvider {
        private byte[] dataKey;
        private String reference;

        @Override
        public SamlWrappedDataKey wrap(
                SamlDataKeyWrappingContext context, byte[] plaintextDataKey) {
            dataKey = plaintextDataKey.clone();
            reference = "synthetic-test-key:v1";
            return new SamlWrappedDataKey(reference, token("scope-blind-test-token"));
        }

        @Override
        public byte[] unwrap(
                SamlDataKeyWrappingContext context, SamlWrappedDataKey wrappedDataKey) {
            if (dataKey == null) {
                throw new IllegalStateException("TEST_KEY_NOT_INITIALIZED");
            }
            return dataKey.clone();
        }
    }

    private static byte[] token(String value) {
        try {
            return MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8));
        } catch (Exception impossible) {
            throw new IllegalStateException("SHA-256 unavailable in test runtime", impossible);
        }
    }
}
