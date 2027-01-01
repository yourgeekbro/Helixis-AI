package org.helixis.saml.config;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Dedicated write channel for SAML protocol state. Its role writes only protocol
 * state and receives a column-scoped, FORCE-RLS-protected read of provider lifecycle
 * metadata (tenant_id, provider_id, version, status) for atomic enabled/version gates.
 * It receives no provider configuration, certificate, administration or session grants.
 */
@Configuration
public class SamlProtocolStateDataSourceConfiguration {

    @Bean(name = "samlProtocolStateDataSource", destroyMethod = "close")
    HikariDataSource samlProtocolStateDataSource(
            @Value("${HELIXIS_SAML_STATE_DB_URL:jdbc:postgresql://127.0.0.1:5432/helixis}") String jdbcUrl,
            @Value("${HELIXIS_SAML_STATE_DB_USERNAME:helixis_saml_state_runtime}") String username,
            @Value("${HELIXIS_SAML_STATE_DB_PASSWORD:}") String password) {
        HikariConfig config = new HikariConfig();
        config.setPoolName("helixis-saml-protocol-state");
        config.setJdbcUrl(jdbcUrl);
        config.setUsername(username);
        config.setPassword(password);
        config.setDriverClassName("org.postgresql.Driver");
        config.setMaximumPoolSize(8);
        config.setMinimumIdle(0);
        config.setInitializationFailTimeout(-1);
        config.setConnectionTimeout(3000);
        config.setReadOnly(false);
        config.setAutoCommit(true);
        return new HikariDataSource(config);
    }

    @Bean(name = "samlProtocolStateTransactionManager")
    PlatformTransactionManager samlProtocolStateTransactionManager(
            @org.springframework.beans.factory.annotation.Qualifier("samlProtocolStateDataSource")
            HikariDataSource dataSource) {
        return new DataSourceTransactionManager(dataSource);
    }

    @Bean(name = "samlProtocolStateTransactionTemplate")
    TransactionTemplate samlProtocolStateTransactionTemplate(
            @org.springframework.beans.factory.annotation.Qualifier("samlProtocolStateTransactionManager")
            PlatformTransactionManager transactionManager) {
        return new TransactionTemplate(transactionManager);
    }
}
