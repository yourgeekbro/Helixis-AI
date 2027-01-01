package org.helixis.saml.registry;

import java.net.URI;
import java.util.Set;

/**
 * Control-plane port for tenant-authorized SAML provider administration.
 *
 * Every mutation is optimistic-versioned and must execute in one database
 * transaction. The persistence implementation binds the verified actor fields
 * to transaction-local helixis.saml_provider_admin_* settings before writing.
 * Database triggers remain the final enforcement point for permission, recent
 * MFA, lifecycle transitions, separate-membership approval and append-only audit.
 */
public interface SamlProviderAdministration {

    ProviderAdminResult register(
            SamlProviderAdminActor actor,
            String providerId,
            RegistrationDraft draft);

    ProviderAdminResult updateConfiguration(
            SamlProviderAdminActor actor,
            String providerId,
            long expectedVersion,
            RegistrationDraft draft);

    ProviderAdminResult requestEnable(
            SamlProviderAdminActor actor,
            String providerId,
            long expectedVersion);

    ProviderAdminResult approveEnable(
            SamlProviderAdminActor actor,
            String providerId,
            long expectedVersion);

    ProviderAdminResult disable(
            SamlProviderAdminActor actor,
            String providerId,
            long expectedVersion);

    void addSigningCertificate(
            SamlProviderAdminActor actor,
            String providerId,
            CertificateMaterial certificate);

    void retireSigningCertificate(
            SamlProviderAdminActor actor,
            String providerId,
            String certificateId);

    void revokeSigningCertificate(
            SamlProviderAdminActor actor,
            String providerId,
            String certificateId);

    record ProviderAdminResult(String tenantId, String providerId, long version, Status status) {
        public ProviderAdminResult {
            if (tenantId == null || tenantId.isBlank()
                    || providerId == null || providerId.isBlank() || version < 1 || status == null) {
                throw new IllegalArgumentException("provider administration result is invalid");
            }
        }
    }

    enum Status {
        DISABLED,
        PENDING_APPROVAL,
        ENABLED
    }

    record RegistrationDraft(
            String displayName,
            String idpEntityId,
            URI idpSsoUrl,
            SamlProviderConfiguration.Binding idpSsoBinding,
            String spEntityId,
            URI assertionConsumerServiceUrl,
            boolean allowAssertionSignature,
            boolean allowResponseSignature,
            boolean authnRequestsSigned,
            Set<String> allowedNameIdFormats,
            int maxAuthenticationAgeSeconds) {
        public RegistrationDraft {
            if (displayName == null || displayName.isBlank() || displayName.length() > 120
                    || displayName.codePoints().anyMatch(Character::isISOControl)) {
                throw new IllegalArgumentException("displayName is required and bounded");
            }
            idpEntityId = requireEntityId(idpEntityId, "idpEntityId", 512);
            spEntityId = requireEntityId(spEntityId, "spEntityId", 2048);
            if (idpSsoUrl == null || !"https".equalsIgnoreCase(idpSsoUrl.getScheme())
                    || idpSsoUrl.getHost() == null || idpSsoUrl.getUserInfo() != null
                    || idpSsoUrl.getFragment() != null) {
                throw new IllegalArgumentException("idpSsoUrl must be an absolute HTTPS URI");
            }
            if (assertionConsumerServiceUrl == null
                    || !"https".equalsIgnoreCase(assertionConsumerServiceUrl.getScheme())
                    || assertionConsumerServiceUrl.getHost() == null
                    || assertionConsumerServiceUrl.getUserInfo() != null
                    || assertionConsumerServiceUrl.getFragment() != null) {
                throw new IllegalArgumentException("assertionConsumerServiceUrl must be an absolute HTTPS URI");
            }
            if (!allowAssertionSignature && !allowResponseSignature) {
                throw new IllegalArgumentException("At least one signed Assertion or signed Response mode must be allowed");
            }
            if (idpSsoBinding != SamlProviderConfiguration.Binding.HTTP_REDIRECT) {
                throw new IllegalArgumentException("P88 supports only HTTP-Redirect for outbound AuthnRequest");
            }
            allowedNameIdFormats = Set.copyOf(allowedNameIdFormats);
            if (allowedNameIdFormats.isEmpty() || allowedNameIdFormats.size() > 2
                    || !Set.of(
                            "urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified",
                            "urn:oasis:names:tc:SAML:2.0:nameid-format:persistent")
                            .containsAll(allowedNameIdFormats)) {
                throw new IllegalArgumentException("allowedNameIdFormats is invalid");
            }
            if (maxAuthenticationAgeSeconds < 60 || maxAuthenticationAgeSeconds > 3600) {
                throw new IllegalArgumentException("maxAuthenticationAgeSeconds must be 60..3600");
            }
        }

        private static String requireEntityId(String value, String field, int maxLength) {
            if (value == null || value.isBlank() || value.length() > maxLength
                    || value.codePoints().anyMatch(Character::isISOControl)) {
                throw new IllegalArgumentException(field + " is required and bounded");
            }
            try {
                URI uri = URI.create(value);
                if (!uri.isAbsolute() || uri.getUserInfo() != null || uri.getFragment() != null
                        || !Set.of("http", "https", "urn").contains(uri.getScheme().toLowerCase(java.util.Locale.ROOT))) {
                    throw new IllegalArgumentException(field + " must be an absolute URI without userinfo");
                }
            } catch (IllegalArgumentException invalidUri) {
                throw new IllegalArgumentException(field + " must be a valid absolute URI", invalidUri);
            }
            return value;
        }
    }

    /**
     * PEM and fingerprint are supplied by the trusted admin adapter, then
     * parsed and recomputed by the persistence layer; caller values are not
     * accepted as proof of certificate identity.
     */
    record CertificateMaterial(
            String certificateId,
            String certificatePem,
            String expectedSha256Fingerprint) {
        public CertificateMaterial {
            if (certificateId == null || certificateId.isBlank() || certificateId.length() > 128) {
                throw new IllegalArgumentException("certificateId is required and bounded");
            }
            if (certificatePem == null || certificatePem.length() < 100 || certificatePem.length() > 32768) {
                throw new IllegalArgumentException("certificatePem is required and bounded");
            }
            if (expectedSha256Fingerprint == null
                    || !expectedSha256Fingerprint.matches("[a-f0-9]{64}")) {
                throw new IllegalArgumentException("expectedSha256Fingerprint must be lowercase SHA-256 hex");
            }
        }
    }
}
