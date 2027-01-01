package org.helixis.saml.config;

import java.security.cert.X509Certificate;
import java.util.Collection;
import java.util.List;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.preauth.PreAuthenticatedAuthenticationToken;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Maps the TLS-validated client certificate to one exact workload URI SAN.
 * No CN fallback, wildcard identity or forwarded-certificate header is used.
 */
@Component
public final class WorkloadIdentityCertificateFilter extends OncePerRequestFilter {

    private static final String CLIENT_AUTH_EKU = "1.3.6.1.5.5.7.3.2";
    private final String expectedWorkloadUri;

    public WorkloadIdentityCertificateFilter(
            @Value("${helixis.saml.mtls.expected-workload-uri:}") String expectedWorkloadUri) {
        if (expectedWorkloadUri == null || expectedWorkloadUri.isBlank()
                || expectedWorkloadUri.contains("*")) {
            throw new IllegalArgumentException("An exact mTLS workload URI SAN must be configured");
        }
        this.expectedWorkloadUri = expectedWorkloadUri;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain) throws ServletException, java.io.IOException {
        try {
            Object attribute = request.getAttribute("jakarta.servlet.request.X509Certificate");
            if (!(attribute instanceof X509Certificate[] chain) || chain.length == 0
                    || !isApprovedWorkloadCertificate(chain[0])) {
                response.sendError(HttpServletResponse.SC_UNAUTHORIZED);
                return;
            }

            PreAuthenticatedAuthenticationToken authentication =
                    new PreAuthenticatedAuthenticationToken(
                            expectedWorkloadUri,
                            "mTLS",
                            List.of(new SimpleGrantedAuthority("ROLE_SAML_WORKLOAD")));
            var context = SecurityContextHolder.createEmptyContext();
            context.setAuthentication(authentication);
            SecurityContextHolder.setContext(context);
            filterChain.doFilter(request, response);
        } catch (Exception invalidCertificate) {
            SecurityContextHolder.clearContext();
            response.sendError(HttpServletResponse.SC_UNAUTHORIZED);
        }
    }

    private boolean isApprovedWorkloadCertificate(X509Certificate certificate) {
        try {
            certificate.checkValidity();
            boolean[] keyUsage = certificate.getKeyUsage();
            if (keyUsage == null || keyUsage.length == 0 || !keyUsage[0]) {
                return false;
            }
            List<String> extendedKeyUsage = certificate.getExtendedKeyUsage();
            if (extendedKeyUsage == null || !extendedKeyUsage.contains(CLIENT_AUTH_EKU)) {
                return false;
            }
            Collection<List<?>> subjectAlternativeNames = certificate.getSubjectAlternativeNames();
            if (subjectAlternativeNames == null) {
                return false;
            }
            int exactMatches = 0;
            for (List<?> san : subjectAlternativeNames) {
                if (san.size() >= 2 && Integer.valueOf(6).equals(san.get(0))
                        && expectedWorkloadUri.equals(san.get(1))) {
                    exactMatches++;
                }
            }
            return exactMatches == 1;
        } catch (Exception invalid) {
            return false;
        }
    }
}
