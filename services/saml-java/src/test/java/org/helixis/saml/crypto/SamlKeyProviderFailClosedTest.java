package org.helixis.saml.crypto;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;

import org.helixis.saml.registry.SamlProviderConfiguration;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class SamlKeyProviderFailClosedTest {
    private String certificatePem;
    private X509Certificate certificate;
    private SamlProviderConfiguration provider;

    @BeforeEach
    void setUp() throws Exception {
        try (InputStream input = getClass().getResourceAsStream("/saml/synthetic-idp-signing-cert.pem")) {
            certificatePem = new String(input.readAllBytes(), StandardCharsets.US_ASCII);
        }
        certificate = (X509Certificate) CertificateFactory.getInstance("X.509")
                .generateCertificate(new java.io.ByteArrayInputStream(
                        certificatePem.getBytes(StandardCharsets.US_ASCII)));
        provider = provider(certificatePem, fingerprint(certificate), certificate.getNotBefore().toInstant(),
                certificate.getNotAfter().toInstant(), SamlProviderConfiguration.CertificateStatus.TRUSTED);
    }

    @Test
    void missingVerificationBackendRejectsWithoutFallback() {
        var unavailable = new FailClosedSamlVerificationKeyProvider();
        assertThrows(IllegalStateException.class, () -> unavailable.resolveTrustedSigningKeys(provider));
    }

    @Test
    void missingSigningBackendRejectsWithoutGeneratingLocalKey() {
        var unavailable = new FailClosedSamlRequestSigningKeyProvider();
        assertTrue(assertThrows(IllegalStateException.class, () ->
                unavailable.signRedirectQuery("tenant-a", "keycloak", 1, new byte[]{1, 2, 3}))
                .getMessage().contains("BACKEND_UNAVAILABLE"));
    }

    @Test
    void missingWrappingBackendRejectsScopedWrapAndUnwrap() {
        var unavailable = new FailClosedSamlDataKeyWrappingProvider();
        var context = new SamlDataKeyWrappingContext(
                "tenant-a", "keycloak", 7,
                SamlDataKeyWrappingContext.Purpose.IDENTITY_HANDOFF);
        var wrapped = new SamlWrappedDataKey("opaque-key-reference:v1", new byte[256]);
        assertTrue(assertThrows(IllegalStateException.class, () ->
                unavailable.wrap(context, new byte[32])).getMessage()
                .contains("BACKEND_UNAVAILABLE"));
        assertTrue(assertThrows(IllegalStateException.class, () ->
                unavailable.unwrap(context, wrapped)).getMessage()
                .contains("BACKEND_UNAVAILABLE"));
    }

    @Test
    void dataKeyWrappingContextRequiresValidProviderScopeAndPurpose() {
        assertThrows(IllegalArgumentException.class, () -> new SamlDataKeyWrappingContext(
                " ", "keycloak", 7, SamlDataKeyWrappingContext.Purpose.IDENTITY_HANDOFF));
        assertThrows(IllegalArgumentException.class, () -> new SamlDataKeyWrappingContext(
                "tenant-a", "INVALID_PROVIDER", 7, SamlDataKeyWrappingContext.Purpose.IDENTITY_HANDOFF));
        assertThrows(IllegalArgumentException.class, () -> new SamlDataKeyWrappingContext(
                "tenant-a", "keycloak", 0, SamlDataKeyWrappingContext.Purpose.IDENTITY_HANDOFF));
        assertThrows(NullPointerException.class, () -> new SamlDataKeyWrappingContext(
                "tenant-a", "keycloak", 7, null));
    }

    @Test
    void wrappedDataKeyUsesDefensiveCopiesAndBoundedOpaqueReference() {
        assertThrows(IllegalArgumentException.class, () ->
                new SamlWrappedDataKey(" ", new byte[256]));
        assertThrows(IllegalArgumentException.class, () ->
                new SamlWrappedDataKey("key-reference:v1", new byte[8]));
        byte[] ciphertext = new byte[256];
        SamlWrappedDataKey wrapped = new SamlWrappedDataKey("opaque-key-reference:v7", ciphertext);
        ciphertext[0] = 1;
        assertEquals(0, wrapped.wrappedKey()[0]);
        byte[] exposed = wrapped.wrappedKey();
        exposed[0] = 2;
        assertEquals(0, wrapped.wrappedKey()[0]);
    }

    @Test
    void activePinnedSyntheticCertificateIsResolved() {
        var resolver = new SamlVerificationCertificateResolver(p -> new SamlVerificationKeySet(p.tenantId(), p.providerId(), p.version(), provider.signingCertificates()));
        assertEquals(1, resolver.resolveActiveCertificates(provider, Instant.now()).size());
    }

    @Test
    void expiredCertificateIsRejected() throws Exception {
        var expiredProvider = provider(certificatePem, fingerprint(certificate),
                Instant.parse("2020-01-01T00:00:00Z"), Instant.parse("2021-01-01T00:00:00Z"),
                SamlProviderConfiguration.CertificateStatus.TRUSTED);
        var resolver = new SamlVerificationCertificateResolver(p -> new SamlVerificationKeySet(p.tenantId(), p.providerId(), p.version(), expiredProvider.signingCertificates()));
        assertThrows(IllegalStateException.class,
                () -> resolver.resolveActiveCertificates(expiredProvider, Instant.now()));
    }

    @Test
    void revokedCertificateIsRejected() throws Exception {
        var revokedProvider = provider(certificatePem, fingerprint(certificate),
                certificate.getNotBefore().toInstant(), certificate.getNotAfter().toInstant(),
                SamlProviderConfiguration.CertificateStatus.REVOKED);
        var resolver = new SamlVerificationCertificateResolver(p -> new SamlVerificationKeySet(p.tenantId(), p.providerId(), p.version(), revokedProvider.signingCertificates()));
        assertThrows(IllegalStateException.class,
                () -> resolver.resolveActiveCertificates(revokedProvider, Instant.now()));
    }

    @Test
    void retiringCertificateRemainsTrustedDuringOverlap() {
        var retiringProvider = provider(certificatePem, fingerprintUnchecked(certificate),
                certificate.getNotBefore().toInstant(), certificate.getNotAfter().toInstant(),
                SamlProviderConfiguration.CertificateStatus.RETIRING);
        var resolver = new SamlVerificationCertificateResolver(p ->
                new SamlVerificationKeySet(p.tenantId(), p.providerId(), p.version(),
                        retiringProvider.signingCertificates()));

        assertEquals(1, resolver.resolveActiveCertificates(retiringProvider, Instant.now()).size());
    }

    private static String fingerprintUnchecked(X509Certificate value) {
        try {
            return fingerprint(value);
        } catch (Exception failure) {
            throw new IllegalStateException(failure);
        }
    }

    @Test
    void fingerprintMismatchRejectsCertificate() throws Exception {
        var badProvider = provider(certificatePem, "0".repeat(64),
                certificate.getNotBefore().toInstant(), certificate.getNotAfter().toInstant(),
                SamlProviderConfiguration.CertificateStatus.TRUSTED);
        var resolver = new SamlVerificationCertificateResolver(p -> new SamlVerificationKeySet(p.tenantId(), p.providerId(), p.version(), badProvider.signingCertificates()));
        assertThrows(IllegalArgumentException.class,
                () -> resolver.resolveActiveCertificates(badProvider, Instant.now()));
    }

    @Test
    void unreachableBackendPropagatesFailureAndDoesNotUseRegistryFallback() {
        SamlVerificationKeyProvider unavailable = p -> {
            throw new IllegalStateException("SAML_VERIFICATION_KEY_BACKEND_UNAVAILABLE");
        };
        var resolver = new SamlVerificationCertificateResolver(unavailable);
        assertTrue(assertThrows(IllegalStateException.class,
                () -> resolver.resolveActiveCertificates(provider, Instant.now()))
                .getMessage().contains("BACKEND_UNAVAILABLE"));
    }

    @Test
    void wrongProviderVersionRejectsVerificationKeys() {
        SamlVerificationKeyProvider stale = p -> new SamlVerificationKeySet(
                p.tenantId(), p.providerId(), p.version() - 1, p.signingCertificates());
        var resolver = new SamlVerificationCertificateResolver(stale);
        assertThrows(IllegalStateException.class,
                () -> resolver.resolveActiveCertificates(provider, Instant.now()));
    }

    private static SamlProviderConfiguration provider(
            String pem, String fingerprint, Instant notBefore, Instant notAfter,
            SamlProviderConfiguration.CertificateStatus status) {
        return new SamlProviderConfiguration(
                "tenant-a", "keycloak", 7, "https://idp.example.test/entity",
                java.net.URI.create("https://idp.example.test/sso"),
                SamlProviderConfiguration.Binding.HTTP_REDIRECT,
                "https://helixis.example.test/saml",
                java.net.URI.create("https://helixis.example.test/api/auth/saml/acs/tenant-a/keycloak"),
                true, true, true,
                Set.of("urn:oasis:names:tc:SAML:2.0:nameid-format:persistent"),
                java.time.Duration.ofMinutes(5),
                List.of(new SamlProviderConfiguration.TrustedSigningCertificate(
                        "synthetic-idp-key-1", pem, fingerprint, notBefore, notAfter, status)));
    }

    private static String fingerprint(X509Certificate certificate) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded()));
    }
}
