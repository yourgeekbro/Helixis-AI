package org.helixis.saml.registry;

import java.net.URI;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Set;

/**
 * Immutable, tenant-scoped SAML provider configuration loaded from the
 * institution-controlled registry. Instances must only be created from
 * authenticated server-side tenant context and trusted persistence.
 */
public record SamlProviderConfiguration(
        String tenantId,
        String providerId,
        long version,
        String idpEntityId,
        URI idpSsoUrl,
        Binding idpSsoBinding,
        String spEntityId,
        URI assertionConsumerServiceUrl,
        boolean allowAssertionSignature,
        boolean allowResponseSignature,
        boolean authnRequestsSigned,
        Set<String> allowedNameIdFormats,
        Duration maxAuthenticationAge,
        List<TrustedSigningCertificate> signingCertificates) {

    public SamlProviderConfiguration {
        tenantId = requireText(tenantId, "tenantId", 128);
        providerId = requireText(providerId, "providerId", 64);
        if (!providerId.matches("[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?")) {
            throw new IllegalArgumentException("providerId has an invalid format");
        }
        if (version < 1) {
            throw new IllegalArgumentException("version must be positive");
        }
        idpEntityId = requireEntityId(idpEntityId, "idpEntityId", 512);
        spEntityId = requireEntityId(spEntityId, "spEntityId", 2048);
        idpSsoUrl = requireHttpsUri(idpSsoUrl, "idpSsoUrl");
        assertionConsumerServiceUrl = requireHttpsUri(
                assertionConsumerServiceUrl, "assertionConsumerServiceUrl");
        Objects.requireNonNull(idpSsoBinding, "idpSsoBinding");
        allowedNameIdFormats = Set.copyOf(Objects.requireNonNull(
                allowedNameIdFormats, "allowedNameIdFormats"));
        if (allowedNameIdFormats.isEmpty() || allowedNameIdFormats.size() > 2
                || !Set.of(
                        "urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified",
                        "urn:oasis:names:tc:SAML:2.0:nameid-format:persistent")
                        .containsAll(allowedNameIdFormats)) {
            throw new IllegalArgumentException("allowedNameIdFormats is invalid");
        }
        Objects.requireNonNull(maxAuthenticationAge, "maxAuthenticationAge");
        if (maxAuthenticationAge.compareTo(Duration.ofSeconds(60)) < 0
                || maxAuthenticationAge.compareTo(Duration.ofHours(1)) > 0) {
            throw new IllegalArgumentException("maxAuthenticationAge must be 60..3600 seconds");
        }
        signingCertificates = List.copyOf(Objects.requireNonNull(
                signingCertificates, "signingCertificates"));
        if (signingCertificates.isEmpty()) {
            throw new IllegalArgumentException("at least one IdP signing certificate is required");
        }
        if (!allowAssertionSignature && !allowResponseSignature) {
            throw new IllegalArgumentException("at least one signed Assertion or signed Response mode must be enabled");
        }
    }

    private static String requireText(String value, String field, int maxLength) {
        if (value == null || value.isBlank() || value.length() > maxLength) {
            throw new IllegalArgumentException(field + " is required and must be bounded");
        }
        return value;
    }

    private static String requireEntityId(String value, String field, int maxLength) {
        if (value == null || value.isBlank() || value.length() > maxLength
                || value.codePoints().anyMatch(Character::isISOControl)) {
            throw new IllegalArgumentException(field + " is required and bounded");
        }
        try {
            URI entityId = URI.create(value);
            if (!entityId.isAbsolute() || entityId.getUserInfo() != null || entityId.getFragment() != null
                    || !Set.of("http", "https", "urn").contains(entityId.getScheme().toLowerCase(java.util.Locale.ROOT))) {
                throw new IllegalArgumentException(field + " must be an absolute URI without userinfo");
            }
        } catch (IllegalArgumentException invalidUri) {
            throw new IllegalArgumentException(field + " must be a valid absolute URI", invalidUri);
        }
        return value;
    }

    private static URI requireHttpsUri(URI value, String field) {
        Objects.requireNonNull(value, field);
        if (!"https".equalsIgnoreCase(value.getScheme())
                || value.getHost() == null || value.getFragment() != null
                || value.getUserInfo() != null) {
            throw new IllegalArgumentException(field + " must be an absolute HTTPS URI");
        }
        return value;
    }

    public enum Binding {
        HTTP_REDIRECT,
        HTTP_POST
    }

    public record TrustedSigningCertificate(
            String certificateId,
            String certificatePem,
            String sha256Fingerprint,
            Instant notBefore,
            Instant notAfter,
            CertificateStatus status) {

        public TrustedSigningCertificate {
            certificateId = requireText(certificateId, "certificateId", 128);
            certificatePem = requireText(certificatePem, "certificatePem", 32768);
            if (!certificatePem.startsWith("-----BEGIN CERTIFICATE-----")
                    || !certificatePem.trim().endsWith("-----END CERTIFICATE-----")) {
                throw new IllegalArgumentException("certificatePem must be a PEM X.509 certificate");
            }
            if (sha256Fingerprint == null
                    || !sha256Fingerprint.matches("[a-f0-9]{64}")) {
                throw new IllegalArgumentException("sha256Fingerprint must be lowercase SHA-256 hex");
            }
            Objects.requireNonNull(notBefore, "notBefore");
            Objects.requireNonNull(notAfter, "notAfter");
            if (!notAfter.isAfter(notBefore)) {
                throw new IllegalArgumentException("certificate validity interval is invalid");
            }
            Objects.requireNonNull(status, "status");
        }
    }

    public enum CertificateStatus {
        TRUSTED,
        RETIRING,
        REVOKED
    }
}
