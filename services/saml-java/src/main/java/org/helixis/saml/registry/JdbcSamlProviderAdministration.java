package org.helixis.saml.registry;

import java.io.ByteArrayInputStream;
import java.net.URI;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.interfaces.RSAPublicKey;
import java.sql.PreparedStatement;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Objects;

import javax.sql.DataSource;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Tenant-scoped JDBC implementation of SAML provider administration.
 *
 * Each operation binds verified actor and tenant context transaction-locally.
 * Database triggers enforce current membership/permission, recent MFA,
 * optimistic version transitions, separate tenant membership approval and audit.
 */
@Repository
@ConditionalOnProperty(prefix = "helixis.saml.admin", name = "enabled", havingValue = "true")
public final class JdbcSamlProviderAdministration implements SamlProviderAdministration {

    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;

    public JdbcSamlProviderAdministration(
            @Qualifier("samlAdminDataSource") DataSource dataSource,
            @Qualifier("samlAdminTransactionTemplate") TransactionTemplate transactions) {
        this.jdbc = new JdbcTemplate(dataSource);
        this.transactions = transactions;
    }

    @Override
    public ProviderAdminResult register(SamlProviderAdminActor actor, String providerId, RegistrationDraft draft) {
        requireProviderId(providerId);
        Objects.requireNonNull(draft, "draft");
        return inTenant(actor, () -> {
            jdbc.update(connection -> {
                PreparedStatement statement = connection.prepareStatement("""
                        INSERT INTO public.helixis_saml_provider_registrations (
                          tenant_id,provider_id,display_name,status,version,
                          idp_entity_id,idp_sso_url,idp_sso_binding,sp_entity_id,acs_url,
                          allow_assertion_signature,allow_response_signature,authn_requests_signed,
                          allowed_name_id_formats,max_authentication_age_seconds
                        ) VALUES (?,?,?,'DISABLED',1,?,?,?,?,?,?,?,?,?,?)
                        """);
                statement.setString(1, actor.tenantId());
                statement.setString(2, providerId);
                statement.setString(3, draft.displayName());
                statement.setString(4, draft.idpEntityId());
                statement.setString(5, draft.idpSsoUrl().toString());
                statement.setString(6, bindingValue(draft.idpSsoBinding()));
                statement.setString(7, draft.spEntityId());
                statement.setString(8, draft.assertionConsumerServiceUrl().toString());
                statement.setBoolean(9, draft.allowAssertionSignature());
                statement.setBoolean(10, draft.allowResponseSignature());
                statement.setBoolean(11, draft.authnRequestsSigned());
                statement.setArray(12, connection.createArrayOf(
                        "text", draft.allowedNameIdFormats().toArray(String[]::new)));
                statement.setInt(13, draft.maxAuthenticationAgeSeconds());
                return statement;
            });
            return loadResult(actor.tenantId(), providerId);
        });
    }

    @Override
    public ProviderAdminResult updateConfiguration(
            SamlProviderAdminActor actor, String providerId,
            long expectedVersion, RegistrationDraft draft) {
        Objects.requireNonNull(draft, "draft");
        requireProviderId(providerId);
        return inTenant(actor, () -> {
            int changed = jdbc.update(connection -> {
                PreparedStatement statement = connection.prepareStatement("""
                        UPDATE public.helixis_saml_provider_registrations
                        SET display_name=?, idp_entity_id=?, idp_sso_url=?, idp_sso_binding=?,
                            sp_entity_id=?, acs_url=?, allow_assertion_signature=?, allow_response_signature=?, authn_requests_signed=?,
                            allowed_name_id_formats=?, max_authentication_age_seconds=?,
                            status='DISABLED', version=version+1, updated_at=clock_timestamp()
                        WHERE tenant_id=? AND provider_id=? AND version=?
                        """);
                statement.setString(1, draft.displayName());
                statement.setString(2, draft.idpEntityId());
                statement.setString(3, draft.idpSsoUrl().toString());
                statement.setString(4, bindingValue(draft.idpSsoBinding()));
                statement.setString(5, draft.spEntityId());
                statement.setString(6, draft.assertionConsumerServiceUrl().toString());
                statement.setBoolean(7, draft.allowAssertionSignature());
                statement.setBoolean(8, draft.allowResponseSignature());
                statement.setBoolean(9, draft.authnRequestsSigned());
                statement.setArray(10, connection.createArrayOf(
                        "text", draft.allowedNameIdFormats().toArray(String[]::new)));
                statement.setInt(11, draft.maxAuthenticationAgeSeconds());
                statement.setString(12, actor.tenantId());
                statement.setString(13, providerId);
                statement.setLong(14, expectedVersion);
                return statement;
            });
            requireOneRow(changed, "SAML provider version changed or provider was not found");
            return loadResult(actor.tenantId(), providerId);
        });
    }

    @Override
    public ProviderAdminResult requestEnable(
            SamlProviderAdminActor actor, String providerId, long expectedVersion) {
        return transition(actor, providerId, expectedVersion, "DISABLED", "PENDING_APPROVAL");
    }

    @Override
    public ProviderAdminResult approveEnable(
            SamlProviderAdminActor actor, String providerId, long expectedVersion) {
        return transition(actor, providerId, expectedVersion, "PENDING_APPROVAL", "ENABLED");
    }

    @Override
    public ProviderAdminResult disable(
            SamlProviderAdminActor actor, String providerId, long expectedVersion) {
        requireProviderId(providerId);
        return inTenant(actor, () -> {
            int changed = jdbc.update("""
                    UPDATE public.helixis_saml_provider_registrations
                    SET status='DISABLED',version=version+1,updated_at=clock_timestamp()
                    WHERE tenant_id=? AND provider_id=? AND version=?
                      AND status IN ('ENABLED','PENDING_APPROVAL')
                    """, actor.tenantId(), providerId, expectedVersion);
            requireOneRow(changed, "SAML provider version changed or transition to DISABLED is not allowed");
            return loadResult(actor.tenantId(), providerId);
        });
    }

    @Override
    public void addSigningCertificate(
            SamlProviderAdminActor actor, String providerId, CertificateMaterial material) {
        requireProviderId(providerId);
        Objects.requireNonNull(material, "material");
        X509Certificate certificate = parseCertificate(material.certificatePem());
        String fingerprint = fingerprint(certificate);
        if (!MessageDigest.isEqual(
                fingerprint.getBytes(java.nio.charset.StandardCharsets.US_ASCII),
                material.expectedSha256Fingerprint().getBytes(java.nio.charset.StandardCharsets.US_ASCII))) {
            throw new IllegalArgumentException("Expected certificate fingerprint does not match certificate bytes");
        }
        CertificateValidity validity = validateCertificateForTrust(certificate, Instant.now());
        Instant notBefore = validity.notBefore();
        Instant notAfter = validity.notAfter();
        inTenant(actor, () -> {
            jdbc.update("""
                    INSERT INTO public.helixis_saml_provider_signing_certificates (
                      tenant_id,provider_id,certificate_id,certificate_pem,sha256_fingerprint,
                      not_before,not_after,status
                    ) VALUES (?,?,?,?,?,?,?,'TRUSTED')
                    """, actor.tenantId(), providerId, material.certificateId(),
                    material.certificatePem(), fingerprint,
                    Timestamp.from(notBefore), Timestamp.from(notAfter));
            return null;
        });
    }

    @Override
    public void retireSigningCertificate(
            SamlProviderAdminActor actor, String providerId, String certificateId) {
        updateCertificateStatus(actor, providerId, certificateId, "TRUSTED", "RETIRING");
    }

    @Override
    public void revokeSigningCertificate(
            SamlProviderAdminActor actor, String providerId, String certificateId) {
        requireProviderId(providerId);
        requireCertificateId(certificateId);
        inTenant(actor, () -> {
            int changed = jdbc.update("""
                    UPDATE public.helixis_saml_provider_signing_certificates
                    SET status='REVOKED'
                    WHERE tenant_id=? AND provider_id=? AND certificate_id=?
                      AND status IN ('TRUSTED','RETIRING')
                    """, actor.tenantId(), providerId, certificateId);
            requireOneRow(changed, "SAML certificate was not found or is already revoked");
            return null;
        });
    }

    private ProviderAdminResult transition(
            SamlProviderAdminActor actor, String providerId,
            long expectedVersion, String from, String to) {
        requireProviderId(providerId);
        return inTenant(actor, () -> {
            int changed = jdbc.update("""
                    UPDATE public.helixis_saml_provider_registrations
                    SET status=?,version=version+1,updated_at=clock_timestamp()
                    WHERE tenant_id=? AND provider_id=? AND version=? AND status=?
                    """, to, actor.tenantId(), providerId, expectedVersion, from);
            requireOneRow(changed, "SAML provider version changed or lifecycle transition is not allowed");
            return loadResult(actor.tenantId(), providerId);
        });
    }

    private void updateCertificateStatus(
            SamlProviderAdminActor actor, String providerId,
            String certificateId, String from, String to) {
        requireProviderId(providerId);
        requireCertificateId(certificateId);
        inTenant(actor, () -> {
            int changed = jdbc.update("""
                    UPDATE public.helixis_saml_provider_signing_certificates
                    SET status=?
                    WHERE tenant_id=? AND provider_id=? AND certificate_id=? AND status=?
                    """, to, actor.tenantId(), providerId, certificateId, from);
            requireOneRow(changed, "SAML certificate was not found or transition is not allowed");
            return null;
        });
    }

    private ProviderAdminResult loadResult(String tenantId, String providerId) {
        return jdbc.queryForObject("""
                SELECT tenant_id,provider_id,version,status
                FROM public.helixis_saml_provider_registrations
                WHERE tenant_id=? AND provider_id=?
                """, (rs, rowNum) -> new ProviderAdminResult(
                    rs.getString("tenant_id"),
                    rs.getString("provider_id"),
                    rs.getLong("version"),
                    Status.valueOf(rs.getString("status"))),
                tenantId, providerId);
    }

    private <T> T inTenant(SamlProviderAdminActor actor, java.util.function.Supplier<T> work) {
        Objects.requireNonNull(actor, "actor");
        return transactions.execute(status -> {
            setLocal("helixis.tenant_id", actor.tenantId());
            setLocal("helixis.saml_provider_admin_actor_membership_id", actor.membershipId());
            setLocal("helixis.saml_provider_admin_actor_issuer", actor.issuer());
            setLocal("helixis.saml_provider_admin_actor_subject", actor.subject());
            setLocal("helixis.saml_provider_admin_mfa_authenticated_at", actor.mfaAuthenticatedAt().toString());
            setLocal("helixis.saml_provider_admin_mfa_method", actor.mfaMethod().name());
            setLocal("helixis.saml_provider_admin_rationale", actor.rationale());
            return work.get();
        });
    }

    private void setLocal(String key, String value) {
        jdbc.queryForObject("SELECT set_config(?, ?, true)", String.class, key, value);
    }

    static CertificateValidity validateCertificateForTrust(X509Certificate certificate, Instant now) {
        Objects.requireNonNull(certificate, "certificate");
        Objects.requireNonNull(now, "now");
        Instant notBefore = certificate.getNotBefore().toInstant();
        Instant notAfter = certificate.getNotAfter().toInstant();
        if (!notAfter.isAfter(now) || !notAfter.isAfter(notBefore)) {
            throw new IllegalArgumentException("Certificate validity interval is expired or invalid");
        }
        if (!(certificate.getPublicKey() instanceof RSAPublicKey rsa)
                || rsa.getModulus().bitLength() < 2048) {
            throw new IllegalArgumentException(
                    "IdP signing certificate must contain an RSA key of at least 2048 bits");
        }
        boolean[] keyUsage = certificate.getKeyUsage();
        if (keyUsage == null || keyUsage.length == 0 || !keyUsage[0]) {
            throw new IllegalArgumentException(
                    "IdP signing certificate must explicitly permit digital signatures");
        }
        // A not-yet-valid certificate may be staged before the rollover date.
        // The authentication registry does not return it until notBefore.
        return new CertificateValidity(notBefore, notAfter);
    }

    record CertificateValidity(Instant notBefore, Instant notAfter) {
        CertificateValidity {
            Objects.requireNonNull(notBefore, "notBefore");
            Objects.requireNonNull(notAfter, "notAfter");
            if (!notAfter.isAfter(notBefore)) {
                throw new IllegalArgumentException("Certificate validity interval is invalid");
            }
        }
    }

    private static X509Certificate parseCertificate(String pem) {
        try {
            String begin = "-----BEGIN CERTIFICATE-----";
            String end = "-----END CERTIFICATE-----";
            if (pem.indexOf(begin) != pem.lastIndexOf(begin)
                    || pem.indexOf(end) != pem.lastIndexOf(end)
                    || !pem.trim().startsWith(begin)
                    || !pem.trim().endsWith(end)) {
                throw new IllegalArgumentException("Exactly one PEM X.509 certificate is required");
            }
            String encoded = pem.replace(begin, "").replace(end, "").replaceAll("\\s", "");
            byte[] der = Base64.getDecoder().decode(encoded);
            var parsed = CertificateFactory.getInstance("X.509")
                    .generateCertificates(new ByteArrayInputStream(der));
            if (parsed.size() != 1 || !(parsed.iterator().next() instanceof X509Certificate certificate)) {
                throw new IllegalArgumentException("Exactly one X.509 certificate is required");
            }
            return certificate;
        } catch (Exception invalid) {
            throw new IllegalArgumentException("SAML signing certificate is not valid single-certificate PEM X.509", invalid);
        }
    }

    private static String fingerprint(X509Certificate certificate) {
        try {
            return HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded()));
        } catch (Exception failure) {
            throw new IllegalStateException("Unable to compute X.509 certificate fingerprint", failure);
        }
    }

    private static String bindingValue(SamlProviderConfiguration.Binding binding) {
        return switch (binding) {
            case HTTP_REDIRECT -> "HTTP-Redirect";
            case HTTP_POST -> "HTTP-POST";
        };
    }

    private static void requireProviderId(String providerId) {
        if (providerId == null || !providerId.matches("[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?")) {
            throw new IllegalArgumentException("providerId has an invalid format");
        }
    }

    private static void requireCertificateId(String certificateId) {
        if (certificateId == null || certificateId.isBlank() || certificateId.length() > 128) {
            throw new IllegalArgumentException("certificateId is required and bounded");
        }
    }

    private static void requireOneRow(int count, String message) {
        if (count != 1) {
            throw new IllegalStateException(message);
        }
    }
}
