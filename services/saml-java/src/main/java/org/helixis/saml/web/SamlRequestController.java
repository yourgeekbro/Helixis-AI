package org.helixis.saml.web;

import java.net.URI;
import java.util.Objects;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

import org.helixis.saml.protocol.OpenSamlAuthenticationRequestFactory;
import org.helixis.saml.registry.SamlAuthenticationTransactionService;
import org.helixis.saml.registry.SamlProviderConfiguration;
import org.helixis.saml.registry.SamlProviderRegistry;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Private mTLS-only endpoint used by the Next.js start route. */
@RestController
@RequestMapping("/internal/v1/saml")
@ConditionalOnProperty(
        prefix = "helixis.saml",
        name = {"enabled", "mtls.enabled", "crypto.enabled"},
        havingValue = "true")
public final class SamlRequestController {

    private final SamlProviderRegistry providers;
    private final SamlAuthenticationTransactionService transactions;
    private final OpenSamlAuthenticationRequestFactory requestFactory;

    public SamlRequestController(
            SamlProviderRegistry providers,
            SamlAuthenticationTransactionService transactions,
            OpenSamlAuthenticationRequestFactory requestFactory) {
        this.providers = Objects.requireNonNull(providers, "providers");
        this.transactions = Objects.requireNonNull(transactions, "transactions");
        this.requestFactory = Objects.requireNonNull(requestFactory, "requestFactory");
    }

    @PostMapping("/requests")
    public ResponseEntity<StartResponse> start(@Valid @RequestBody StartRequest request) {
        SamlProviderConfiguration provider = providers.findEnabled(
                request.tenantId(), request.providerId())
                .orElseThrow(() -> new IllegalArgumentException("SAML provider is unavailable"));

        if (provider.version() != request.providerVersion()
                || !provider.assertionConsumerServiceUrl().toString().equals(request.acsUrl())) {
            throw new IllegalArgumentException("SAML provider binding is stale or mismatched");
        }

        var transaction = transactions.start(provider, request.browserCorrelation());
        URI redirect = requestFactory.createRedirect(provider, transaction);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(new StartResponse(
                        redirect.toASCIIString(),
                        provider.version(),
                        provider.idpEntityId(),
                        provider.idpSsoUrl().toString(),
                        provider.spEntityId(),
                        provider.assertionConsumerServiceUrl().toString(),
                        Math.toIntExact(provider.maxAuthenticationAge().toSeconds()),
                        provider.authnRequestsSigned(),
                        transaction.requestId()));
    }

    public record StartRequest(
            @NotBlank @Size(max = 128) String tenantId,
            @NotBlank @Size(max = 64) String providerId,
            @Positive long providerVersion,
            @NotBlank @Size(max = 2048) String acsUrl,
            @NotBlank @Size(min = 32, max = 256) String browserCorrelation) {
        @Override
        public String toString() {
            return "StartRequest[tenantId=" + tenantId + ", providerId=" + providerId
                    + ", providerVersion=" + providerVersion + ", acsUrl=" + acsUrl
                    + ", browserCorrelation=<redacted>]";
        }
    }

    public record StartResponse(
            String redirectUri,
            long providerVersion,
            String idpEntityId,
            String idpSsoUrl,
            String spEntityId,
            String acsUrl,
            int maxAuthenticationAgeSeconds,
            boolean authnRequestsSigned,
            String authnRequestId) {
        @Override
        public String toString() {
            return "StartResponse[redirectUri=<redacted>, providerVersion=" + providerVersion
                    + ", idpEntityId=" + idpEntityId + ", idpSsoUrl=<redacted>"
                    + ", spEntityId=" + spEntityId + ", acsUrl=" + acsUrl
                    + ", authnRequestId=" + authnRequestId + "]";

        }
    }
}
