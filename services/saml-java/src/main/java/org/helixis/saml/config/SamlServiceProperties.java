package org.helixis.saml.config;

import java.time.Duration;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;

@Validated
@ConfigurationProperties(prefix = "helixis.saml")
public record SamlServiceProperties(
        boolean enabled,
        @Min(1024) @Max(1_048_576) int maxFormBodyBytes,
        @Min(1024) @Max(786_432) int maxXmlBytes,
        @NotNull Duration transactionTtl,
        @NotNull Duration handoffTtl) {

    public SamlServiceProperties {
        if (maxXmlBytes > maxFormBodyBytes) {
            throw new IllegalArgumentException("maxXmlBytes must not exceed maxFormBodyBytes");
        }
        if (transactionTtl.isNegative() || transactionTtl.isZero()
                || transactionTtl.compareTo(Duration.ofMinutes(10)) > 0) {
            throw new IllegalArgumentException("transactionTtl must be in (0, 10 minutes]");
        }
        if (handoffTtl.isNegative() || handoffTtl.isZero()
                || handoffTtl.compareTo(Duration.ofMinutes(2)) > 0) {
            throw new IllegalArgumentException("handoffTtl must be in (0, 2 minutes]");
        }
    }
}
