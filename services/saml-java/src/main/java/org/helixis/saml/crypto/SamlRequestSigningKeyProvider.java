package org.helixis.saml.crypto;

/**
 * Institution-managed, non-exportable SP request-signing boundary. The adapter
 * resolves the exact tenant/provider/configuration-version key and performs
 * SHA256withRSA signing inside the approved KMS/HSM. Private key bytes must
 * never leave the cryptographic boundary or be persisted by this service.
 */
public interface SamlRequestSigningKeyProvider {

    /**
     * Sign the exact HTTP-Redirect binding query bytes using RSA-SHA256.
     * Implementations must reject keys below 2048 bits and unknown versions.
     */
    byte[] signRedirectQuery(
            String tenantId,
            String providerId,
            long providerVersion,
            byte[] signingInput);
}
