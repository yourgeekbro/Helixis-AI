package org.helixis.saml.config;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.security.cert.X509Certificate;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.FilterChainProxy;

@SpringBootTest(
        classes = org.helixis.saml.SamlServiceApplication.class,
        properties = {
            "helixis.saml.enabled=false",
            "helixis.saml.protocol-api.enabled=true",
            "helixis.saml.protocol-api.mtls-enabled=true",
            "helixis.saml.protocol-api.expected-client-uri-san=spiffe://helixis.test/workloads/nextjs",
            "server.ssl.enabled=false"
        })
class ServiceSecurityConfigurationTest {

    private static final String EXPECTED_SAN = "spiffe://helixis.test/workloads/nextjs";

    @Autowired
    private FilterChainProxy securityFilterChain;

    @Autowired
    private SamlProtocolApiProperties protocolProperties;

    @Autowired
    private FilterRegistrationBean<SamlProtocolWorkloadAuthenticationFilter> protocolFilterRegistration;

    @Test
    void protocolApiConfigurationLoadsWithExplicitBoundedBodyLimit() {
        assertTrue(protocolProperties.enabled());
        assertTrue(protocolProperties.mtlsEnabled());
        assertEquals(EXPECTED_SAN, protocolProperties.expectedClientUriSan());
        assertEquals(262144, protocolProperties.maxFormBodyBytes());
    }

    @Test
    void authenticatedProtocolWorkloadPassesThroughTheRegisteredSecurityChain() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setMethod("POST");
        request.setRequestURI("/internal/v1/saml/handoffs/consume");
        request.setServletPath("/internal/v1/saml/handoffs/consume");
        request.setAttribute("jakarta.servlet.request.X509Certificate",
                new X509Certificate[] {clientCertificate()});
        MockHttpServletResponse response = new MockHttpServletResponse();
        AtomicBoolean reachedApplication = new AtomicBoolean();

        securityFilterChain.doFilter(request, response, (servletRequest, servletResponse) -> {
            reachedApplication.set(true);
            assertNotNull(SecurityContextHolder.getContext().getAuthentication());
            servletResponse.setContentLength(0);
        });

        assertTrue(reachedApplication.get());
        assertEquals(200, response.getStatus());
    }

    @Test
    void protocolRequestWithoutClientCertificateIsRejectedByTheRegisteredSecurityChain() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setMethod("POST");
        request.setRequestURI("/internal/v1/saml/requests");
        request.setServletPath("/internal/v1/saml/requests");
        MockHttpServletResponse response = new MockHttpServletResponse();
        AtomicBoolean reachedApplication = new AtomicBoolean();

        securityFilterChain.doFilter(request, response,
                (servletRequest, servletResponse) -> reachedApplication.set(true));

        assertFalse(reachedApplication.get());
        assertEquals(401, response.getStatus());
        assertEquals("no-store", response.getHeader("Cache-Control"));
    }

    @Test
    void protocolWorkloadFilterIsNotAlsoRegisteredAsAnOuterServletFilter() {
        assertFalse(protocolFilterRegistration.isEnabled(),
                "the workload filter must execute only at its explicit Spring Security chain position");
    }

    private static X509Certificate clientCertificate() throws Exception {
        X509Certificate certificate = mock(X509Certificate.class);
        when(certificate.getKeyUsage()).thenReturn(new boolean[] {true});
        when(certificate.getExtendedKeyUsage()).thenReturn(List.of("1.3.6.1.5.5.7.3.2"));
        when(certificate.getSubjectAlternativeNames()).thenReturn(
                List.of(List.of(6, EXPECTED_SAN)));
        return certificate;
    }
}
