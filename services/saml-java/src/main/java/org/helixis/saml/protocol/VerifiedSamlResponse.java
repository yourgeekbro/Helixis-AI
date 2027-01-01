package org.helixis.saml.protocol;

import java.util.Objects;

import org.opensaml.saml.saml2.core.Assertion;
import org.opensaml.saml.saml2.core.Response;

/**
 * The exact Assertion object selected and cryptographically covered by the
 * signature verifier. Downstream identity extraction must use this reference.
 */
public final class VerifiedSamlResponse {
    private final Response responseEnvelope;
    private final Assertion verifiedAssertion;
    private final SignatureCoverage signatureCoverage;

    VerifiedSamlResponse(
            Response responseEnvelope,
            Assertion verifiedAssertion,
            SignatureCoverage signatureCoverage) {
        this.responseEnvelope = Objects.requireNonNull(responseEnvelope, "responseEnvelope");
        this.verifiedAssertion = Objects.requireNonNull(verifiedAssertion, "verifiedAssertion");
        this.signatureCoverage = Objects.requireNonNull(signatureCoverage, "signatureCoverage");
    }

    public Response responseEnvelope() {
        return responseEnvelope;
    }

    public Assertion verifiedAssertion() {
        return verifiedAssertion;
    }

    public SignatureCoverage signatureCoverage() {
        return signatureCoverage;
    }

    public enum SignatureCoverage {
        RESPONSE_ONLY,
        ASSERTION_ONLY,
        RESPONSE_AND_ASSERTION
    }
}
