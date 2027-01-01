package org.helixis.saml.crypto;

import java.util.Objects;

/**
 * Result of one authenticated data-key wrap. keyReference is opaque and must
 * identify an immutable key version; it is not a mutable alias or secret.
 */
public record SamlWrappedDataKey(String keyReference, byte[] wrappedKey) {

    public SamlWrappedDataKey {
        if (keyReference == null || keyReference.isBlank()
                || !keyReference.equals(keyReference.trim())
                || keyReference.length() > 128
                || keyReference.chars().anyMatch(Character::isISOControl)) {
            throw new IllegalArgumentException("SAML wrapped-key reference is invalid");
        }
        wrappedKey = Objects.requireNonNull(wrappedKey, "wrappedKey").clone();
        if (wrappedKey.length < 32 || wrappedKey.length > 4096) {
            throw new IllegalArgumentException("SAML wrapped data key is outside the allowed bounds");
        }
    }

    @Override
    public byte[] wrappedKey() {
        return wrappedKey.clone();
    }
}
