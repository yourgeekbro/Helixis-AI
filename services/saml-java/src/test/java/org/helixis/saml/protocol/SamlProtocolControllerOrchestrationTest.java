package org.helixis.saml.protocol;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Cipher;

import org.helixis.saml.api.SamlProtocolController;
import org.helixis.saml.config.SamlProtocolApiProperties;
import org.helixis.saml.config.SamlServiceProperties;
import org.helixis.saml.crypto.AesGcmSamlIdentityEnvelopeCipher;
import org.helixis.saml.crypto.SamlIdentityHandoffService;
import org.helixis.saml.crypto.SamlDataKeyWrappingContext;
import org.helixis.saml.crypto.SamlDataKeyWrappingProvider;
import org.helixis.saml.crypto.SamlWrappedDataKey;
import org.helixis.saml.crypto.SamlRequestSigningKeyProvider;
import org.helixis.saml.crypto.SamlVerificationCertificateResolver;
import org.helixis.saml.crypto.SamlVerificationKeySet;
import org.helixis.saml.registry.SamlAuthenticationTransaction;
import org.helixis.saml.registry.SamlAuthenticationTransactionService;
import org.helixis.saml.registry.SamlEncryptedIdentityHandoff;
import org.helixis.saml.registry.SamlProtocolStateStore;
import org.helixis.saml.registry.SamlProviderConfiguration;
import org.helixis.saml.registry.SamlProviderRegistry;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.opensaml.core.config.InitializationService;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.validation.beanvalidation.LocalValidatorFactoryBean;

/**
 * Exercises the real private HTTP controller with the actual OpenSAML
 * validation, transaction and one-time handoff services. Persistence and
 * external key custody are represented by isolated test-only adapters.
 */
class SamlProtocolControllerOrchestrationTest {

    private static final String BROWSER = "b".repeat(43);
    private static final String CORRELATION_HEADER = "X-Helixis-SAML-Browser-Correlation";
    private static final String TENANT_HEADER = "X-Helixis-SAML-Tenant";
    private static final String PROVIDER_HEADER = "X-Helixis-SAML-Provider";

    private static SyntheticSamlFixtures fixtures;

    @BeforeAll
    static void initializeOpenSamlAndFixtures() throws Exception {
        InitializationService.initialize();
        fixtures = SyntheticSamlFixtures.create();
    }

    @Test
    void actualHttpRoutesCompleteStartValidateAndOneTimeConsumeWithoutCreatingAuthorization() throws Exception {
        Harness harness = Harness.create(fixtures);
        Started started = harness.start();

        SamlAuthenticationTransaction outstanding = harness.transactions.findOutstanding(
                SyntheticSamlFixtures.TENANT_ID, SyntheticSamlFixtures.PROVIDER_ID,
                harness.provider.version(), started.relayState(), BROWSER).orElseThrow();

        byte[] signedResponse = fixtures.responseXml(
                outstanding, Instant.now(), SyntheticSamlFixtures.SignatureMode.ASSERTION,
                null, null, null, null);
        MvcResult validated = harness.mvc.perform(harness.validationRequest(
                        started.relayState(), BROWSER, SyntheticSamlFixtures.TENANT_ID,
                        SyntheticSamlFixtures.PROVIDER_ID, formBody(signedResponse, started.relayState())))
                .andExpect(status().isOk())
                .andReturn();

        String handoffCode = jsonString(validated, "handoffCode");
        assertTrue(handoffCode.matches("[A-Za-z0-9_-]{43}"));
        assertEquals(harness.provider.version(), jsonLong(validated, "providerVersion"));
        assertEquals(started.requestId(), outstanding.requestId());
        assertEquals(harness.provider.version(), started.providerVersion());

        harness.mvc.perform(post("/internal/v1/saml/handoffs/consume")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(consumeBody(handoffCode, "c".repeat(43), harness.provider.version())))
                .andExpect(status().isUnauthorized());

        harness.mvc.perform(post("/internal/v1/saml/handoffs/consume")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(consumeBody(handoffCode, BROWSER, harness.provider.version() + 1)))
                .andExpect(status().isUnauthorized());

        MvcResult consumed = harness.mvc.perform(post("/internal/v1/saml/handoffs/consume")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(consumeBody(handoffCode, BROWSER, harness.provider.version())))
                .andExpect(status().isOk())
                .andReturn();

        String encodedEnvelope = jsonString(consumed, "identityEnvelopeJson");
        String envelope = new String(Base64.getDecoder().decode(encodedEnvelope), StandardCharsets.UTF_8);
        assertTrue(envelope.contains("\"issuer\":\"" + SyntheticSamlFixtures.IDP_ENTITY + "\""));
        assertTrue(envelope.contains("\"subject\":\"saml-nameid-v1:"));
        assertFalse(envelope.contains("synthetic-person-42"), "raw NameID must not be exposed");
        assertFalse(envelope.contains("\"groups\""));
        assertFalse(envelope.contains("\"roles\""));
        assertFalse(envelope.contains("\"permissions\""));
        assertFalse(envelope.contains("\"membership\""));

        harness.mvc.perform(post("/internal/v1/saml/handoffs/consume")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(consumeBody(handoffCode, BROWSER, harness.provider.version())))
                .andExpect(status().isUnauthorized());

        assertFalse(harness.store.hasOutstanding(started.relayState()));
    }

    @Test
    void wrongTenantWrongBrowserTamperedSignatureAndOversizedBodyDoNotConsumeTransaction() throws Exception {
        Harness harness = Harness.create(fixtures);
        Started started = harness.start();

        SamlAuthenticationTransaction outstanding = harness.transactions.findOutstanding(
                SyntheticSamlFixtures.TENANT_ID, SyntheticSamlFixtures.PROVIDER_ID,
                harness.provider.version(), started.relayState(), BROWSER).orElseThrow();
        byte[] signedResponse = fixtures.responseXml(
                outstanding, Instant.now(), SyntheticSamlFixtures.SignatureMode.ASSERTION,
                null, null, null, null);
        String validForm = formBody(signedResponse, started.relayState());

        expectControllerRejection(harness.mvc, harness.validationRequest(
                started.relayState(), BROWSER, "tenant-b",
                SyntheticSamlFixtures.PROVIDER_ID, validForm));

        expectControllerRejection(harness.mvc, harness.validationRequest(
                started.relayState(), "c".repeat(43), SyntheticSamlFixtures.TENANT_ID,
                SyntheticSamlFixtures.PROVIDER_ID, validForm));

        String tamperedXml = new String(signedResponse, StandardCharsets.UTF_8)
                .replace("synthetic-person-42", "tampered-person-42");
        assertFalse(tamperedXml.equals(new String(signedResponse, StandardCharsets.UTF_8)));
        expectControllerRejection(harness.mvc, harness.validationRequest(
                started.relayState(), BROWSER, SyntheticSamlFixtures.TENANT_ID,
                SyntheticSamlFixtures.PROVIDER_ID,
                formBody(tamperedXml.getBytes(StandardCharsets.UTF_8), started.relayState())));

        expectControllerRejection(harness.mvc, harness.validationRequest(
                started.relayState(), BROWSER, SyntheticSamlFixtures.TENANT_ID,
                SyntheticSamlFixtures.PROVIDER_ID, "x".repeat(262145)));

        assertTrue(harness.store.hasOutstanding(started.relayState()),
                "all rejected requests must leave the valid browser transaction available");

        MvcResult valid = harness.mvc.perform(harness.validationRequest(
                        started.relayState(), BROWSER, SyntheticSamlFixtures.TENANT_ID,
                        SyntheticSamlFixtures.PROVIDER_ID, validForm))
                .andExpect(status().isOk())
                .andReturn();
        String handoffCode = jsonString(valid, "handoffCode");
        assertTrue(handoffCode.matches("[A-Za-z0-9_-]{43}"));
        assertFalse(harness.store.hasOutstanding(started.relayState()));

        expectControllerRejection(harness.mvc, harness.validationRequest(
                started.relayState(), BROWSER, SyntheticSamlFixtures.TENANT_ID,
                SyntheticSamlFixtures.PROVIDER_ID, validForm));
    }

    @Test
    void absentIdentityHandoffBackendReturnsServiceUnavailable() throws Exception {
        Harness harness = Harness.create(fixtures);
        DefaultListableBeanFactory emptyFactory = new DefaultListableBeanFactory();
        SamlProtocolController controller = new SamlProtocolController(
                harness.registry, harness.transactions, harness.requests, harness.responses,
                emptyFactory.getBeanProvider(SamlIdentityHandoffService.class),
                new SamlProtocolApiProperties(true, true, "spiffe://helixis.test/saml-protocol", 262144));
        MockMvc mvc = mvc(controller);

        mvc.perform(post("/internal/v1/saml/handoffs/consume")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(consumeBody("A".repeat(43), BROWSER, harness.provider.version())))
                .andExpect(status().isServiceUnavailable());
    }

    private static MockMvc mvc(SamlProtocolController controller) {
        LocalValidatorFactoryBean validator = new LocalValidatorFactoryBean();
        validator.afterPropertiesSet();
        return MockMvcBuilders.standaloneSetup(controller).setValidator(validator).build();
    }

    private static void expectControllerRejection(
            MockMvc mvc,
            MockHttpServletRequestBuilder request) throws Exception {
        try {
            MvcResult result = mvc.perform(request).andReturn();
            assertTrue(result.getResponse().getStatus() >= 400,
                    "invalid SAML request must not return a success response");
        } catch (jakarta.servlet.ServletException expected) {
            // The controller deliberately has no public error-detail surface.
            // Standalone MockMvc propagates these runtime protocol failures.
        }
    }

    private static String formBody(byte[] signedXml, String relayState) {
        return "SAMLResponse=" + URLEncoder.encode(
                Base64.getEncoder().encodeToString(signedXml), StandardCharsets.UTF_8)
                + "&RelayState=" + URLEncoder.encode(relayState, StandardCharsets.UTF_8);
    }

    private static String consumeBody(String code, String correlation, long version) {
        return "{\"tenantId\":\"" + SyntheticSamlFixtures.TENANT_ID
                + "\",\"providerId\":\"" + SyntheticSamlFixtures.PROVIDER_ID
                + "\",\"providerVersion\":" + version
                + ",\"handoffCode\":\"" + code
                + "\",\"browserCorrelationValue\":\"" + correlation + "\"}";
    }

    private static String jsonString(MvcResult result, String field) {
        String json;
        try {
            json = result.getResponse().getContentAsString();
        } catch (Exception failure) {
            throw new AssertionError("Unable to read controller JSON response", failure);
        }
        Matcher matcher = Pattern.compile("\"" + Pattern.quote(field) + "\"\\s*:\\s*\"([^\"]*)\"")
                .matcher(json);
        assertTrue(matcher.find(), "JSON response is missing string field " + field + ": " + json);
        return matcher.group(1).replace("\\/", "/");
    }

    private static long jsonLong(MvcResult result, String field) {
        String json;
        try {
            json = result.getResponse().getContentAsString();
        } catch (Exception failure) {
            throw new AssertionError("Unable to read controller JSON response", failure);
        }
        Matcher matcher = Pattern.compile("\"" + Pattern.quote(field) + "\"\\s*:\\s*(\\d+)")
                .matcher(json);
        assertTrue(matcher.find(), "JSON response is missing numeric field " + field + ": " + json);
        return Long.parseLong(matcher.group(1));
    }

    private static String queryParameter(URI uri, String name) {
        for (String item : uri.getRawQuery().split("&")) {
            String[] pair = item.split("=", 2);
            if (URLDecoder.decode(pair[0], StandardCharsets.UTF_8).equals(name)) {
                return URLDecoder.decode(pair.length == 2 ? pair[1] : "", StandardCharsets.UTF_8);
            }
        }
        throw new AssertionError("AuthnRequest redirect is missing " + name);
    }

    private record Started(String relayState, String requestId, long providerVersion) {}

    private static final class Harness {
        private final InMemoryStateStore store;
        private final SamlAuthenticationTransactionService transactions;
        private final SamlProviderConfiguration provider;
        private final SamlProviderRegistry registry;
        private final org.helixis.saml.protocol.OpenSamlAuthenticationRequestFactory requests;
        private final SamlResponseProcessingService responses;
        private final MockMvc mvc;

        private Harness(
                InMemoryStateStore store,
                SamlAuthenticationTransactionService transactions,
                SamlProviderConfiguration provider,
                SamlProviderRegistry registry,
                org.helixis.saml.protocol.OpenSamlAuthenticationRequestFactory requests,
                SamlResponseProcessingService responses,
                MockMvc mvc) {
            this.store = store;
            this.transactions = transactions;
            this.provider = provider;
            this.registry = registry;
            this.requests = requests;
            this.responses = responses;
            this.mvc = mvc;
        }

        private static Harness create(SyntheticSamlFixtures fixtures) {
            SamlProviderConfiguration source = fixtures.provider();
            SamlProviderConfiguration provider = new SamlProviderConfiguration(
                    source.tenantId(), source.providerId(), source.version(), source.idpEntityId(),
                    source.idpSsoUrl(), source.idpSsoBinding(), source.spEntityId(),
                    source.assertionConsumerServiceUrl(), source.allowAssertionSignature(),
                    source.allowResponseSignature(), false, source.allowedNameIdFormats(),
                    source.maxAuthenticationAge(), source.signingCertificates());

            SamlServiceProperties properties = new SamlServiceProperties(
                    true, 262144, 196608, Duration.ofMinutes(5), Duration.ofSeconds(60));
            InMemoryStateStore store = new InMemoryStateStore();
            SamlAuthenticationTransactionService transactions =
                    new SamlAuthenticationTransactionService(store, properties);
            SamlIdentityHandoffService handoffs = new SamlIdentityHandoffService(
                    store,
                    new AesGcmSamlIdentityEnvelopeCipher(new EphemeralRsaKeyWrapper(fixtures)),
                    new SamlVerifiedIdentitySerializer(),
                    properties);

            DefaultListableBeanFactory beans = new DefaultListableBeanFactory();
            beans.registerSingleton("samlIdentityHandoffService", handoffs);
            ObjectProvider<SamlIdentityHandoffService> handoffProvider =
                    beans.getBeanProvider(SamlIdentityHandoffService.class);
            ObjectProvider<SamlRequestSigningKeyProvider> signingProviders =
                    beans.getBeanProvider(SamlRequestSigningKeyProvider.class);

            SamlProviderRegistry registry = (tenantId, providerId) ->
                    provider.tenantId().equals(tenantId) && provider.providerId().equals(providerId)
                            ? Optional.of(provider) : Optional.empty();

            var requests = new org.helixis.saml.protocol.OpenSamlAuthenticationRequestFactory(
                    signingProviders, properties);
            var responses = new SamlResponseProcessingService(
                    registry,
                    new SamlPostBindingDecoder(properties),
                    transactions,
                    new HardenedSamlXmlParser(properties),
                    new SamlResponseSignatureVerifier(new SamlVerificationCertificateResolver(
                            configuration -> new SamlVerificationKeySet(
                                    configuration.tenantId(), configuration.providerId(),
                                    configuration.version(), configuration.signingCertificates()))),
                    new SamlResponseSemanticValidator(),
                    handoffProvider,
                    Clock.systemUTC());

            SamlProtocolController controller = new SamlProtocolController(
                    registry, transactions, requests, responses, handoffProvider,
                    new SamlProtocolApiProperties(true, true, "spiffe://helixis.test/saml-protocol", 262144));
            return new Harness(store, transactions, provider, registry, requests, responses, mvc(controller));
        }

        private Started start() throws Exception {
            String body = "{\"tenantId\":\"" + provider.tenantId()
                    + "\",\"providerId\":\"" + provider.providerId()
                    + "\",\"browserCorrelationValue\":\"" + BROWSER + "\"}";
            MvcResult result = mvc.perform(post("/internal/v1/saml/requests")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isOk())
                    .andReturn();

            URI redirect = URI.create(jsonString(result, "redirectUri"));
            String relayState = queryParameter(redirect, "RelayState");
            return new Started(relayState, jsonString(result, "requestId"),
                    jsonLong(result, "providerVersion"));
        }

        private MockHttpServletRequestBuilder validationRequest(
                String relayState,
                String correlation,
                String tenantId,
                String providerId,
                String formBody) {
            return post("/internal/v1/saml/responses/validate")
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                    .header(CORRELATION_HEADER, correlation)
                    .header(TENANT_HEADER, tenantId)
                    .header(PROVIDER_HEADER, providerId)
                    .content(formBody);
        }
    }

    private static final class EphemeralRsaKeyWrapper implements SamlDataKeyWrappingProvider {
        private final SyntheticSamlFixtures fixtures;

        private EphemeralRsaKeyWrapper(SyntheticSamlFixtures fixtures) {
            this.fixtures = fixtures;
        }

        @Override
        public SamlWrappedDataKey wrap(
                SamlDataKeyWrappingContext context, byte[] plaintextDataKey) {
            requireHandoffContext(context);
            try {
                Cipher cipher = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
                cipher.init(Cipher.ENCRYPT_MODE, fixtures.certificate().getPublicKey());
                return new SamlWrappedDataKey(
                        "synthetic-controller-test-key:v1", cipher.doFinal(plaintextDataKey));
            } catch (Exception failure) {
                throw new IllegalStateException("Synthetic test data-key wrap failed", failure);
            }
        }

        @Override
        public byte[] unwrap(
                SamlDataKeyWrappingContext context, SamlWrappedDataKey wrappedDataKey) {
            requireHandoffContext(context);
            if (!"synthetic-controller-test-key:v1".equals(wrappedDataKey.keyReference())) {
                throw new IllegalStateException("Unexpected synthetic controller key reference");
            }
            try {
                Cipher cipher = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
                cipher.init(Cipher.DECRYPT_MODE, fixtures.privateKey());
                return cipher.doFinal(wrappedDataKey.wrappedKey());
            } catch (Exception failure) {
                throw new IllegalStateException("Synthetic test data-key unwrap failed", failure);
            }
        }

        private void requireHandoffContext(SamlDataKeyWrappingContext context) {
            assertEquals(fixtures.provider().tenantId(), context.tenantId());
            assertEquals(fixtures.provider().providerId(), context.providerId());
            assertEquals(fixtures.provider().version(), context.providerVersion());
            assertEquals(SamlDataKeyWrappingContext.Purpose.IDENTITY_HANDOFF, context.purpose());
        }
    }

    private static final class InMemoryStateStore implements SamlProtocolStateStore {
        private final Map<String, SamlAuthenticationTransaction> transactions = new HashMap<>();
        private final Map<String, SamlEncryptedIdentityHandoff> handoffs = new HashMap<>();
        private final Set<String> responseReplay = new HashSet<>();
        private final Set<String> assertionReplay = new HashSet<>();

        @Override
        public synchronized void createTransaction(SamlAuthenticationTransaction transaction) {
            if (transactions.putIfAbsent(transaction.stateDigest(), transaction) != null) {
                throw new IllegalStateException("duplicate synthetic RelayState digest");
            }
        }

        @Override
        public synchronized Optional<SamlAuthenticationTransaction> findOutstandingTransaction(
                String tenantId, String providerId, long providerVersion,
                String stateDigest, String browserCorrelationDigest) {
            SamlAuthenticationTransaction stored = transactions.get(stateDigest);
            if (!matches(stored, tenantId, providerId, providerVersion, browserCorrelationDigest)) {
                return Optional.empty();
            }
            return Optional.of(stored);
        }

        @Override
        public synchronized Optional<SamlAuthenticationTransaction> consumeValidatedResponse(
                String tenantId, String providerId, long providerVersion,
                String stateDigest, String browserCorrelationDigest,
                String responseIdDigest, String assertionIdDigest) {
            SamlAuthenticationTransaction stored = transactions.get(stateDigest);
            if (!matches(stored, tenantId, providerId, providerVersion, browserCorrelationDigest)
                    || responseReplay.contains(responseIdDigest)
                    || assertionReplay.contains(assertionIdDigest)) {
                return Optional.empty();
            }
            transactions.remove(stateDigest);
            responseReplay.add(responseIdDigest);
            assertionReplay.add(assertionIdDigest);
            return Optional.of(stored);
        }

        @Override
        public synchronized void createHandoff(SamlEncryptedIdentityHandoff handoff) {
            if (handoffs.putIfAbsent(handoff.handoffCodeDigest(), handoff) != null) {
                throw new IllegalStateException("duplicate synthetic handoff digest");
            }
        }

        @Override
        public synchronized Optional<SamlEncryptedIdentityHandoff> consumeHandoff(
                String tenantId, String providerId, long providerVersion,
                String handoffCodeDigest, String browserCorrelationDigest) {
            SamlEncryptedIdentityHandoff stored = handoffs.get(handoffCodeDigest);
            if (stored == null || !stored.tenantId().equals(tenantId)
                    || !stored.providerId().equals(providerId)
                    || stored.providerVersion() != providerVersion
                    || !stored.browserCorrelationDigest().equals(browserCorrelationDigest)
                    || !stored.expiresAt().isAfter(Instant.now())) {
                return Optional.empty();
            }
            handoffs.remove(handoffCodeDigest);
            return Optional.of(stored);
        }

        private boolean hasOutstanding(String rawRelayState) {
            return transactions.containsKey(sha256(rawRelayState));
        }

        private static boolean matches(
                SamlAuthenticationTransaction stored,
                String tenantId,
                String providerId,
                long providerVersion,
                String browserCorrelationDigest) {
            return stored != null && stored.tenantId().equals(tenantId)
                    && stored.providerId().equals(providerId)
                    && stored.providerVersion() == providerVersion
                    && stored.browserCorrelationDigest().equals(browserCorrelationDigest)
                    && stored.expiresAt().isAfter(Instant.now());
        }
    }

    private static String sha256(String value) {
        try {
            return java.util.HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is unavailable", impossible);
        }
    }
}
