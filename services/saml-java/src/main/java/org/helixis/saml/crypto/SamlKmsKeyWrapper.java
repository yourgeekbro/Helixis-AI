package org.helixis.saml.crypto;

/**
 * Adapter to the institution's KMS/HSM. Implementations must use authenticated
 * key wrapping and permit only approved key IDs/versions. No software fallback
 * or key material is stored in the application repository.
 */
public interface SamlKmsKeyWrapper {

    String currentKeyId();

    byte[] wrap(String keyId, byte[] plaintextDataKey, java.util.Map<String, String> encryptionContext);

    byte[] unwrap(String keyId, byte[] wrappedDataKey, java.util.Map<String, String> encryptionContext);
}
