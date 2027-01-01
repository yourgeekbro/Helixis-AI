package org.helixis.saml.web;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

import org.helixis.saml.crypto.SamlIdentityHandoffService;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

/** Private mTLS-only, atomic one-time handoff consume endpoint. */
@RestController
@RequestMapping("/internal/v1/saml/handoffs")
@ConditionalOnProperty(
        prefix = "helixis.saml",
        name = {"enabled", "mtls.enabled", "crypto.enabled"},
        havingValue = "true")
public final class SamlHandoffConsumeController {

    private final SamlIdentityHandoffService handoffs;

    public SamlHandoffConsumeController(SamlIdentityHandoffService handoffs) {
        this.handoffs = handoffs;
    }

    @PostMapping(path = "/consume", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<byte[]> consume(@Valid @RequestBody ConsumeRequest request) {
        var consumed = handoffs.consume(
                request.expectedTenantId(),
                request.expectedProviderId(),
                request.expectedProviderVersion(),
                request.code(),
                request.browserCorrelation())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));

        byte[] envelope = consumed.identityEnvelopeJson();
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_JSON)
                .cacheControl(CacheControl.noStore())
                .header(HttpHeaders.PRAGMA, "no-cache")
                .body(envelope);
    }

    public record ConsumeRequest(
            @NotBlank @Size(max = 128) String expectedTenantId,
            @NotBlank @Size(max = 64) String expectedProviderId,
            @Positive long expectedProviderVersion,
            @NotBlank @Size(min = 43, max = 43) String code,
            @NotBlank @Size(min = 32, max = 256) String browserCorrelation) {
        @Override
        public String toString() {
            return "ConsumeRequest[expectedTenantId=" + expectedTenantId
                    + ", expectedProviderId=" + expectedProviderId
                    + ", expectedProviderVersion=" + expectedProviderVersion
                    + ", code=<redacted>, browserCorrelation=<redacted>]";
        }
    }
}
