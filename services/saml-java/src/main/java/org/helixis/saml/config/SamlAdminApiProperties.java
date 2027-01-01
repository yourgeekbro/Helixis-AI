package org.helixis.saml.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "helixis.saml.admin-api")
public record SamlAdminApiProperties(
        boolean enabled,
        boolean mtlsEnabled,
        String expectedClientUriSan) {

    public SamlAdminApiProperties {
        if (enabled && !mtlsEnabled) {
            throw new IllegalArgumentException("SAML admin API cannot be enabled without mutual TLS");
        }
        if (enabled && (expectedClientUriSan == null
                || !expectedClientUriSan.matches("spiffe://[A-Za-z0-9._:/-]{1,200}"))) {
            throw new IllegalArgumentException(
                    "SAML admin API requires one exact SPIFFE URI SAN workload identity");
        }
    }
}
