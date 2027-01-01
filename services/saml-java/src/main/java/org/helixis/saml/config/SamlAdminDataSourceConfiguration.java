package org.helixis.saml.config;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Optional, separately credentialed SAML administration database channel.
 * Disabled by default. It must never share the authentication lookup role.
 */
@Configuration
@ConditionalOnProperty(prefix = "helixis.saml.admin", name = "enabled", havingValue = "true")
public class SamlAdminDataSourceConfiguration {

    @Bean(name = "samlAdminDataSource", destroyMethod = "close")
    HikariDataSource samlAdminDataSource(
            @Value("${HELIXIS_SAML_ADMIN_DB_URL}") String jdbcUrl,
            @Value("${HELIXIS_SAML_ADMIN_DB_USERNAME}") String username,
            @Value("${HELIXIS_SAML_ADMIN_DB_PASSWORD}") String password) {
        HikariConfig config = new HikariConfig();
        config.setPoolName("helixis-saml-admin");
        config.setJdbcUrl(jdbcUrl);
        config.setUsername(username);
        config.setPassword(password);
        config.setDriverClassName("org.postgresql.Driver");
        config.setMaximumPoolSize(3);
        config.setMinimumIdle(0);
        config.setInitializationFailTimeout(-1);
        config.setConnectionTimeout(3000);
        config.setAutoCommit(true);
        return new HikariDataSource(config);
    }

    @Bean(name = "samlAdminTransactionManager")
    PlatformTransactionManager samlAdminTransactionManager(
            @org.springframework.beans.factory.annotation.Qualifier("samlAdminDataSource")
            HikariDataSource dataSource) {
        return new DataSourceTransactionManager(dataSource);
    }

    @Bean(name = "samlAdminTransactionTemplate")
    TransactionTemplate samlAdminTransactionTemplate(
            @org.springframework.beans.factory.annotation.Qualifier("samlAdminTransactionManager")
            PlatformTransactionManager transactionManager) {
        return new TransactionTemplate(transactionManager);
    }
}
