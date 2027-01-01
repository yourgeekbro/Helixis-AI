package org.helixis.saml.crypto;

import org.helixis.saml.registry.SamlEncryptedIdentityHandoff;
import org.helixis.saml.registry.SamlAuthenticationTransaction;

/** Authenticated encryption boundary for the short-lived VerifiedIdentity handoff. */
public interface SamlIdentityEnvelopeCipher {

    SamlEncryptedIdentityHandoff encrypt(
            String handoffCodeDigest,
            SamlAuthenticationTransaction transaction,
            String browserCorrelationDigest,
            byte[] verifiedIdentityPayload,
            java.time.Instant createdAt,
            java.time.Instant expiresAt);

    byte[] decrypt(SamlEncryptedIdentityHandoff handoff);
}
