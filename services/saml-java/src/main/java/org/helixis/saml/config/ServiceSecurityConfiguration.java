package org.helixis.saml.config;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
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
            org.springframework.beans.factory.ObjectProvider<SamlAdminWorkloadAuthenticationFilter> workloadFilter)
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
                .anyRequest().denyAll())
            .headers(Customizer.withDefaults());

        workloadFilter.ifAvailable(filter -> http.addFilterBefore(filter, AuthorizationFilter.class));
        return http.build();
    }

    @Bean
    @ConditionalOnProperty(prefix = "helixis.saml.admin-api", name = "enabled", havingValue = "true")
    SamlAdminWorkloadAuthenticationFilter samlAdminWorkloadAuthenticationFilter(
            SamlAdminApiProperties properties) {
        return new SamlAdminWorkloadAuthenticationFilter(properties.expectedClientUriSan());
    }
}
