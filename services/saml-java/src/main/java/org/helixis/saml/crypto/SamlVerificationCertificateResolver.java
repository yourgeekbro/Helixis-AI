package org.helixis.saml.crypto;

import java.io.ByteArrayInputStream;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.interfaces.RSAPublicKey;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Objects;

import org.helixis.saml.registry.SamlProviderConfiguration;
import org.springframework.stereotype.Component;

/**
 * Resolves and validates the exact IdP verification-key set for an immutable
 * tenant/provider/configuration version. No message-embedded or local fallback
 * trust source is consulted.
 */
@Component
public final class SamlVerificationCertificateResolver {

    private final SamlVerificationKeyProvider keyProvider;

    public SamlVerificationCertificateResolver(SamlVerificationKeyProvider keyProvider) {
        this.keyProvider = Objects.requireNonNull(keyProvider, "keyProvider");
    }

    public List<X509Certificate> resolveActiveCertificates(
            SamlProviderConfiguration provider,
            Instant now) {
        Objects.requireNonNull(provider, "provider");
        Objects.requireNonNull(now, "now");

        SamlVerificationKeySet keySet = Objects.requireNonNull(
                keyProvider.resolveTrustedSigningKeys(provider),
                "SAML verification-key backend returned no key set");
        if (!provider.tenantId().equals(keySet.tenantId())
                || !provider.providerId().equals(keySet.providerId())
                || provider.version() != keySet.providerVersion()) {
            throw new IllegalStateException("SAML_VERIFICATION_KEY_SCOPE_OR_VERSION_MISMATCH");
        }
        List<SamlProviderConfiguration.TrustedSigningCertificate> certificates = keySet.certificates();
        if (certificates.isEmpty()) {
            throw new IllegalStateException("SAML_VERIFICATION_KEY_MATERIAL_MISSING");
        }

        List<X509Certificate> active = new ArrayList<>();
        for (SamlProviderConfiguration.TrustedSigningCertificate trusted : certificates) {
            if (trusted.status() == SamlProviderConfiguration.CertificateStatus.REVOKED
                    || now.isBefore(trusted.notBefore())
                    || !now.isBefore(trusted.notAfter())) {
                continue;
            }
            active.add(parseAndValidate(trusted, now));
        }
        if (active.isEmpty()) {
            throw new IllegalStateException("SAML_VERIFICATION_KEY_MATERIAL_NOT_CURRENT");
        }
        return List.copyOf(active);
    }

    private static X509Certificate parseAndValidate(
            SamlProviderConfiguration.TrustedSigningCertificate trusted,
            Instant now) {
        try {
            String encoded = trusted.certificatePem()
                    .replace("-----BEGIN CERTIFICATE-----", "")
                    .replace("-----END CERTIFICATE-----", "")
                    .replaceAll("\\s", "");
            byte[] der = java.util.Base64.getDecoder().decode(encoded);
            X509Certificate certificate = (X509Certificate) CertificateFactory.getInstance("X.509")
                    .generateCertificate(new ByteArrayInputStream(der));
            certificate.checkValidity(java.util.Date.from(now));

            if (!(certificate.getPublicKey() instanceof RSAPublicKey rsa)
                    || rsa.getModulus().bitLength() < 2048) {
                throw new IllegalArgumentException(
                        "Pinned IdP certificate must contain an RSA key of at least 2048 bits");
            }
            boolean[] keyUsage = certificate.getKeyUsage();
            if (keyUsage == null || keyUsage.length == 0 || !keyUsage[0]) {
                throw new IllegalArgumentException(
                        "Pinned IdP certificate must explicitly permit digital signatures");
            }

            Instant actualNotBefore = certificate.getNotBefore().toInstant();
            Instant actualNotAfter = certificate.getNotAfter().toInstant();
            if (Math.abs(java.time.Duration.between(actualNotBefore, trusted.notBefore()).toSeconds()) > 1
                    || Math.abs(java.time.Duration.between(actualNotAfter, trusted.notAfter()).toSeconds()) > 1) {
                throw new IllegalArgumentException(
                        "Pinned IdP certificate validity metadata does not match certificate bytes");
            }

            String fingerprint = HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded()));
            if (!MessageDigest.isEqual(
                    fingerprint.getBytes(java.nio.charset.StandardCharsets.US_ASCII),
                    trusted.sha256Fingerprint().getBytes(java.nio.charset.StandardCharsets.US_ASCII))) {
                throw new IllegalArgumentException("Pinned IdP certificate fingerprint mismatch");
            }
            return certificate;
        } catch (IllegalArgumentException failure) {
            throw failure;
        } catch (Exception failure) {
            throw new IllegalArgumentException("Pinned IdP signing certificate is invalid", failure);
        }
    }
}
