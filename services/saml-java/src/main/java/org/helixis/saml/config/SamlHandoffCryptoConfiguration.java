package org.helixis.saml.config;

import org.helixis.saml.crypto.AesGcmSamlIdentityEnvelopeCipher;
import org.helixis.saml.crypto.SamlIdentityEnvelopeCipher;
import org.helixis.saml.crypto.SamlIdentityHandoffService;
import org.helixis.saml.crypto.SamlDataKeyWrappingProvider;
import org.helixis.saml.protocol.SamlVerifiedIdentitySerializer;
import org.helixis.saml.registry.SamlProtocolStateStore;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Activates identity handoff encryption only when the institution supplies an
 * explicit institution-approved data-key wrapping provider. No local or environment-key fallback is provided.
 */
@Configuration
@ConditionalOnProperty(prefix = "helixis.saml.crypto", name = "enabled", havingValue = "true")
@ConditionalOnBean(SamlDataKeyWrappingProvider.class)
public class SamlHandoffCryptoConfiguration {

    @Bean
    SamlIdentityEnvelopeCipher samlIdentityEnvelopeCipher(SamlDataKeyWrappingProvider keyWrapper) {
        return new AesGcmSamlIdentityEnvelopeCipher(keyWrapper);
    }

    @Bean
    SamlIdentityHandoffService samlIdentityHandoffService(
            SamlProtocolStateStore stateStore,
            SamlIdentityEnvelopeCipher envelopeCipher,
            SamlVerifiedIdentitySerializer serializer,
            SamlServiceProperties properties) {
        return new SamlIdentityHandoffService(stateStore, envelopeCipher, serializer, properties);
    }
}
