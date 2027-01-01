package org.helixis.saml.crypto;

/**
 * Explicit no-backend implementation for tests and fail-closed composition.
 * It is deliberately not a Spring component: the handoff crypto configuration
 * must activate only when an approved institution adapter is supplied.
 */
public final class FailClosedSamlKmsKeyWrapper implements SamlKmsKeyWrapper {

    private static IllegalStateException unavailable() {
        return new IllegalStateException("SAML_HANDOFF_KEY_BACKEND_UNAVAILABLE");
    }

    @Override
    public String currentKeyId() {
        throw unavailable();
    }

    @Override
    public byte[] wrap(String keyId, byte[] plaintextDataKey) {
        throw unavailable();
    }

    @Override
    public byte[] unwrap(String keyId, byte[] wrappedDataKey) {
        throw unavailable();
    }
}
