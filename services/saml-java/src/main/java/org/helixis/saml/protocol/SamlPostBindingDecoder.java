package org.helixis.saml.protocol;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

import org.helixis.saml.config.SamlServiceProperties;
import org.springframework.stereotype.Component;

/**
 * Bounded decoder for the original SAML HTTP-POST form body forwarded by
 * Next.js. It does not parse XML and rejects duplicate or unexpected fields.
 */
@Component
public final class SamlPostBindingDecoder {

    private final SamlServiceProperties properties;

    public SamlPostBindingDecoder(SamlServiceProperties properties) {
        this.properties = properties;
    }

    public DecodedPost decode(byte[] rawFormBody) {
        if (rawFormBody == null || rawFormBody.length == 0
                || rawFormBody.length > properties.maxFormBodyBytes()) {
            throw new IllegalArgumentException("SAML form body is empty or exceeds the configured limit");
        }

        String form;
        try {
            form = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(rawFormBody)).toString();
        } catch (CharacterCodingException invalidEncoding) {
            throw new IllegalArgumentException("SAML form body is not valid UTF-8", invalidEncoding);
        }

        Map<String, String> fields = new HashMap<>();
        for (String pair : form.split("&", -1)) {
            if (pair.isEmpty()) {
                throw new IllegalArgumentException("SAML form body contains an empty field");
            }
            int separator = pair.indexOf('=');
            if (separator <= 0) {
                throw new IllegalArgumentException("SAML form field is malformed");
            }
            String name = decodeComponent(pair.substring(0, separator));
            String value = decodeComponent(pair.substring(separator + 1));
            if (!name.equals("SAMLResponse") && !name.equals("RelayState")) {
                throw new IllegalArgumentException("Unexpected SAML POST form field");
            }
            if (fields.putIfAbsent(name, value) != null) {
                throw new IllegalArgumentException("Duplicate SAML POST form field");
            }
        }

        String encodedResponse = fields.get("SAMLResponse");
        String relayState = fields.get("RelayState");
        if (encodedResponse == null || relayState == null
                || encodedResponse.isBlank() || relayState.isBlank()
                || relayState.length() > 80
                || !relayState.matches("[A-Za-z0-9_-]{43}")) {
            throw new IllegalArgumentException("SAML POST form is missing valid protocol parameters");
        }

        byte[] xml;
        try {
            xml = java.util.Base64.getDecoder().decode(encodedResponse);
        } catch (IllegalArgumentException invalidBase64) {
            throw new IllegalArgumentException("SAMLResponse is not valid Base64", invalidBase64);
        }
        if (xml.length == 0 || xml.length > properties.maxXmlBytes()) {
            throw new IllegalArgumentException("Decoded SAML XML exceeds the configured limit");
        }
        DecodedPost decoded = new DecodedPost(xml, relayState);
        java.util.Arrays.fill(xml, (byte) 0);
        return decoded;
    }

    private static String decodeComponent(String value) {
        try {
            return java.net.URLDecoder.decode(value, StandardCharsets.UTF_8);
        } catch (IllegalArgumentException malformed) {
            throw new IllegalArgumentException("SAML form field has invalid percent encoding", malformed);
        }
    }

    public record DecodedPost(byte[] xml, String relayState) implements AutoCloseable {
        public DecodedPost {
            xml = xml.clone();
        }

        @Override
        public byte[] xml() {
            return xml.clone();
        }

        @Override
        public void close() {
            java.util.Arrays.fill(xml, (byte) 0);
        }
    }
}
