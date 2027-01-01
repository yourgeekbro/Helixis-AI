package org.helixis.saml.registry;

import java.util.Optional;

/**
 * Durable state port for SP-initiated SAML transactions, replay protection and
 * opaque identity handoffs. Implementations must use a dedicated restricted
 * protocol-state database role and tenant-local RLS context.
 */
public interface SamlProtocolStateStore {

    void createTransaction(SamlAuthenticationTransaction transaction);

    Optional<SamlAuthenticationTransaction> findOutstandingTransaction(
            String tenantId,
            String providerId,
            long providerVersion,
            String stateDigest,
            String browserCorrelationDigest);

    /**
     * Atomically consumes the outstanding RelayState transaction and inserts
     * both Response and Assertion replay digests. A duplicate replay digest
     * must roll back the delete, leaving the transaction unconsumed.
     */
    Optional<SamlAuthenticationTransaction> consumeValidatedResponse(
            String tenantId,
            String providerId,
            long providerVersion,
            String stateDigest,
            String browserCorrelationDigest,
            String responseIdDigest,
            String assertionIdDigest);

    void createHandoff(SamlEncryptedIdentityHandoff handoff);

    /** Atomically consumes a matching, unexpired, browser-bound handoff. */
    Optional<SamlEncryptedIdentityHandoff> consumeHandoff(
            String tenantId,
            String providerId,
            long providerVersion,
            String handoffCodeDigest,
            String browserCorrelationDigest);
}
