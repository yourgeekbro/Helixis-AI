package org.helixis.saml.protocol;

import java.util.Objects;

import org.opensaml.saml.saml2.core.Assertion;
import org.opensaml.saml.saml2.core.Response;

/**
 * The exact Assertion object selected and cryptographically covered by the
 * signature verifier. Downstream identity extraction must use this reference.
 */
public record VerifiedSamlResponse(
        Response responseEnvelope,
        Assertion verifiedAssertion,
        SignatureCoverage signatureCoverage) {

    public VerifiedSamlResponse {
        Objects.requireNonNull(responseEnvelope, "responseEnvelope");
        Objects.requireNonNull(verifiedAssertion, "verifiedAssertion");
        Objects.requireNonNull(signatureCoverage, "signatureCoverage");
    }

    public enum SignatureCoverage {
        RESPONSE_ONLY,
        ASSERTION_ONLY,
        RESPONSE_AND_ASSERTION
    }
}
