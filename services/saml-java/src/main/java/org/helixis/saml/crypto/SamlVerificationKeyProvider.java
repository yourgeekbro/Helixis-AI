package org.helixis.saml.crypto;

import org.helixis.saml.registry.SamlProviderConfiguration;

/** Provider-neutral lookup bound to one immutable tenant/provider/version. */
public interface SamlVerificationKeyProvider {
    SamlVerificationKeySet resolveTrustedSigningKeys(SamlProviderConfiguration provider);
}
