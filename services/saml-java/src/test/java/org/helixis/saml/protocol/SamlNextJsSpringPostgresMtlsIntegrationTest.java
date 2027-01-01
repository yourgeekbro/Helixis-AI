package org.helixis.saml.protocol;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.helixis.saml.SamlServiceApplication;
import org.helixis.saml.crypto.SamlDataKeyWrappingContext;
import org.helixis.saml.crypto.SamlDataKeyWrappingProvider;
import org.helixis.saml.crypto.SamlWrappedDataKey;
import org.helixis.saml.crypto.SamlIdentityEnvelopeCipher;
import org.helixis.saml.crypto.SamlIdentityHandoffService;
import org.helixis.saml.crypto.AesGcmSamlIdentityEnvelopeCipher;
import org.helixis.saml.registry.SamlAuthenticationTransaction;
import org.helixis.saml.registry.SamlProtocolStateStore;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.helixis.saml.protocol.SamlVerifiedIdentitySerializer;
import org.helixis.saml.config.SamlServiceProperties;

import javax.crypto.Cipher;

/**
 * Cross-component assurance: the real TypeScript Next.js protocol client calls
 * the running Spring Boot service over mTLS; Spring resolves the real provider
 * registry and writes/consumes state through JdbcSamlProtocolStateStore.
 *
 * All IdP keys, workload certificates, database roles and test envelope-key
 * wrapping are ephemeral test fixtures. No production key backend is selected.
 */
@EnabledIfEnvironmentVariable(
        named = "HELIXIS_SAML_CROSS_COMPONENT_ENABLED",
        matches = "true")
class SamlNextJsSpringPostgresMtlsIntegrationTest {

    private static final String TENANT = SyntheticSamlFixtures.TENANT_ID;
    private static final String PROVIDER = SyntheticSamlFixtures.PROVIDER_ID;
    private static final String CORRELATION = "C".repeat(43);
    private static final String APP_ORIGIN = "https://helixis.example.test";
    private static final String WRONG_CORRELATION = "D".repeat(43);
    private static final String CLIENT_URI_SAN = "spiffe://helixis.test/workloads/nextjs";
    private static final String WRONG_CLIENT_URI_SAN = "spiffe://helixis.test/workloads/unapproved";
    private static final String KEYSTORE_PASSWORD = "synthetic-server-test-password";
    private static final String KEY_ALIAS = "synthetic-server";
    private static final ObjectMapper JSON = new ObjectMapper();
    private static volatile SyntheticSamlFixtures activeFixtures;

    @Test
    void actualNextJsClientCompletesMtlSProtocolAgainstSpringAndPostgres() throws Exception {
        SyntheticSamlFixtures fixtures = SyntheticSamlFixtures.create();
        activeFixtures = fixtures;
        Path directory = Files.createTempDirectory("helixis-saml-cross-component-");
        DatabaseFixture database = DatabaseFixture.create(fixtures);
        ConfigurableApplicationContext context = null;
        try {
            TlsFixtures tls = TlsFixtures.create(directory);
            context = startService(database, tls);
            String localPort = context.getEnvironment().getProperty("local.server.port");
            if (localPort == null || localPort.isBlank()) {
                throw new IllegalStateException("Embedded SAML HTTPS server did not publish its random port");
            }
            int port = Integer.parseInt(localPort);
            String serviceUrl = "https://127.0.0.1:" + port + "/";

            JsonNode wrongWorkload = invokeNode(
                    "wrong-workload", serviceUrl, tls, database,
                    tls.wrongClientCertificatePem(), tls.wrongClientKeyPem(), null, CORRELATION, false);
            assertTrue(wrongWorkload.path("rejected").asBoolean(),
                    "a trusted certificate with the wrong workload URI SAN must be rejected");
            assertEquals(0, database.count("helixis_saml_authentication_transactions"),
                    "workload rejection must happen before transaction creation");

            JsonNode started = invokeNode(
                    "start-route", serviceUrl, tls, database,
                    tls.clientCertificatePem(), tls.clientKeyPem(), null, null, false);
            assertEquals(302, started.path("status").asInt());
            assertTrue(started.path("correlationCookieSet").asBoolean(),
                    "the real Next.js start route must set its browser correlation cookie");
            String browserCorrelation = started.path("browserCorrelationValue").asText();
            assertTrue(browserCorrelation.matches("[A-Za-z0-9_-]{43}"));
            URI redirect = URI.create(started.path("redirectUri").asText());
            String relayState = queryParameter(redirect, "RelayState");
            assertTrue(relayState.matches("[A-Za-z0-9_-]{43}"));

            SamlProtocolStateStore stateStore = context.getBean(SamlProtocolStateStore.class);
            String stateDigest = sha256(relayState);
            String browserDigest = sha256(browserCorrelation);
            SamlAuthenticationTransaction transaction = stateStore.findOutstandingTransaction(
                    TENANT, PROVIDER, 7, stateDigest, browserDigest).orElseThrow();
            assertTrue(transaction.requestId().matches("_[A-Za-z0-9_-]{43}"));
            assertEquals(1, database.count("helixis_saml_authentication_transactions"));
            assertEquals(0, database.count("helixis_web_sessions"));

            byte[] responseXml = fixtures.responseXml(
                    transaction, Instant.now(), SyntheticSamlFixtures.SignatureMode.ASSERTION,
                    null, null, null, null);
            String formBody = "SAMLResponse=" + java.net.URLEncoder.encode(
                    Base64.getEncoder().encodeToString(responseXml), StandardCharsets.UTF_8)
                    + "&RelayState=" + java.net.URLEncoder.encode(relayState, StandardCharsets.UTF_8);

            JsonNode wrongBrowserAcs = invokeNode(
                    "acs-route", serviceUrl, tls, database,
                    tls.clientCertificatePem(), tls.clientKeyPem(), formBody, WRONG_CORRELATION, false);
            assertEquals(303, wrongBrowserAcs.path("status").asInt());
            assertFalse(wrongBrowserAcs.path("sessionCreated").asBoolean(),
                    "a mismatched browser correlation must not create a Helixis session");
            assertEquals(1, database.count("helixis_saml_authentication_transactions"),
                    "a wrong browser correlation must not consume the outstanding transaction");
            assertEquals(0, database.count("helixis_saml_replay_identifiers"));
            assertEquals(0, database.count("helixis_web_sessions"));

            JsonNode completed = invokeNode(
                    "acs-route", serviceUrl, tls, database,
                    tls.clientCertificatePem(), tls.clientKeyPem(), formBody, browserCorrelation, true);
            assertEquals(303, completed.path("status").asInt());
            assertTrue(completed.path("sessionCreated").asBoolean(),
                    "the actual Next.js ACS route must create the existing Helixis web session");
            assertEquals(APP_ORIGIN + "/dashboard", completed.path("location").asText());
            assertTrue(completed.path("sessionCookieSecure").asBoolean());
            assertTrue(completed.path("sessionCookieHttpOnly").asBoolean());
            assertTrue(completed.path("sessionCookieSameSiteLax").asBoolean());
            assertTrue(completed.path("correlationCookieCleared").asBoolean());

            JsonNode session = completed.path("session");
            assertEquals(SyntheticSamlFixtures.IDP_ENTITY, session.path("issuer").asText());
            assertTrue(session.path("subject").asText().startsWith("saml-nameid-v1:"));
            assertEquals("Federated user", session.path("displayName").asText());
            assertFalse(session.path("authorizationClaimsPresent").asBoolean(),
                    "authentication must not create membership, role, permission or facility grants");
            assertEquals(0, database.count("helixis_saml_authentication_transactions"),
                    "a valid signed response must atomically consume the transaction");
            assertEquals(2, database.count("helixis_saml_replay_identifiers"),
                    "the Response and Assertion IDs must both be recorded");
            assertEquals(0, database.count("helixis_saml_identity_handoffs"),
                    "the ACS route must consume the encrypted one-time identity handoff");
            assertEquals(1, database.count("helixis_web_sessions"),
                    "the ACS route must persist exactly one platform web session");
            assertTrue(database.countReplayType("RESPONSE", 1),
                    "exactly one Response replay digest must be recorded");
            assertTrue(database.countReplayType("ASSERTION", 1),
                    "exactly one Assertion replay digest must be recorded");

            JsonNode replayedAcs = invokeNode(
                    "acs-route", serviceUrl, tls, database,
                    tls.clientCertificatePem(), tls.clientKeyPem(), formBody, browserCorrelation, false);
            assertEquals(303, replayedAcs.path("status").asInt());
            assertFalse(replayedAcs.path("sessionCreated").asBoolean(),
                    "replaying a consumed SAML response must not create another session");
            assertEquals(1, database.count("helixis_web_sessions"),
                    "a replayed SAML response must not add a second Helixis session");
            assertEquals(2, database.count("helixis_saml_replay_identifiers"),
                    "a replay must not change the accepted replay set");

        } finally {
            if (context != null) {
                context.close();
            }
            database.close();
            activeFixtures = null;
            deleteRecursively(directory);
        }
    }

    private static ConfigurableApplicationContext startService(DatabaseFixture database, TlsFixtures tls) {
        // Command-line properties have higher precedence than application.yml;
        // this is essential here because the normal service defaults bind HTTP
        // to port 8081 and leave TLS disabled.
        return new SpringApplicationBuilder(SamlServiceApplication.class, SyntheticHandoffKeyConfiguration.class)
                .run(
                        "--spring.main.banner-mode=off",
                        "--spring.datasource.url=" + database.jdbcUrl,
                        "--spring.datasource.username=" + database.registryRole,
                        "--spring.datasource.password=" + database.registryPassword,
                        "--HELIXIS_SAML_STATE_DB_URL=" + database.jdbcUrl,
                        "--HELIXIS_SAML_STATE_DB_USERNAME=" + database.stateRole,
                        "--HELIXIS_SAML_STATE_DB_PASSWORD=" + database.statePassword,
                        "--server.address=127.0.0.1",
                        "--server.port=0",
                        "--server.ssl.enabled=true",
                        "--server.ssl.key-store=" + tls.serverKeyStore().toUri(),
                        "--server.ssl.key-store-password=" + KEYSTORE_PASSWORD,
                        "--server.ssl.key-store-type=PKCS12",
                        "--server.ssl.trust-store=" + tls.trustStore().toUri(),
                        "--server.ssl.trust-store-password=" + KEYSTORE_PASSWORD,
                        "--server.ssl.trust-store-type=PKCS12",
                        "--server.ssl.client-auth=need",
                        "--helixis.saml.enabled=true",
                        "--helixis.saml.protocol-api.enabled=true",
                        "--helixis.saml.protocol-api.mtls-enabled=true",
                        "--helixis.saml.protocol-api.expected-client-uri-san=" + CLIENT_URI_SAN,
                        "--helixis.saml.protocol-api.max-form-body-bytes=262144",
                        "--helixis.saml.crypto.enabled=false",
                        "--helixis.saml.max-form-body-bytes=262144",
                        "--helixis.saml.max-xml-bytes=196608",
                        "--helixis.saml.transaction-ttl=PT5M",
                        "--helixis.saml.handoff-ttl=PT60S");
    }

    @Configuration(proxyBeanMethods = false)
    static class SyntheticHandoffKeyConfiguration {
        @Bean
        SamlDataKeyWrappingProvider syntheticTestSamlDataKeyWrappingProvider() {
            SyntheticSamlFixtures fixtures = activeFixtures;
            if (fixtures == null) {
                throw new IllegalStateException("Synthetic SAML fixtures must be initialized before Spring");
            }
            return new SamlDataKeyWrappingProvider() {
                @Override
                public SamlWrappedDataKey wrap(
                        SamlDataKeyWrappingContext context, byte[] plaintextDataKey) {
                    requireHandoffContext(context);
                    try {
                        Cipher cipher = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
                        cipher.init(Cipher.ENCRYPT_MODE, fixtures.certificate().getPublicKey());
                        return new SamlWrappedDataKey(
                                "synthetic-cross-component-key:v1", cipher.doFinal(plaintextDataKey));
                    } catch (Exception failure) {
                        throw new IllegalStateException("Synthetic test key wrapping failed", failure);
                    }
                }

                @Override
                public byte[] unwrap(
                        SamlDataKeyWrappingContext context, SamlWrappedDataKey wrappedDataKey) {
                    requireHandoffContext(context);
                    if (!"synthetic-cross-component-key:v1".equals(wrappedDataKey.keyReference())) {
                        throw new IllegalStateException("Unexpected synthetic key reference");
                    }
                    try {
                        Cipher cipher = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
                        cipher.init(Cipher.DECRYPT_MODE, fixtures.privateKey());
                        return cipher.doFinal(wrappedDataKey.wrappedKey());
                    } catch (Exception failure) {
                        throw new IllegalStateException("Synthetic test key unwrapping failed", failure);
                    }
                }

                private void requireHandoffContext(SamlDataKeyWrappingContext context) {
                    assertEquals(TENANT, context.tenantId());
                    assertEquals(PROVIDER, context.providerId());
                    assertEquals(7, context.providerVersion());
                    assertEquals(SamlDataKeyWrappingContext.Purpose.IDENTITY_HANDOFF, context.purpose());
                }
            };
        }

        @Bean
        SamlIdentityEnvelopeCipher syntheticTestIdentityEnvelopeCipher(SamlDataKeyWrappingProvider wrapper) {
            return new AesGcmSamlIdentityEnvelopeCipher(wrapper);
        }

        @Bean
        SamlIdentityHandoffService syntheticTestIdentityHandoffService(
                SamlProtocolStateStore stateStore,
                SamlIdentityEnvelopeCipher cipher,
                SamlVerifiedIdentitySerializer serializer,
                SamlServiceProperties properties) {
            return new SamlIdentityHandoffService(stateStore, cipher, serializer, properties);
        }
    }

    private static JsonNode invokeNode(
            String mode,
            String serviceUrl,
            TlsFixtures tls,
            DatabaseFixture database,
            String clientCertificate,
            String clientKey,
            String formBody,
            String browserCorrelation,
            boolean expectAcsSuccess) throws Exception {
        String repositoryRoot = requiredEnvironment("HELIXIS_SAML_CROSS_COMPONENT_REPO_ROOT");
        String node = System.getenv().getOrDefault("HELIXIS_SAML_CROSS_COMPONENT_NODE_BIN", "node");
        Path script = Path.of(repositoryRoot, "tests", "saml-java-protocol-client.bridge.cjs");
        if (!Files.isRegularFile(script)) {
            throw new IllegalStateException("Cross-component Node bridge is missing: " + script);
        }
        ProcessBuilder builder = new ProcessBuilder(node, script.toString(), mode).redirectErrorStream(true);
        Map<String, String> environment = builder.environment();
        environment.put("NODE_NO_WARNINGS", "1");
        environment.put("HELIXIS_SAML_PROTOCOL_SERVICE_URL", serviceUrl);
        environment.put("HELIXIS_SAML_PROTOCOL_CLIENT_CERT_PEM", clientCertificate);
        environment.put("HELIXIS_SAML_PROTOCOL_CLIENT_KEY_PEM", clientKey);
        environment.put("HELIXIS_SAML_PROTOCOL_CA_PEM", tls.caCertificatePem());
        environment.put("HELIXIS_SAML_TEST_TENANT", TENANT);
        environment.put("HELIXIS_SAML_TEST_PROVIDER", PROVIDER);
        environment.put("HELIXIS_SAML_TEST_CORRELATION", browserCorrelation == null ? CORRELATION : browserCorrelation);
        environment.put("HELIXIS_APP_ORIGIN", APP_ORIGIN);
        environment.put("HELIXIS_DATABASE_URL", database.nodeAuthDatabaseUrl());
        environment.put("HELIXIS_OIDC_TRANSACTION_ENCRYPTION_KEY", "a".repeat(64));
        environment.put("HELIXIS_SESSION_TTL_SECONDS", "3600");
        environment.put("HELIXIS_SAML_EXPECT_ACS_SUCCESS", Boolean.toString(expectAcsSuccess));
        if (formBody != null) {
            environment.put("HELIXIS_SAML_TEST_FORM_BODY_BASE64",
                    Base64.getEncoder().encodeToString(formBody.getBytes(StandardCharsets.UTF_8)));
        }
        Process process = builder.start();
        byte[] output;
        try {
            if (!process.waitFor(45, TimeUnit.SECONDS)) {
                process.destroyForcibly();
                throw new IllegalStateException("Node SAML protocol client bridge timed out in mode " + mode);
            }
            output = process.getInputStream().readAllBytes();
        } catch (InterruptedException interrupted) {
            process.destroyForcibly();
            Thread.currentThread().interrupt();
            throw interrupted;
        }
        String text = new String(output, StandardCharsets.UTF_8).trim();
        if (process.exitValue() != 0) {
            throw new IllegalStateException("Node SAML protocol client bridge failed: " + text);
        }
        // Runtime diagnostics can be written to the merged stream by Node or
        // dependencies. The bridge emits exactly one JSON result as its last line.
        String jsonLine = java.util.Arrays.stream(text.split("\\R"))
                .filter(line -> !line.isBlank())
                .reduce((first, last) -> last)
                .orElseThrow(() -> new IllegalStateException("Node SAML protocol client returned no JSON result"));
        return JSON.readTree(jsonLine);
    }

    private static String queryParameter(URI uri, String name) {
        String rawQuery = uri.getRawQuery();
        if (rawQuery == null) throw new IllegalArgumentException("IdP redirect has no SAML binding query");
        for (String pair : rawQuery.split("&")) {
            String[] parts = pair.split("=", 2);
            if (URLDecoder.decode(parts[0], StandardCharsets.UTF_8).equals(name)) {
                return URLDecoder.decode(parts.length == 2 ? parts[1] : "", StandardCharsets.UTF_8);
            }
        }
        throw new IllegalArgumentException("IdP redirect is missing " + name);
    }

    private static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception impossible) {
            throw new IllegalStateException("SHA-256 unavailable", impossible);
        }
    }

    private static String requiredEnvironment(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("Required cross-component environment variable is missing: " + name);
        }
        return value;
    }

    private static void deleteRecursively(Path root) throws Exception {
        if (root == null || !Files.exists(root)) return;
        try (var files = Files.walk(root)) {
            for (Path path : files.sorted(java.util.Comparator.reverseOrder()).toList()) {
                Files.deleteIfExists(path);
            }
        }
    }

    private record TlsFixtures(
            Path serverKeyStore,
            Path trustStore,
            String caCertificatePem,
            String clientCertificatePem,
            String clientKeyPem,
            String wrongClientCertificatePem,
            String wrongClientKeyPem) {

        static TlsFixtures create(Path directory) throws Exception {
            Path caKey = directory.resolve("workload-ca.key");
            Path caCert = directory.resolve("workload-ca.crt");
            openssl(directory, "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                    "-keyout", caKey.toString(), "-out", caCert.toString(), "-days", "2", "-sha256",
                    "-subj", "/CN=Helixis Cross Component Test CA");

            Path serverKey = directory.resolve("server.key");
            Path serverCsr = directory.resolve("server.csr");
            Path serverCert = directory.resolve("server.crt");
            Path serverExt = directory.resolve("server.ext");
            Files.writeString(serverExt,
                    "basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\n"
                    + "extendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n");
            openssl(directory, "req", "-new", "-newkey", "rsa:2048", "-nodes",
                    "-keyout", serverKey.toString(), "-out", serverCsr.toString(), "-subj", "/CN=localhost");
            openssl(directory, "x509", "-req", "-in", serverCsr.toString(),
                    "-CA", caCert.toString(), "-CAkey", caKey.toString(), "-CAcreateserial",
                    "-out", serverCert.toString(), "-days", "2", "-sha256", "-extfile", serverExt.toString());

            Path clientKey = directory.resolve("client.key");
            Path clientCsr = directory.resolve("client.csr");
            Path clientCert = directory.resolve("client.crt");
            Path clientExt = directory.resolve("client.ext");
            Files.writeString(clientExt,
                    "basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\n"
                    + "extendedKeyUsage=clientAuth\nsubjectAltName=URI:" + CLIENT_URI_SAN + "\n");
            openssl(directory, "req", "-new", "-newkey", "rsa:2048", "-nodes",
                    "-keyout", clientKey.toString(), "-out", clientCsr.toString(), "-subj", "/CN=synthetic-nextjs");
            openssl(directory, "x509", "-req", "-in", clientCsr.toString(),
                    "-CA", caCert.toString(), "-CAkey", caKey.toString(), "-CAcreateserial",
                    "-out", clientCert.toString(), "-days", "2", "-sha256", "-extfile", clientExt.toString());

            Path wrongKey = directory.resolve("wrong-client.key");
            Path wrongCsr = directory.resolve("wrong-client.csr");
            Path wrongCert = directory.resolve("wrong-client.crt");
            Path wrongExt = directory.resolve("wrong-client.ext");
            Files.writeString(wrongExt,
                    "basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\n"
                    + "extendedKeyUsage=clientAuth\nsubjectAltName=URI:" + WRONG_CLIENT_URI_SAN + "\n");
            openssl(directory, "req", "-new", "-newkey", "rsa:2048", "-nodes",
                    "-keyout", wrongKey.toString(), "-out", wrongCsr.toString(), "-subj", "/CN=wrong-nextjs");
            openssl(directory, "x509", "-req", "-in", wrongCsr.toString(),
                    "-CA", caCert.toString(), "-CAkey", caKey.toString(), "-CAcreateserial",
                    "-out", wrongCert.toString(), "-days", "2", "-sha256", "-extfile", wrongExt.toString());

            Path keyStore = directory.resolve("server.p12");
            openssl(directory, "pkcs12", "-export", "-in", serverCert.toString(), "-inkey",
                    serverKey.toString(), "-certfile", caCert.toString(), "-name", KEY_ALIAS,
                    "-out", keyStore.toString(), "-passout", "pass:" + KEYSTORE_PASSWORD);
            Path trustStore = directory.resolve("client-trust.p12");
            Path keytool = Path.of(System.getProperty("java.home"), "bin",
                    System.getProperty("os.name").toLowerCase().contains("win") ? "keytool.exe" : "keytool");
            run(keytool.toString(), "-importcert", "-noprompt", "-alias", "helixis-test-ca",
                    "-file", caCert.toString(), "-keystore", trustStore.toString(),
                    "-storetype", "PKCS12", "-storepass", KEYSTORE_PASSWORD);
            return new TlsFixtures(
                    keyStore,
                    trustStore,
                    Files.readString(caCert),
                    Files.readString(clientCert),
                    Files.readString(clientKey),
                    Files.readString(wrongCert),
                    Files.readString(wrongKey));
        }

        private static void openssl(Path directory, String... arguments) throws Exception {
            List<String> command = new ArrayList<>();
            command.add("openssl");
            command.addAll(List.of(arguments));
            run(command.toArray(String[]::new));
        }

        private static void run(String... command) throws Exception {
            Process process = new ProcessBuilder(command).redirectErrorStream(true).start();
            byte[] output = process.getInputStream().readAllBytes();
            if (!process.waitFor(30, TimeUnit.SECONDS)) {
                process.destroyForcibly();
                throw new IllegalStateException("Synthetic TLS fixture command timed out: " + command[0]);
            }
            if (process.exitValue() != 0) {
                throw new IllegalStateException("Synthetic TLS fixture command failed: "
                        + String.join(" ", command) + "\n"
                        + new String(output, StandardCharsets.UTF_8));
            }
        }
    }

    private static final class DatabaseFixture implements AutoCloseable {
        private final String adminJdbcUrl;
        private final String adminUsername;
        private final String adminPassword;
        private final String databaseName;
        private final String jdbcUrl;
        private final String registryRole;
        private final String registryPassword;
        private final String stateRole;
        private final String statePassword;
        private final String authRole;
        private final String authPassword;

        private DatabaseFixture(
                String adminJdbcUrl, String adminUsername, String adminPassword,
                String databaseName, String jdbcUrl,
                String registryRole, String registryPassword,
                String stateRole, String statePassword,
                String authRole, String authPassword) {
            this.adminJdbcUrl = adminJdbcUrl;
            this.adminUsername = adminUsername;
            this.adminPassword = adminPassword;
            this.databaseName = databaseName;
            this.jdbcUrl = jdbcUrl;
            this.registryRole = registryRole;
            this.registryPassword = registryPassword;
            this.stateRole = stateRole;
            this.statePassword = statePassword;
            this.authRole = authRole;
            this.authPassword = authPassword;
        }

        static DatabaseFixture create(SyntheticSamlFixtures fixtures) throws Exception {
            String adminUrl = requiredEnvironment("HELIXIS_SAML_TEST_ADMIN_JDBC_URL");
            String adminUser = requiredEnvironment("HELIXIS_SAML_TEST_ADMIN_DB_USERNAME");
            String adminPass = System.getenv().getOrDefault("HELIXIS_SAML_TEST_ADMIN_DB_PASSWORD", "");
            String suffix = UUID.randomUUID().toString().replace("-", "");
            String dbName = "helixis_saml_e2e_" + suffix.substring(0, 12);
            String registryRole = "helixis_saml_registry_" + suffix.substring(12, 22);
            String stateRole = "helixis_saml_state_" + suffix.substring(22, 32);
            String authRole = "helixis_saml_auth_" + suffix.substring(10, 20);
            String registryPassword = UUID.randomUUID().toString().replace("-", "");
            String statePassword = UUID.randomUUID().toString().replace("-", "");
            String authPassword = UUID.randomUUID().toString().replace("-", "");
            String jdbcUrl = jdbcUrlForDatabase(adminUrl, dbName);

            try (Connection admin = DriverManager.getConnection(adminUrl, adminUser, adminPass);
                    Statement statement = admin.createStatement()) {
                statement.execute("CREATE DATABASE " + quoteIdentifier(dbName));
                createRole(statement, registryRole, registryPassword, dbName);
                createRole(statement, stateRole, statePassword, dbName);
                createRole(statement, authRole, authPassword, dbName);
            }
            DatabaseFixture fixture = new DatabaseFixture(
                    adminUrl, adminUser, adminPass, dbName, jdbcUrl,
                    registryRole, registryPassword, stateRole, statePassword,
                    authRole, authPassword);
            try (Connection owner = DriverManager.getConnection(jdbcUrl, adminUser, adminPass)) {
                fixture.createSchema(owner, fixtures);
            } catch (Exception failure) {
                fixture.close();
                throw failure;
            }
            return fixture;
        }

        private static void createRole(
                Statement statement, String roleName, String password, String databaseName) throws Exception {
            statement.execute("CREATE ROLE " + quoteIdentifier(roleName)
                    + " LOGIN PASSWORD '" + password + "' NOSUPERUSER NOBYPASSRLS");
            statement.execute("GRANT CONNECT ON DATABASE " + quoteIdentifier(databaseName)
                    + " TO " + quoteIdentifier(roleName));
        }

        private void createSchema(Connection owner, SyntheticSamlFixtures fixtures) throws Exception {
            String registry = quoteIdentifier(registryRole);
            String state = quoteIdentifier(stateRole);
            String[] sql = {
                """
                CREATE TABLE public.helixis_saml_provider_registrations (
                  tenant_id TEXT NOT NULL,
                  provider_id TEXT NOT NULL,
                  display_name TEXT NOT NULL,
                  status TEXT NOT NULL,
                  version BIGINT NOT NULL,
                  idp_entity_id TEXT NOT NULL,
                  idp_sso_url TEXT NOT NULL,
                  idp_sso_binding TEXT NOT NULL,
                  sp_entity_id TEXT NOT NULL,
                  acs_url TEXT NOT NULL,
                  allow_assertion_signature BOOLEAN NOT NULL,
                  allow_response_signature BOOLEAN NOT NULL,
                  authn_requests_signed BOOLEAN NOT NULL,
                  allowed_name_id_formats TEXT[] NOT NULL,
                  max_authentication_age_seconds INTEGER NOT NULL,
                  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                  PRIMARY KEY (tenant_id, provider_id)
                )
                """,
                """
                CREATE TABLE public.helixis_saml_provider_signing_certificates (
                  tenant_id TEXT NOT NULL,
                  provider_id TEXT NOT NULL,
                  certificate_id TEXT NOT NULL,
                  certificate_pem TEXT NOT NULL,
                  sha256_fingerprint TEXT NOT NULL,
                  not_before TIMESTAMPTZ NOT NULL,
                  not_after TIMESTAMPTZ NOT NULL,
                  status TEXT NOT NULL,
                  PRIMARY KEY (tenant_id, provider_id, certificate_id),
                  FOREIGN KEY (tenant_id, provider_id)
                    REFERENCES public.helixis_saml_provider_registrations (tenant_id, provider_id)
                )
                """,
                """
                CREATE TABLE public.helixis_saml_authentication_transactions (
                  state_digest TEXT PRIMARY KEY CHECK (state_digest ~ '^[a-f0-9]{64}$'),
                  tenant_id TEXT NOT NULL CHECK (length(trim(tenant_id)) BETWEEN 1 AND 128),
                  provider_id TEXT NOT NULL,
                  provider_version BIGINT NOT NULL CHECK (provider_version > 0),
                  request_id TEXT NOT NULL CHECK (length(trim(request_id)) BETWEEN 1 AND 256),
                  sp_entity_id TEXT NOT NULL CHECK (length(trim(sp_entity_id)) BETWEEN 1 AND 2048),
                  acs_url TEXT NOT NULL CHECK (acs_url ~ '^https://'),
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
                  provider_version BIGINT NOT NULL,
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
                CREATE TABLE public.helixis_web_sessions (
                  session_ref UUID PRIMARY KEY,
                  session_token_digest TEXT NOT NULL UNIQUE CHECK (session_token_digest ~ '^[a-f0-9]{64}$'),
                  issuer TEXT NOT NULL CHECK (length(trim(issuer)) BETWEEN 1 AND 512),
                  subject TEXT NOT NULL CHECK (length(trim(subject)) BETWEEN 1 AND 512),
                  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 160),
                  email TEXT CHECK (email IS NULL OR length(email) <= 254),
                  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
                  authenticated_at TIMESTAMPTZ NOT NULL,
                  token_expires_at TIMESTAMPTZ NOT NULL,
                  issued_at TIMESTAMPTZ NOT NULL,
                  expires_at TIMESTAMPTZ NOT NULL CHECK (expires_at > issued_at),
                  last_authenticated_at TIMESTAMPTZ NOT NULL,
                  assurance_level TEXT CHECK (assurance_level IS NULL OR length(assurance_level) <= 256),
                  mfa_authenticated_at TIMESTAMPTZ,
                  mfa_method TEXT CHECK (mfa_method IS NULL OR mfa_method IN ('TOTP','WEBAUTHN','PASSKEY')),
                  revoked_at TIMESTAMPTZ,
                  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                  CHECK ((mfa_authenticated_at IS NULL) = (mfa_method IS NULL)),
                  CHECK (expires_at <= token_expires_at)
                )
                """,
                """
                CREATE TABLE public.helixis_saml_identity_handoffs (
                  handoff_code_digest TEXT PRIMARY KEY CHECK (handoff_code_digest ~ '^[a-f0-9]{64}$'),
                  tenant_id TEXT NOT NULL CHECK (length(trim(tenant_id)) BETWEEN 1 AND 128),
                  provider_id TEXT NOT NULL,
                  provider_version BIGINT NOT NULL,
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
                "ALTER TABLE public.helixis_saml_provider_registrations ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_provider_registrations FORCE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_provider_signing_certificates ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_provider_signing_certificates FORCE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_authentication_transactions ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_authentication_transactions FORCE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_replay_identifiers ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_replay_identifiers FORCE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_identity_handoffs ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE public.helixis_saml_identity_handoffs FORCE ROW LEVEL SECURITY"
            };
            try (Statement statement = owner.createStatement()) {
                for (String item : sql) statement.execute(item);
                for (String table : List.of(
                        "helixis_saml_provider_registrations",
                        "helixis_saml_provider_signing_certificates",
                        "helixis_saml_authentication_transactions",
                        "helixis_saml_replay_identifiers",
                        "helixis_saml_identity_handoffs")) {
                    statement.execute("CREATE POLICY " + table + "_tenant_policy ON public." + table
                            + " USING (tenant_id = current_setting('helixis.tenant_id', true))"
                            + " WITH CHECK (tenant_id = current_setting('helixis.tenant_id', true))");
                }
                statement.execute("GRANT USAGE ON SCHEMA public TO " + registry + "," + state + "," + quoteIdentifier(authRole));
                statement.execute("GRANT SELECT ON public.helixis_saml_provider_registrations,"
                        + "public.helixis_saml_provider_signing_certificates TO " + registry);
                statement.execute("GRANT SELECT (tenant_id,provider_id,version,status) "
                        + "ON public.helixis_saml_provider_registrations TO " + state);
                statement.execute("GRANT SELECT,INSERT,DELETE "
                        + "ON public.helixis_saml_authentication_transactions TO " + state);
                statement.execute("GRANT INSERT ON public.helixis_saml_replay_identifiers TO " + state);
                statement.execute("GRANT SELECT,INSERT,DELETE "
                        + "ON public.helixis_saml_identity_handoffs TO " + state);
                statement.execute("GRANT SELECT,INSERT ON public.helixis_web_sessions TO "
                        + quoteIdentifier(authRole));
                var provider = fixtures.provider();
                var certificate = provider.signingCertificates().getFirst();
                try (PreparedStatement insert = owner.prepareStatement("""
                        INSERT INTO public.helixis_saml_provider_registrations (
                          tenant_id,provider_id,display_name,status,version,idp_entity_id,idp_sso_url,
                          idp_sso_binding,sp_entity_id,acs_url,allow_assertion_signature,
                          allow_response_signature,authn_requests_signed,allowed_name_id_formats,
                          max_authentication_age_seconds
                        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                        """)) {
                    insert.setString(1, provider.tenantId());
                    insert.setString(2, provider.providerId());
                    insert.setString(3, "Synthetic IdP for cross-component test");
                    insert.setString(4, "ENABLED");
                    insert.setLong(5, provider.version());
                    insert.setString(6, provider.idpEntityId());
                    insert.setString(7, provider.idpSsoUrl().toString());
                    insert.setString(8, "HTTP-Redirect");
                    insert.setString(9, provider.spEntityId());
                    insert.setString(10, provider.assertionConsumerServiceUrl().toString());
                    insert.setBoolean(11, true);
                    insert.setBoolean(12, true);
                    insert.setBoolean(13, false);
                    insert.setArray(14, owner.createArrayOf("text",
                            provider.allowedNameIdFormats().toArray(String[]::new)));
                    insert.setInt(15, 300);
                    insert.executeUpdate();
                }
                try (PreparedStatement insert = owner.prepareStatement("""
                        INSERT INTO public.helixis_saml_provider_signing_certificates (
                          tenant_id,provider_id,certificate_id,certificate_pem,sha256_fingerprint,
                          not_before,not_after,status
                        ) VALUES (?,?,?,?,?,?,?,'TRUSTED')
                        """)) {
                    insert.setString(1, provider.tenantId());
                    insert.setString(2, provider.providerId());
                    insert.setString(3, certificate.certificateId());
                    insert.setString(4, certificate.certificatePem());
                    insert.setString(5, certificate.sha256Fingerprint());
                    insert.setTimestamp(6, java.sql.Timestamp.from(certificate.notBefore()));
                    insert.setTimestamp(7, java.sql.Timestamp.from(certificate.notAfter()));
                    insert.executeUpdate();
                }
            }
        }

        long count(String table) throws Exception {
            if (!List.of("helixis_saml_authentication_transactions",
                    "helixis_saml_replay_identifiers",
                    "helixis_saml_identity_handoffs",
                    "helixis_web_sessions").contains(table)) {
                throw new IllegalArgumentException("Unexpected SAML table");
            }
            try (Connection connection = ownerConnection();
                    Statement statement = connection.createStatement();
                    ResultSet result = statement.executeQuery("SELECT count(*) FROM public." + table)) {
                assertTrue(result.next());
                return result.getLong(1);
            }
        }

        boolean countReplayType(String type, long expected) throws Exception {
            try (Connection connection = ownerConnection();
                    PreparedStatement query = connection.prepareStatement("""
                            SELECT count(*) FROM public.helixis_saml_replay_identifiers
                            WHERE identifier_type=?
                            """)) {
                query.setString(1, type);
                try (ResultSet result = query.executeQuery()) {
                    assertTrue(result.next());
                    return result.getLong(1) == expected;
                }
            }
        }

        String nodeAuthDatabaseUrl() {
            String url = jdbcUrl.substring("jdbc:".length());
            int authority = url.indexOf("://") + 3;
            return url.substring(0, authority) + authRole + ":" + authPassword + "@"
                    + url.substring(authority);
        }

        private Connection ownerConnection() throws Exception {
            return DriverManager.getConnection(jdbcUrl, adminUsername, adminPassword);
        }

        @Override
        public void close() throws Exception {
            try (Connection admin = DriverManager.getConnection(adminJdbcUrl, adminUsername, adminPassword);
                    Statement statement = admin.createStatement()) {
                statement.execute("DROP DATABASE IF EXISTS " + quoteIdentifier(databaseName) + " WITH (FORCE)");
                statement.execute("DROP ROLE IF EXISTS " + quoteIdentifier(registryRole));
                statement.execute("DROP ROLE IF EXISTS " + quoteIdentifier(stateRole));
                statement.execute("DROP ROLE IF EXISTS " + quoteIdentifier(authRole));
            }
        }
    }

    private static String jdbcUrlForDatabase(String adminUrl, String databaseName) {
        int query = adminUrl.indexOf('?');
        String base = query < 0 ? adminUrl : adminUrl.substring(0, query);
        String suffix = query < 0 ? "" : adminUrl.substring(query);
        return base.substring(0, base.lastIndexOf('/') + 1) + databaseName + suffix;
    }

    private static String quoteIdentifier(String value) {
        return "\"" + value.replace("\"", "\"\"") + "\"";
    }
}
