package org.helixis.saml.crypto;

import java.security.PrivateKey;

/** Resolves an institution-managed SP request-signing key by exact provider version. */
public interface SamlRequestSigningKeyProvider {

    PrivateKey signingKey(String tenantId, String providerId, long providerVersion);
}
