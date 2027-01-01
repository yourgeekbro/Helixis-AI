package org.helixis.saml.config;

import org.opensaml.core.config.InitializationService;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Initializes OpenSAML once at application startup; failure prevents service startup. */
@Configuration(proxyBeanMethods = false)
public class OpenSamlBootstrapConfiguration {

    @Bean
    ApplicationRunner initializeOpenSaml() {
        return arguments -> InitializationService.initialize();
    }
}
