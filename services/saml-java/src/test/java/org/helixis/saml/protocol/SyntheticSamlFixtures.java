package org.helixis.saml.protocol;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.Key;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;

import javax.xml.XMLConstants;
import javax.xml.crypto.dsig.CanonicalizationMethod;
import javax.xml.crypto.dsig.DigestMethod;
import javax.xml.crypto.dsig.Reference;
import javax.xml.crypto.dsig.SignatureMethod;
import javax.xml.crypto.dsig.Transform;
import javax.xml.crypto.dsig.XMLSignatureFactory;
import javax.xml.crypto.dsig.dom.DOMSignContext;
import javax.xml.crypto.dsig.spec.C14NMethodParameterSpec;
import javax.xml.crypto.dsig.spec.TransformParameterSpec;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.transform.OutputKeys;
import javax.xml.transform.TransformerFactory;
import javax.xml.transform.dom.DOMSource;
import javax.xml.transform.stream.StreamResult;

import javax.xml.crypto.dsig.SignedInfo;
import javax.xml.crypto.dsig.keyinfo.KeyInfo;
import javax.xml.crypto.dsig.keyinfo.KeyInfoFactory;
import javax.xml.crypto.dsig.keyinfo.X509Data;

import org.helixis.saml.crypto.SamlVerificationKeySet;
import org.helixis.saml.registry.SamlAuthenticationTransaction;
import org.helixis.saml.registry.SamlProviderConfiguration;
import org.w3c.dom.Document;
import org.w3c.dom.Element;

final class SyntheticSamlFixtures {
    static final String PROTOCOL_NS = "urn:oasis:names:tc:SAML:2.0:protocol";
    static final String ASSERTION_NS = "urn:oasis:names:tc:SAML:2.0:assertion";
    static final String DSIG_NS = "http://www.w3.org/2000/09/xmldsig#";
    static final String IDP_ENTITY = "https://idp.example.test/entity";
    static final String SP_ENTITY = "https://helixis.example.test/saml";
    static final String ACS_URL =
            "https://helixis.example.test/api/auth/saml/acs/tenant-a/keycloak";
    static final String PROVIDER_ID = "keycloak";
    static final String TENANT_ID = "tenant-a";
    private static final String KEYSTORE_PASSWORD = "synthetic-test-only-password";
    private static final String KEY_ALIAS = "synthetic-idp";
    private static final Path FIXTURE_DIRECTORY = Path.of("target", "saml-test-fixtures");
    private static final Path KEYSTORE_PATH = FIXTURE_DIRECTORY.resolve("synthetic-idp.p12");
    private static final Path CERTIFICATE_PATH = FIXTURE_DIRECTORY.resolve("synthetic-idp-cert.pem");

    private final X509Certificate certificate;
    private final PrivateKey privateKey;
    private final SamlProviderConfiguration provider;

    private SyntheticSamlFixtures(
            X509Certificate certificate,
            PrivateKey privateKey,
            SamlProviderConfiguration provider) {
        this.certificate = certificate;
        this.privateKey = privateKey;
        this.provider = provider;
    }

    static SyntheticSamlFixtures create() throws Exception {
        Files.createDirectories(FIXTURE_DIRECTORY);
        Files.deleteIfExists(KEYSTORE_PATH);
        Files.deleteIfExists(CERTIFICATE_PATH);

        Path keytool = Path.of(System.getProperty("java.home"), "bin",
                System.getProperty("os.name").toLowerCase().contains("win") ? "keytool.exe" : "keytool");
        runKeytool(keytool,
                "-genkeypair", "-noprompt",
                "-alias", KEY_ALIAS,
                "-keyalg", "RSA", "-keysize", "2048", "-sigalg", "SHA256withRSA",
                "-validity", "3650",
                "-dname", "CN=Helixis Synthetic Test IdP,O=Helixis Test Fixtures",
                "-storetype", "PKCS12", "-keystore", KEYSTORE_PATH.toString(),
                "-storepass", KEYSTORE_PASSWORD, "-keypass", KEYSTORE_PASSWORD,
                "-ext", "KU=digitalSignature", "-ext", "BC=ca:false");
        runKeytool(keytool,
                "-exportcert", "-rfc",
                "-alias", KEY_ALIAS,
                "-keystore", KEYSTORE_PATH.toString(),
                "-storepass", KEYSTORE_PASSWORD,
                "-file", CERTIFICATE_PATH.toString());

        KeyStore keyStore = KeyStore.getInstance("PKCS12");
        try (InputStream input = Files.newInputStream(KEYSTORE_PATH)) {
            keyStore.load(input, KEYSTORE_PASSWORD.toCharArray());
        }
        Key key = keyStore.getKey(KEY_ALIAS, KEYSTORE_PASSWORD.toCharArray());
        if (!(key instanceof PrivateKey privateKey)) {
            throw new IllegalStateException("Synthetic test IdP private key could not be loaded");
        }
        X509Certificate certificate = (X509Certificate) keyStore.getCertificate(KEY_ALIAS);
        SamlProviderConfiguration provider = providerFromMetadata(certificate);
        return new SyntheticSamlFixtures(certificate, privateKey, provider);
    }

    private static void runKeytool(Path keytool, String... arguments) throws Exception {
        java.util.ArrayList<String> command = new java.util.ArrayList<>();
        command.add(keytool.toString());
        command.addAll(List.of(arguments));
        Process process = new ProcessBuilder(command).redirectErrorStream(true).start();
        byte[] output = process.getInputStream().readAllBytes();
        int exit = process.waitFor();
        if (exit != 0) {
            throw new IllegalStateException("Unable to create ephemeral SAML test key material: "
                    + new String(output, StandardCharsets.UTF_8));
        }
    }

    private static SamlProviderConfiguration providerFromMetadata(X509Certificate expectedCertificate)
            throws Exception {
        String template;
        try (InputStream input = SyntheticSamlFixtures.class
                .getResourceAsStream("/saml/synthetic-idp-metadata.xml")) {
            template = new String(input.readAllBytes(), StandardCharsets.UTF_8);
        }
        String certificateBase64 = Base64.getEncoder().encodeToString(expectedCertificate.getEncoded());
        String metadata = template.replace("{{SYNTHETIC_IDP_CERT_BASE64}}", certificateBase64);
        Document document = parseMetadata(metadata);
        Element root = document.getDocumentElement();
        String entityId = root.getAttribute("entityID");
        if (entityId.isBlank()) {
            throw new IllegalArgumentException("Synthetic IdP metadata entityID is missing");
        }

        var services = document.getElementsByTagNameNS(
                "urn:oasis:names:tc:SAML:2.0:metadata", "SingleSignOnService");
        String ssoUrl = null;
        for (int index = 0; index < services.getLength(); index++) {
            Element service = (Element) services.item(index);
            if ("urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect".equals(service.getAttribute("Binding"))) {
                if (ssoUrl != null) {
                    throw new IllegalArgumentException("Synthetic IdP metadata contains ambiguous Redirect SSO endpoints");
                }
                ssoUrl = service.getAttribute("Location");
            }
        }
        var certificateNodes = document.getElementsByTagNameNS(DSIG_NS, "X509Certificate");
        if (certificateNodes.getLength() != 1) {
            throw new IllegalArgumentException("Synthetic IdP metadata must contain one signing certificate");
        }
        byte[] encodedCertificate = Base64.getDecoder().decode(
                certificateNodes.item(0).getTextContent().replaceAll("\\s", ""));
        X509Certificate metadataCertificate = (X509Certificate) CertificateFactory.getInstance("X.509")
                .generateCertificate(new ByteArrayInputStream(encodedCertificate));
        if (!MessageDigest.isEqual(metadataCertificate.getEncoded(), expectedCertificate.getEncoded())) {
            throw new IllegalArgumentException("Synthetic IdP metadata certificate does not match the generated test key");
        }
        String pem = "-----BEGIN CERTIFICATE-----\n"
                + Base64.getMimeEncoder(64, new byte[]{'\n'}).encodeToString(encodedCertificate)
                + "\n-----END CERTIFICATE-----\n";
        String fingerprint = HexFormat.of().formatHex(
                MessageDigest.getInstance("SHA-256").digest(metadataCertificate.getEncoded()));
        var trusted = new SamlProviderConfiguration.TrustedSigningCertificate(
                "synthetic-idp-signing-key", pem, fingerprint,
                metadataCertificate.getNotBefore().toInstant(),
                metadataCertificate.getNotAfter().toInstant(),
                SamlProviderConfiguration.CertificateStatus.TRUSTED);
        return new SamlProviderConfiguration(
                TENANT_ID, PROVIDER_ID, 7, entityId, java.net.URI.create(ssoUrl),
                SamlProviderConfiguration.Binding.HTTP_REDIRECT,
                SP_ENTITY, java.net.URI.create(ACS_URL),
                true, true, true,
                Set.of("urn:oasis:names:tc:SAML:2.0:nameid-format:persistent"),
                Duration.ofMinutes(5), List.of(trusted));
    }

    private static Document parseMetadata(String xml) throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(true);
        factory.setXIncludeAware(false);
        factory.setExpandEntityReferences(false);
        factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
        factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
        factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
        factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
        return factory.newDocumentBuilder().parse(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)));
    }

    X509Certificate certificate() {
        return certificate;
    }

    PrivateKey privateKey() {
        return privateKey;
    }

    SamlProviderConfiguration provider() {
        return provider;
    }

    SamlAuthenticationTransaction transaction(Instant now) {
        return new SamlAuthenticationTransaction(
                "a".repeat(64), TENANT_ID, PROVIDER_ID, provider.version(),
                "_" + "R".repeat(43), SP_ENTITY, provider.assertionConsumerServiceUrl(),
                "b".repeat(64), now.minusSeconds(20), now.plus(Duration.ofMinutes(5)));
    }

    SamlVerificationKeySet verificationKeySet(SamlProviderConfiguration configuration) {
        return new SamlVerificationKeySet(
                configuration.tenantId(), configuration.providerId(), configuration.version(),
                configuration.signingCertificates());
    }

    byte[] responseXml(
            SamlAuthenticationTransaction transaction,
            Instant now,
            SignatureMode signatureMode,
            String audience,
            String recipient,
            String responseDestination,
            String responseInResponseTo) throws Exception {
        return responseXmlWithOverrides(transaction, now, signatureMode, audience, recipient,
                responseDestination, responseInResponseTo, null, null);
    }

    byte[] responseXmlWithOverrides(
            SamlAuthenticationTransaction transaction,
            Instant now,
            SignatureMode signatureMode,
            String audience,
            String recipient,
            String responseDestination,
            String responseInResponseTo,
            String assertionInResponseTo,
            Instant assertionExpiry) throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(true);
        Document document = factory.newDocumentBuilder().newDocument();

        Element response = document.createElementNS(PROTOCOL_NS, "samlp:Response");
        response.setAttributeNS(XMLConstants.XMLNS_ATTRIBUTE_NS_URI, "xmlns:samlp", PROTOCOL_NS);
        response.setAttributeNS(XMLConstants.XMLNS_ATTRIBUTE_NS_URI, "xmlns:saml", ASSERTION_NS);
        response.setAttributeNS(XMLConstants.XMLNS_ATTRIBUTE_NS_URI, "xmlns:ds", DSIG_NS);
        response.setAttribute("ID", "_response-fixture-1");
        response.setAttribute("Version", "2.0");
        response.setAttribute("IssueInstant", now.toString());
        response.setAttribute("Destination", responseDestination == null ? ACS_URL : responseDestination);
        response.setAttribute("InResponseTo",
                responseInResponseTo == null ? transaction.requestId() : responseInResponseTo);
        document.appendChild(response);

        Element responseIssuer = element(document, ASSERTION_NS, "saml:Issuer", IDP_ENTITY);
        responseIssuer.setAttribute("Format", "urn:oasis:names:tc:SAML:2.0:nameid-format:entity");
        response.appendChild(responseIssuer);

        Element status = element(document, PROTOCOL_NS, "samlp:Status", null);
        Element statusCode = element(document, PROTOCOL_NS, "samlp:StatusCode", null);
        statusCode.setAttribute("Value", "urn:oasis:names:tc:SAML:2.0:status:Success");
        status.appendChild(statusCode);
        response.appendChild(status);

        Element assertion = document.createElementNS(ASSERTION_NS, "saml:Assertion");
        assertion.setAttribute("ID", "_assertion-fixture-1");
        assertion.setAttribute("Version", "2.0");
        assertion.setAttribute("IssueInstant", now.toString());
        response.appendChild(assertion);

        Element assertionIssuer = element(document, ASSERTION_NS, "saml:Issuer", IDP_ENTITY);
        assertionIssuer.setAttribute("Format", "urn:oasis:names:tc:SAML:2.0:nameid-format:entity");
        assertion.appendChild(assertionIssuer);

        Element subject = element(document, ASSERTION_NS, "saml:Subject", null);
        Element nameId = element(document, ASSERTION_NS, "saml:NameID", "synthetic-person-42");
        nameId.setAttribute("Format", "urn:oasis:names:tc:SAML:2.0:nameid-format:persistent");
        subject.appendChild(nameId);
        Element confirmation = element(document, ASSERTION_NS, "saml:SubjectConfirmation", null);
        confirmation.setAttribute("Method", "urn:oasis:names:tc:SAML:2.0:cm:bearer");
        Element confirmationData = element(document, ASSERTION_NS, "saml:SubjectConfirmationData", null);
        confirmationData.setAttribute("Recipient", recipient == null ? ACS_URL : recipient);
        confirmationData.setAttribute("InResponseTo",
                assertionInResponseTo == null ? transaction.requestId() : assertionInResponseTo);
        Instant confirmationExpiry = assertionExpiry == null ? now.plusSeconds(240) : assertionExpiry;
        confirmationData.setAttribute("NotOnOrAfter", confirmationExpiry.toString());
        confirmation.appendChild(confirmationData);
        subject.appendChild(confirmation);
        assertion.appendChild(subject);

        Element conditions = element(document, ASSERTION_NS, "saml:Conditions", null);
        conditions.setAttribute("NotBefore", now.minusSeconds(30).toString());
        conditions.setAttribute("NotOnOrAfter",
                (assertionExpiry == null ? now.plusSeconds(300) : assertionExpiry).toString());
        Element restriction = element(document, ASSERTION_NS, "saml:AudienceRestriction", null);
        Element audienceElement = element(document, ASSERTION_NS, "saml:Audience",
                audience == null ? SP_ENTITY : audience);
        restriction.appendChild(audienceElement);
        conditions.appendChild(restriction);
        assertion.appendChild(conditions);

        Element authnStatement = element(document, ASSERTION_NS, "saml:AuthnStatement", null);
        authnStatement.setAttribute("AuthnInstant", now.minusSeconds(30).toString());
        authnStatement.setAttribute("SessionNotOnOrAfter", now.plusSeconds(300).toString());
        Element authnContext = element(document, ASSERTION_NS, "saml:AuthnContext", null);
        Element classRef = element(document, ASSERTION_NS, "saml:AuthnContextClassRef",
                "urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport");
        authnContext.appendChild(classRef);
        authnStatement.appendChild(authnContext);
        assertion.appendChild(authnStatement);

        if (signatureMode == SignatureMode.ASSERTION || signatureMode == SignatureMode.BOTH
                || signatureMode == SignatureMode.BOTH_WITH_INVALID_ASSERTION) {
            sign(assertion, subject, "_assertion-fixture-1");
        }
        if (signatureMode == SignatureMode.BOTH_WITH_INVALID_ASSERTION) {
            var assertionSignatures = assertion.getElementsByTagNameNS(DSIG_NS, "SignatureValue");
            if (assertionSignatures.getLength() != 1) {
                throw new IllegalStateException("Expected one assertion SignatureValue in synthetic fixture");
            }
            assertionSignatures.item(0).setTextContent("A".repeat(344));
        }
        if (signatureMode == SignatureMode.RESPONSE || signatureMode == SignatureMode.BOTH
                || signatureMode == SignatureMode.BOTH_WITH_INVALID_ASSERTION) {
            sign(response, status, "_response-fixture-1");
        }

        var transformer = TransformerFactory.newInstance().newTransformer();
        transformer.setOutputProperty(OutputKeys.OMIT_XML_DECLARATION, "no");
        transformer.setOutputProperty(OutputKeys.ENCODING, "UTF-8");
        StringWriter output = new StringWriter();
        transformer.transform(new DOMSource(document), new StreamResult(output));
        return output.toString().getBytes(StandardCharsets.UTF_8);
    }

    private static Element element(Document document, String namespace, String qualifiedName, String value) {
        Element element = document.createElementNS(namespace, qualifiedName);
        if (value != null) {
            element.setTextContent(value);
        }
        return element;
    }

    private void sign(Element signedElement, Element nextSibling, String id) throws Exception {
        signedElement.setIdAttribute("ID", true);
        XMLSignatureFactory factory = XMLSignatureFactory.getInstance("DOM");
        List<Transform> transforms = List.of(
                factory.newTransform(Transform.ENVELOPED, (TransformParameterSpec) null),
                factory.newTransform(CanonicalizationMethod.EXCLUSIVE, (TransformParameterSpec) null));
        Reference reference = factory.newReference("#" + id,
                factory.newDigestMethod(DigestMethod.SHA256, null), transforms, null, null);
        SignedInfo signedInfo = factory.newSignedInfo(
                factory.newCanonicalizationMethod(CanonicalizationMethod.EXCLUSIVE,
                        (C14NMethodParameterSpec) null),
                factory.newSignatureMethod(SignatureMethod.RSA_SHA256, null),
                List.of(reference));
        KeyInfoFactory keyInfoFactory = factory.getKeyInfoFactory();
        X509Data x509Data = keyInfoFactory.newX509Data(List.of(certificate));
        KeyInfo keyInfo = keyInfoFactory.newKeyInfo(List.of(x509Data));
        DOMSignContext context = new DOMSignContext(privateKey, signedElement, nextSibling);
        context.setDefaultNamespacePrefix("ds");
        context.setIdAttributeNS(signedElement, null, "ID");
        factory.newXMLSignature(signedInfo, keyInfo).sign(context);
    }

    enum SignatureMode {
        NONE,
        ASSERTION,
        RESPONSE,
        BOTH,
        BOTH_WITH_INVALID_ASSERTION
    }
}
