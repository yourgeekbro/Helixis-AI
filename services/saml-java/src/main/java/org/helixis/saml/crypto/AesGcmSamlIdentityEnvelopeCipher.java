package org.helixis.saml.crypto;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Objects;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

import org.helixis.saml.registry.SamlAuthenticationTransaction;
import org.helixis.saml.registry.SamlEncryptedIdentityHandoff;

/**
 * AES-256-GCM envelope encryption. A fresh data key is generated for each
 * handoff and wrapped by the configured institution KMS/HSM adapter.
 */
public final class AesGcmSamlIdentityEnvelopeCipher implements SamlIdentityEnvelopeCipher {

    private static final int AES_KEY_BITS = 256;
    private static final int NONCE_BYTES = 12;
    private static final int TAG_BITS = 128;
    private static final int TAG_BYTES = TAG_BITS / 8;
    private static final int MAX_PLAINTEXT_BYTES = 16384;

    private final SamlKmsKeyWrapper keyWrapper;
    private final SecureRandom secureRandom;

    public AesGcmSamlIdentityEnvelopeCipher(SamlKmsKeyWrapper keyWrapper) {
        this.keyWrapper = Objects.requireNonNull(keyWrapper, "keyWrapper");
        this.secureRandom = new SecureRandom();
    }

    @Override
    public SamlEncryptedIdentityHandoff encrypt(
            String handoffCodeDigest,
            SamlAuthenticationTransaction transaction,
            String browserCorrelationDigest,
            byte[] verifiedIdentityPayload,
            Instant createdAt,
            Instant expiresAt) {
        Objects.requireNonNull(transaction, "transaction");
        Objects.requireNonNull(verifiedIdentityPayload, "verifiedIdentityPayload");
        if (verifiedIdentityPayload.length < 32 || verifiedIdentityPayload.length > MAX_PLAINTEXT_BYTES) {
            throw new IllegalArgumentException("Verified identity envelope is outside the allowed size");
        }

        byte[] dataKey = null;
        try {
            KeyGenerator generator = KeyGenerator.getInstance("AES");
            generator.init(AES_KEY_BITS, secureRandom);
            SecretKey generated = generator.generateKey();
            dataKey = generated.getEncoded();

            String keyId = Objects.requireNonNull(keyWrapper.currentKeyId(), "KMS key ID");
            byte[] wrappedKey = keyWrapper.wrap(
                    keyId, dataKey, kmsEncryptionContext(
                            transaction.tenantId(), transaction.providerId(),
                            transaction.providerVersion(), handoffCodeDigest));
            if (wrappedKey == null || wrappedKey.length < 32 || wrappedKey.length > 4096) {
                throw new IllegalStateException("KMS returned an invalid wrapped data key");
            }

            byte[] nonce = new byte[NONCE_BYTES];
            secureRandom.nextBytes(nonce);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(dataKey, "AES"),
                    new GCMParameterSpec(TAG_BITS, nonce));
            cipher.updateAAD(associatedData(
                    handoffCodeDigest,
                    transaction.tenantId(),
                    transaction.providerId(),
                    transaction.providerVersion(),
                    transaction.requestId(),
                    transaction.spEntityId(),
                    transaction.acsUrl().toString(),
                    browserCorrelationDigest,
                    keyId));
            byte[] ciphertextAndTag = cipher.doFinal(verifiedIdentityPayload);
            int ciphertextLength = ciphertextAndTag.length - TAG_BYTES;
            if (ciphertextLength < 32 || ciphertextLength > MAX_PLAINTEXT_BYTES) {
                throw new IllegalStateException("Encrypted identity envelope is outside the allowed size");
            }
            byte[] ciphertext = java.util.Arrays.copyOf(ciphertextAndTag, ciphertextLength);
            byte[] tag = java.util.Arrays.copyOfRange(
                    ciphertextAndTag, ciphertextLength, ciphertextAndTag.length);

            return new SamlEncryptedIdentityHandoff(
                    handoffCodeDigest,
                    transaction.tenantId(),
                    transaction.providerId(),
                    transaction.providerVersion(),
                    transaction.requestId(),
                    transaction.spEntityId(),
                    transaction.acsUrl(),
                    browserCorrelationDigest,
                    keyId,
                    wrappedKey,
                    nonce,
                    tag,
                    ciphertext,
                    createdAt,
                    expiresAt);
        } catch (GeneralSecurityException failure) {
            throw new IllegalStateException("Unable to encrypt SAML identity handoff", failure);
        } finally {
            if (dataKey != null) {
                java.util.Arrays.fill(dataKey, (byte) 0);
            }
        }
    }

    @Override
    public byte[] decrypt(SamlEncryptedIdentityHandoff handoff) {
        Objects.requireNonNull(handoff, "handoff");
        byte[] dataKey = null;
        try {
            dataKey = keyWrapper.unwrap(
                    handoff.encryptionKeyId(), handoff.wrappedDataKey(),
                    kmsEncryptionContext(
                            handoff.tenantId(), handoff.providerId(),
                            handoff.providerVersion(), handoff.handoffCodeDigest()));
            if (dataKey == null || dataKey.length != AES_KEY_BITS / 8) {
                throw new IllegalStateException("KMS returned an invalid AES data key");
            }
            byte[] ciphertext = handoff.encryptedIdentity();
            byte[] tag = handoff.authenticationTag();
            byte[] ciphertextAndTag = new byte[ciphertext.length + tag.length];
            System.arraycopy(ciphertext, 0, ciphertextAndTag, 0, ciphertext.length);
            System.arraycopy(tag, 0, ciphertextAndTag, ciphertext.length, tag.length);

            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(dataKey, "AES"),
                    new GCMParameterSpec(TAG_BITS, handoff.encryptionNonce()));
            cipher.updateAAD(associatedData(
                    handoff.handoffCodeDigest(),
                    handoff.tenantId(),
                    handoff.providerId(),
                    handoff.providerVersion(),
                    handoff.authnRequestId(),
                    handoff.spEntityId(),
                    handoff.acsUrl().toString(),
                    handoff.browserCorrelationDigest(),
                    handoff.encryptionKeyId()));
            return cipher.doFinal(ciphertextAndTag);
        } catch (GeneralSecurityException failure) {
            throw new IllegalStateException("SAML identity handoff authentication failed", failure);
        } finally {
            if (dataKey != null) {
                java.util.Arrays.fill(dataKey, (byte) 0);
            }
        }
    }

    private static java.util.Map<String, String> kmsEncryptionContext(
            String tenantId,
            String providerId,
            long providerVersion,
            String handoffDigest) {
        try {
            byte[] tenantHash = java.security.MessageDigest.getInstance("SHA-256")
                    .digest(tenantId.getBytes(StandardCharsets.UTF_8));
            String tenantDigest = java.util.HexFormat.of().formatHex(tenantHash);
            java.util.Arrays.fill(tenantHash, (byte) 0);
            return java.util.Map.of(
                    "purpose", "helixis-saml-identity-handoff-v1",
                    "tenant_sha256", tenantDigest,
                    "provider_id", providerId,
                    "provider_version", Long.toString(providerVersion),
                    "handoff_digest", handoffDigest);
        } catch (GeneralSecurityException failure) {
            throw new IllegalStateException("Unable to create KMS encryption context", failure);
        }
    }

    private static byte[] associatedData(
            String handoffDigest,
            String tenantId,
            String providerId,
            long providerVersion,
            String authnRequestId,
            String spEntityId,
            String acsUrl,
            String browserCorrelationDigest,
            String keyId) {
        try {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (DataOutputStream output = new DataOutputStream(bytes)) {
                writeField(output, handoffDigest);
                writeField(output, tenantId);
                writeField(output, providerId);
                output.writeLong(providerVersion);
                writeField(output, authnRequestId);
                writeField(output, spEntityId);
                writeField(output, acsUrl);
                writeField(output, browserCorrelationDigest);
                writeField(output, keyId);
            }
            return bytes.toByteArray();
        } catch (java.io.IOException impossible) {
            throw new IllegalStateException("Unable to construct identity envelope associated data", impossible);
        }
    }

    private static void writeField(DataOutputStream output, String value) throws java.io.IOException {
        byte[] encoded = value.getBytes(StandardCharsets.UTF_8);
        output.writeInt(encoded.length);
        output.write(encoded);
    }
}
