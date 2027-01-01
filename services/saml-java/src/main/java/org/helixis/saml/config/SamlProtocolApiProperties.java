package org.helixis.saml.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "helixis.saml.protocol-api")
public record SamlProtocolApiProperties(
        boolean enabled,
        boolean mtlsEnabled,
        String expectedClientUriSan,
        int maxFormBodyBytes) {

    public SamlProtocolApiProperties {
        if (maxFormBodyBytes < 1024 || maxFormBodyBytes > 1_048_576) {
            throw new IllegalArgumentException("SAML protocol form-body limit must be 1 KiB..1 MiB");
        }
        if (enabled && !mtlsEnabled) {
            throw new IllegalArgumentException("SAML protocol API cannot be enabled without mutual TLS");
        }
        if (enabled && (expectedClientUriSan == null
                || !expectedClientUriSan.matches("spiffe://[A-Za-z0-9._:/-]{1,200}"))) {
            throw new IllegalArgumentException(
                    "SAML protocol API requires one exact SPIFFE URI SAN workload identity");
        }
    }
}
