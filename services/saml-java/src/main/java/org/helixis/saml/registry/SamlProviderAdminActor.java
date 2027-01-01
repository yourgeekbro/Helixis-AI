package org.helixis.saml.registry;

import java.time.Instant;
import java.util.Objects;

/**
 * Verified application actor context supplied by the trusted control-plane
 * adapter after session, tenant membership, permission and MFA verification.
 * Never construct this value from request body fields.
 */
public record SamlProviderAdminActor(
        String tenantId,
        String membershipId,
        String issuer,
        String subject,
        Instant mfaAuthenticatedAt,
        MfaMethod mfaMethod,
        String rationale) {

    public SamlProviderAdminActor {
        tenantId = require(tenantId, "tenantId", 128);
        membershipId = require(membershipId, "membershipId", 128);
        issuer = require(issuer, "issuer", 512);
        subject = require(subject, "subject", 512);
        Objects.requireNonNull(mfaAuthenticatedAt, "mfaAuthenticatedAt");
        Objects.requireNonNull(mfaMethod, "mfaMethod");
        rationale = require(rationale, "rationale", 2000);
        if (rationale.length() < 10) {
            throw new IllegalArgumentException("rationale must contain at least 10 characters");
        }
    }

    private static String require(String value, String field, int max) {
        if (value == null || value.isBlank() || value.length() > max) {
            throw new IllegalArgumentException(field + " is required and bounded");
        }
        return value;
    }

    public enum MfaMethod {
        TOTP,
        WEBAUTHN,
        PASSKEY
    }
}
