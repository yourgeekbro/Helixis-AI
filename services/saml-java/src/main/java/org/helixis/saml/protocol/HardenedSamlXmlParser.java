package org.helixis.saml.protocol;

import java.io.ByteArrayInputStream;
import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.Set;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilder;
import javax.xml.parsers.DocumentBuilderFactory;

import org.helixis.saml.config.SamlServiceProperties;
import org.opensaml.core.xml.config.XMLObjectProviderRegistrySupport;
import org.opensaml.core.xml.io.Unmarshaller;
import org.opensaml.saml.saml2.core.Assertion;
import org.opensaml.saml.saml2.core.Response;
import org.springframework.stereotype.Component;
import org.w3c.dom.Attr;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NamedNodeMap;
import org.w3c.dom.Node;
import org.xml.sax.InputSource;

/**
 * Fail-closed XML parser and bounded OpenSAML unmarshalling stage.
 * Signature and semantic validation are deliberately separate later stages.
 */
@Component
public final class HardenedSamlXmlParser {

    private static final String SAML_PROTOCOL_NS = "urn:oasis:names:tc:SAML:2.0:protocol";
    private static final String SAML_ASSERTION_NS = "urn:oasis:names:tc:SAML:2.0:assertion";
    private static final int MAX_DEPTH = 64;
    private static final int MAX_NODES = 10000;
    private static final int MAX_ATTRIBUTES_PER_ELEMENT = 128;
    private static final int MAX_ATTRIBUTE_VALUE_CHARS = 4096;

    private final SamlServiceProperties properties;

    public HardenedSamlXmlParser(SamlServiceProperties properties) {
        this.properties = properties;
    }

    public Response parseResponse(byte[] xmlBytes) {
        if (xmlBytes == null || xmlBytes.length == 0 || xmlBytes.length > properties.maxXmlBytes()) {
            throw new IllegalArgumentException("SAML XML is empty or exceeds the configured limit");
        }

        try {
            Document document = secureDocumentBuilder().parse(new InputSource(new ByteArrayInputStream(xmlBytes)));
            Element root = document.getDocumentElement();
            if (root == null || !SAML_PROTOCOL_NS.equals(root.getNamespaceURI())
                    || !"Response".equals(root.getLocalName())) {
                throw new IllegalArgumentException("SAML message root must be a SAML 2.0 Response");
            }

            validateDomBoundsAndIds(root);
            validateSingleDirectAssertion(root);

            Unmarshaller unmarshaller = XMLObjectProviderRegistrySupport.getUnmarshallerFactory()
                    .getUnmarshaller(root);
            if (unmarshaller == null) {
                throw new IllegalStateException("OpenSAML Response unmarshaller is unavailable");
            }
            Object parsed = unmarshaller.unmarshall(root);
            if (!(parsed instanceof Response response) || response.getAssertions().size() != 1) {
                throw new IllegalArgumentException("SAML Response must contain exactly one direct Assertion");
            }
            return response;
        } catch (IllegalArgumentException | IllegalStateException failure) {
            throw failure;
        } catch (Exception failure) {
            throw new IllegalArgumentException("SAML XML could not be safely parsed", failure);
        }
    }

    private static DocumentBuilder secureDocumentBuilder() throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(true);
        factory.setXIncludeAware(false);
        factory.setExpandEntityReferences(false);
        factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
        factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
        factory.setFeature("http://apache.org/xml/features/nonvalidating/load-external-dtd", false);
        factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
        factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");

        DocumentBuilder builder = factory.newDocumentBuilder();
        builder.setEntityResolver((publicId, systemId) -> {
            throw new org.xml.sax.SAXException("External entity resolution is forbidden");
        });
        return builder;
    }

    private static void validateDomBoundsAndIds(Element root) {
        ArrayDeque<NodeDepth> pending = new ArrayDeque<>();
        pending.push(new NodeDepth(root, 1));
        Set<String> ids = new HashSet<>();
        int nodeCount = 0;

        while (!pending.isEmpty()) {
            NodeDepth current = pending.pop();
            Node node = current.node();
            if (++nodeCount > MAX_NODES || current.depth() > MAX_DEPTH) {
                throw new IllegalArgumentException("SAML XML exceeds structural complexity limits");
            }
            if (node.getNodeType() == Node.ELEMENT_NODE) {
                NamedNodeMap attributes = node.getAttributes();
                if (attributes != null) {
                    if (attributes.getLength() > MAX_ATTRIBUTES_PER_ELEMENT) {
                        throw new IllegalArgumentException("SAML XML element has too many attributes");
                    }
                    int idAttributes = 0;
                    for (int i = 0; i < attributes.getLength(); i++) {
                        Attr attribute = (Attr) attributes.item(i);
                        String name = attribute.getLocalName() == null
                                ? attribute.getName() : attribute.getLocalName();
                        if (attribute.getValue().length() > MAX_ATTRIBUTE_VALUE_CHARS) {
                            throw new IllegalArgumentException("SAML XML attribute value is too large");
                        }
                        if ("Id".equals(name) || "id".equals(name)) {
                            throw new IllegalArgumentException("SAML XML uses a non-standard ID attribute spelling");
                        }
                        if ("ID".equals(name)) {
                            idAttributes++;
                            String value = attribute.getValue();
                            if (!value.matches("[A-Za-z_][A-Za-z0-9._-]{0,255}") || !ids.add(value)) {
                                throw new IllegalArgumentException("SAML XML contains an empty, malformed or duplicate ID");
                            }
                            ((Element) node).setIdAttributeNode(attribute, true);
                        }
                    }
                    if (idAttributes > 1) {
                        throw new IllegalArgumentException("SAML XML element has multiple ID attributes");
                    }
                }
            }
            for (Node child = node.getLastChild(); child != null; child = child.getPreviousSibling()) {
                int childDepth = current.depth()
                        + (child.getNodeType() == Node.ELEMENT_NODE ? 1 : 0);
                pending.push(new NodeDepth(child, childDepth));
            }
        }
    }

    private static void validateSingleDirectAssertion(Element root) {
        int assertionCount = 0;
        int directAssertionCount = 0;
        int encryptedAssertionCount = 0;
        for (Node child = root.getFirstChild(); child != null; child = child.getNextSibling()) {
            if (child.getNodeType() == Node.ELEMENT_NODE) {
                Element element = (Element) child;
                if (SAML_ASSERTION_NS.equals(element.getNamespaceURI())
                        && "Assertion".equals(element.getLocalName())) {
                    directAssertionCount++;
                }
                if (SAML_ASSERTION_NS.equals(element.getNamespaceURI())
                        && "EncryptedAssertion".equals(element.getLocalName())) {
                    encryptedAssertionCount++;
                }
            }
        }
        ArrayDeque<Node> pending = new ArrayDeque<>();
        pending.push(root);
        while (!pending.isEmpty()) {
            Node node = pending.pop();
            if (node.getNodeType() == Node.ELEMENT_NODE) {
                Element element = (Element) node;
                if (SAML_ASSERTION_NS.equals(element.getNamespaceURI())
                        && "Assertion".equals(element.getLocalName())) {
                    assertionCount++;
                }
                if (SAML_ASSERTION_NS.equals(element.getNamespaceURI())
                        && "EncryptedAssertion".equals(element.getLocalName())) {
                    encryptedAssertionCount++;
                }
            }
            for (Node child = node.getFirstChild(); child != null; child = child.getNextSibling()) {
                if (child.getNodeType() == Node.ELEMENT_NODE) {
                    pending.push(child);
                }
            }
        }
        if (assertionCount != 1 || directAssertionCount != 1 || encryptedAssertionCount != 0) {
            throw new IllegalArgumentException("SAML Response must contain exactly one direct plaintext Assertion and no nested or encrypted Assertions");
        }
    }

    private record NodeDepth(Node node, int depth) {}
}
