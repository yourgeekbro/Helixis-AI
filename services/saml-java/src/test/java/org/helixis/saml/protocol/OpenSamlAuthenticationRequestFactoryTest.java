package org.helixis.saml.protocol;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.zip.Inflater;
import java.util.zip.InflaterInputStream;

import org.helixis.saml.config.SamlServiceProperties;
import org.helixis.saml.crypto.FailClosedSamlRequestSigningKeyProvider;
import org.helixis.saml.crypto.SamlRequestSigningKeyProvider;
import org.helixis.saml.registry.SamlAuthenticationTransactionService.StartedTransaction;
import org.helixis.saml.registry.SamlProviderConfiguration;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.opensaml.core.config.InitializationService;
import org.springframework.beans.factory.ObjectProvider;

class OpenSamlAuthenticationRequestFactoryTest {

    private static final String RSA_SHA256 =
            "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
    private static final String PERSISTENT_NAME_ID =
            "urn:oasis:names:tc:SAML:2.0:nameid-format:persistent";
    private static final Instant CREATED_AT = Instant.parse("2027-01-01T00:00:00Z");
    private static final SamlServiceProperties PROPERTIES = new SamlServiceProperties(
            true, 262144, 196608, Duration.ofMinutes(5), Duration.ofSeconds(60));

    @BeforeAll
    static void initializeOpenSaml() throws Exception {
        InitializationService.initialize();
    }

    @Test
    void signedRedirectUsesExactEncodedBindingInputAndTenantProviderVersion() throws Exception {
        CapturingSigningProvider signer = new CapturingSigningProvider();
        OpenSamlAuthenticationRequestFactory factory = factory(signer);

        URI redirect = factory.createRedirect(provider(true), transaction());
        Map<String, String> rawParameters = rawQueryParameters(redirect);

        assertEquals("tenant=tenant-a", redirect.getRawQuery().substring(0, "tenant=tenant-a".length()));
        assertTrue(rawParameters.containsKey("SAMLRequest"));
        assertTrue(rawParameters.containsKey("RelayState"));
        assertEquals(RSA_SHA256, decode(rawParameters.get("SigAlg")));
        assertTrue(rawParameters.containsKey("Signature"));

        String expectedSigningInput = "SAMLRequest=" + rawParameters.get("SAMLRequest")
                + "&RelayState=" + rawParameters.get("RelayState")
                + "&SigAlg=" + rawParameters.get("SigAlg");
        assertArrayEquals(expectedSigningInput.getBytes(StandardCharsets.UTF_8), signer.signingInput);
        assertEquals("tenant-a", signer.tenantId);
        assertEquals("keycloak", signer.providerId);
        assertEquals(23L, signer.providerVersion);

        byte[] signatureBytes = Base64.getDecoder().decode(decode(rawParameters.get("Signature")));
        Signature verifier = Signature.getInstance("SHA256withRSA");
        verifier.initVerify(signer.keyPair.getPublic());
        verifier.update(expectedSigningInput.getBytes(StandardCharsets.UTF_8));
        assertTrue(verifier.verify(signatureBytes), "Redirect signature must cover exact encoded query bytes");

        String xml = inflateAuthnRequest(rawParameters.get("SAMLRequest"));
        assertTrue(xml.contains("ID=\"_" + "A".repeat(43) + "\""));
        assertTrue(xml.contains("Destination=\"https://idp.example.test/sso?tenant=tenant-a\""));
        assertTrue(xml.contains("AssertionConsumerServiceURL=\"https://helixis.example.test/api/auth/saml/acs/tenant-a/keycloak\""));
        assertTrue(xml.contains("https://helixis.example.test/saml"));
        assertTrue(xml.contains(PERSISTENT_NAME_ID));
    }

    @Test
    void unsignedProviderDoesNotRequestOrAppendRedirectSignature() {
        ObjectProvider<SamlRequestSigningKeyProvider> signingProviders = mock(ObjectProvider.class);
        OpenSamlAuthenticationRequestFactory factory = new OpenSamlAuthenticationRequestFactory(
                signingProviders, PROPERTIES);

        URI redirect = factory.createRedirect(provider(false), transaction());
        Map<String, String> parameters = rawQueryParameters(redirect);

        assertTrue(parameters.containsKey("SAMLRequest"));
        assertTrue(parameters.containsKey("RelayState"));
        assertFalse(parameters.containsKey("SigAlg"));
        assertFalse(parameters.containsKey("Signature"));
        verify(signingProviders, never()).getIfAvailable();
    }

    @Test
    void transactionBindingMustMatchProviderBeforeSigning() throws Exception {
        CapturingSigningProvider signer = new CapturingSigningProvider();
        OpenSamlAuthenticationRequestFactory factory = factory(signer);
        StartedTransaction mismatched = transaction(
                URI.create("https://idp.example.test/sso?tenant=tenant-a"),
                SamlProviderConfiguration.Binding.HTTP_POST);

        assertThrows(IllegalArgumentException.class,
                () -> factory.createRedirect(provider(true), mismatched));
        assertFalse(signer.called, "A mismatched transaction must be rejected before signing");
    }

    @Test
    void reservedDestinationQueryParameterIsRejectedBeforeSigning() throws Exception {
        CapturingSigningProvider signer = new CapturingSigningProvider();
        OpenSamlAuthenticationRequestFactory factory = factory(signer);
        URI reservedDestination = URI.create("https://idp.example.test/sso?SAMLRequest=forged");

        assertThrows(IllegalStateException.class, () -> factory.createRedirect(
                provider(true, reservedDestination, SamlProviderConfiguration.Binding.HTTP_REDIRECT),
                transaction(reservedDestination, SamlProviderConfiguration.Binding.HTTP_REDIRECT)));
        assertFalse(signer.called, "An ambiguous destination must not invoke the signing backend");
    }

    @Test
    void missingSignerFailsClosedThroughRequestFactory() {
        OpenSamlAuthenticationRequestFactory factory = factory(null);

        IllegalStateException failure = assertThrows(
                IllegalStateException.class,
                () -> factory.createRedirect(provider(true), transaction()));

        assertTrue(failure.getMessage().contains("SAML_REQUEST_SIGNING_KEY_BACKEND_UNAVAILABLE"));
    }

    @Test
    void signerReturningInvalidSignatureLengthIsRejected() {
        SamlRequestSigningKeyProvider invalidSigner = (tenant, providerId, version, signingInput) -> new byte[255];
        OpenSamlAuthenticationRequestFactory factory = factory(invalidSigner);

        IllegalStateException failure = assertThrows(
                IllegalStateException.class,
                () -> factory.createRedirect(provider(true), transaction()));

        assertTrue(failure.getMessage().contains("invalid RSA-SHA256 signature length"));
    }

    @Test
    void signerBackendExceptionPropagatesWithoutFallback() {
        SamlRequestSigningKeyProvider unavailable = (tenant, providerId, version, signingInput) -> {
            throw new IllegalStateException("APPROVED_SIGNER_UNREACHABLE");
        };
        OpenSamlAuthenticationRequestFactory factory = factory(unavailable);

        IllegalStateException failure = assertThrows(
                IllegalStateException.class,
                () -> factory.createRedirect(provider(true), transaction()));

        assertEquals("APPROVED_SIGNER_UNREACHABLE", failure.getMessage());
    }

    @Test
    void explicitFailClosedProviderIsUsedWhenNoSignerBeanIsAvailable() {
        FailClosedSamlRequestSigningKeyProvider failClosed =
                new FailClosedSamlRequestSigningKeyProvider();

        assertThrows(IllegalStateException.class, () ->
                failClosed.signRedirectQuery("tenant-a", "keycloak", 23, new byte[]{1, 2, 3}));
    }

    private static OpenSamlAuthenticationRequestFactory factory(SamlRequestSigningKeyProvider signer) {
        ObjectProvider<SamlRequestSigningKeyProvider> signingProviders = mock(ObjectProvider.class);
        when(signingProviders.getIfAvailable()).thenReturn(signer);
        return new OpenSamlAuthenticationRequestFactory(signingProviders, PROPERTIES);
    }

    private static SamlProviderConfiguration provider(boolean signedRequests) {
        return provider(
                signedRequests,
                URI.create("https://idp.example.test/sso?tenant=tenant-a"),
                SamlProviderConfiguration.Binding.HTTP_REDIRECT);
    }

    private static SamlProviderConfiguration provider(
            boolean signedRequests, URI idpSsoUrl, SamlProviderConfiguration.Binding binding) {
        Instant notBefore = CREATED_AT.minusSeconds(3600);
        Instant notAfter = CREATED_AT.plusSeconds(86400);
        var certificate = new SamlProviderConfiguration.TrustedSigningCertificate(
                "synthetic-idp-key",
                "-----BEGIN CERTIFICATE-----\n" + "A".repeat(128) + "\n-----END CERTIFICATE-----",
                "a".repeat(64),
                notBefore,
                notAfter,
                SamlProviderConfiguration.CertificateStatus.TRUSTED);
        return new SamlProviderConfiguration(
                "tenant-a",
                "keycloak",
                23,
                "https://idp.example.test/entity",
                idpSsoUrl,
                binding,
                "https://helixis.example.test/saml",
                URI.create("https://helixis.example.test/api/auth/saml/acs/tenant-a/keycloak"),
                true,
                true,
                signedRequests,
                Set.of(PERSISTENT_NAME_ID),
                Duration.ofMinutes(5),
                java.util.List.of(certificate));
    }

    private static StartedTransaction transaction() {
        return transaction(
                URI.create("https://idp.example.test/sso?tenant=tenant-a"),
                SamlProviderConfiguration.Binding.HTTP_REDIRECT);
    }

    private static StartedTransaction transaction(
            URI idpSsoUrl, SamlProviderConfiguration.Binding binding) {
        return new StartedTransaction(
                "_" + "A".repeat(43),
                "B".repeat(43),
                "tenant-a",
                "keycloak",
                23,
                CREATED_AT,
                idpSsoUrl,
                binding,
                "https://helixis.example.test/saml",
                URI.create("https://helixis.example.test/api/auth/saml/acs/tenant-a/keycloak"));
    }

    private static Map<String, String> rawQueryParameters(URI uri) {
        Map<String, String> values = new HashMap<>();
        for (String pair : uri.getRawQuery().split("&")) {
            int equals = pair.indexOf('=');
            String rawName = equals < 0 ? pair : pair.substring(0, equals);
            String rawValue = equals < 0 ? "" : pair.substring(equals + 1);
            String name = URLDecoder.decode(rawName, StandardCharsets.UTF_8);
            if (values.putIfAbsent(name, rawValue) != null) {
                throw new IllegalStateException("Duplicate Redirect binding parameter: " + name);
            }
        }
        return values;
    }

    private static String decode(String rawValue) {
        return URLDecoder.decode(rawValue, StandardCharsets.UTF_8);
    }

    private static String inflateAuthnRequest(String rawEncodedRequest) throws Exception {
        byte[] compressed = Base64.getDecoder().decode(decode(rawEncodedRequest));
        try (InflaterInputStream input = new InflaterInputStream(
                new ByteArrayInputStream(compressed), new Inflater(true))) {
            return new String(input.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static final class CapturingSigningProvider implements SamlRequestSigningKeyProvider {
        private final KeyPair keyPair;
        private String tenantId;
        private String providerId;
        private long providerVersion;
        private byte[] signingInput;
        private boolean called;

        private CapturingSigningProvider() throws Exception {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
            generator.initialize(2048);
            keyPair = generator.generateKeyPair();
        }

        @Override
        public byte[] signRedirectQuery(
                String tenantId,
                String providerId,
                long providerVersion,
                byte[] signingInput) {
            this.called = true;
            this.tenantId = tenantId;
            this.providerId = providerId;
            this.providerVersion = providerVersion;
            this.signingInput = signingInput.clone();
            try {
                Signature signature = Signature.getInstance("SHA256withRSA");
                signature.initSign(keyPair.getPrivate());
                signature.update(signingInput);
                return signature.sign();
            } catch (Exception failure) {
                throw new IllegalStateException("Synthetic test signer failed", failure);
            }
        }
    }
}
