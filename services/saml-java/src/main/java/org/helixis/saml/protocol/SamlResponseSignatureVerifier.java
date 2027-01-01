package org.helixis.saml.protocol;

import java.io.ByteArrayInputStream;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.interfaces.RSAPublicKey;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Objects;

import org.helixis.saml.registry.SamlProviderConfiguration;
import org.helixis.saml.crypto.SamlVerificationKeyProvider;
import org.springframework.stereotype.Component;
import org.opensaml.saml.saml2.core.Assertion;
import org.opensaml.saml.saml2.core.Response;
import org.opensaml.security.x509.BasicX509Credential;
import org.opensaml.xmlsec.signature.Signature;
import org.opensaml.xmlsec.signature.support.SignatureValidator;
import org.w3c.dom.Element;
import org.w3c.dom.Node;

/**
 * Verifies every present Response/Assertion XML signature against the
 * institution-pinned IdP certificate set. Embedded KeyInfo is never trusted.
 */
@Component
public final class SamlResponseSignatureVerifier {

    private final SamlVerificationKeyProvider verificationKeyProvider;

    public SamlResponseSignatureVerifier(SamlVerificationKeyProvider verificationKeyProvider) {
        this.verificationKeyProvider = Objects.requireNonNull(verificationKeyProvider, "verificationKeyProvider");
    }

    private static final String DSIG_NS = "http://www.w3.org/2000/09/xmldsig#";
    private static final String RSA_SHA256 = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
    private static final String SHA256 = "http://www.w3.org/2001/04/xmlenc#sha256";
    private static final String EXCLUSIVE_C14N =
            "http://www.w3.org/2001/10/xml-exc-c14n#";
    private static final String ENVELOPED_SIGNATURE =
            "http://www.w3.org/2000/09/xmldsig#enveloped-signature";

    public VerifiedSamlResponse verify(
            Response response, SamlProviderConfiguration provider) {
        Objects.requireNonNull(response, "response");
        Objects.requireNonNull(provider, "provider");
        if (response.getAssertions().size() != 1) {
            throw new IllegalArgumentException("Exactly one direct SAML Assertion is required");
        }

        List<SamlProviderConfiguration.TrustedSigningCertificate> trustedCertificates =
                List.copyOf(verificationKeyProvider.resolveTrustedSigningCertificates(provider));
        if (trustedCertificates.isEmpty()) {
            throw new IllegalArgumentException("No institution-approved SAML verification key is available");
        }
        Assertion assertion = response.getAssertions().getFirst();
        Signature responseSignature = response.getSignature();
        Signature assertionSignature = assertion.getSignature();
        boolean responseSigned = responseSignature != null;
        boolean assertionSigned = assertionSignature != null;

        if (!responseSigned && !assertionSigned) {
            throw new IllegalArgumentException("SAML Response and Assertion are both unsigned");
        }
        if (responseSigned && !provider.allowResponseSignature()) {
            throw new IllegalArgumentException("Response signature mode is not allowed by this provider");
        }
        if (assertionSigned && !provider.allowAssertionSignature()) {
            throw new IllegalArgumentException("Assertion signature mode is not allowed by this provider");
        }

        Element responseElement = response.getDOM();
        Element assertionElement = assertion.getDOM();
        if (responseElement == null || assertionElement == null) {
            throw new IllegalArgumentException("OpenSAML response DOM is unavailable");
        }
        int expectedSignatureCount = (responseSigned ? 1 : 0) + (assertionSigned ? 1 : 0);
        if (countSignatures(responseElement) != expectedSignatureCount) {
            throw new IllegalArgumentException("SAML XML contains an unexpected or misplaced XML Signature");
        }

        if (responseSigned) {
            verifyOne(responseSignature, responseElement, response.getID(), trustedCertificates);
        }
        if (assertionSigned) {
            verifyOne(assertionSignature, assertionElement, assertion.getID(), trustedCertificates);
        }

        VerifiedSamlResponse.SignatureCoverage coverage;
        if (responseSigned && assertionSigned) {
            coverage = VerifiedSamlResponse.SignatureCoverage.RESPONSE_AND_ASSERTION;
        } else if (responseSigned) {
            coverage = VerifiedSamlResponse.SignatureCoverage.RESPONSE_ONLY;
        } else {
            coverage = VerifiedSamlResponse.SignatureCoverage.ASSERTION_ONLY;
        }
        return new VerifiedSamlResponse(response, assertion, coverage);
    }

    private static void verifyOne(
            Signature signature,
            Element signedElement,
            String signedElementId,
            List<SamlProviderConfiguration.TrustedSigningCertificate> trustedCertificates) {
        if (signedElementId == null || signedElementId.isBlank()
                || signature.getDOM() == null
                || signature.getDOM().getParentNode() != signedElement) {
            throw new IllegalArgumentException("XML Signature is not directly attached to its claimed SAML element");
        }
        if (!RSA_SHA256.equals(signature.getSignatureAlgorithm())
                || !EXCLUSIVE_C14N.equals(signature.getCanonicalizationAlgorithm())) {
            throw new IllegalArgumentException("XML Signature algorithm or canonicalization is not approved");
        }

        validateSignatureShape(signature.getDOM(), signedElementId);
        boolean valid = false;
        Instant now = Instant.now();
        for (SamlProviderConfiguration.TrustedSigningCertificate trusted
                : trustedCertificates) {
            if (trusted.status() == SamlProviderConfiguration.CertificateStatus.REVOKED
                    || now.isBefore(trusted.notBefore()) || !now.isBefore(trusted.notAfter())) {
                continue;
            }
            X509Certificate certificate = parseAndValidateCertificate(trusted, now);
            try {
                SignatureValidator.validate(signature, new BasicX509Credential(certificate));
                valid = true;
                break;
            } catch (org.opensaml.xmlsec.signature.support.SignatureException invalidForThisCertificate) {
                // Try the remaining institution-pinned rollover certificates.
            }
        }
        if (!valid) {
            throw new IllegalArgumentException("SAML XML Signature does not validate against an active pinned IdP certificate");
        }
    }

    private static X509Certificate parseAndValidateCertificate(
            SamlProviderConfiguration.TrustedSigningCertificate trusted, Instant now) {
        try {
            String encoded = trusted.certificatePem()
                    .replace("-----BEGIN CERTIFICATE-----", "")
                    .replace("-----END CERTIFICATE-----", "")
                    .replaceAll("\\s", "");
            byte[] der = java.util.Base64.getDecoder().decode(encoded);
            X509Certificate certificate = (X509Certificate) CertificateFactory.getInstance("X.509")
                    .generateCertificate(new ByteArrayInputStream(der));
            certificate.checkValidity(java.util.Date.from(now));
            if (!(certificate.getPublicKey() instanceof RSAPublicKey rsa)
                    || rsa.getModulus().bitLength() < 2048) {
                throw new IllegalArgumentException("Pinned IdP certificate must contain an RSA key of at least 2048 bits");
            }
            boolean[] keyUsage = certificate.getKeyUsage();
            if (keyUsage == null || keyUsage.length == 0 || !keyUsage[0]) {
                throw new IllegalArgumentException("Pinned IdP certificate must explicitly permit digital signatures");
            }
            String fingerprint = HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded()));
            if (!MessageDigest.isEqual(
                    fingerprint.getBytes(java.nio.charset.StandardCharsets.US_ASCII),
                    trusted.sha256Fingerprint().getBytes(java.nio.charset.StandardCharsets.US_ASCII))) {
                throw new IllegalArgumentException("Pinned IdP certificate fingerprint mismatch");
            }
            return certificate;
        } catch (IllegalArgumentException failure) {
            throw failure;
        } catch (Exception failure) {
            throw new IllegalArgumentException("Pinned IdP signing certificate is invalid", failure);
        }
    }

    private static void validateSignatureShape(Element signature, String expectedId) {
        List<Element> signatureChildren = elementChildren(signature);
        if (signatureChildren.size() < 2 || signatureChildren.size() > 3
                || !is(signatureChildren.get(0), DSIG_NS, "SignedInfo")
                || !is(signatureChildren.get(1), DSIG_NS, "SignatureValue")) {
            throw new IllegalArgumentException("XML Signature has an unsupported structure");
        }
        requireOnlyAttributes(signature, java.util.Set.of());
        requireOnlyAttributes(signatureChildren.get(0), java.util.Set.of());
        requireOnlyAttributes(signatureChildren.get(1), java.util.Set.of());
        requireNoElementChildren(signatureChildren.get(1));
        if (signatureChildren.get(1).getTextContent().isBlank()) {
            throw new IllegalArgumentException("XML SignatureValue is empty");
        }
        if (signatureChildren.size() == 3) {
            validateKeyInfo(signatureChildren.get(2));
        }

        Element signedInfo = signatureChildren.get(0);
        List<Element> signedInfoChildren = elementChildren(signedInfo);
        if (signedInfoChildren.size() != 3
                || !is(signedInfoChildren.get(0), DSIG_NS, "CanonicalizationMethod")
                || !is(signedInfoChildren.get(1), DSIG_NS, "SignatureMethod")
                || !is(signedInfoChildren.get(2), DSIG_NS, "Reference")) {
            throw new IllegalArgumentException("SignedInfo must contain one canonicalization method, signature method and reference");
        }
        Element canonicalization = signedInfoChildren.get(0);
        Element signatureMethod = signedInfoChildren.get(1);
        Element reference = signedInfoChildren.get(2);
        requireOnlyAttributes(signedInfo, java.util.Set.of());
        requireOnlyAttributes(canonicalization, java.util.Set.of("Algorithm"));
        requireOnlyAttributes(signatureMethod, java.util.Set.of("Algorithm"));
        requireOnlyAttributes(reference, java.util.Set.of("URI"));
        requireAlgorithm(canonicalization, EXCLUSIVE_C14N);
        requireAlgorithm(signatureMethod, RSA_SHA256);
        requireNoElementChildren(canonicalization);
        requireNoElementChildren(signatureMethod);

        if (!reference.hasAttribute("URI")
                || !("#" + expectedId).equals(reference.getAttribute("URI"))
                || reference.hasAttribute("Type")) {
            throw new IllegalArgumentException("XML Signature must reference only the exact signed SAML element ID");
        }
        List<Element> referenceChildren = elementChildren(reference);
        if (referenceChildren.size() != 3
                || !is(referenceChildren.get(0), DSIG_NS, "Transforms")
                || !is(referenceChildren.get(1), DSIG_NS, "DigestMethod")
                || !is(referenceChildren.get(2), DSIG_NS, "DigestValue")) {
            throw new IllegalArgumentException("XML Signature Reference structure is not approved");
        }

        requireOnlyAttributes(referenceChildren.get(0), java.util.Set.of());
        requireOnlyAttributes(referenceChildren.get(1), java.util.Set.of("Algorithm"));
        requireOnlyAttributes(referenceChildren.get(2), java.util.Set.of());
        List<Element> transforms = elementChildren(referenceChildren.get(0));
        if (transforms.size() != 2
                || !is(transforms.get(0), DSIG_NS, "Transform")
                || !is(transforms.get(1), DSIG_NS, "Transform")) {
            throw new IllegalArgumentException("XML Signature must use exactly two approved transforms");
        }
        requireOnlyAttributes(transforms.get(0), java.util.Set.of("Algorithm"));
        requireOnlyAttributes(transforms.get(1), java.util.Set.of("Algorithm"));
        requireAlgorithm(transforms.get(0), ENVELOPED_SIGNATURE);
        requireAlgorithm(transforms.get(1), EXCLUSIVE_C14N);
        requireNoElementChildren(transforms.get(0));
        requireNoElementChildren(transforms.get(1));
        requireAlgorithm(referenceChildren.get(1), SHA256);
        requireNoElementChildren(referenceChildren.get(1));
        requireNoElementChildren(referenceChildren.get(2));
        if (referenceChildren.get(2).getTextContent().isBlank()) {
            throw new IllegalArgumentException("XML Signature DigestValue is empty");
        }
    }

    private static void validateKeyInfo(Element keyInfo) {
        if (!is(keyInfo, DSIG_NS, "KeyInfo")) {
            throw new IllegalArgumentException("Unexpected XML Signature child");
        }
        requireOnlyAttributes(keyInfo, java.util.Set.of());
        List<Element> dataBlocks = elementChildren(keyInfo);
        if (dataBlocks.isEmpty()) {
            throw new IllegalArgumentException("Empty XML Signature KeyInfo is not accepted");
        }
        for (Element data : dataBlocks) {
            if (!is(data, DSIG_NS, "X509Data")) {
                throw new IllegalArgumentException("Only embedded X509Data is permitted in KeyInfo");
            }
            requireOnlyAttributes(data, java.util.Set.of());
            List<Element> items = elementChildren(data);
            if (items.isEmpty()) {
                throw new IllegalArgumentException("Empty X509Data is not accepted");
            }
            for (Element item : items) {
                requireOnlyAttributes(item, java.util.Set.of());
                if (!is(item, DSIG_NS, "X509Certificate")
                        && !is(item, DSIG_NS, "X509SubjectName")
                        && !is(item, DSIG_NS, "X509IssuerSerial")) {
                    throw new IllegalArgumentException("KeyInfo contains an unsupported or externally resolvable key reference");
                }
            }
        }
        // Embedded KeyInfo is informational only; it is never used to establish trust.
    }

    private static int countSignatures(Element root) {
        int count = 0;
        ArrayDeque<Node> pending = new ArrayDeque<>();
        pending.push(root);
        while (!pending.isEmpty()) {
            Node node = pending.pop();
            if (node.getNodeType() == Node.ELEMENT_NODE
                    && is((Element) node, DSIG_NS, "Signature")) {
                count++;
            }
            for (Node child = node.getFirstChild(); child != null; child = child.getNextSibling()) {
                if (child.getNodeType() == Node.ELEMENT_NODE) {
                    pending.push(child);
                }
            }
        }
        return count;
    }

    private static List<Element> elementChildren(Element parent) {
        List<Element> children = new ArrayList<>();
        for (Node child = parent.getFirstChild(); child != null; child = child.getNextSibling()) {
            if (child.getNodeType() == Node.ELEMENT_NODE) {
                children.add((Element) child);
            }
        }
        return children;
    }

    private static boolean is(Element element, String namespace, String localName) {
        return namespace.equals(element.getNamespaceURI()) && localName.equals(element.getLocalName());
    }

    private static void requireOnlyAttributes(Element element, java.util.Set<String> allowed) {
        org.w3c.dom.NamedNodeMap attributes = element.getAttributes();
        for (int index = 0; index < attributes.getLength(); index++) {
            org.w3c.dom.Node attribute = attributes.item(index);
            if ("http://www.w3.org/2000/xmlns/".equals(attribute.getNamespaceURI())) {
                continue;
            }
            String name = attribute.getLocalName() == null
                    ? attribute.getNodeName() : attribute.getLocalName();
            if (!allowed.contains(name)) {
                throw new IllegalArgumentException("XML Signature contains an unapproved attribute");
            }
        }
    }

    private static void requireAlgorithm(Element element, String expected) {
        if (!element.hasAttribute("Algorithm") || !expected.equals(element.getAttribute("Algorithm"))) {
            throw new IllegalArgumentException("XML Signature uses an unapproved algorithm");
        }
    }

    private static void requireNoElementChildren(Element element) {
        if (!elementChildren(element).isEmpty()) {
            throw new IllegalArgumentException("XML Signature algorithm parameters are not permitted");
        }
    }

}
