package org.helixis.saml.registry;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Runs the production JDBC state adapter with a non-owner, NO BYPASSRLS role.
 * The temporary database contains the SAML provider lifecycle and protocol
 * state table contract used by migrations 0032 and 0034.
 */
@EnabledIfEnvironmentVariable(
        named = "HELIXIS_SAML_TEST_ADMIN_JDBC_URL",
        matches = "jdbc:postgresql:.*")
class JdbcSamlProtocolStateStorePostgresIntegrationTest {

    private static final String TENANT_A = "tenant-jdbc-a";
    private static final String TENANT_B = "tenant-jdbc-b";
    private static final String PROVIDER = "keycloak";
    private static final long PROVIDER_VERSION = 4;
    private static final String SP_ENTITY = "https://helixis.example.test/saml";
    private static final String ACS_URL =
            "https://helixis.example.test/api/auth/saml/acs/tenant-jdbc-a/keycloak";

    @Test
    void productionJdbcAdapterEnforcesRlsReplayAtomicityConcurrencyAndOneTimeHandoff() throws Exception {
        DatabaseFixture fixture = DatabaseFixture.create();
        try {
            JdbcSamlProtocolStateStore store = fixture.store();
            assertLeastPrivilegeContract(fixture);

            SamlAuthenticationTransaction first = transaction("first");
            store.createTransaction(first);
            assertEquals(first, store.findOutstandingTransaction(
                    TENANT_A, PROVIDER, PROVIDER_VERSION,
                    first.stateDigest(), first.browserCorrelationDigest()).orElseThrow());

            assertTrue(store.findOutstandingTransaction(
                    TENANT_B, PROVIDER, PROVIDER_VERSION,
                    first.stateDigest(), first.browserCorrelationDigest()).isEmpty(),
                    "FORCE RLS must hide another tenant's transaction");
            assertTrue(store.findOutstandingTransaction(
                    TENANT_A, PROVIDER, PROVIDER_VERSION,
                    first.stateDigest(), digest("wrong-browser")).isEmpty(),
                    "a different browser correlation must not find the transaction");
            assertTrue(store.findOutstandingTransaction(
                    TENANT_A, PROVIDER, PROVIDER_VERSION + 1,
                    first.stateDigest(), first.browserCorrelationDigest()).isEmpty(),
                    "a stale provider version must not find the transaction");

            assertThrows(IllegalStateException.class,
                    () -> store.createTransaction(transaction("wrong-version", PROVIDER_VERSION + 1)));

            verifyReplayAtomicRollback(fixture, store);
            verifyConcurrentTransactionConsumption(store);
            verifyBrowserBoundConcurrentHandoffConsumption(store);
            verifyProviderLifecycleInvalidatesState(fixture, store);
        } finally {
            fixture.close();
        }
    }

    private static void assertLeastPrivilegeContract(DatabaseFixture fixture) throws Exception {
        try (Connection connection = fixture.stateConnection();
                Statement statement = connection.createStatement();
                ResultSet result = statement.executeQuery("""
                        SELECT
                          current_user,
                          (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS is_superuser,
                          (SELECT rolbypassrls FROM pg_roles WHERE rolname=current_user) AS bypass_rls,
                          has_column_privilege(current_user,
                            'public.helixis_saml_provider_registrations','tenant_id','SELECT') AS provider_tenant_read,
                          has_column_privilege(current_user,
                            'public.helixis_saml_provider_registrations','status','SELECT') AS provider_status_read,
                          has_column_privilege(current_user,
                            'public.helixis_saml_provider_registrations','sensitive_configuration','SELECT')
                            AS provider_secret_read,
                          has_table_privilege(current_user,
                            'public.helixis_saml_replay_identifiers','INSERT') AS replay_insert,
                          has_table_privilege(current_user,
                            'public.helixis_saml_replay_identifiers','SELECT') AS replay_select,
                          has_table_privilege(current_user,
                            'public.helixis_saml_replay_identifiers','DELETE') AS replay_delete
                        """)) {
            assertTrue(result.next());
            assertEquals(fixture.roleName, result.getString("current_user"));
            assertFalse(result.getBoolean("is_superuser"));
            assertFalse(result.getBoolean("bypass_rls"));
            assertTrue(result.getBoolean("provider_tenant_read"));
            assertTrue(result.getBoolean("provider_status_read"));
            assertFalse(result.getBoolean("provider_secret_read"));
            assertTrue(result.getBoolean("replay_insert"));
            assertFalse(result.getBoolean("replay_select"));
            assertFalse(result.getBoolean("replay_delete"));
        }
    }

    private static void verifyReplayAtomicRollback(
            DatabaseFixture fixture,
            JdbcSamlProtocolStateStore store) throws Exception {
        SamlAuthenticationTransaction consumed = transaction("replay-success");
        store.createTransaction(consumed);
        String responseOne = digest("response-one");
        String assertionOne = digest("assertion-one");
        assertEquals(consumed, store.consumeValidatedResponse(
                TENANT_A, PROVIDER, PROVIDER_VERSION,
                consumed.stateDigest(), consumed.browserCorrelationDigest(),
                responseOne, assertionOne).orElseThrow());
        assertTrue(store.findOutstandingTransaction(
                TENANT_A, PROVIDER, PROVIDER_VERSION,
                consumed.stateDigest(), consumed.browserCorrelationDigest()).isEmpty());

        SamlAuthenticationTransaction duplicateResponse = transaction("duplicate-response");
        store.createTransaction(duplicateResponse);
        String assertionThatMustRollback = digest("assertion-rolled-back-with-response");
        assertThrows(IllegalStateException.class, () -> store.consumeValidatedResponse(
                TENANT_A, PROVIDER, PROVIDER_VERSION,
                duplicateResponse.stateDigest(), duplicateResponse.browserCorrelationDigest(),
                responseOne, assertionThatMustRollback));
        assertTrue(store.findOutstandingTransaction(
                TENANT_A, PROVIDER, PROVIDER_VERSION,
                duplicateResponse.stateDigest(), duplicateResponse.browserCorrelationDigest()).isPresent(),
                "duplicate Response replay must roll back the transaction DELETE");
        assertEquals(0, fixture.replayCount("ASSERTION", assertionThatMustRollback));

        SamlAuthenticationTransaction duplicateAssertion = transaction("duplicate-assertion");
        store.createTransaction(duplicateAssertion);
        String responseThatMustRollback = digest("response-rolled-back-with-assertion");
        assertThrows(IllegalStateException.class, () -> store.consumeValidatedResponse(
                TENANT_A, PROVIDER, PROVIDER_VERSION,
                duplicateAssertion.stateDigest(), duplicateAssertion.browserCorrelationDigest(),
                responseThatMustRollback, assertionOne));
        assertTrue(store.findOutstandingTransaction(
                TENANT_A, PROVIDER, PROVIDER_VERSION,
                duplicateAssertion.stateDigest(), duplicateAssertion.browserCorrelationDigest()).isPresent(),
                "duplicate Assertion replay must roll back the transaction DELETE");
        assertEquals(0, fixture.replayCount("RESPONSE", responseThatMustRollback));
        assertEquals(1, fixture.replayCount("RESPONSE", responseOne));
        assertEquals(1, fixture.replayCount("ASSERTION", assertionOne));
    }

    private static void verifyConcurrentTransactionConsumption(JdbcSamlProtocolStateStore store)
            throws Exception {
        SamlAuthenticationTransaction transaction = transaction("concurrent-consume");
        store.createTransaction(transaction);

        int successes = concurrentlyConsume(
                () -> store.consumeValidatedResponse(
                        TENANT_A, PROVIDER, PROVIDER_VERSION,
                        transaction.stateDigest(), transaction.browserCorrelationDigest(),
                        digest("concurrent-response-one"), digest("concurrent-assertion-one")).isPresent(),
                () -> store.consumeValidatedResponse(
                        TENANT_A, PROVIDER, PROVIDER_VERSION,
                        transaction.stateDigest(), transaction.browserCorrelationDigest(),
                        digest("concurrent-response-two"), digest("concurrent-assertion-two")).isPresent());
        assertEquals(1, successes, "exactly one concurrent DELETE .. RETURNING must win");
        assertTrue(store.findOutstandingTransaction(
                TENANT_A, PROVIDER, PROVIDER_VERSION,
                transaction.stateDigest(), transaction.browserCorrelationDigest()).isEmpty());
    }

    private static void verifyBrowserBoundConcurrentHandoffConsumption(JdbcSamlProtocolStateStore store)
            throws Exception {
        String handoffDigest = digest("opaque-one-time-handoff");
        String browserDigest = digest("handoff-browser-correlation");
        Instant created = Instant.now().truncatedTo(ChronoUnit.MICROS);
        SamlEncryptedIdentityHandoff handoff = new SamlEncryptedIdentityHandoff(
                handoffDigest,
                TENANT_A,
                PROVIDER,
                PROVIDER_VERSION,
                "_" + token(),
                SP_ENTITY,
                java.net.URI.create(ACS_URL),
                browserDigest,
                "synthetic-test-key-id",
                new byte[32],
                new byte[12],
                new byte[16],
                new byte[48],
                created,
                created.plusSeconds(60));
        store.createHandoff(handoff);

        assertTrue(store.consumeHandoff(
                TENANT_A, PROVIDER, PROVIDER_VERSION,
                handoffDigest, digest("wrong-browser-correlation")).isEmpty(),
                "a wrong browser binding must not burn the handoff");

        int successes = concurrentlyConsume(
                () -> store.consumeHandoff(
                        TENANT_A, PROVIDER, PROVIDER_VERSION, handoffDigest, browserDigest).isPresent(),
                () -> store.consumeHandoff(
                        TENANT_A, PROVIDER, PROVIDER_VERSION, handoffDigest, browserDigest).isPresent());
        assertEquals(1, successes, "the advisory transaction lock must permit one handoff consumer");
        assertTrue(store.consumeHandoff(
                TENANT_A, PROVIDER, PROVIDER_VERSION, handoffDigest, browserDigest).isEmpty(),
                "a consumed handoff must not be reusable");
    }

    private static void verifyProviderLifecycleInvalidatesState(
            DatabaseFixture fixture,
            JdbcSamlProtocolStateStore store) throws Exception {
        SamlAuthenticationTransaction stale = transaction("provider-disabled");
        store.createTransaction(stale);
        fixture.disableProvider(TENANT_A, PROVIDER);

        assertTrue(store.findOutstandingTransaction(
                TENANT_A, PROVIDER, PROVIDER_VERSION,
                stale.stateDigest(), stale.browserCorrelationDigest()).isEmpty(),
                "provider status/version changes must invalidate the prior transaction");
        assertTrue(store.consumeValidatedResponse(
                TENANT_A, PROVIDER, PROVIDER_VERSION,
                stale.stateDigest(), stale.browserCorrelationDigest(),
                digest("disabled-provider-response"), digest("disabled-provider-assertion")).isEmpty());
        assertThrows(IllegalStateException.class,
                () -> store.createTransaction(transaction("disabled-provider-new", PROVIDER_VERSION + 1)));
        assertEquals(1, fixture.transactionCount(stale.stateDigest()),
                "the disabled provider gate must not delete its stale transaction row");
    }

    @FunctionalInterface
    private interface ConsumeAttempt {
        boolean consume() throws Exception;
    }

    private static int concurrentlyConsume(ConsumeAttempt first, ConsumeAttempt second) throws Exception {
        ExecutorService executor = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        try {
            Future<Boolean> one = executor.submit(() -> {
                ready.countDown();
                if (!start.await(10, TimeUnit.SECONDS)) {
                    throw new IllegalStateException("first consumer did not receive start signal");
                }
                return first.consume();
            });
            Future<Boolean> two = executor.submit(() -> {
                ready.countDown();
                if (!start.await(10, TimeUnit.SECONDS)) {
                    throw new IllegalStateException("second consumer did not receive start signal");
                }
                return second.consume();
            });
            assertTrue(ready.await(10, TimeUnit.SECONDS), "both database consumers must be ready");
            start.countDown();
            return (one.get(20, TimeUnit.SECONDS) ? 1 : 0)
                    + (two.get(20, TimeUnit.SECONDS) ? 1 : 0);
        } finally {
            start.countDown();
            executor.shutdownNow();
        }
    }

    private static SamlAuthenticationTransaction transaction(String label) {
        return transaction(label, PROVIDER_VERSION);
    }

    private static SamlAuthenticationTransaction transaction(String label, long providerVersion) {
        Instant created = Instant.now().truncatedTo(ChronoUnit.MICROS).minusMillis(100);
        String unique = label + ":" + UUID.randomUUID();
        return new SamlAuthenticationTransaction(
                digest("state:" + unique),
                TENANT_A,
                PROVIDER,
                providerVersion,
                "_" + token(),
                SP_ENTITY,
                java.net.URI.create(ACS_URL),
                digest("browser:" + unique),
                created,
                created.plusSeconds(300));
    }

    private static String digest(String value) {
        try {
            return HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is unavailable", impossible);
        }
    }

    private static String token() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        return java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static final class DatabaseFixture implements AutoCloseable {
        private final String adminJdbcUrl;
        private final String adminUsername;
        private final String adminPassword;
        private final String databaseName;
        private final String databaseJdbcUrl;
        private final String roleName;
        private final String rolePassword;
        private final HikariDataSource stateDataSource;

        private DatabaseFixture(
                String adminJdbcUrl,
                String adminUsername,
                String adminPassword,
                String databaseName,
                String databaseJdbcUrl,
                String roleName,
                String rolePassword,
                HikariDataSource stateDataSource) {
            this.adminJdbcUrl = adminJdbcUrl;
            this.adminUsername = adminUsername;
            this.adminPassword = adminPassword;
            this.databaseName = databaseName;
            this.databaseJdbcUrl = databaseJdbcUrl;
            this.roleName = roleName;
            this.rolePassword = rolePassword;
            this.stateDataSource = stateDataSource;
        }

        private static DatabaseFixture create() throws Exception {
            String adminUrl = requiredEnvironment("HELIXIS_SAML_TEST_ADMIN_JDBC_URL");
            String adminUsername = requiredEnvironment("HELIXIS_SAML_TEST_ADMIN_DB_USERNAME");
            String adminPassword = System.getenv().getOrDefault("HELIXIS_SAML_TEST_ADMIN_DB_PASSWORD", "");
            String suffix = UUID.randomUUID().toString().replace("-", "");
            String databaseName = "helixis_saml_java_" + suffix.substring(0, 16);
            String roleName = "helixis_saml_java_role_" + suffix.substring(16, 28);
            String rolePassword = UUID.randomUUID().toString().replace("-", "");
            String databaseUrl = jdbcUrlForDatabase(adminUrl, databaseName);

            try (Connection admin = DriverManager.getConnection(adminUrl, adminUsername, adminPassword);
                    Statement statement = admin.createStatement()) {
                statement.execute("CREATE DATABASE " + quoteIdentifier(databaseName));
                statement.execute("CREATE ROLE " + quoteIdentifier(roleName)
                        + " LOGIN PASSWORD '" + rolePassword + "' NOSUPERUSER NOBYPASSRLS");
                statement.execute("GRANT CONNECT ON DATABASE " + quoteIdentifier(databaseName)
                        + " TO " + quoteIdentifier(roleName));
            }

            try (Connection owner = DriverManager.getConnection(databaseUrl, adminUsername, adminPassword)) {
                createSchemaAndGrants(owner, databaseName, roleName);
            } catch (Exception failure) {
                dropDatabaseAndRole(adminUrl, adminUsername, adminPassword, databaseName, roleName);
                throw failure;
            }

            try {
                HikariConfig config = new HikariConfig();
                config.setPoolName("saml-state-it-" + suffix.substring(0, 8));
                config.setJdbcUrl(databaseUrl);
                config.setUsername(roleName);
                config.setPassword(rolePassword);
                config.setDriverClassName("org.postgresql.Driver");
                config.setMaximumPoolSize(8);
                config.setMinimumIdle(0);
                config.setConnectionTimeout(5000);
                config.setInitializationFailTimeout(5000);
                HikariDataSource stateDataSource = new HikariDataSource(config);
                return new DatabaseFixture(
                        adminUrl, adminUsername, adminPassword,
                        databaseName, databaseUrl, roleName, rolePassword, stateDataSource);
            } catch (Exception failure) {
                dropDatabaseAndRole(adminUrl, adminUsername, adminPassword, databaseName, roleName);
                throw failure;
            }
        }

        private static void createSchemaAndGrants(
                Connection owner, String databaseName, String roleName) throws Exception {
            String role = quoteIdentifier(roleName);
            String db = quoteIdentifier(databaseName);
            String[] statements = {
                """
                CREATE TABLE public.helixis_saml_provider_registrations (
                  tenant_id TEXT NOT NULL,
                  provider_id TEXT NOT NULL,
                  version BIGINT NOT NULL CHECK (version > 0),
                  status TEXT NOT NULL CHECK (status IN ('DISABLED','PENDING_APPROVAL','ENABLED')),
                  display_name TEXT NOT NULL,
                  idp_entity_id TEXT NOT NULL,
                  idp_sso_url TEXT NOT NULL,
                  sensitive_configuration TEXT NOT NULL,
                  PRIMARY KEY (tenant_id, provider_id)
                )
                """,
                "ALTER TABLE public.helixis_saml_provider_registrations ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_provider_registrations FORCE ROW LEVEL SECURITY",
                """
                CREATE POLICY saml_it_provider_tenant_policy
                  ON public.helixis_saml_provider_registrations
                  USING (tenant_id = current_setting('helixis.tenant_id', true))
                  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true))
                """,
                """
                CREATE TABLE public.helixis_saml_authentication_transactions (
                  state_digest TEXT PRIMARY KEY CHECK (state_digest ~ '^[a-f0-9]{64}
                  browser_correlation_digest TEXT NOT NULL
                    CHECK (browser_correlation_digest ~ '^[a-f0-9]{64}$'),
                  created_at TIMESTAMPTZ NOT NULL,
                  expires_at TIMESTAMPTZ NOT NULL,
                  UNIQUE (tenant_id, provider_id, request_id),
                  FOREIGN KEY (tenant_id, provider_id)
                    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id),
                  CHECK (expires_at > created_at),
                  CHECK (expires_at <= created_at + INTERVAL '10 minutes')
                )
                """,
                """
                CREATE TABLE public.helixis_saml_replay_identifiers (
                  tenant_id TEXT NOT NULL,
                  provider_id TEXT NOT NULL,
                  provider_version BIGINT NOT NULL CHECK (provider_version > 0),
                  identifier_type TEXT NOT NULL CHECK (identifier_type IN ('RESPONSE','ASSERTION')),
                  identifier_digest TEXT NOT NULL CHECK (identifier_digest ~ '^[a-f0-9]{64}$'),
                  created_at TIMESTAMPTZ NOT NULL,
                  expires_at TIMESTAMPTZ NOT NULL,
                  PRIMARY KEY (identifier_type, identifier_digest),
                  FOREIGN KEY (tenant_id, provider_id)
                    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id),
                  CHECK (expires_at > created_at),
                  CHECK (expires_at <= created_at + INTERVAL '48 hours')
                )
                """,
                """
                CREATE TABLE public.helixis_saml_identity_handoffs (
                  handoff_code_digest TEXT PRIMARY KEY CHECK (handoff_code_digest ~ '^[a-f0-9]{64}
                  browser_correlation_digest TEXT NOT NULL
                    CHECK (browser_correlation_digest ~ '^[a-f0-9]{64}$'),
                  encryption_key_id TEXT NOT NULL,
                  wrapped_data_key BYTEA NOT NULL CHECK (octet_length(wrapped_data_key) BETWEEN 32 AND 4096),
                  encryption_nonce BYTEA NOT NULL CHECK (octet_length(encryption_nonce) = 12),
                  encryption_auth_tag BYTEA NOT NULL CHECK (octet_length(encryption_auth_tag) = 16),
                  encrypted_identity BYTEA NOT NULL CHECK (octet_length(encrypted_identity) BETWEEN 32 AND 16384),
                  created_at TIMESTAMPTZ NOT NULL,
                  expires_at TIMESTAMPTZ NOT NULL,
                  FOREIGN KEY (tenant_id, provider_id)
                    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id),
                  CHECK (expires_at > created_at),
                  CHECK (expires_at <= created_at + INTERVAL '2 minutes')
                )
                """,
                "ALTER TABLE public.helixis_saml_authentication_transactions ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_authentication_transactions FORCE ROW LEVEL SECURITY",
                """
                CREATE POLICY saml_it_transactions_tenant_policy
                  ON public.helixis_saml_authentication_transactions
                  USING (tenant_id = current_setting('helixis.tenant_id', true))
                  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true))
                """,
                "ALTER TABLE public.helixis_saml_replay_identifiers ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_replay_identifiers FORCE ROW LEVEL SECURITY",
                """
                CREATE POLICY saml_it_replay_tenant_policy
                  ON public.helixis_saml_replay_identifiers
                  USING (tenant_id = current_setting('helixis.tenant_id', true))
                  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true))
                """,
                "ALTER TABLE public.helixis_saml_identity_handoffs ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_identity_handoffs FORCE ROW LEVEL SECURITY",
                """
                CREATE POLICY saml_it_handoffs_tenant_policy
                  ON public.helixis_saml_identity_handoffs
                  USING (tenant_id = current_setting('helixis.tenant_id', true))
                  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true))
                """,
                "GRANT USAGE ON SCHEMA public TO " + role,
                "GRANT SELECT (tenant_id, provider_id, version, status) "
                        + "ON public.helixis_saml_provider_registrations TO " + role,
                "GRANT SELECT, INSERT, DELETE "
                        + "ON public.helixis_saml_authentication_transactions TO " + role,
                "GRANT INSERT ON public.helixis_saml_replay_identifiers TO " + role,
                "GRANT SELECT, INSERT, DELETE "
                        + "ON public.helixis_saml_identity_handoffs TO " + role,
                "GRANT CONNECT ON DATABASE " + db + " TO " + role
            };
            try (Statement statement = owner.createStatement()) {
                for (String sql : statements) {
                    statement.execute(sql);
                }
                statement.execute("""
                        INSERT INTO public.helixis_saml_provider_registrations
                          (tenant_id,provider_id,version,status,display_name,idp_entity_id,idp_sso_url,
                           sensitive_configuration)
                        VALUES
                          ('tenant-jdbc-a','keycloak',4,'ENABLED','Synthetic A',
                           'https://idp-a.example.test/entity','https://idp-a.example.test/sso','not-readable-a'),
                          ('tenant-jdbc-b','keycloak',4,'ENABLED','Synthetic B',
                           'https://idp-b.example.test/entity','https://idp-b.example.test/sso','not-readable-b')
                        """);
            }
        }

        private JdbcSamlProtocolStateStore store() {
            TransactionTemplate transactions = new TransactionTemplate(
                    new DataSourceTransactionManager(stateDataSource));
            return new JdbcSamlProtocolStateStore(stateDataSource, transactions);
        }

        private Connection stateConnection() throws Exception {
            return DriverManager.getConnection(databaseJdbcUrl, roleName, rolePassword);
        }

        private Connection ownerConnection() throws Exception {
            return DriverManager.getConnection(databaseJdbcUrl, adminUsername, adminPassword);
        }

        private int replayCount(String type, String digest) throws Exception {
            try (Connection connection = ownerConnection();
                    PreparedStatement query = connection.prepareStatement(
                            "SELECT count(*) FROM public.helixis_saml_replay_identifiers "
                                    + "WHERE identifier_type=? AND identifier_digest=?")) {
                query.setString(1, type);
                query.setString(2, digest);
                try (ResultSet result = query.executeQuery()) {
                    assertTrue(result.next());
                    return result.getInt(1);
                }
            }
        }

        private int transactionCount(String stateDigest) throws Exception {
            try (Connection connection = ownerConnection();
                    PreparedStatement query = connection.prepareStatement(
                            "SELECT count(*) FROM public.helixis_saml_authentication_transactions "
                                    + "WHERE state_digest=?")) {
                query.setString(1, stateDigest);
                try (ResultSet result = query.executeQuery()) {
                    assertTrue(result.next());
                    return result.getInt(1);
                }
            }
        }

        private void disableProvider(String tenantId, String providerId) throws Exception {
            try (Connection connection = ownerConnection();
                    PreparedStatement update = connection.prepareStatement("""
                            UPDATE public.helixis_saml_provider_registrations
                            SET status='DISABLED', version=version+1
                            WHERE tenant_id=? AND provider_id=?
                            """)) {
                update.setString(1, tenantId);
                update.setString(2, providerId);
                assertEquals(1, update.executeUpdate());
            }
        }

        @Override
        public void close() throws Exception {
            stateDataSource.close();
            dropDatabaseAndRole(
                    adminJdbcUrl, adminUsername, adminPassword, databaseName, roleName);
        }
    }

    private static void dropDatabaseAndRole(
            String adminJdbcUrl,
            String adminUsername,
            String adminPassword,
            String databaseName,
            String roleName) throws Exception {
        try (Connection admin = DriverManager.getConnection(adminJdbcUrl, adminUsername, adminPassword);
                Statement statement = admin.createStatement()) {
            statement.execute("DROP DATABASE IF EXISTS " + quoteIdentifier(databaseName) + " WITH (FORCE)");
            statement.execute("DROP ROLE IF EXISTS " + quoteIdentifier(roleName));
        }
    }

    private static String requiredEnvironment(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("Required PostgreSQL integration environment variable is missing: " + name);
        }
        return value;
    }

    private static String jdbcUrlForDatabase(String adminJdbcUrl, String databaseName) {
        if (!adminJdbcUrl.startsWith("jdbc:postgresql://")) {
            throw new IllegalArgumentException("PostgreSQL integration URL must use the PostgreSQL JDBC driver");
        }
        int queryIndex = adminJdbcUrl.indexOf('?');
        String base = queryIndex < 0 ? adminJdbcUrl : adminJdbcUrl.substring(0, queryIndex);
        String query = queryIndex < 0 ? "" : adminJdbcUrl.substring(queryIndex);
        int finalSlash = base.lastIndexOf('/');
        if (finalSlash <= base.indexOf("://") + 2) {
            throw new IllegalArgumentException("PostgreSQL integration URL must identify an admin database");
        }
        return base.substring(0, finalSlash + 1) + databaseName + query;
    }

    private static String quoteIdentifier(String value) {
        return "\"" + value.replace("\"", "\"\"") + "\"";
    }
}
),
                  tenant_id TEXT NOT NULL CHECK (length(trim(tenant_id)) BETWEEN 1 AND 128),
                  provider_id TEXT NOT NULL,
                  provider_version BIGINT NOT NULL CHECK (provider_version > 0),
                  request_id TEXT NOT NULL CHECK (length(trim(request_id)) BETWEEN 1 AND 256),
                  sp_entity_id TEXT NOT NULL CHECK (length(trim(sp_entity_id)) BETWEEN 1 AND 2048),
                  acs_url TEXT NOT NULL CHECK (length(trim(acs_url)) BETWEEN 9 AND 2048)
                    CHECK (acs_url ~ '^https://') CHECK (position('#' IN acs_url) = 0),
                  browser_correlation_digest TEXT NOT NULL
                    CHECK (browser_correlation_digest ~ '^[a-f0-9]{64}$'),
                  created_at TIMESTAMPTZ NOT NULL,
                  expires_at TIMESTAMPTZ NOT NULL,
                  UNIQUE (tenant_id, provider_id, request_id),
                  FOREIGN KEY (tenant_id, provider_id)
                    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id),
                  CHECK (expires_at > created_at),
                  CHECK (expires_at <= created_at + INTERVAL '10 minutes')
                )
                """,
                """
                CREATE TABLE public.helixis_saml_replay_identifiers (
                  tenant_id TEXT NOT NULL,
                  provider_id TEXT NOT NULL,
                  provider_version BIGINT NOT NULL CHECK (provider_version > 0),
                  identifier_type TEXT NOT NULL CHECK (identifier_type IN ('RESPONSE','ASSERTION')),
                  identifier_digest TEXT NOT NULL CHECK (identifier_digest ~ '^[a-f0-9]{64}$'),
                  created_at TIMESTAMPTZ NOT NULL,
                  expires_at TIMESTAMPTZ NOT NULL,
                  PRIMARY KEY (identifier_type, identifier_digest),
                  FOREIGN KEY (tenant_id, provider_id)
                    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id),
                  CHECK (expires_at > created_at),
                  CHECK (expires_at <= created_at + INTERVAL '48 hours')
                )
                """,
                """
                CREATE TABLE public.helixis_saml_identity_handoffs (
                  handoff_code_digest TEXT PRIMARY KEY CHECK (handoff_code_digest ~ '^[a-f0-9]{64}$'),
                  tenant_id TEXT NOT NULL,
                  provider_id TEXT NOT NULL,
                  provider_version BIGINT NOT NULL CHECK (provider_version > 0),
                  authn_request_id TEXT NOT NULL,
                  sp_entity_id TEXT NOT NULL,
                  acs_url TEXT NOT NULL,
                  browser_correlation_digest TEXT NOT NULL
                    CHECK (browser_correlation_digest ~ '^[a-f0-9]{64}$'),
                  encryption_key_id TEXT NOT NULL,
                  wrapped_data_key BYTEA NOT NULL,
                  encryption_nonce BYTEA NOT NULL,
                  encryption_auth_tag BYTEA NOT NULL,
                  encrypted_identity BYTEA NOT NULL,
                  created_at TIMESTAMPTZ NOT NULL,
                  expires_at TIMESTAMPTZ NOT NULL,
                  FOREIGN KEY (tenant_id, provider_id)
                    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id),
                  CHECK (expires_at > created_at),
                  CHECK (expires_at <= created_at + INTERVAL '2 minutes')
                )
                """,
                "ALTER TABLE public.helixis_saml_authentication_transactions ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_authentication_transactions FORCE ROW LEVEL SECURITY",
                """
                CREATE POLICY saml_it_transactions_tenant_policy
                  ON public.helixis_saml_authentication_transactions
                  USING (tenant_id = current_setting('helixis.tenant_id', true))
                  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true))
                """,
                "ALTER TABLE public.helixis_saml_replay_identifiers ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_replay_identifiers FORCE ROW LEVEL SECURITY",
                """
                CREATE POLICY saml_it_replay_tenant_policy
                  ON public.helixis_saml_replay_identifiers
                  USING (tenant_id = current_setting('helixis.tenant_id', true))
                  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true))
                """,
                "ALTER TABLE public.helixis_saml_identity_handoffs ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_identity_handoffs FORCE ROW LEVEL SECURITY",
                """
                CREATE POLICY saml_it_handoffs_tenant_policy
                  ON public.helixis_saml_identity_handoffs
                  USING (tenant_id = current_setting('helixis.tenant_id', true))
                  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true))
                """,
                "GRANT USAGE ON SCHEMA public TO " + role,
                "GRANT SELECT (tenant_id, provider_id, version, status) "
                        + "ON public.helixis_saml_provider_registrations TO " + role,
                "GRANT SELECT, INSERT, DELETE "
                        + "ON public.helixis_saml_authentication_transactions TO " + role,
                "GRANT INSERT ON public.helixis_saml_replay_identifiers TO " + role,
                "GRANT SELECT, INSERT, DELETE "
                        + "ON public.helixis_saml_identity_handoffs TO " + role,
                "GRANT CONNECT ON DATABASE " + db + " TO " + role
            };
            try (Statement statement = owner.createStatement()) {
                for (String sql : statements) {
                    statement.execute(sql);
                }
                statement.execute("""
                        INSERT INTO public.helixis_saml_provider_registrations
                          (tenant_id,provider_id,version,status,display_name,idp_entity_id,idp_sso_url,
                           sensitive_configuration)
                        VALUES
                          ('tenant-jdbc-a','keycloak',4,'ENABLED','Synthetic A',
                           'https://idp-a.example.test/entity','https://idp-a.example.test/sso','not-readable-a'),
                          ('tenant-jdbc-b','keycloak',4,'ENABLED','Synthetic B',
                           'https://idp-b.example.test/entity','https://idp-b.example.test/sso','not-readable-b')
                        """);
            }
        }

        private JdbcSamlProtocolStateStore store() {
            TransactionTemplate transactions = new TransactionTemplate(
                    new DataSourceTransactionManager(stateDataSource));
            return new JdbcSamlProtocolStateStore(stateDataSource, transactions);
        }

        private Connection stateConnection() throws Exception {
            return DriverManager.getConnection(databaseJdbcUrl, roleName, rolePassword);
        }

        private Connection ownerConnection() throws Exception {
            return DriverManager.getConnection(databaseJdbcUrl, adminUsername, adminPassword);
        }

        private int replayCount(String type, String digest) throws Exception {
            try (Connection connection = ownerConnection();
                    PreparedStatement query = connection.prepareStatement(
                            "SELECT count(*) FROM public.helixis_saml_replay_identifiers "
                                    + "WHERE identifier_type=? AND identifier_digest=?")) {
                query.setString(1, type);
                query.setString(2, digest);
                try (ResultSet result = query.executeQuery()) {
                    assertTrue(result.next());
                    return result.getInt(1);
                }
            }
        }

        private int transactionCount(String stateDigest) throws Exception {
            try (Connection connection = ownerConnection();
                    PreparedStatement query = connection.prepareStatement(
                            "SELECT count(*) FROM public.helixis_saml_authentication_transactions "
                                    + "WHERE state_digest=?")) {
                query.setString(1, stateDigest);
                try (ResultSet result = query.executeQuery()) {
                    assertTrue(result.next());
                    return result.getInt(1);
                }
            }
        }

        private void disableProvider(String tenantId, String providerId) throws Exception {
            try (Connection connection = ownerConnection();
                    PreparedStatement update = connection.prepareStatement("""
                            UPDATE public.helixis_saml_provider_registrations
                            SET status='DISABLED', version=version+1
                            WHERE tenant_id=? AND provider_id=?
                            """)) {
                update.setString(1, tenantId);
                update.setString(2, providerId);
                assertEquals(1, update.executeUpdate());
            }
        }

        @Override
        public void close() throws Exception {
            stateDataSource.close();
            dropDatabaseAndRole(
                    adminJdbcUrl, adminUsername, adminPassword, databaseName, roleName);
        }
    }

    private static void dropDatabaseAndRole(
            String adminJdbcUrl,
            String adminUsername,
            String adminPassword,
            String databaseName,
            String roleName) throws Exception {
        try (Connection admin = DriverManager.getConnection(adminJdbcUrl, adminUsername, adminPassword);
                Statement statement = admin.createStatement()) {
            statement.execute("DROP DATABASE IF EXISTS " + quoteIdentifier(databaseName) + " WITH (FORCE)");
            statement.execute("DROP ROLE IF EXISTS " + quoteIdentifier(roleName));
        }
    }

    private static String requiredEnvironment(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("Required PostgreSQL integration environment variable is missing: " + name);
        }
        return value;
    }

    private static String jdbcUrlForDatabase(String adminJdbcUrl, String databaseName) {
        if (!adminJdbcUrl.startsWith("jdbc:postgresql://")) {
            throw new IllegalArgumentException("PostgreSQL integration URL must use the PostgreSQL JDBC driver");
        }
        int queryIndex = adminJdbcUrl.indexOf('?');
        String base = queryIndex < 0 ? adminJdbcUrl : adminJdbcUrl.substring(0, queryIndex);
        String query = queryIndex < 0 ? "" : adminJdbcUrl.substring(queryIndex);
        int finalSlash = base.lastIndexOf('/');
        if (finalSlash <= base.indexOf("://") + 2) {
            throw new IllegalArgumentException("PostgreSQL integration URL must identify an admin database");
        }
        return base.substring(0, finalSlash + 1) + databaseName + query;
    }

    private static String quoteIdentifier(String value) {
        return "\"" + value.replace("\"", "\"\"") + "\"";
    }
}
),
                  tenant_id TEXT NOT NULL CHECK (length(trim(tenant_id)) BETWEEN 1 AND 128),
                  provider_id TEXT NOT NULL,
                  provider_version BIGINT NOT NULL CHECK (provider_version > 0),
                  authn_request_id TEXT NOT NULL CHECK (length(trim(authn_request_id)) BETWEEN 1 AND 256),
                  sp_entity_id TEXT NOT NULL CHECK (length(trim(sp_entity_id)) BETWEEN 1 AND 2048),
                  acs_url TEXT NOT NULL CHECK (length(trim(acs_url)) BETWEEN 9 AND 2048)
                    CHECK (acs_url ~ '^https://') CHECK (position('#' IN acs_url) = 0),
                  browser_correlation_digest TEXT NOT NULL
                    CHECK (browser_correlation_digest ~ '^[a-f0-9]{64}$'),
                  encryption_key_id TEXT NOT NULL,
                  wrapped_data_key BYTEA NOT NULL,
                  encryption_nonce BYTEA NOT NULL,
                  encryption_auth_tag BYTEA NOT NULL,
                  encrypted_identity BYTEA NOT NULL,
                  created_at TIMESTAMPTZ NOT NULL,
                  expires_at TIMESTAMPTZ NOT NULL,
                  FOREIGN KEY (tenant_id, provider_id)
                    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id),
                  CHECK (expires_at > created_at),
                  CHECK (expires_at <= created_at + INTERVAL '2 minutes')
                )
                """,
                "ALTER TABLE public.helixis_saml_authentication_transactions ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_authentication_transactions FORCE ROW LEVEL SECURITY",
                """
                CREATE POLICY saml_it_transactions_tenant_policy
                  ON public.helixis_saml_authentication_transactions
                  USING (tenant_id = current_setting('helixis.tenant_id', true))
                  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true))
                """,
                "ALTER TABLE public.helixis_saml_replay_identifiers ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_replay_identifiers FORCE ROW LEVEL SECURITY",
                """
                CREATE POLICY saml_it_replay_tenant_policy
                  ON public.helixis_saml_replay_identifiers
                  USING (tenant_id = current_setting('helixis.tenant_id', true))
                  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true))
                """,
                "ALTER TABLE public.helixis_saml_identity_handoffs ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_identity_handoffs FORCE ROW LEVEL SECURITY",
                """
                CREATE POLICY saml_it_handoffs_tenant_policy
                  ON public.helixis_saml_identity_handoffs
                  USING (tenant_id = current_setting('helixis.tenant_id', true))
                  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true))
                """,
                "GRANT USAGE ON SCHEMA public TO " + role,
                "GRANT SELECT (tenant_id, provider_id, version, status) "
                        + "ON public.helixis_saml_provider_registrations TO " + role,
                "GRANT SELECT, INSERT, DELETE "
                        + "ON public.helixis_saml_authentication_transactions TO " + role,
                "GRANT INSERT ON public.helixis_saml_replay_identifiers TO " + role,
                "GRANT SELECT, INSERT, DELETE "
                        + "ON public.helixis_saml_identity_handoffs TO " + role,
                "GRANT CONNECT ON DATABASE " + db + " TO " + role
            };
            try (Statement statement = owner.createStatement()) {
                for (String sql : statements) {
                    statement.execute(sql);
                }
                statement.execute("""
                        INSERT INTO public.helixis_saml_provider_registrations
                          (tenant_id,provider_id,version,status,display_name,idp_entity_id,idp_sso_url,
                           sensitive_configuration)
                        VALUES
                          ('tenant-jdbc-a','keycloak',4,'ENABLED','Synthetic A',
                           'https://idp-a.example.test/entity','https://idp-a.example.test/sso','not-readable-a'),
                          ('tenant-jdbc-b','keycloak',4,'ENABLED','Synthetic B',
                           'https://idp-b.example.test/entity','https://idp-b.example.test/sso','not-readable-b')
                        """);
            }
        }

        private JdbcSamlProtocolStateStore store() {
            TransactionTemplate transactions = new TransactionTemplate(
                    new DataSourceTransactionManager(stateDataSource));
            return new JdbcSamlProtocolStateStore(stateDataSource, transactions);
        }

        private Connection stateConnection() throws Exception {
            return DriverManager.getConnection(databaseJdbcUrl, roleName, rolePassword);
        }

        private Connection ownerConnection() throws Exception {
            return DriverManager.getConnection(databaseJdbcUrl, adminUsername, adminPassword);
        }

        private int replayCount(String type, String digest) throws Exception {
            try (Connection connection = ownerConnection();
                    PreparedStatement query = connection.prepareStatement(
                            "SELECT count(*) FROM public.helixis_saml_replay_identifiers "
                                    + "WHERE identifier_type=? AND identifier_digest=?")) {
                query.setString(1, type);
                query.setString(2, digest);
                try (ResultSet result = query.executeQuery()) {
                    assertTrue(result.next());
                    return result.getInt(1);
                }
            }
        }

        private int transactionCount(String stateDigest) throws Exception {
            try (Connection connection = ownerConnection();
                    PreparedStatement query = connection.prepareStatement(
                            "SELECT count(*) FROM public.helixis_saml_authentication_transactions "
                                    + "WHERE state_digest=?")) {
                query.setString(1, stateDigest);
                try (ResultSet result = query.executeQuery()) {
                    assertTrue(result.next());
                    return result.getInt(1);
                }
            }
        }

        private void disableProvider(String tenantId, String providerId) throws Exception {
            try (Connection connection = ownerConnection();
                    PreparedStatement update = connection.prepareStatement("""
                            UPDATE public.helixis_saml_provider_registrations
                            SET status='DISABLED', version=version+1
                            WHERE tenant_id=? AND provider_id=?
                            """)) {
                update.setString(1, tenantId);
                update.setString(2, providerId);
                assertEquals(1, update.executeUpdate());
            }
        }

        @Override
        public void close() throws Exception {
            stateDataSource.close();
            dropDatabaseAndRole(
                    adminJdbcUrl, adminUsername, adminPassword, databaseName, roleName);
        }
    }

    private static void dropDatabaseAndRole(
            String adminJdbcUrl,
            String adminUsername,
            String adminPassword,
            String databaseName,
            String roleName) throws Exception {
        try (Connection admin = DriverManager.getConnection(adminJdbcUrl, adminUsername, adminPassword);
                Statement statement = admin.createStatement()) {
            statement.execute("DROP DATABASE IF EXISTS " + quoteIdentifier(databaseName) + " WITH (FORCE)");
            statement.execute("DROP ROLE IF EXISTS " + quoteIdentifier(roleName));
        }
    }

    private static String requiredEnvironment(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("Required PostgreSQL integration environment variable is missing: " + name);
        }
        return value;
    }

    private static String jdbcUrlForDatabase(String adminJdbcUrl, String databaseName) {
        if (!adminJdbcUrl.startsWith("jdbc:postgresql://")) {
            throw new IllegalArgumentException("PostgreSQL integration URL must use the PostgreSQL JDBC driver");
        }
        int queryIndex = adminJdbcUrl.indexOf('?');
        String base = queryIndex < 0 ? adminJdbcUrl : adminJdbcUrl.substring(0, queryIndex);
        String query = queryIndex < 0 ? "" : adminJdbcUrl.substring(queryIndex);
        int finalSlash = base.lastIndexOf('/');
        if (finalSlash <= base.indexOf("://") + 2) {
            throw new IllegalArgumentException("PostgreSQL integration URL must identify an admin database");
        }
        return base.substring(0, finalSlash + 1) + databaseName + query;
    }

    private static String quoteIdentifier(String value) {
        return "\"" + value.replace("\"", "\"\"") + "\"";
    }
}
),
                  tenant_id TEXT NOT NULL CHECK (length(trim(tenant_id)) BETWEEN 1 AND 128),
                  provider_id TEXT NOT NULL,
                  provider_version BIGINT NOT NULL CHECK (provider_version > 0),
                  request_id TEXT NOT NULL CHECK (length(trim(request_id)) BETWEEN 1 AND 256),
                  sp_entity_id TEXT NOT NULL CHECK (length(trim(sp_entity_id)) BETWEEN 1 AND 2048),
                  acs_url TEXT NOT NULL CHECK (length(trim(acs_url)) BETWEEN 9 AND 2048)
                    CHECK (acs_url ~ '^https://') CHECK (position('#' IN acs_url) = 0),
                  browser_correlation_digest TEXT NOT NULL
                    CHECK (browser_correlation_digest ~ '^[a-f0-9]{64}$'),
                  created_at TIMESTAMPTZ NOT NULL,
                  expires_at TIMESTAMPTZ NOT NULL,
                  UNIQUE (tenant_id, provider_id, request_id),
                  FOREIGN KEY (tenant_id, provider_id)
                    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id),
                  CHECK (expires_at > created_at),
                  CHECK (expires_at <= created_at + INTERVAL '10 minutes')
                )
                """,
                """
                CREATE TABLE public.helixis_saml_replay_identifiers (
                  tenant_id TEXT NOT NULL,
                  provider_id TEXT NOT NULL,
                  provider_version BIGINT NOT NULL CHECK (provider_version > 0),
                  identifier_type TEXT NOT NULL CHECK (identifier_type IN ('RESPONSE','ASSERTION')),
                  identifier_digest TEXT NOT NULL CHECK (identifier_digest ~ '^[a-f0-9]{64}$'),
                  created_at TIMESTAMPTZ NOT NULL,
                  expires_at TIMESTAMPTZ NOT NULL,
                  PRIMARY KEY (identifier_type, identifier_digest),
                  FOREIGN KEY (tenant_id, provider_id)
                    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id),
                  CHECK (expires_at > created_at),
                  CHECK (expires_at <= created_at + INTERVAL '48 hours')
                )
                """,
                """
                CREATE TABLE public.helixis_saml_identity_handoffs (
                  handoff_code_digest TEXT PRIMARY KEY CHECK (handoff_code_digest ~ '^[a-f0-9]{64}$'),
                  tenant_id TEXT NOT NULL,
                  provider_id TEXT NOT NULL,
                  provider_version BIGINT NOT NULL CHECK (provider_version > 0),
                  authn_request_id TEXT NOT NULL,
                  sp_entity_id TEXT NOT NULL,
                  acs_url TEXT NOT NULL,
                  browser_correlation_digest TEXT NOT NULL
                    CHECK (browser_correlation_digest ~ '^[a-f0-9]{64}$'),
                  encryption_key_id TEXT NOT NULL,
                  wrapped_data_key BYTEA NOT NULL,
                  encryption_nonce BYTEA NOT NULL,
                  encryption_auth_tag BYTEA NOT NULL,
                  encrypted_identity BYTEA NOT NULL,
                  created_at TIMESTAMPTZ NOT NULL,
                  expires_at TIMESTAMPTZ NOT NULL,
                  FOREIGN KEY (tenant_id, provider_id)
                    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id),
                  CHECK (expires_at > created_at),
                  CHECK (expires_at <= created_at + INTERVAL '2 minutes')
                )
                """,
                "ALTER TABLE public.helixis_saml_authentication_transactions ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_authentication_transactions FORCE ROW LEVEL SECURITY",
                """
                CREATE POLICY saml_it_transactions_tenant_policy
                  ON public.helixis_saml_authentication_transactions
                  USING (tenant_id = current_setting('helixis.tenant_id', true))
                  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true))
                """,
                "ALTER TABLE public.helixis_saml_replay_identifiers ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_replay_identifiers FORCE ROW LEVEL SECURITY",
                """
                CREATE POLICY saml_it_replay_tenant_policy
                  ON public.helixis_saml_replay_identifiers
                  USING (tenant_id = current_setting('helixis.tenant_id', true))
                  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true))
                """,
                "ALTER TABLE public.helixis_saml_identity_handoffs ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_identity_handoffs FORCE ROW LEVEL SECURITY",
                """
                CREATE POLICY saml_it_handoffs_tenant_policy
                  ON public.helixis_saml_identity_handoffs
                  USING (tenant_id = current_setting('helixis.tenant_id', true))
                  WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true))
                """,
                "GRANT USAGE ON SCHEMA public TO " + role,
                "GRANT SELECT (tenant_id, provider_id, version, status) "
                        + "ON public.helixis_saml_provider_registrations TO " + role,
                "GRANT SELECT, INSERT, DELETE "
                        + "ON public.helixis_saml_authentication_transactions TO " + role,
                "GRANT INSERT ON public.helixis_saml_replay_identifiers TO " + role,
                "GRANT SELECT, INSERT, DELETE "
                        + "ON public.helixis_saml_identity_handoffs TO " + role,
                "GRANT CONNECT ON DATABASE " + db + " TO " + role
            };
            try (Statement statement = owner.createStatement()) {
                for (String sql : statements) {
                    statement.execute(sql);
                }
                statement.execute("""
                        INSERT INTO public.helixis_saml_provider_registrations
                          (tenant_id,provider_id,version,status,display_name,idp_entity_id,idp_sso_url,
                           sensitive_configuration)
                        VALUES
                          ('tenant-jdbc-a','keycloak',4,'ENABLED','Synthetic A',
                           'https://idp-a.example.test/entity','https://idp-a.example.test/sso','not-readable-a'),
                          ('tenant-jdbc-b','keycloak',4,'ENABLED','Synthetic B',
                           'https://idp-b.example.test/entity','https://idp-b.example.test/sso','not-readable-b')
                        """);
            }
        }

        private JdbcSamlProtocolStateStore store() {
            TransactionTemplate transactions = new TransactionTemplate(
                    new DataSourceTransactionManager(stateDataSource));
            return new JdbcSamlProtocolStateStore(stateDataSource, transactions);
        }

        private Connection stateConnection() throws Exception {
            return DriverManager.getConnection(databaseJdbcUrl, roleName, rolePassword);
        }

        private Connection ownerConnection() throws Exception {
            return DriverManager.getConnection(databaseJdbcUrl, adminUsername, adminPassword);
        }

        private int replayCount(String type, String digest) throws Exception {
            try (Connection connection = ownerConnection();
                    PreparedStatement query = connection.prepareStatement(
                            "SELECT count(*) FROM public.helixis_saml_replay_identifiers "
                                    + "WHERE identifier_type=? AND identifier_digest=?")) {
                query.setString(1, type);
                query.setString(2, digest);
                try (ResultSet result = query.executeQuery()) {
                    assertTrue(result.next());
                    return result.getInt(1);
                }
            }
        }

        private int transactionCount(String stateDigest) throws Exception {
            try (Connection connection = ownerConnection();
                    PreparedStatement query = connection.prepareStatement(
                            "SELECT count(*) FROM public.helixis_saml_authentication_transactions "
                                    + "WHERE state_digest=?")) {
                query.setString(1, stateDigest);
                try (ResultSet result = query.executeQuery()) {
                    assertTrue(result.next());
                    return result.getInt(1);
                }
            }
        }

        private void disableProvider(String tenantId, String providerId) throws Exception {
            try (Connection connection = ownerConnection();
                    PreparedStatement update = connection.prepareStatement("""
                            UPDATE public.helixis_saml_provider_registrations
                            SET status='DISABLED', version=version+1
                            WHERE tenant_id=? AND provider_id=?
                            """)) {
                update.setString(1, tenantId);
                update.setString(2, providerId);
                assertEquals(1, update.executeUpdate());
            }
        }

        @Override
        public void close() throws Exception {
            stateDataSource.close();
            dropDatabaseAndRole(
                    adminJdbcUrl, adminUsername, adminPassword, databaseName, roleName);
        }
    }

    private static void dropDatabaseAndRole(
            String adminJdbcUrl,
            String adminUsername,
            String adminPassword,
            String databaseName,
            String roleName) throws Exception {
        try (Connection admin = DriverManager.getConnection(adminJdbcUrl, adminUsername, adminPassword);
                Statement statement = admin.createStatement()) {
            statement.execute("DROP DATABASE IF EXISTS " + quoteIdentifier(databaseName) + " WITH (FORCE)");
            statement.execute("DROP ROLE IF EXISTS " + quoteIdentifier(roleName));
        }
    }

    private static String requiredEnvironment(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("Required PostgreSQL integration environment variable is missing: " + name);
        }
        return value;
    }

    private static String jdbcUrlForDatabase(String adminJdbcUrl, String databaseName) {
        if (!adminJdbcUrl.startsWith("jdbc:postgresql://")) {
            throw new IllegalArgumentException("PostgreSQL integration URL must use the PostgreSQL JDBC driver");
        }
        int queryIndex = adminJdbcUrl.indexOf('?');
        String base = queryIndex < 0 ? adminJdbcUrl : adminJdbcUrl.substring(0, queryIndex);
        String query = queryIndex < 0 ? "" : adminJdbcUrl.substring(queryIndex);
        int finalSlash = base.lastIndexOf('/');
        if (finalSlash <= base.indexOf("://") + 2) {
            throw new IllegalArgumentException("PostgreSQL integration URL must identify an admin database");
        }
        return base.substring(0, finalSlash + 1) + databaseName + query;
    }

    private static String quoteIdentifier(String value) {
        return "\"" + value.replace("\"", "\"\"") + "\"";
    }
}
