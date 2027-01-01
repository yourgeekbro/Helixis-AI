package org.helixis.saml.config;

import org.helixis.saml.crypto.AesGcmSamlIdentityEnvelopeCipher;
import org.helixis.saml.crypto.SamlIdentityEnvelopeCipher;
import org.helixis.saml.crypto.SamlIdentityHandoffService;
import org.helixis.saml.crypto.SamlKmsKeyWrapper;
import org.helixis.saml.registry.SamlProtocolStateStore;
import org.helixis.saml.protocol.SamlVerifiedIdentitySerializer;
import org.helixis.saml.protocol.SamlVerifiedIdentitySerializer;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Enables encrypted identity handoffs only when an explicit institution KMS
 * adapter is present and the operator enables the feature.
 */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(prefix = "helixis.saml.crypto", name = "enabled", havingValue = "true")
public class SamlIdentityEnvelopeConfiguration {

    @Bean
    SamlIdentityEnvelopeCipher samlIdentityEnvelopeCipher(SamlKmsKeyWrapper keyWrapper) {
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
