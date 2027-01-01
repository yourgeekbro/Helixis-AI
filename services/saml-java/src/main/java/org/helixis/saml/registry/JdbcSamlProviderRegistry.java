package org.helixis.saml.registry;

import java.io.ByteArrayInputStream;
import java.net.URI;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.interfaces.RSAPublicKey;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;

import javax.sql.DataSource;

import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * PostgreSQL implementation of the authentication-time provider lookup.
 *
 * The tenant RLS setting is established transaction-locally on the same
 * transaction-bound connection used for both queries. Callers must pass the
 * tenant identifier from verified internal workload context, never from a
 * browser parameter. This adapter has no write methods.
 */
@Repository
public final class JdbcSamlProviderRegistry implements SamlProviderRegistry {

    private static final String PROVIDER_SQL = """
            SELECT tenant_id, provider_id, version, idp_entity_id, idp_sso_url,
                   idp_sso_binding, sp_entity_id, acs_url, allow_assertion_signature,
                   allow_response_signature, authn_requests_signed, allowed_name_id_formats,
                   max_authentication_age_seconds
            FROM public.helixis_saml_provider_registrations
            WHERE tenant_id = ? AND provider_id = ? AND status = 'ENABLED'
            """;

    private static final String CERTIFICATE_SQL = """
            SELECT certificate_id, certificate_pem, sha256_fingerprint,
                   not_before, not_after, status
            FROM public.helixis_saml_provider_signing_certificates
            WHERE tenant_id = ? AND provider_id = ?
              AND status IN ('TRUSTED', 'RETIRING')
              AND not_before <= clock_timestamp()
              AND not_after > clock_timestamp()
            ORDER BY certificate_id
            """;

    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;

    public JdbcSamlProviderRegistry(
            @Qualifier("samlRegistryDataSource") DataSource dataSource,
            @Qualifier("samlRegistryTransactionTemplate") TransactionTemplate transactions) {
        this.jdbc = new JdbcTemplate(dataSource);
        this.transactions = transactions;
    }

    @Override
    public Optional<SamlProviderConfiguration> findEnabled(
            String authenticatedTenantId, String providerId) {
        requireIdentifier(authenticatedTenantId, "authenticatedTenantId", 128);
        requireIdentifier(providerId, "providerId", 64);

        return Optional.ofNullable(transactions.execute(status -> {
            jdbc.queryForObject(
                    "SELECT set_config('helixis.tenant_id', ?, true)",
                    String.class,
                    authenticatedTenantId);

            ProviderRow provider;
            try {
                provider = jdbc.queryForObject(PROVIDER_SQL, (rs, rowNum) ->
                        new ProviderRow(
                                rs.getString("tenant_id"),
                                rs.getString("provider_id"),
                                rs.getLong("version"),
                                rs.getString("idp_entity_id"),
                                URI.create(rs.getString("idp_sso_url")),
                                parseBinding(rs.getString("idp_sso_binding")),
                                rs.getString("sp_entity_id"),
                                URI.create(rs.getString("acs_url")),
                                rs.getBoolean("allow_assertion_signature"),
                                rs.getBoolean("allow_response_signature"),
                                rs.getBoolean("authn_requests_signed"),
                                List.of((String[]) rs.getArray("allowed_name_id_formats").getArray()),
                                rs.getInt("max_authentication_age_seconds")),
                        authenticatedTenantId, providerId);
            } catch (EmptyResultDataAccessException notEnabledOrNotFound) {
                return null;
            }

            List<SamlProviderConfiguration.TrustedSigningCertificate> certificates =
                    jdbc.query(CERTIFICATE_SQL, (rs, rowNum) -> {
                        String pem = rs.getString("certificate_pem");
                        String fingerprint = rs.getString("sha256_fingerprint");
                        Instant notBefore = rs.getTimestamp("not_before").toInstant();
                        Instant notAfter = rs.getTimestamp("not_after").toInstant();
                        String statusValue = rs.getString("status");
                        verifyCertificate(pem, fingerprint, notBefore, notAfter);
                        return new SamlProviderConfiguration.TrustedSigningCertificate(
                                rs.getString("certificate_id"),
                                pem,
                                fingerprint,
                                notBefore,
                                notAfter,
                                SamlProviderConfiguration.CertificateStatus.valueOf(statusValue));
                    }, authenticatedTenantId, providerId);

            if (certificates.isEmpty()) {
                throw new IllegalStateException(
                        "Enabled SAML provider has no currently valid trusted signing certificate");
            }

            return new SamlProviderConfiguration(
                    provider.tenantId(),
                    provider.providerId(),
                    provider.version(),
                    provider.idpEntityId(),
                    provider.idpSsoUrl(),
                    provider.binding(),
                    provider.spEntityId(),
                    provider.acsUrl(),
                    provider.allowAssertionSignature(),
                    provider.allowResponseSignature(),
                    provider.authnRequestsSigned(),
                    java.util.Set.copyOf(provider.nameIdFormats()),
                    Duration.ofSeconds(provider.maxAuthenticationAgeSeconds()),
                    certificates);
        }));
    }

    private static void verifyCertificate(
            String pem, String expectedFingerprint, Instant notBefore, Instant notAfter) {
        try {
            String encoded = pem
                    .replace("-----BEGIN CERTIFICATE-----", "")
                    .replace("-----END CERTIFICATE-----", "")
                    .replaceAll("\\s", "");
            byte[] der = Base64.getDecoder().decode(encoded);
            X509Certificate certificate = (X509Certificate) CertificateFactory
                    .getInstance("X.509")
                    .generateCertificate(new ByteArrayInputStream(der));
            Instant now = Instant.now();
            certificate.checkValidity(java.util.Date.from(now));
            if (!(certificate.getPublicKey() instanceof RSAPublicKey rsa)
                    || rsa.getModulus().bitLength() < 2048) {
                throw new IllegalStateException("Stored IdP certificate does not meet the RSA key-strength policy");
            }
            boolean[] keyUsage = certificate.getKeyUsage();
            if (keyUsage == null || keyUsage.length == 0 || !keyUsage[0]) {
                throw new IllegalStateException("Stored IdP certificate does not permit digital signatures");
            }
            String actualFingerprint = HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded()));
            if (!MessageDigest.isEqual(
                    actualFingerprint.getBytes(java.nio.charset.StandardCharsets.US_ASCII),
                    expectedFingerprint.getBytes(java.nio.charset.StandardCharsets.US_ASCII))) {
                throw new IllegalStateException("Stored SAML certificate fingerprint does not match certificate bytes");
            }
            Instant certificateNotBefore = certificate.getNotBefore().toInstant();
            Instant certificateNotAfter = certificate.getNotAfter().toInstant();
            if (Math.abs(Duration.between(certificateNotBefore, notBefore).toSeconds()) > 1
                    || Math.abs(Duration.between(certificateNotAfter, notAfter).toSeconds()) > 1) {
                throw new IllegalStateException("Stored SAML certificate validity does not match certificate bytes");
            }
        } catch (Exception invalidCertificate) {
            if (invalidCertificate instanceof IllegalStateException state) {
                throw state;
            }
            throw new IllegalStateException("Stored SAML signing certificate is invalid", invalidCertificate);
        }
    }

    private static SamlProviderConfiguration.Binding parseBinding(String value) {
        return switch (value) {
            case "HTTP-Redirect" -> SamlProviderConfiguration.Binding.HTTP_REDIRECT;
            case "HTTP-POST" -> SamlProviderConfiguration.Binding.HTTP_POST;
            default -> throw new IllegalStateException("Unsupported SAML IdP SSO binding");
        };
    }

    private static void requireIdentifier(String value, String field, int maxLength) {
        if (value == null || value.isBlank() || value.length() > maxLength) {
            throw new IllegalArgumentException(field + " is required and bounded");
        }
    }

    private record ProviderRow(
            String tenantId,
            String providerId,
            long version,
            String idpEntityId,
            URI idpSsoUrl,
            SamlProviderConfiguration.Binding binding,
            String spEntityId,
            URI acsUrl,
            boolean allowAssertionSignature,
            boolean allowResponseSignature,
            boolean authnRequestsSigned,
            List<String> nameIdFormats,
            int maxAuthenticationAgeSeconds) {}
}
