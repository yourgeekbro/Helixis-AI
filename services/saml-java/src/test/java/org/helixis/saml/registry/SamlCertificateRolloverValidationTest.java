package org.helixis.saml.registry;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.security.KeyPairGenerator;
import java.time.Instant;
import java.util.Date;

import java.security.cert.X509Certificate;

import org.junit.jupiter.api.Test;

class SamlCertificateRolloverValidationTest {

    @Test
    void futureDatedCertificateCanBeStagedBeforeItsActivationTime() throws Exception {
        Instant now = Instant.parse("2027-01-01T00:00:00Z");
        Instant notBefore = now.plusSeconds(86_400);
        Instant notAfter = now.plusSeconds(365L * 86_400);

        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        var publicKey = generator.generateKeyPair().getPublic();
        X509Certificate certificate = mock(X509Certificate.class);
        when(certificate.getNotBefore()).thenReturn(Date.from(notBefore));
        when(certificate.getNotAfter()).thenReturn(Date.from(notAfter));
        when(certificate.getPublicKey()).thenReturn(publicKey);
        when(certificate.getKeyUsage()).thenReturn(new boolean[]{true});

        var validity = JdbcSamlProviderAdministration.validateCertificateForTrust(certificate, now);

        assertEquals(notBefore, validity.notBefore());
        assertEquals(notAfter, validity.notAfter());
    }

    @Test
    void expiredCertificateCannotBeStaged() throws Exception {
        Instant now = Instant.parse("2027-01-01T00:00:00Z");
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        X509Certificate certificate = mock(X509Certificate.class);
        when(certificate.getNotBefore()).thenReturn(Date.from(now.minusSeconds(7200)));
        when(certificate.getNotAfter()).thenReturn(Date.from(now.minusSeconds(1)));
        when(certificate.getPublicKey()).thenReturn(generator.generateKeyPair().getPublic());
        when(certificate.getKeyUsage()).thenReturn(new boolean[]{true});

        assertThrows(IllegalArgumentException.class,
                () -> JdbcSamlProviderAdministration.validateCertificateForTrust(certificate, now));
    }

    @Test
    void certificateWithoutDigitalSignatureUsageCannotBeStaged() throws Exception {
        Instant now = Instant.parse("2027-01-01T00:00:00Z");
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        X509Certificate certificate = mock(X509Certificate.class);
        when(certificate.getNotBefore()).thenReturn(Date.from(now.minusSeconds(60)));
        when(certificate.getNotAfter()).thenReturn(Date.from(now.plusSeconds(86_400)));
        when(certificate.getPublicKey()).thenReturn(generator.generateKeyPair().getPublic());
        when(certificate.getKeyUsage()).thenReturn(new boolean[]{false});

        assertThrows(IllegalArgumentException.class,
                () -> JdbcSamlProviderAdministration.validateCertificateForTrust(certificate, now));
    }
}
