package org.helixis.saml.crypto;

/**
 * Vendor-neutral operation boundary for protecting per-handoff AES data keys.
 * Implementations select and authorize an institution-approved key using the
 * exact tenant, provider, configuration version and purpose context.
 *
 * wrap returns an opaque immutable key-version reference with ciphertext.
 * unwrap must use that exact reference, never a mutable alias or a "current"
 * key fallback. Neither operation may expose or persist a KEK in this process.
 *
 * <p>Buffer ownership is deliberately asymmetric:
 * <ul>
 *   <li>The plaintextDataKey passed to {@link #wrap} is a borrowed, read-only
 *       buffer. The provider must not mutate or retain it, and must clear any
 *       internal plaintext copy as soon as the wrap operation completes or
 *       fails. The caller clears the borrowed buffer after the call returns or
 *       throws.</li>
 *   <li>The byte[] returned by {@link #unwrap} transfers ownership to the
 *       caller. It must be a fresh, mutable 32-byte buffer, not a shared or
 *       provider-owned internal array. The caller clears it after the
 *       cryptographic operation succeeds or fails.</li>
 * </ul>
 * Implementations must not log, serialize, cache or otherwise retain plaintext
 * data-key bytes beyond the bounded operation. These requirements apply to
 * both successful and exceptional paths.
 */
public interface SamlDataKeyWrappingProvider {

    /**
     * Wrap a borrowed AES-256 data-key buffer. The caller clears
     * {@code plaintextDataKey} after this method completes or throws.
     */
    SamlWrappedDataKey wrap(
            SamlDataKeyWrappingContext context,
            byte[] plaintextDataKey);

    /**
     * Unwrap the exact immutable reference. Ownership of the returned
     * 32-byte buffer transfers to the caller, which clears it after use.
     */
    byte[] unwrap(
            SamlDataKeyWrappingContext context,
            SamlWrappedDataKey wrappedDataKey);
}
