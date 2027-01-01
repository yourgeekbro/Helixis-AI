package org.helixis.saml.api;

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.cert.X509Certificate;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import org.helixis.saml.crypto.SamlIdentityHandoffService;
import org.helixis.saml.protocol.OpenSamlAuthenticationRequestFactory;
import org.helixis.saml.protocol.SamlResponseProcessingService;
import org.helixis.saml.registry.SamlAuthenticationTransactionService;
import org.helixis.saml.registry.SamlProviderConfiguration;
import org.helixis.saml.registry.SamlProviderRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/**
 * Exercises the real protocol controller through the registered Spring Security
 * filter chain. The X.509 request attribute is a synthetic servlet fixture, not
 * a TLS-handshake test; wire-level mTLS is covered by the HTTPS transport suite.
 */
@SpringBootTest(
        classes = org.helixis.saml.SamlServiceApplication.class,
        properties = {
            "helixis.saml.enabled=true",
            "helixis.saml.protocol-api.enabled=true",
            "helixis.saml.protocol-api.mtls-enabled=true",
            "helixis.saml.protocol-api.expected-client-uri-san=spiffe://helixis.test/workloads/nextjs",
            "helixis.saml.protocol-api.max-form-body-bytes=1024",
            "server.ssl.enabled=false"
        })
@AutoConfigureMockMvc
class SamlProtocolControllerHttpIntegrationTest {

    private static final String TENANT = "tenant-http-test";
    private static final String PROVIDER = "keycloak";
    private static final String CORRELATION = "C".repeat(43);
    private static final String HANDOFF_CODE = "H".repeat(43);
    private static final String EXPECTED_SAN = "spiffe://helixis.test/workloads/nextjs";
    private static final String CERTIFICATE_ATTRIBUTE = "jakarta.servlet.request.X509Certificate";
    private static final String CLIENT_AUTH_EKU = "1.3.6.1.5.5.7.3.2";

    @Autowired
    private MockMvc mvc;

    @MockitoBean
    private SamlProviderRegistry providers;

    @MockitoBean
    private SamlAuthenticationTransactionService transactions;

    @MockitoBean
    private OpenSamlAuthenticationRequestFactory requests;

    @MockitoBean
    private SamlResponseProcessingService responses;

    @MockitoBean
    private SamlIdentityHandoffService handoffs;

    private SamlProviderConfiguration provider;
    private SamlAuthenticationTransactionService.StartedTransaction started;

    @BeforeEach
    void setUp() {
        Instant now = Instant.now();
        provider = new SamlProviderConfiguration(
                TENANT,
                PROVIDER,
                7,
                "https://idp.example.test/entity",
                URI.create("https://idp.example.test/sso"),
                SamlProviderConfiguration.Binding.HTTP_REDIRECT,
                "https://helixis.example.test/saml/sp",
                URI.create("https://helixis.example.test/api/auth/saml/acs"),
                true,
                true,
                false,
                Set.of("urn:oasis:names:tc:SAML:2.0:nameid-format:persistent"),
                Duration.ofMinutes(5),
                List.of(new SamlProviderConfiguration.TrustedSigningCertificate(
                        "synthetic-cert",
                        "-----BEGIN CERTIFICATE-----\nZmFrZQ==\n-----END CERTIFICATE-----",
                        "a".repeat(64),
                        now.minusSeconds(60),
                        now.plusSeconds(3600),
                        SamlProviderConfiguration.CertificateStatus.TRUSTED)));

        started = new SamlAuthenticationTransactionService.StartedTransaction(
                "_" + "R".repeat(43),
                "S".repeat(43),
                TENANT,
                PROVIDER,
                7,
                now,
                provider.idpSsoUrl(),
                provider.idpSsoBinding(),
                provider.spEntityId(),
                provider.assertionConsumerServiceUrl());
    }

    @Test
    void requestStartRunsThroughWorkloadFilterAndReturnsOnlyRedirectMetadata() throws Exception {
        URI redirect = URI.create("https://idp.example.test/sso?SAMLRequest=synthetic");
        when(providers.findEnabled(TENANT, PROVIDER)).thenReturn(Optional.of(provider));
        when(transactions.start(provider, CORRELATION)).thenReturn(started);
        when(requests.createRedirect(provider, started)).thenReturn(redirect);

        mvc.perform(post("/internal/v1/saml/requests")
                        .with(workloadCertificate(EXPECTED_SAN))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"tenantId":"tenant-http-test","providerId":"keycloak",
                                 "browserCorrelationValue":"CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC"}
                                """))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", containsString("no-store")))
                .andExpect(jsonPath("$.redirectUri").value(redirect.toASCIIString()))
                .andExpect(jsonPath("$.requestId").value(started.requestId()))
                .andExpect(jsonPath("$.providerVersion").value(7));

        verify(transactions).start(provider, CORRELATION);
        verify(requests).createRedirect(provider, started);
    }

    @Test
    void responseValidationForwardsTheOriginalBoundedPostAndReturnsOpaqueHandoffOnly() throws Exception {
        String rawForm = "SAMLResponse=synthetic-response&RelayState=" + "S".repeat(43);
        when(responses.processPostResponse(
                eq(TENANT), eq(PROVIDER), eq(CORRELATION),
                eq(rawForm.getBytes(StandardCharsets.UTF_8))))
                .thenReturn(new SamlResponseProcessingService.ProcessingResult(HANDOFF_CODE, 7));

        mvc.perform(post("/internal/v1/saml/responses/validate")
                        .with(workloadCertificate(EXPECTED_SAN))
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .header("X-Helixis-SAML-Browser-Correlation", CORRELATION)
                        .header("X-Helixis-SAML-Tenant", TENANT)
                        .header("X-Helixis-SAML-Provider", PROVIDER)
                        .content(rawForm))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", containsString("no-store")))
                .andExpect(jsonPath("$.handoffCode").value(HANDOFF_CODE))
                .andExpect(jsonPath("$.providerVersion").value(7))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON));

        verify(responses).processPostResponse(
                TENANT, PROVIDER, CORRELATION, rawForm.getBytes(StandardCharsets.UTF_8));
    }

    @Test
    void oversizedResponsePostIsRejectedBeforeTheValidationServiceRuns() throws Exception {
        String oversizedForm = "x".repeat(1025);

        mvc.perform(post("/internal/v1/saml/responses/validate")
                        .with(workloadCertificate(EXPECTED_SAN))
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .header("X-Helixis-SAML-Browser-Correlation", CORRELATION)
                        .header("X-Helixis-SAML-Tenant", TENANT)
                        .header("X-Helixis-SAML-Provider", PROVIDER)
                        .content(oversizedForm))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(header().string("Cache-Control", containsString("no-store")));

        verifyNoInteractions(responses);
    }

    @Test
    void handoffConsumeReturnsTheBoundEnvelopeOnlyAfterOneTimeServiceConsume() throws Exception {
        byte[] envelope = "{\"schemaVersion\":1,\"subject\":\"synthetic-subject\"}"
                .getBytes(StandardCharsets.UTF_8);
        var consumedHandoff = new SamlIdentityHandoffService.ConsumedHandoff(
                TENANT,
                PROVIDER,
                7,
                started.requestId(),
                provider.spEntityId(),
                provider.assertionConsumerServiceUrl().toString(),
                envelope);
        when(handoffs.consume(TENANT, PROVIDER, 7, HANDOFF_CODE, CORRELATION))
                .thenReturn(Optional.of(consumedHandoff));

        mvc.perform(post("/internal/v1/saml/handoffs/consume")
                        .with(workloadCertificate(EXPECTED_SAN))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"tenantId":"tenant-http-test","providerId":"keycloak",
                                 "providerVersion":7,
                                 "handoffCode":"HHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHH",
                                 "browserCorrelationValue":"CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC"}
                                """))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", containsString("no-store")))
                .andExpect(jsonPath("$.tenantId").value(TENANT))
                .andExpect(jsonPath("$.providerId").value(PROVIDER))
                .andExpect(jsonPath("$.providerVersion").value(7))
                .andExpect(jsonPath("$.authnRequestId").value(started.requestId()))
                .andExpect(jsonPath("$.spEntityId").value(provider.spEntityId()))
                .andExpect(jsonPath("$.acsUrl").value(provider.assertionConsumerServiceUrl().toString()))
                .andExpect(jsonPath("$.identityEnvelopeJson").value(
                        java.util.Base64.getEncoder().encodeToString(envelope)));

        verify(handoffs).consume(TENANT, PROVIDER, 7, HANDOFF_CODE, CORRELATION);
        assertArrayEquals(new byte[envelope.length], consumedHandoff.identityEnvelopeJson(),
                "controller must clear the service-owned identity snapshot after response transfer");
    }

    @Test
    void mismatchedBrowserCorrelationCannotConsumeTheHandoff() throws Exception {
        when(handoffs.consume(TENANT, PROVIDER, 7, HANDOFF_CODE, CORRELATION))
                .thenReturn(Optional.empty());

        mvc.perform(post("/internal/v1/saml/handoffs/consume")
                        .with(workloadCertificate(EXPECTED_SAN))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"tenantId":"tenant-http-test","providerId":"keycloak",
                                 "providerVersion":7,
                                 "handoffCode":"HHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHH",
                                 "browserCorrelationValue":"CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC"}
                                """))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string("Cache-Control", containsString("no-store")));

        verify(handoffs).consume(TENANT, PROVIDER, 7, HANDOFF_CODE, CORRELATION);
    }

    @Test
    void wrongWorkloadIdentityCannotReachAnyProtocolOperation() throws Exception {
        mvc.perform(post("/internal/v1/saml/requests")
                        .with(workloadCertificate("spiffe://helixis.test/workloads/unapproved"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string("Cache-Control", containsString("no-store")));

        verifyNoInteractions(providers, transactions, requests, responses, handoffs);
    }

    private static RequestPostProcessor workloadCertificate(String uriSan) {
        return request -> {
            request.setAttribute(CERTIFICATE_ATTRIBUTE,
                    new X509Certificate[] {syntheticClientCertificate(uriSan)});
            return request;
        };
    }

    private static X509Certificate syntheticClientCertificate(String uriSan) {
        X509Certificate certificate = org.mockito.Mockito.mock(X509Certificate.class);
        try {
            org.mockito.Mockito.when(certificate.getKeyUsage()).thenReturn(new boolean[] {true});
            org.mockito.Mockito.when(certificate.getExtendedKeyUsage())
                    .thenReturn(List.of(CLIENT_AUTH_EKU));
            org.mockito.Mockito.when(certificate.getSubjectAlternativeNames())
                    .thenReturn(List.of(List.of(6, uriSan)));
        } catch (Exception failure) {
            throw new IllegalStateException("Unable to create synthetic client certificate", failure);
        }
        return certificate;
    }
}
