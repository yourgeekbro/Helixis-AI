package org.helixis.saml.config;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Read-only database channel used by the SAML authentication protocol runtime.
 * It is deliberately distinct from the optional provider administration pool.
 */
@Configuration
public class SamlRegistryDataSourceConfiguration {

    @Bean(name = "samlRegistryDataSource", destroyMethod = "close")
    @Primary
    HikariDataSource samlRegistryDataSource(
            @Value("${spring.datasource.url}") String jdbcUrl,
            @Value("${spring.datasource.username}") String username,
            @Value("${spring.datasource.password}") String password) {
        HikariConfig config = new HikariConfig();
        config.setPoolName("helixis-saml-registry-read");
        config.setJdbcUrl(jdbcUrl);
        config.setUsername(username);
        config.setPassword(password);
        config.setDriverClassName("org.postgresql.Driver");
        config.setMaximumPoolSize(8);
        config.setMinimumIdle(0);
        config.setInitializationFailTimeout(-1);
        config.setConnectionTimeout(3000);
        config.setReadOnly(true);
        config.setAutoCommit(true);
        return new HikariDataSource(config);
    }

    @Bean(name = "samlRegistryTransactionManager")
    @Primary
    PlatformTransactionManager samlRegistryTransactionManager(
            @org.springframework.beans.factory.annotation.Qualifier("samlRegistryDataSource")
            HikariDataSource dataSource) {
        return new DataSourceTransactionManager(dataSource);
    }

    @Bean(name = "samlRegistryTransactionTemplate")
    @Primary
    TransactionTemplate samlRegistryTransactionTemplate(
            @org.springframework.beans.factory.annotation.Qualifier("samlRegistryTransactionManager")
            PlatformTransactionManager transactionManager) {
        TransactionTemplate template = new TransactionTemplate(transactionManager);
        // Provider configuration and its IdP certificate set are read with a
        // single MVCC snapshot. A concurrent rollover cannot pair an old
        // provider version with a newly committed trust set.
        template.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        return template;
    }
}
