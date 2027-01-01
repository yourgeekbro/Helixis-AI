package org.helixis.saml.api;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URI;
import java.util.Optional;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;

import org.helixis.saml.config.SamlProtocolApiProperties;
import org.helixis.saml.crypto.SamlIdentityHandoffService;
import org.helixis.saml.protocol.OpenSamlAuthenticationRequestFactory;
import org.helixis.saml.protocol.SamlResponseProcessingService;
import org.helixis.saml.registry.SamlAuthenticationTransactionService;
import org.helixis.saml.registry.SamlProviderConfiguration;
import org.helixis.saml.registry.SamlProviderRegistry;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Private, stateless protocol boundary. It returns only a redirect URI or an
 * opaque handoff code; only the separately authenticated consume operation
 * returns the encrypted identity envelope to the Helixis application.
 */
@RestController
@RequestMapping("/internal/v1/saml")
@Validated
@ConditionalOnProperty(prefix = "helixis.saml.protocol-api", name = "enabled", havingValue = "true")
public final class SamlProtocolController {

    private static final String CORRELATION_HEADER = "X-Helixis-SAML-Browser-Correlation";

    private final SamlProviderRegistry providers;
    private final SamlAuthenticationTransactionService transactions;
    private final OpenSamlAuthenticationRequestFactory requests;
    private final SamlResponseProcessingService responses;
    private final org.springframework.beans.factory.ObjectProvider<SamlIdentityHandoffService> handoffs;
    private final SamlProtocolApiProperties properties;

    public SamlProtocolController(
            SamlProviderRegistry providers,
            SamlAuthenticationTransactionService transactions,
            OpenSamlAuthenticationRequestFactory requests,
            SamlResponseProcessingService responses,
            org.springframework.beans.factory.ObjectProvider<SamlIdentityHandoffService> handoffs,
            SamlProtocolApiProperties properties) {
        this.providers = providers;
        this.transactions = transactions;
        this.requests = requests;
        this.responses = responses;
        this.handoffs = handoffs;
        this.properties = properties;
    }

    @PostMapping(path = "/requests", consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<StartResponse> start(@Valid @RequestBody StartRequest input) {
        SamlProviderConfiguration provider = providers.findEnabled(input.tenantId(), input.providerId())
                .orElseThrow(() -> new IllegalArgumentException("SAML provider is unavailable"));
        if (provider.version() != input.providerVersion()
                || !provider.assertionConsumerServiceUrl().equals(URI.create(input.acsUrl()))) {
            throw new IllegalArgumentException("SAML provider configuration changed");
        }
        var transaction = transactions.start(provider, input.browserCorrelationValue());
        URI redirect = requests.createRedirect(provider, transaction);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .header("Pragma", "no-cache")
                .body(new StartResponse(redirect.toASCIIString(), transaction.requestId(),
                        transaction.providerVersion()));
    }

    @PostMapping(path = "/responses/validate", consumes = MediaType.APPLICATION_FORM_URLENCODED_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ValidateResponse> validate(
            HttpServletRequest request,
            @RequestHeader(CORRELATION_HEADER) String browserCorrelationValue,
            @RequestHeader("X-Helixis-SAML-Tenant") String tenantId,
            @RequestHeader("X-Helixis-SAML-Provider") String providerId) throws IOException {
        byte[] rawBody = readBoundedBody(request, properties.maxFormBodyBytes());
        var result = responses.processPostResponse(tenantId, providerId,
                browserCorrelationValue, rawBody);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .header("Pragma", "no-cache")
                .body(new ValidateResponse(result.oneTimeHandoffCode()));
    }

    @PostMapping(path = "/handoffs/consume", consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ConsumeResponse> consume(@Valid @RequestBody ConsumeRequest input) {
        SamlIdentityHandoffService service = handoffs.getIfAvailable();
        if (service == null) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .cacheControl(CacheControl.noStore()).build();
        }
        Optional<SamlIdentityHandoffService.ConsumedHandoff> consumed = service.consume(
                input.tenantId(), input.providerId(), input.providerVersion(),
                input.handoffCode(), input.browserCorrelationValue());
        if (consumed.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .cacheControl(CacheControl.noStore()).build();
        }
        var value = consumed.get();
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .header("Pragma", "no-cache")
                .body(new ConsumeResponse(value.tenantId(), value.providerId(),
                        value.providerVersion(), value.authnRequestId(), value.spEntityId(),
                        value.acsUrl(), value.identityEnvelopeJson()));
    }

    private static byte[] readBoundedBody(HttpServletRequest request, int maximumBytes) throws IOException {
        long declaredLength = request.getContentLengthLong();
        if (declaredLength > maximumBytes) {
            throw new IllegalArgumentException("SAML POST body exceeds the configured limit");
        }
        try (var input = request.getInputStream();
                var output = new ByteArrayOutputStream(Math.min(maximumBytes, 8192))) {
            byte[] buffer = new byte[8192];
            int total = 0;
            int read;
            while ((read = input.read(buffer)) != -1) {
                total += read;
                if (total > maximumBytes) {
                    throw new IllegalArgumentException("SAML POST body exceeds the configured limit");
                }
                output.write(buffer, 0, read);
            }
            return output.toByteArray();
        }
    }

    public record StartRequest(
            @NotBlank @Pattern(regexp = "[A-Za-z0-9][A-Za-z0-9._-]{0,127}") String tenantId,
            @NotBlank @Pattern(regexp = "[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?") String providerId,
            @Positive long providerVersion,
            @NotBlank String acsUrl,
            @NotBlank @Pattern(regexp = "[A-Za-z0-9_-]{43,256}") String browserCorrelationValue) {}

    public record StartResponse(String redirectUri, String requestId, long providerVersion) {}

    public record ValidateResponse(String handoffCode) {}

    public record ConsumeRequest(
            @NotBlank String tenantId,
            @NotBlank String providerId,
            @Positive long providerVersion,
            @NotBlank @Pattern(regexp = "[A-Za-z0-9_-]{43}") String handoffCode,
            @NotBlank @Pattern(regexp = "[A-Za-z0-9_-]{43,256}") String browserCorrelationValue) {}

    public record ConsumeResponse(
            String tenantId,
            String providerId,
            long providerVersion,
            String authnRequestId,
            String spEntityId,
            String acsUrl,
            byte[] identityEnvelopeJson) {}
}
