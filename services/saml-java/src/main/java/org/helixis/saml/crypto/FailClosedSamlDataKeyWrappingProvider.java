package org.helixis.saml.crypto;

/** No-backend default for explicit composition and tests; always fails closed. */
public final class FailClosedSamlDataKeyWrappingProvider implements SamlDataKeyWrappingProvider {

    private static IllegalStateException unavailable() {
        return new IllegalStateException("SAML_HANDOFF_KEY_BACKEND_UNAVAILABLE");
    }

    @Override
    public SamlWrappedDataKey wrap(
            SamlDataKeyWrappingContext context,
            byte[] plaintextDataKey) {
        throw unavailable();
    }

    @Override
    public byte[] unwrap(
            SamlDataKeyWrappingContext context,
            SamlWrappedDataKey wrappedDataKey) {
        throw unavailable();
    }
}
