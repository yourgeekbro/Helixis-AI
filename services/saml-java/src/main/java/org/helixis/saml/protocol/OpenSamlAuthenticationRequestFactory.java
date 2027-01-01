package org.helixis.saml.protocol;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.interfaces.RSAPrivateKey;
import java.util.Base64;
import java.util.Objects;
import java.util.zip.Deflater;
import java.util.zip.DeflaterOutputStream;

import org.helixis.saml.config.SamlServiceProperties;
import org.helixis.saml.crypto.SamlRequestSigningKeyProvider;
import org.helixis.saml.registry.SamlAuthenticationTransactionService;
import org.helixis.saml.registry.SamlProviderConfiguration;
import org.opensaml.core.xml.config.XMLObjectProviderRegistrySupport;
import org.opensaml.core.xml.io.Marshaller;
import org.opensaml.saml.common.SAMLVersion;
import org.opensaml.saml.saml2.core.AuthnRequest;
import org.opensaml.saml.saml2.core.Issuer;
import org.opensaml.saml.saml2.core.NameIDPolicy;
import org.opensaml.saml.saml2.core.impl.AuthnRequestBuilder;
import org.opensaml.saml.saml2.core.impl.IssuerBuilder;
import org.opensaml.saml.saml2.core.impl.NameIDPolicyBuilder;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import net.shibboleth.shared.xml.SerializeSupport;

/**
 * Creates the P88 SP-initiated HTTP-Redirect AuthnRequest.
 *
 * Redirect binding uses raw DEFLATE and query-string signing (RSA-SHA256);
 * the XML message itself is not XML-signed for this binding.
 */
@Component
public final class OpenSamlAuthenticationRequestFactory {

    private static final String HTTP_POST_BINDING =
            "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST";
    private static final String RSA_SHA256 =
            "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
    private static final int MAX_REDIRECT_URI_CHARS = 16384;

    private final ObjectProvider<SamlRequestSigningKeyProvider> signingKeyProviders;
    private final SamlServiceProperties properties;

    public OpenSamlAuthenticationRequestFactory(
            ObjectProvider<SamlRequestSigningKeyProvider> signingKeyProviders,
            SamlServiceProperties properties) {
        this.signingKeyProviders = Objects.requireNonNull(signingKeyProviders, "signingKeyProviders");
        this.properties = Objects.requireNonNull(properties, "properties");
    }

    public URI createRedirect(
            SamlProviderConfiguration provider,
            SamlAuthenticationTransactionService.StartedTransaction transaction) {
        Objects.requireNonNull(provider, "provider");
        Objects.requireNonNull(transaction, "transaction");
        requireTransactionBinding(provider, transaction);
        if (provider.idpSsoBinding() != SamlProviderConfiguration.Binding.HTTP_REDIRECT) {
            throw new IllegalArgumentException("P88 supports only HTTP-Redirect AuthnRequest binding");
        }

        try {
            AuthnRequest request = new AuthnRequestBuilder().buildObject();
            request.setID(transaction.requestId());
            request.setVersion(SAMLVersion.VERSION_20);
            request.setIssueInstant(transaction.createdAt());
            request.setDestination(provider.idpSsoUrl().toString());
            request.setAssertionConsumerServiceURL(provider.assertionConsumerServiceUrl().toString());
            request.setProtocolBinding(HTTP_POST_BINDING);
            request.setForceAuthn(Boolean.FALSE);
            request.setIsPassive(Boolean.FALSE);

            Issuer issuer = new IssuerBuilder().buildObject();
            issuer.setValue(provider.spEntityId());
            request.setIssuer(issuer);

            String persistentNameId = "urn:oasis:names:tc:SAML:2.0:nameid-format:persistent";
            String unspecifiedNameId = "urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified";
            String nameIdFormat = provider.allowedNameIdFormats().contains(persistentNameId)
                    ? persistentNameId
                    : provider.allowedNameIdFormats().contains(unspecifiedNameId)
                            ? unspecifiedNameId
                            : throwUnsupportedNameIdFormat();
            NameIDPolicy nameIdPolicy = new NameIDPolicyBuilder().buildObject();
            nameIdPolicy.setFormat(nameIdFormat);
            nameIdPolicy.setAllowCreate(Boolean.TRUE);
            request.setNameIDPolicy(nameIdPolicy);

            Marshaller marshaller = XMLObjectProviderRegistrySupport.getMarshallerFactory()
                    .getMarshaller(request);
            if (marshaller == null) {
                throw new IllegalStateException("OpenSAML AuthnRequest marshaller is unavailable");
            }
            String xml = SerializeSupport.nodeToString(marshaller.marshall(request));
            byte[] xmlBytes = xml.getBytes(StandardCharsets.UTF_8);
            if (xmlBytes.length == 0 || xmlBytes.length > properties.maxXmlBytes()) {
                throw new IllegalStateException("Generated AuthnRequest exceeds configured XML size limit");
            }

            String encodedRequest = Base64.getEncoder().encodeToString(deflateRaw(xmlBytes));
            String relayState = transaction.relayState();
            String query = "SAMLRequest=" + urlEncode(encodedRequest)
                    + "&RelayState=" + urlEncode(relayState);

            if (provider.authnRequestsSigned()) {
                PrivateKey key = resolveSigningKey(provider);
                String signingInput = query + "&SigAlg=" + urlEncode(RSA_SHA256);
                Signature signer = Signature.getInstance("SHA256withRSA");
                signer.initSign(key);
                signer.update(signingInput.getBytes(StandardCharsets.UTF_8));
                String signature = Base64.getEncoder().encodeToString(signer.sign());
                query = signingInput + "&Signature=" + urlEncode(signature);
            }

            URI destination = provider.idpSsoUrl();
            rejectReservedQueryParameters(destination);
            String separator = destination.getRawQuery() == null ? "?" : "&";
            URI redirect = URI.create(destination.toASCIIString() + separator + query);
            if (redirect.toASCIIString().length() > MAX_REDIRECT_URI_CHARS) {
                throw new IllegalStateException("Encoded SAML redirect exceeds configured URI limit");
            }
            return redirect;
        } catch (Exception failure) {
            if (failure instanceof IllegalStateException state) {
                throw state;
            }
            throw new IllegalStateException("Unable to create SP-initiated SAML AuthnRequest", failure);
        }
    }

    private static String throwUnsupportedNameIdFormat() {
        throw new IllegalStateException("No supported stable NameID format is configured");
    }

    private PrivateKey resolveSigningKey(SamlProviderConfiguration provider) {
        SamlRequestSigningKeyProvider keyProvider = signingKeyProviders.getIfAvailable();
        if (keyProvider == null) {
            throw new IllegalStateException("Provider requires a signed AuthnRequest but no signing-key provider is configured");
        }
        PrivateKey key = keyProvider.signingKey(
                provider.tenantId(), provider.providerId(), provider.version());
        if (!(key instanceof RSAPrivateKey rsaKey) || rsaKey.getModulus().bitLength() < 2048) {
            throw new IllegalStateException("AuthnRequest signing requires an RSA private key of at least 2048 bits");
        }
        return key;
    }

    private static byte[] deflateRaw(byte[] xml) throws Exception {
        Deflater deflater = new Deflater(Deflater.DEFAULT_COMPRESSION, true);
        try {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (DeflaterOutputStream output = new DeflaterOutputStream(bytes, deflater)) {
                output.write(xml);
            }
            return bytes.toByteArray();
        } finally {
            deflater.end();
        }
    }

    private static String urlEncode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    private static void rejectReservedQueryParameters(URI destination) {
        String rawQuery = destination.getRawQuery();
        if (rawQuery == null || rawQuery.isBlank()) {
            return;
        }
        if (rawQuery.contains(";")) {
            throw new IllegalArgumentException("Configured IdP SSO URL uses unsupported query separators");
        }
        for (String pair : rawQuery.split("&")) {
            String rawName = pair.contains("=") ? pair.substring(0, pair.indexOf('=')) : pair;
            String name = java.net.URLDecoder.decode(rawName, StandardCharsets.UTF_8);
            if (name.equalsIgnoreCase("SAMLRequest") || name.equalsIgnoreCase("RelayState")
                    || name.equalsIgnoreCase("SigAlg") || name.equalsIgnoreCase("Signature")) {
                throw new IllegalArgumentException("Configured IdP SSO URL contains a reserved SAML binding parameter");
            }
        }
    }

    private static void requireTransactionBinding(
            SamlProviderConfiguration provider,
            SamlAuthenticationTransactionService.StartedTransaction transaction) {
        if (!provider.tenantId().equals(transaction.tenantId())
                || !provider.providerId().equals(transaction.providerId())
                || provider.version() != transaction.providerVersion()
                || !provider.spEntityId().equals(transaction.spEntityId())
                || !provider.assertionConsumerServiceUrl().equals(transaction.assertionConsumerServiceUrl())
                || !provider.idpSsoUrl().equals(transaction.idpSsoUrl())) {
            throw new IllegalArgumentException("AuthnRequest transaction does not match the registered provider version");
        }
        if (transaction.requestId() == null || !transaction.requestId().matches("_[A-Za-z0-9_-]{43}")
                || transaction.relayState() == null || !transaction.relayState().matches("[A-Za-z0-9_-]{43}")) {
            throw new IllegalArgumentException("AuthnRequest transaction identifiers are invalid");
        }
    }
}
