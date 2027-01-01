package org.helixis.saml.config;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;

@Configuration
public class ServiceSecurityConfiguration {

    @Bean
    SecurityFilterChain serviceSecurityFilterChain(
            HttpSecurity http,
            SamlAdminApiProperties adminProperties,
            SamlProtocolApiProperties protocolProperties,
            org.springframework.beans.factory.ObjectProvider<SamlAdminWorkloadAuthenticationFilter> adminWorkloadFilter,
            org.springframework.beans.factory.ObjectProvider<SamlProtocolWorkloadAuthenticationFilter> protocolWorkloadFilter)
            throws Exception {
        http
            .csrf(csrf -> csrf.disable())
            .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .requestCache(cache -> cache.disable())
            .formLogin(form -> form.disable())
            .httpBasic(basic -> basic.disable())
            .logout(logout -> logout.disable())
            .authorizeHttpRequests(authorize -> authorize
                .requestMatchers("/actuator/health").permitAll()
                .requestMatchers("/internal/v1/saml/admin/**")
                    .access((authentication, context) -> new org.springframework.security.authorization.AuthorizationDecision(
                            adminProperties.enabled()
                            && authentication.get().getAuthorities().stream()
                                .anyMatch(authority -> "SAML_ADMIN_WORKLOAD".equals(authority.getAuthority()))))
                .requestMatchers("/internal/v1/saml/**")
                    .access((authentication, context) -> new org.springframework.security.authorization.AuthorizationDecision(
                            protocolProperties.enabled()
                            && authentication.get().getAuthorities().stream()
                                .anyMatch(authority -> "SAML_PROTOCOL_WORKLOAD".equals(authority.getAuthority()))))
                .anyRequest().denyAll())
            .headers(Customizer.withDefaults());

        adminWorkloadFilter.ifAvailable(filter -> http.addFilterBefore(filter, AuthorizationFilter.class));
        protocolWorkloadFilter.ifAvailable(filter -> http.addFilterBefore(filter, AuthorizationFilter.class));
        return http.build();
    }

    @Bean
    @ConditionalOnProperty(prefix = "helixis.saml.admin-api", name = "enabled", havingValue = "true")
    SamlAdminWorkloadAuthenticationFilter samlAdminWorkloadAuthenticationFilter(
            SamlAdminApiProperties properties) {
        return new SamlAdminWorkloadAuthenticationFilter(properties.expectedClientUriSan());
    }

    @Bean
    @ConditionalOnProperty(prefix = "helixis.saml.protocol-api", name = "enabled", havingValue = "true")
    SamlProtocolWorkloadAuthenticationFilter samlProtocolWorkloadAuthenticationFilter(
            SamlProtocolApiProperties properties) {
        return new SamlProtocolWorkloadAuthenticationFilter(properties.expectedClientUriSan());
    }
    @Bean
    @ConditionalOnProperty(prefix = "helixis.saml.admin-api", name = "enabled", havingValue = "true")
    FilterRegistrationBean<SamlAdminWorkloadAuthenticationFilter> disableAdminFilterContainerRegistration(
            SamlAdminWorkloadAuthenticationFilter filter) {
        var registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    @Bean
    @ConditionalOnProperty(prefix = "helixis.saml.protocol-api", name = "enabled", havingValue = "true")
    FilterRegistrationBean<SamlProtocolWorkloadAuthenticationFilter> disableProtocolFilterContainerRegistration(
            SamlProtocolWorkloadAuthenticationFilter filter) {
        var registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

}
