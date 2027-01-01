package org.helixis.saml.crypto;

/**
 * Vendor-neutral operation boundary for protecting per-handoff AES data keys.
 * Implementations select and authorize an institution-approved key using the
 * exact tenant, provider, configuration version and purpose context.
 *
 * wrap returns an opaque immutable key-version reference with ciphertext.
 * unwrap must use that exact reference, never a mutable alias or a "current"
 * key fallback. Neither operation may expose or persist a KEK in this process.
 */
public interface SamlDataKeyWrappingProvider {

    SamlWrappedDataKey wrap(
            SamlDataKeyWrappingContext context,
            byte[] plaintextDataKey);

    byte[] unwrap(
            SamlDataKeyWrappingContext context,
            SamlWrappedDataKey wrappedDataKey);
}
