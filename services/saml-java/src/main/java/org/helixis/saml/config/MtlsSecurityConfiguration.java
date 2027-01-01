package org.helixis.saml.config;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.annotation.Order;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;

/** Internal SAML endpoints are reachable only through the configured mTLS workload identity. */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(prefix = "helixis.saml.mtls", name = "enabled", havingValue = "true")
public class MtlsSecurityConfiguration {

    @Bean
    WorkloadIdentityCertificateFilter workloadIdentityCertificateFilter(
            @Value("${helixis.saml.mtls.expected-workload-uri:}") String expectedWorkloadUri) {
        return new WorkloadIdentityCertificateFilter(expectedWorkloadUri);
    }

    @Bean
    FilterRegistrationBean<WorkloadIdentityCertificateFilter> disableWorkloadFilterServletRegistration(
            WorkloadIdentityCertificateFilter filter) {
        FilterRegistrationBean<WorkloadIdentityCertificateFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    @Bean
    FilterRegistrationBean<SamlInternalRequestBodyLimitFilter> disableBodyLimitFilterServletRegistration(
            SamlInternalRequestBodyLimitFilter filter) {
        FilterRegistrationBean<SamlInternalRequestBodyLimitFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    @Bean
    SamlInternalRequestBodyLimitFilter samlInternalRequestBodyLimitFilter(
            SamlServiceProperties properties) {
        return new SamlInternalRequestBodyLimitFilter(properties);
    }

    @Bean
    @Order(1)
    SecurityFilterChain samlWorkloadSecurityFilterChain(
            HttpSecurity http,
            WorkloadIdentityCertificateFilter workloadIdentityFilter,
            SamlInternalRequestBodyLimitFilter bodyLimitFilter) throws Exception {
        http
            .securityMatcher("/internal/v1/saml/**")
            .csrf(csrf -> csrf.disable())
            .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .requestCache(cache -> cache.disable())
            .formLogin(form -> form.disable())
            .httpBasic(basic -> basic.disable())
            .logout(logout -> logout.disable())
            .authorizeHttpRequests(authorize -> authorize
                .anyRequest().hasRole("SAML_WORKLOAD"))
            .addFilterBefore(workloadIdentityFilter, AnonymousAuthenticationFilter.class)
            .addFilterAfter(bodyLimitFilter, AnonymousAuthenticationFilter.class);
        return http.build();
    }
}
