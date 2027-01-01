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

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;

class SamlProtocolWorkloadAuthenticationFilterTest {

    private static final String EXPECTED_SAN = "spiffe://helixis.test/workloads/nextjs";
    private static final String CERTIFICATE_ATTRIBUTE = "jakarta.servlet.request.X509Certificate";
    private static final String CLIENT_AUTH_EKU = "1.3.6.1.5.5.7.3.2";

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void exactClientCertificateEstablishesOnlyProtocolWorkloadAuthority() throws Exception {
        X509Certificate certificate = clientCertificate(EXPECTED_SAN, true, true);
        MockHttpServletRequest request = protocolRequest(certificate);
        MockHttpServletResponse response = new MockHttpServletResponse();
        AtomicBoolean reachedApplication = new AtomicBoolean();

        new SamlProtocolWorkloadAuthenticationFilter(EXPECTED_SAN).doFilter(
                request, response, (servletRequest, servletResponse) -> reachedApplication.set(true));

        assertEquals(200, response.getStatus());
        assertTrue(reachedApplication.get());
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        assertNotNull(authentication);
        assertEquals(EXPECTED_SAN, authentication.getPrincipal());
        assertTrue(authentication.getAuthorities().stream()
                .anyMatch(authority -> "SAML_PROTOCOL_WORKLOAD".equals(authority.getAuthority())));
        assertFalse(authentication.getAuthorities().stream()
                .anyMatch(authority -> "SAML_ADMIN_WORKLOAD".equals(authority.getAuthority())));
    }

    @Test
    void missingClientCertificateIsRejectedBeforeApplicationCode() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRequestURI("/internal/v1/saml/requests");
        MockHttpServletResponse response = new MockHttpServletResponse();
        AtomicBoolean reachedApplication = new AtomicBoolean();

        new SamlProtocolWorkloadAuthenticationFilter(EXPECTED_SAN).doFilter(
                request, response, (servletRequest, servletResponse) -> reachedApplication.set(true));

        assertEquals(401, response.getStatus());
        assertEquals("no-store", response.getHeader("Cache-Control"));
        assertFalse(reachedApplication.get());
        assertEquals(null, SecurityContextHolder.getContext().getAuthentication());
    }

    @Test
    void wrongSpiffeIdentityIsRejected() throws Exception {
        assertRejected(clientCertificate("spiffe://helixis.test/workloads/other", true, true));
    }

    @Test
    void missingClientAuthExtendedKeyUsageIsRejected() throws Exception {
        X509Certificate certificate = clientCertificate(EXPECTED_SAN, false, true);
        when(certificate.getExtendedKeyUsage()).thenReturn(List.of("1.3.6.1.5.5.7.3.1"));
        assertRejected(certificate);
    }

    @Test
    void certificateWithoutDigitalSignatureKeyUsageIsRejected() throws Exception {
        assertRejected(clientCertificate(EXPECTED_SAN, true, false));
    }

    private static void assertRejected(X509Certificate certificate) throws Exception {
        MockHttpServletRequest request = protocolRequest(certificate);
        MockHttpServletResponse response = new MockHttpServletResponse();
        AtomicBoolean reachedApplication = new AtomicBoolean();

        new SamlProtocolWorkloadAuthenticationFilter(EXPECTED_SAN).doFilter(
                request, response, (servletRequest, servletResponse) -> reachedApplication.set(true));

        assertEquals(401, response.getStatus());
        assertFalse(reachedApplication.get());
        assertEquals(null, SecurityContextHolder.getContext().getAuthentication());
    }

    private static MockHttpServletRequest protocolRequest(X509Certificate certificate) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRequestURI("/internal/v1/saml/handoffs/consume");
        request.setAttribute(CERTIFICATE_ATTRIBUTE, new X509Certificate[] {certificate});
        return request;
    }

    private static X509Certificate clientCertificate(
            String uriSan, boolean clientAuthEku, boolean digitalSignatureUsage) throws Exception {
        X509Certificate certificate = mock(X509Certificate.class);
        when(certificate.getKeyUsage()).thenReturn(new boolean[] {digitalSignatureUsage});
        when(certificate.getExtendedKeyUsage()).thenReturn(List.of(
                clientAuthEku ? CLIENT_AUTH_EKU : "1.3.6.1.5.5.7.3.1"));
        when(certificate.getSubjectAlternativeNames()).thenReturn(List.of(List.of(6, uriSan)));
        return certificate;
    }
}
