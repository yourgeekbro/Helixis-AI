package org.helixis.saml.protocol;

/**
 * Server-constructed identity result after full SAML signature and semantic
 * validation. This record carries identity only; it grants no tenant access.
 */
public record SamlVerifiedIdentity(
        String issuer,
        String subject,
        String displayName,
        String authenticatedAt,
        String expiresAt,
        String assuranceLevel) {}
