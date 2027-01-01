package org.helixis.saml.web;

import java.util.Objects;

import org.helixis.saml.registry.SamlProviderConfiguration;
import org.helixis.saml.registry.SamlProviderRegistry;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Returns only trusted, non-secret provider context to the authenticated Next.js workload. */
@RestController
@RequestMapping("/internal/v1/saml/providers")
@ConditionalOnProperty(
        prefix = "helixis.saml",
        name = {"enabled", "mtls.enabled", "crypto.enabled"},
        havingValue = "true")
public final class SamlProviderContextController {

    private final SamlProviderRegistry providers;

    public SamlProviderContextController(SamlProviderRegistry providers) {
        this.providers = Objects.requireNonNull(providers, "providers");
    }

    @GetMapping("/{tenantId}/{providerId}/start-context")
    public ResponseEntity<StartContext> startContext(
            @PathVariable String tenantId,
            @PathVariable String providerId) {
        SamlProviderConfiguration provider = providers.findEnabled(tenantId, providerId)
                .orElseThrow(() -> new IllegalArgumentException("SAML provider is unavailable"));
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(new StartContext(
                        provider.version(),
                        provider.idpEntityId(),
                        provider.idpSsoUrl().toString(),
                        provider.spEntityId(),
                        provider.assertionConsumerServiceUrl().toString(),
                        Math.toIntExact(provider.maxAuthenticationAge().toSeconds()),
                        provider.authnRequestsSigned()));
    }

    public record StartContext(
            long providerVersion,
            String idpEntityId,
            String idpSsoUrl,
            String spEntityId,
            String acsUrl,
            int maxAuthenticationAgeSeconds,
            boolean authnRequestsSigned) {}
}
