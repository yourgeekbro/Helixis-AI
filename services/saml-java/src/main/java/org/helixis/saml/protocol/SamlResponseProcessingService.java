package org.helixis.saml.protocol;

import java.time.Clock;
import java.util.Objects;

import org.helixis.saml.crypto.SamlIdentityHandoffService;
import org.helixis.saml.registry.SamlAuthenticationTransaction;
import org.helixis.saml.registry.SamlAuthenticationTransactionService;
import org.helixis.saml.registry.SamlProviderConfiguration;
import org.helixis.saml.registry.SamlProviderRegistry;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;

/**
 * Orchestrates the isolated validation pipeline. It returns only an opaque
 * one-time handoff code; it never creates a Helixis session or tenant grant.
 */
@Service
public final class SamlResponseProcessingService {

    private final SamlProviderRegistry providers;
    private final SamlPostBindingDecoder postDecoder;
    private final SamlAuthenticationTransactionService transactions;
    private final HardenedSamlXmlParser xmlParser;
    private final SamlResponseSignatureVerifier signatures;
    private final SamlResponseSemanticValidator semantics;
    private final SamlVerifiedIdentitySerializer identitySerializer;
    private final ObjectProvider<SamlIdentityHandoffService> handoffServices;
    private final Clock clock;

    public SamlResponseProcessingService(
            SamlProviderRegistry providers,
            SamlPostBindingDecoder postDecoder,
            SamlAuthenticationTransactionService transactions,
            HardenedSamlXmlParser xmlParser,
            SamlResponseSignatureVerifier signatures,
            SamlResponseSemanticValidator semantics,
            SamlVerifiedIdentitySerializer identitySerializer,
            ObjectProvider<SamlIdentityHandoffService> handoffServices) {
        this(providers, postDecoder, transactions, xmlParser, signatures, semantics,
                identitySerializer, handoffServices, Clock.systemUTC());
    }

    SamlResponseProcessingService(
            SamlProviderRegistry providers,
            SamlPostBindingDecoder postDecoder,
            SamlAuthenticationTransactionService transactions,
            HardenedSamlXmlParser xmlParser,
            SamlResponseSignatureVerifier signatures,
            SamlResponseSemanticValidator semantics,
            SamlVerifiedIdentitySerializer identitySerializer,
            ObjectProvider<SamlIdentityHandoffService> handoffServices,
            Clock clock) {
        this.providers = Objects.requireNonNull(providers, "providers");
        this.postDecoder = Objects.requireNonNull(postDecoder, "postDecoder");
        this.transactions = Objects.requireNonNull(transactions, "transactions");
        this.xmlParser = Objects.requireNonNull(xmlParser, "xmlParser");
        this.signatures = Objects.requireNonNull(signatures, "signatures");
        this.semantics = Objects.requireNonNull(semantics, "semantics");
        this.identitySerializer = Objects.requireNonNull(identitySerializer, "identitySerializer");
        this.handoffServices = Objects.requireNonNull(handoffServices, "handoffServices");
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    public ProcessingResult processPostResponse(
            String authenticatedTenantId,
            String registeredProviderId,
            String browserCorrelationValue,
            byte[] rawFormBody) {
        SamlIdentityHandoffService handoffService = handoffServices.getIfAvailable();
        if (handoffService == null) {
            throw new IllegalStateException("SAML identity handoff KMS integration is not configured");
        }

        SamlProviderConfiguration provider = providers.findEnabled(
                authenticatedTenantId, registeredProviderId)
                .orElseThrow(() -> new IllegalArgumentException("SAML provider is not enabled"));

        SamlPostBindingDecoder.DecodedPost post = postDecoder.decode(rawFormBody);
        SamlAuthenticationTransaction transaction = transactions.findOutstanding(
                authenticatedTenantId,
                registeredProviderId,
                provider.version(),
                post.relayState(),
                browserCorrelationValue)
                .orElseThrow(() -> new IllegalArgumentException("SAML transaction is missing, expired or mismatched"));

        var parsedResponse = xmlParser.parseResponse(post.xml());
        VerifiedSamlResponse verifiedResponse = signatures.verify(parsedResponse, provider);
        SamlVerifiedIdentity identity = semantics.validate(
                verifiedResponse, provider, transaction, clock.instant());

        SamlAuthenticationTransaction consumed = transactions.consumeValidatedResponse(
                authenticatedTenantId,
                registeredProviderId,
                provider.version(),
                post.relayState(),
                browserCorrelationValue,
                verifiedResponse.responseEnvelope().getID(),
                verifiedResponse.verifiedAssertion().getID())
                .orElseThrow(() -> new IllegalArgumentException("SAML transaction was already consumed or provider changed"));

        if (!consumed.requestId().equals(transaction.requestId())
                || !consumed.stateDigest().equals(transaction.stateDigest())) {
            throw new IllegalStateException("Consumed SAML transaction differs from the validated transaction");
        }

        byte[] identityPayload = identitySerializer.serialize(identity);
        try {
            String handoffCode = handoffService.issue(
                    authenticatedTenantId,
                    registeredProviderId,
                    provider.version(),
                    browserCorrelationValue,
                    identityPayload);
            return new ProcessingResult(handoffCode);
        } finally {
            java.util.Arrays.fill(identityPayload, (byte) 0);
        }
    }

    public record ProcessingResult(String oneTimeHandoffCode) {
        public ProcessingResult {
            if (oneTimeHandoffCode == null || !oneTimeHandoffCode.matches("[A-Za-z0-9_-]{43}")) {
                throw new IllegalArgumentException("One-time SAML handoff code is invalid");
            }
        }
    }
}
