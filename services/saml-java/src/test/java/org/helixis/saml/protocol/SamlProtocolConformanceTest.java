package org.helixis.saml.protocol;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.List;

import org.helixis.saml.config.SamlServiceProperties;
import org.helixis.saml.crypto.SamlVerificationCertificateResolver;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.opensaml.core.config.InitializationService;
import org.opensaml.saml.saml2.core.Response;

class SamlProtocolConformanceTest {
    private static SyntheticSamlFixtures fixtures;
    private static HardenedSamlXmlParser parser;
    private static SamlResponseSignatureVerifier signatures;
    private static SamlResponseSemanticValidator semantics;
    private static SamlPostBindingDecoder postDecoder;

    @BeforeAll
    static void setUp() throws Exception {
        InitializationService.initialize();
        fixtures = SyntheticSamlFixtures.create();
        var properties = new SamlServiceProperties(
                true, 262144, 196608, java.time.Duration.ofMinutes(5), java.time.Duration.ofSeconds(60));
        parser = new HardenedSamlXmlParser(properties);
        semantics = new SamlResponseSemanticValidator();
        signatures = new SamlResponseSignatureVerifier(
                new SamlVerificationCertificateResolver(fixtures::verificationKeySet));
        postDecoder = new SamlPostBindingDecoder(properties);
    }

    @Test
    void syntheticMetadataAndAssertionSignatureValidateToIdentityOnly() throws Exception {
        Instant now = Instant.now();
        var transaction = fixtures.transaction(now);
        byte[] xml = fixtures.responseXml(transaction, now,
                SyntheticSamlFixtures.SignatureMode.ASSERTION, null, null, null, null);
        Response parsed = parser.parseResponse(xml);
        VerifiedSamlResponse verified = signatures.verify(parsed, fixtures.provider());

        assertEquals(VerifiedSamlResponse.SignatureCoverage.ASSERTION_ONLY, verified.signatureCoverage());
        SamlVerifiedIdentity identity = semantics.validate(verified, fixtures.provider(), transaction, now);
        assertEquals(SyntheticSamlFixtures.IDP_ENTITY, identity.issuer());
        assertTrue(identity.subject().startsWith("saml-nameid-v1:"));
        assertEquals("Federated user", identity.displayName());
        assertTrue(Instant.parse(identity.expiresAt()).isAfter(now));

        // SAML identity carries no tenant grant, facility scope, role or permission fields.
        assertEquals(6, SamlVerifiedIdentity.class.getRecordComponents().length);
    }

    @Test
    void responseLevelSignatureCoversTheExactAssertionAndValidates() throws Exception {
        Instant now = Instant.now();
        var transaction = fixtures.transaction(now);
        byte[] xml = fixtures.responseXml(transaction, now,
                SyntheticSamlFixtures.SignatureMode.RESPONSE, null, null, null, null);
        VerifiedSamlResponse verified = signatures.verify(parser.parseResponse(xml), fixtures.provider());

        assertEquals(VerifiedSamlResponse.SignatureCoverage.RESPONSE_ONLY, verified.signatureCoverage());
        assertEquals(SyntheticSamlFixtures.IDP_ENTITY,
                semantics.validate(verified, fixtures.provider(), transaction, now).issuer());
    }

    @Test
    void bothSignaturesAreValidatedWhenPresent() throws Exception {
        Instant now = Instant.now();
        var transaction = fixtures.transaction(now);
        byte[] xml = fixtures.responseXml(transaction, now,
                SyntheticSamlFixtures.SignatureMode.BOTH, null, null, null, null);
        VerifiedSamlResponse verified = signatures.verify(parser.parseResponse(xml), fixtures.provider());

        assertEquals(VerifiedSamlResponse.SignatureCoverage.RESPONSE_AND_ASSERTION,
                verified.signatureCoverage());
        assertEquals("Federated user",
                semantics.validate(verified, fixtures.provider(), transaction, now).displayName());
    }

    @Test
    void assertionTamperingAfterSigningIsRejected() throws Exception {
        Instant now = Instant.now();
        var transaction = fixtures.transaction(now);
        String xml = new String(fixtures.responseXml(transaction, now,
                SyntheticSamlFixtures.SignatureMode.ASSERTION, null, null, null, null),
                StandardCharsets.UTF_8);
        xml = xml.replace("synthetic-person-42", "synthetic-person-tampered");
        Response parsed = parser.parseResponse(xml.getBytes(StandardCharsets.UTF_8));

        assertThrows(IllegalArgumentException.class,
                () -> signatures.verify(parsed, fixtures.provider()));
    }

    @Test
    void signedAssertionWithWrongAudienceIsRejectedSemantically() throws Exception {
        Instant now = Instant.now();
        var transaction = fixtures.transaction(now);
        byte[] xml = fixtures.responseXml(transaction, now,
                SyntheticSamlFixtures.SignatureMode.ASSERTION,
                "https://attacker.example.test/sp", null, null, null);
        VerifiedSamlResponse verified = signatures.verify(parser.parseResponse(xml), fixtures.provider());

        assertThrows(IllegalArgumentException.class,
                () -> semantics.validate(verified, fixtures.provider(), transaction, now));
    }

    @Test
    void signedAssertionWithWrongRecipientIsRejectedSemantically() throws Exception {
        Instant now = Instant.now();
        var transaction = fixtures.transaction(now);
        byte[] xml = fixtures.responseXml(transaction, now,
                SyntheticSamlFixtures.SignatureMode.ASSERTION, null,
                "https://attacker.example.test/acs", null, null);
        VerifiedSamlResponse verified = signatures.verify(parser.parseResponse(xml), fixtures.provider());

        assertThrows(IllegalArgumentException.class,
                () -> semantics.validate(verified, fixtures.provider(), transaction, now));
    }

    @Test
    void assertionOnlyModeRejectsMismatchingUnsignedResponseEnvelope() throws Exception {
        Instant now = Instant.now();
        var transaction = fixtures.transaction(now);
        byte[] xml = fixtures.responseXml(transaction, now,
                SyntheticSamlFixtures.SignatureMode.ASSERTION, null, null,
                "https://attacker.example.test/acs", null);
        VerifiedSamlResponse verified = signatures.verify(parser.parseResponse(xml), fixtures.provider());

        // A matching unsigned Response field is not trusted; a mismatch is still a rejection.
        assertThrows(IllegalArgumentException.class,
                () -> semantics.validate(verified, fixtures.provider(), transaction, now));
    }

    @Test
    void outstandingRequestCorrelationMustMatchSignedSubjectConfirmation() throws Exception {
        Instant now = Instant.now();
        var transaction = fixtures.transaction(now);
        byte[] xml = fixtures.responseXml(transaction, now,
                SyntheticSamlFixtures.SignatureMode.ASSERTION, null, null, null,
                "_different-request-id");
        VerifiedSamlResponse verified = signatures.verify(parser.parseResponse(xml), fixtures.provider());

        assertThrows(IllegalArgumentException.class,
                () -> semantics.validate(verified, fixtures.provider(), transaction, now));
    }

    @Test
    void invalidAdditionalAssertionSignatureIsNotIgnoredWhenResponseSignatureIsValid() throws Exception {
        Instant now = Instant.now();
        var transaction = fixtures.transaction(now);
        byte[] xml = fixtures.responseXml(transaction, now,
                SyntheticSamlFixtures.SignatureMode.BOTH_WITH_INVALID_ASSERTION,
                null, null, null, null);
        Response parsed = parser.parseResponse(xml);

        // The valid Response signature covers the malformed additional Assertion
        // signature, but every present signature must independently validate.
        assertThrows(IllegalArgumentException.class,
                () -> signatures.verify(parsed, fixtures.provider()));
    }

    @Test
    void signedSubjectConfirmationCorrelationMustMatchTheOutstandingRequest() throws Exception {
        Instant now = Instant.now();
        var transaction = fixtures.transaction(now);
        byte[] xml = fixtures.responseXmlWithOverrides(transaction, now,
                SyntheticSamlFixtures.SignatureMode.ASSERTION,
                null, null, null, null, "_different-signed-request-id", null);
        VerifiedSamlResponse verified = signatures.verify(parser.parseResponse(xml), fixtures.provider());

        assertThrows(IllegalArgumentException.class,
                () -> semantics.validate(verified, fixtures.provider(), transaction, now));
    }

    @Test
    void expiredAssertionConditionsAreRejectedEvenWhenTheSignatureIsValid() throws Exception {
        Instant now = Instant.now();
        var transaction = fixtures.transaction(now);
        byte[] xml = fixtures.responseXmlWithOverrides(transaction, now,
                SyntheticSamlFixtures.SignatureMode.ASSERTION,
                null, null, null, null, null, now.minusSeconds(300));
        VerifiedSamlResponse verified = signatures.verify(parser.parseResponse(xml), fixtures.provider());

        assertThrows(IllegalArgumentException.class,
                () -> semantics.validate(verified, fixtures.provider(), transaction, now));
    }

    @Test
    void unsignedSamlResponseIsRejected() throws Exception {
        Instant now = Instant.now();
        var transaction = fixtures.transaction(now);
        byte[] xml = fixtures.responseXml(transaction, now,
                SyntheticSamlFixtures.SignatureMode.NONE, null, null, null, null);
        Response parsed = parser.parseResponse(xml);

        assertThrows(IllegalArgumentException.class,
                () -> signatures.verify(parsed, fixtures.provider()));
    }

    @Test
    void xmlParserRejectsDoctypeAndExternalEntityPayloads() {
        String hostile = """
                <!DOCTYPE samlp:Response [
                  <!ENTITY xxe SYSTEM "file:///etc/passwd">
                ]>
                <samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
                    xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"
                    ID="_response" Version="2.0" IssueInstant="2027-01-01T00:00:00Z">
                  <saml:Issuer>&xxe;</saml:Issuer>
                </samlp:Response>
                """;
        assertThrows(IllegalArgumentException.class,
                () -> parser.parseResponse(hostile.getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void postBindingDecoderAcceptsOneBoundedResponseAndRejectsDuplicatesAndExtras() throws Exception {
        Instant now = Instant.now();
        var transaction = fixtures.transaction(now);
        byte[] xml = fixtures.responseXml(transaction, now,
                SyntheticSamlFixtures.SignatureMode.ASSERTION, null, null, null, null);
        String encodedResponse = Base64.getEncoder().encodeToString(xml);
        String relayState = "A".repeat(43);
        String form = "SAMLResponse=" + java.net.URLEncoder.encode(encodedResponse, StandardCharsets.UTF_8)
                + "&RelayState=" + java.net.URLEncoder.encode(relayState, StandardCharsets.UTF_8);
        var decoded = postDecoder.decode(form.getBytes(StandardCharsets.UTF_8));
        assertEquals(relayState, decoded.relayState());
        assertEquals(xml.length, decoded.xml().length);

        String duplicate = form + "&RelayState=" + relayState;
        assertThrows(IllegalArgumentException.class,
                () -> postDecoder.decode(duplicate.getBytes(StandardCharsets.UTF_8)));
        String extra = form + "&SigAlg=unexpected";
        assertThrows(IllegalArgumentException.class,
                () -> postDecoder.decode(extra.getBytes(StandardCharsets.UTF_8)));
        assertThrows(IllegalArgumentException.class,
                () -> postDecoder.decode(new byte[262145]));
    }
}
