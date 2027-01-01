package org.helixis.saml.config;

import java.io.IOException;
import java.security.cert.X509Certificate;
import java.util.Collection;
import java.util.List;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Authenticates the one configured Next.js workload certificate for the
 * private SAML administration API. TLS chain validation is performed by the
 * server trust store; this filter enforces leaf identity and client usage.
 */
public final class SamlAdminWorkloadAuthenticationFilter extends OncePerRequestFilter {

    private static final String CLIENT_AUTH_EKU = "1.3.6.1.5.5.7.3.2";
    private static final String CERTIFICATE_REQUEST_ATTRIBUTE =
            "jakarta.servlet.request.X509Certificate";

    private final String expectedClientUriSan;

    public SamlAdminWorkloadAuthenticationFilter(String expectedClientUriSan) {
        this.expectedClientUriSan = expectedClientUriSan;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !request.getRequestURI().startsWith("/internal/v1/saml/admin/");
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain chain) throws ServletException, IOException {
        Object attribute = request.getAttribute(CERTIFICATE_REQUEST_ATTRIBUTE);
        if (!(attribute instanceof X509Certificate[] chainCertificates)
                || chainCertificates.length == 0
                || !isExpectedWorkload(chainCertificates[0])) {
            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
            response.setHeader("Cache-Control", "no-store");
            response.setHeader("X-Content-Type-Options", "nosniff");
            return;
        }

        var authentication = new UsernamePasswordAuthenticationToken(
                expectedClientUriSan,
                "N/A",
                AuthorityUtils.createAuthorityList("SAML_ADMIN_WORKLOAD"));
        SecurityContextHolder.getContext().setAuthentication(authentication);
        chain.doFilter(request, response);
    }

    private boolean isExpectedWorkload(X509Certificate certificate) {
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
            Collection<List<?>> names = certificate.getSubjectAlternativeNames();
            if (names == null) return false;
            return names.stream().anyMatch(name -> name.size() >= 2
                    && Integer.valueOf(6).equals(name.get(0))
                    && expectedClientUriSan.equals(name.get(1)));
        } catch (Exception invalidCertificate) {
            return false;
        }
    }
}
