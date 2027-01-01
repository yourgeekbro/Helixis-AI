package org.helixis.saml.registry;

import java.io.ByteArrayInputStream;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.Arrays;
import java.util.Base64;

/** Strict parser for exactly one PEM-encoded X.509 certificate. */
public final class SamlX509CertificateSupport {

    private static final String BEGIN = "-----BEGIN CERTIFICATE-----";
    private static final String END = "-----END CERTIFICATE-----";

    private SamlX509CertificateSupport() {}

    public static X509Certificate parseSinglePemCertificate(String pem) {
        if (pem == null || pem.length() < 100 || pem.length() > 32768) {
            throw new IllegalArgumentException("SAML signing certificate PEM is outside the allowed bounds");
        }
        String value = pem.trim();
        if (!value.startsWith(BEGIN) || !value.endsWith(END)
                || value.indexOf(BEGIN) != 0
                || value.lastIndexOf(BEGIN) != 0
                || value.indexOf(END) != value.length() - END.length()
                || value.lastIndexOf(END) != value.length() - END.length()) {
            throw new IllegalArgumentException("Exactly one PEM X.509 certificate is required");
        }

        String encoded = value.substring(BEGIN.length(), value.length() - END.length())
                .replaceAll("\\s", "");
        if (encoded.isEmpty() || !encoded.matches("[A-Za-z0-9+/]+={0,2}")) {
            throw new IllegalArgumentException("SAML signing certificate PEM body is malformed");
        }

        byte[] der;
        try {
            der = Base64.getDecoder().decode(encoded);
        } catch (IllegalArgumentException malformedBase64) {
            throw new IllegalArgumentException("SAML signing certificate PEM body is not valid Base64", malformedBase64);
        }
        try {
            ByteArrayInputStream input = new ByteArrayInputStream(der);
            X509Certificate certificate = (X509Certificate) CertificateFactory.getInstance("X.509")
                    .generateCertificate(input);
            if (input.available() != 0) {
                throw new IllegalArgumentException("PEM must contain exactly one DER certificate");
            }
            return certificate;
        } catch (IllegalArgumentException failure) {
            throw failure;
        } catch (Exception failure) {
            throw new IllegalArgumentException("SAML signing certificate is not valid X.509", failure);
        } finally {
            Arrays.fill(der, (byte) 0);
        }
    }
}
