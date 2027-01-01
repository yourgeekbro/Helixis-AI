package org.helixis.saml.registry;

import java.util.Optional;

/**
 * Server-side lookup port for institution-controlled SAML configuration.
 *
 * Implementations must enforce transaction-local tenant RLS using a tenant
 * identifier obtained from authenticated internal request context, not from
 * browser-controlled fields. Only enabled registrations may be returned to
 * the authentication flow.
 */
public interface SamlProviderRegistry {

    Optional<SamlProviderConfiguration> findEnabled(
            String authenticatedTenantId,
            String providerId);
}
