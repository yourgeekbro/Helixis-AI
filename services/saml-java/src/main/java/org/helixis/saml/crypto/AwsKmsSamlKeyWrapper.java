package org.helixis.saml.crypto;

import java.util.Map;
import java.util.Objects;

import software.amazon.awssdk.core.SdkBytes;
import software.amazon.awssdk.services.kms.KmsClient;
import software.amazon.awssdk.services.kms.model.DecryptRequest;
import software.amazon.awssdk.services.kms.model.EncryptRequest;
import software.amazon.awssdk.services.kms.model.EncryptionAlgorithmSpec;

/**
 * Optional AWS KMS adapter. A stable KMS alias ARN is stored with each
 * handoff; decrypt relies on the ciphertext's original backing key, so alias
 * rotation does not invalidate short-lived outstanding handoffs.
 */
public final class AwsKmsSamlKeyWrapper implements SamlKmsKeyWrapper {

    private static final int AES_256_BYTES = 32;
    private static final int MAX_WRAPPED_KEY_BYTES = 4096;

    private final KmsClient kmsClient;
    private final String keyAliasArn;
    private final String backingKeyArnPrefix;

    public AwsKmsSamlKeyWrapper(KmsClient kmsClient, String keyAliasArn, String region) {
        this.kmsClient = Objects.requireNonNull(kmsClient, "kmsClient");
        if (keyAliasArn == null || !keyAliasArn.matches(
                "^arn:(aws|aws-us-gov|aws-cn):kms:[a-z0-9-]+:[0-9]{12}:alias/[A-Za-z0-9/_-]{1,256}$")) {
            throw new IllegalArgumentException("A full AWS KMS alias ARN is required");
        }
        String[] arnParts = keyAliasArn.split(":", 6);
        if (arnParts.length != 6 || !arnParts[3].equals(region)) {
            throw new IllegalArgumentException("KMS alias ARN region must match the configured AWS region");
        }
        this.keyAliasArn = keyAliasArn;
        this.backingKeyArnPrefix = String.join(":", arnParts[0], arnParts[1], arnParts[2],
                arnParts[3], arnParts[4], "key") + "/";
    }

    @Override
    public String currentKeyId() {
        return keyAliasArn;
    }

    @Override
    public byte[] wrap(
            String keyId,
            byte[] plaintextDataKey,
            Map<String, String> encryptionContext) {
        requireAlias(keyId);
        if (plaintextDataKey == null || plaintextDataKey.length != AES_256_BYTES) {
            throw new IllegalArgumentException("Only a 256-bit data key can be wrapped");
        }
        Map<String, String> context = requireContext(encryptionContext);
        try {
            var response = kmsClient.encrypt(EncryptRequest.builder()
                    .keyId(keyAliasArn)
                    .plaintext(SdkBytes.fromByteArray(plaintextDataKey))
                    .encryptionAlgorithm(EncryptionAlgorithmSpec.SYMMETRIC_DEFAULT)
                    .encryptionContext(context)
                    .build());
            if (!isExpectedBackingKey(response.keyId())) {
                throw new IllegalStateException("AWS KMS returned an unexpected backing key");
            }
            byte[] wrapped = response.ciphertextBlob().asByteArray();
            if (wrapped.length < 32 || wrapped.length > MAX_WRAPPED_KEY_BYTES) {
                java.util.Arrays.fill(wrapped, (byte) 0);
                throw new IllegalStateException("AWS KMS returned an invalid wrapped key size");
            }
            return wrapped;
        } catch (RuntimeException failure) {
            throw new IllegalStateException("AWS KMS data-key wrapping failed");
        }
    }

    @Override
    public byte[] unwrap(
            String keyId,
            byte[] wrappedDataKey,
            Map<String, String> encryptionContext) {
        requireAlias(keyId);
        if (wrappedDataKey == null || wrappedDataKey.length < 32
                || wrappedDataKey.length > MAX_WRAPPED_KEY_BYTES) {
            throw new IllegalArgumentException("Wrapped data key is outside the allowed bounds");
        }
        Map<String, String> context = requireContext(encryptionContext);
        try {
            var response = kmsClient.decrypt(DecryptRequest.builder()
                    .ciphertextBlob(SdkBytes.fromByteArray(wrappedDataKey))
                    .encryptionContext(context)
                    .build());
            if (!isExpectedBackingKey(response.keyId())) {
                throw new IllegalStateException("AWS KMS decrypted with an unexpected backing key");
            }
            byte[] plaintext = response.plaintext().asByteArray();
            if (plaintext.length != AES_256_BYTES) {
                java.util.Arrays.fill(plaintext, (byte) 0);
                throw new IllegalStateException("AWS KMS returned an invalid data key size");
            }
            return plaintext;
        } catch (RuntimeException failure) {
            throw new IllegalStateException("AWS KMS data-key unwrapping failed");
        }
    }

    private void requireAlias(String keyId) {
        if (!keyAliasArn.equals(keyId)) {
            throw new IllegalArgumentException("SAML handoff references an unapproved KMS alias");
        }
    }

    private boolean isExpectedBackingKey(String keyArn) {
        return keyArn != null && keyArn.startsWith(backingKeyArnPrefix)
                && keyArn.length() > backingKeyArnPrefix.length()
                && keyArn.substring(backingKeyArnPrefix.length()).matches("[A-Za-z0-9-]{16,128}");
    }

    private static Map<String, String> requireContext(Map<String, String> context) {
        if (context == null || context.size() != 5
                || !"helixis-saml-identity-handoff-v1".equals(context.get("purpose"))
                || !matchesHex(context.get("tenant_sha256"), 64)
                || context.get("provider_id") == null
                || !context.get("provider_id").matches("[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?")
                || context.get("provider_version") == null
                || !context.get("provider_version").matches("[1-9][0-9]{0,18}")
                || !matchesHex(context.get("handoff_digest"), 64)) {
            throw new IllegalArgumentException("SAML KMS encryption context is invalid");
        }
        return Map.copyOf(context);
    }

    private static boolean matchesHex(String value, int length) {
        return value != null && value.length() == length
                && value.matches("[a-f0-9]{" + length + "}");
    }
}
