package org.helixis.saml.crypto;

import org.helixis.saml.registry.SamlEncryptedIdentityHandoff;

/** Authenticated encryption boundary for the short-lived VerifiedIdentity handoff. */
public interface SamlIdentityEnvelopeCipher {

    SamlEncryptedIdentityHandoff encrypt(
            String handoffCodeDigest,
            String tenantId,
            String providerId,
            long providerVersion,
            String browserCorrelationDigest,
            byte[] verifiedIdentityPayload,
            java.time.Instant createdAt,
            java.time.Instant expiresAt);

    byte[] decrypt(SamlEncryptedIdentityHandoff handoff);
}
