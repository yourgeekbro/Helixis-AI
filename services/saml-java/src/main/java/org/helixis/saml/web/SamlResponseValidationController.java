package org.helixis.saml.web;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Objects;

import jakarta.servlet.http.HttpServletRequest;

import org.helixis.saml.config.SamlServiceProperties;
import org.helixis.saml.protocol.SamlResponseProcessingService;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

/**
 * Byte-preserving ACS facade endpoint. It never asks Spring to parse form
 * parameters; the original bounded body is passed to the protocol decoder.
 */
@RestController
@RequestMapping("/internal/v1/saml/responses")
@ConditionalOnProperty(
        prefix = "helixis.saml",
        name = {"enabled", "mtls.enabled", "crypto.enabled"},
        havingValue = "true")
public final class SamlResponseValidationController {

    private final SamlResponseProcessingService processor;
    private final SamlServiceProperties properties;

    public SamlResponseValidationController(
            SamlResponseProcessingService processor,
            SamlServiceProperties properties) {
        this.processor = Objects.requireNonNull(processor, "processor");
        this.properties = Objects.requireNonNull(properties, "properties");
    }

    @PostMapping(
            path = "/validate/{tenantId}/{providerId}",
            consumes = MediaType.APPLICATION_FORM_URLENCODED_VALUE)
    public ResponseEntity<SamlResponseProcessingService.ProcessingResult> validate(
            @PathVariable String tenantId,
            @PathVariable String providerId,
            @RequestHeader("X-Helixis-SAML-Browser-Correlation") String browserCorrelation,
            HttpServletRequest request) throws IOException {
        requireFormContentType(request);
        long contentLength = request.getContentLengthLong();
        if (contentLength > properties.maxFormBodyBytes()) {
            throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
        }
        byte[] rawFormBody = readBounded(request.getInputStream(), properties.maxFormBodyBytes());
        try {
            var result = processor.processPostResponse(
                    tenantId, providerId, browserCorrelation, rawFormBody);
            return ResponseEntity.ok()
                    .cacheControl(CacheControl.noStore())
                    .header(HttpHeaders.PRAGMA, "no-cache")
                    .body(result);
        } finally {
            java.util.Arrays.fill(rawFormBody, (byte) 0);
        }
    }

    private static void requireFormContentType(HttpServletRequest request) {
        String contentType = request.getContentType();
        if (contentType == null) {
            throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        }
        String[] parts = contentType.split(";", 2);
        if (!MediaType.APPLICATION_FORM_URLENCODED_VALUE.equalsIgnoreCase(parts[0].trim())) {
            throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        }
        if (parts.length == 2 && !parts[1].trim().equalsIgnoreCase("charset=UTF-8")
                && !parts[1].trim().equalsIgnoreCase("charset=utf-8")) {
            throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        }
    }

    private static byte[] readBounded(InputStream input, int maximumBytes) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream(Math.min(maximumBytes, 8192));
        byte[] buffer = new byte[8192];
        int total = 0;
        int read;
        while ((read = input.read(buffer)) != -1) {
            total += read;
            if (total > maximumBytes) {
                throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
            }
            output.write(buffer, 0, read);
        }
        return output.toByteArray();
    }
}
