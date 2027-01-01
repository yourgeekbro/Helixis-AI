package org.helixis.saml.protocol;

import java.nio.charset.StandardCharsets;
import java.util.Objects;

import org.springframework.stereotype.Component;
import org.helixis.saml.registry.SamlAuthenticationTransaction;

/** Serializes only the fixed VerifiedIdentity contract; no SAML attributes are copied through. */
@Component
public final class SamlVerifiedIdentitySerializer {

    private static final int MAX_PAYLOAD_BYTES = 16384;

    public byte[] serialize(SamlAuthenticationTransaction transaction, SamlVerifiedIdentity identity) {
        Objects.requireNonNull(transaction, "transaction");
        Objects.requireNonNull(identity, "identity");
        String json = "{"
                + "\"schemaVersion\":1,"
                + "\"tenantId\":" + quote(transaction.tenantId()) + ","
                + "\"providerId\":" + quote(transaction.providerId()) + ","
                + "\"providerVersion\":" + transaction.providerVersion() + ","
                + "\"authnRequestId\":" + quote(transaction.requestId()) + ","
                + "\"spEntityId\":" + quote(transaction.spEntityId()) + ","
                + "\"acsUrl\":" + quote(transaction.acsUrl().toString()) + ","
                + "\"identity\":{"
                + "\"issuer\":" + quote(identity.issuer()) + ","
                + "\"subject\":" + quote(identity.subject()) + ","
                + "\"displayName\":" + quote(identity.displayName()) + ","
                + "\"authenticatedAt\":" + quote(identity.authenticatedAt()) + ","
                + "\"expiresAt\":" + quote(identity.expiresAt())
                + (identity.assuranceLevel() == null ? "" :
                    ",\"assuranceLevel\":" + quote(identity.assuranceLevel()))
                + "}}";
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        if (bytes.length == 0 || bytes.length > MAX_PAYLOAD_BYTES) {
            throw new IllegalArgumentException("VerifiedIdentity handoff payload exceeds the allowed size");
        }
        return bytes;
    }

    private static String quote(String value) {
        Objects.requireNonNull(value, "identity field");
        StringBuilder escaped = new StringBuilder(value.length() + 2);
        escaped.append('"');
        for (int offset = 0; offset < value.length();) {
            int codePoint = value.codePointAt(offset);
            offset += Character.charCount(codePoint);
            switch (codePoint) {
                case '"' -> escaped.append("\\\"");
                case '\\' -> escaped.append("\\\\");
                case '\b' -> escaped.append("\\b");
                case '\f' -> escaped.append("\\f");
                case '\n' -> escaped.append("\\n");
                case '\r' -> escaped.append("\\r");
                case '\t' -> escaped.append("\\t");
                default -> {
                    if (codePoint < 0x20) {
                        escaped.append(String.format("\\u%04x", codePoint));
                    } else {
                        escaped.appendCodePoint(codePoint);
                    }
                }
            }
        }
        return escaped.append('"').toString();
    }
}
