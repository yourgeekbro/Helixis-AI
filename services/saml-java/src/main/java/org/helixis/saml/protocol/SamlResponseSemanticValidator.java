package org.helixis.saml.protocol;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Objects;

import org.helixis.saml.registry.SamlAuthenticationTransaction;
import org.helixis.saml.registry.SamlProviderConfiguration;
import org.opensaml.saml.common.SAMLVersion;
import org.opensaml.saml.saml2.core.Assertion;
import org.opensaml.saml.saml2.core.AudienceRestriction;
import org.opensaml.saml.saml2.core.AuthnContext;
import org.opensaml.saml.saml2.core.AuthnContextClassRef;
import org.opensaml.saml.saml2.core.AuthnStatement;
import org.opensaml.saml.saml2.core.NameID;
import org.opensaml.saml.saml2.core.Response;
import org.opensaml.saml.saml2.core.Subject;
import org.opensaml.saml.saml2.core.SubjectConfirmation;
import org.opensaml.saml.saml2.core.SubjectConfirmationData;
import org.springframework.stereotype.Component;

/**
 * Validates signed and consistency-only SAML fields against the exact
 * server-held transaction and institution-controlled provider registration.
 */
@Component
public final class SamlResponseSemanticValidator {

    private static final Duration CLOCK_SKEW = Duration.ofMinutes(2);
    private static final Duration MAX_ASSERTION_WINDOW = Duration.ofMinutes(10);
    private static final String STATUS_SUCCESS = "urn:oasis:names:tc:SAML:2.0:status:Success";
    private static final String BEARER_CONFIRMATION = "urn:oasis:names:tc:SAML:2.0:cm:bearer";
    private static final String NAMEID_UNSPECIFIED =
            "urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified";
    private static final String NAMEID_PERSISTENT =
            "urn:oasis:names:tc:SAML:2.0:nameid-format:persistent";
    private static final String ISSUER_ENTITY =
            "urn:oasis:names:tc:SAML:2.0:nameid-format:entity";

    public SamlVerifiedIdentity validate(
            VerifiedSamlResponse verified,
            SamlProviderConfiguration provider,
            SamlAuthenticationTransaction transaction,
            Instant now) {
        Objects.requireNonNull(verified, "verified");
        Objects.requireNonNull(provider, "provider");
        Objects.requireNonNull(transaction, "transaction");
        Objects.requireNonNull(now, "now");

        Response response = verified.responseEnvelope();
        Assertion assertion = verified.verifiedAssertion();
        if (response.getAssertions().size() != 1 || response.getAssertions().getFirst() != assertion) {
            throw invalid("Verified Assertion is not the exact single Assertion in the Response");
        }
        requireTransactionBinding(provider, transaction, now);
        // In Assertion-only mode these Response fields are rejection-only
        // consistency checks. A matching unsigned envelope never establishes
        // identity or request correlation.
        requireResponseEnvelopeConsistency(response, provider, transaction, now);
        requireAssertionIssuer(assertion, provider);
        requireAssertionTimes(assertion, transaction, now);

        Subject subject = assertion.getSubject();
        if (subject == null || subject.getNameID() == null
                || subject.getEncryptedID() != null || subject.getBaseID() != null) {
            throw invalid("Assertion must contain one plaintext NameID and no encrypted or alternate subject identifier");
        }
        NameID nameId = subject.getNameID();
        String nameIdFormat = nameId.getFormat() == null ? NAMEID_UNSPECIFIED : nameId.getFormat();
        if (!provider.allowedNameIdFormats().contains(nameIdFormat)
                || (!NAMEID_UNSPECIFIED.equals(nameIdFormat) && !NAMEID_PERSISTENT.equals(nameIdFormat))) {
            throw invalid("NameID format is not approved or is transient");
        }
        String nameIdValue = requireSafeValue(nameId.getValue(), "NameID value", 512);
        String nameQualifier = optionalSafeValue(nameId.getNameQualifier(), "NameQualifier", 512);
        String spNameQualifier = optionalSafeValue(nameId.getSPNameQualifier(), "SPNameQualifier", 512);
        String spProvidedId = optionalSafeValue(nameId.getSPProvidedID(), "SPProvidedID", 512);

        requireBearerSubjectConfirmation(subject, provider, transaction, assertion.getConditions(), now);
        Instant authnInstant = validateAuthenticationStatement(assertion, provider, now);
        Instant expiresAt = calculateIdentityExpiry(assertion, subject, provider, authnInstant, now);
        validateAuthnContext(assertion);

        // No institution-approved display-attribute mapping exists yet. Use the
        // explicit stable fallback; NameID remains identity material, not a display claim.
        return new SamlVerifiedIdentity(
                assertion.getIssuer().getValue(),
                canonicalSubject(nameIdFormat, nameQualifier, spNameQualifier, spProvidedId, nameIdValue),
                "Federated user",
                authnInstant.toString(),
                expiresAt.toString(),
                null);
    }

    private static void requireTransactionBinding(
            SamlProviderConfiguration provider,
            SamlAuthenticationTransaction transaction,
            Instant now) {
        if (!provider.tenantId().equals(transaction.tenantId())
                || !provider.providerId().equals(transaction.providerId())
                || provider.version() != transaction.providerVersion()
                || !provider.spEntityId().equals(transaction.spEntityId())
                || !provider.assertionConsumerServiceUrl().equals(transaction.acsUrl())
                || !now.isBefore(transaction.expiresAt())) {
            throw invalid("SAML callback does not match a current provider-bound transaction");
        }
    }

    private static void requireResponseEnvelopeConsistency(
            Response response,
            SamlProviderConfiguration provider,
            SamlAuthenticationTransaction transaction,
            Instant now) {
        if (!SAMLVersion.VERSION_20.equals(response.getVersion())) {
            throw invalid("Response must use SAML 2.0");
        }
        requireSafeValue(response.getID(), "Response ID", 256);
        requireIssuer(response.getIssuer(), provider.idpEntityId(), "Response Issuer");
        if (!STATUS_SUCCESS.equals(response.getStatus() == null
                || response.getStatus().getStatusCode() == null
                ? null : response.getStatus().getStatusCode().getValue())) {
            throw invalid("Response status is not Success");
        }
        if (!provider.assertionConsumerServiceUrl().toString().equals(response.getDestination())) {
            throw invalid("Response Destination does not match the registered ACS");
        }
        if (!transaction.requestId().equals(response.getInResponseTo())) {
            throw invalid("Response InResponseTo does not match the outstanding AuthnRequest");
        }
        requireWithinTransactionWindow(response.getIssueInstant(), transaction, now, "Response IssueInstant");
    }

    private static void requireAssertionIssuer(
            Assertion assertion, SamlProviderConfiguration provider) {
        if (!SAMLVersion.VERSION_20.equals(assertion.getVersion())) {
            throw invalid("Assertion must use SAML 2.0");
        }
        requireSafeValue(assertion.getID(), "Assertion ID", 256);
        requireIssuer(assertion.getIssuer(), provider.idpEntityId(), "Assertion Issuer");
    }

    private static void requireIssuer(
            org.opensaml.saml.saml2.core.Issuer issuer,
            String expectedEntityId,
            String field) {
        if (issuer == null || !expectedEntityId.equals(issuer.getValue())) {
            throw invalid(field + " does not match the configured IdP entity ID");
        }
        if (issuer.getFormat() != null && !ISSUER_ENTITY.equals(issuer.getFormat())) {
            throw invalid(field + " must use the entity NameID format");
        }
    }

    private static void requireAssertionTimes(
            Assertion assertion, SamlAuthenticationTransaction transaction, Instant now) {
        requireWithinTransactionWindow(assertion.getIssueInstant(), transaction, now, "Assertion IssueInstant");
        if (assertion.getConditions() == null
                || assertion.getConditions().getNotBefore() == null
                || assertion.getConditions().getNotOnOrAfter() == null) {
            throw invalid("Assertion Conditions must have bounded NotBefore and NotOnOrAfter");
        }
        Instant notBefore = assertion.getConditions().getNotBefore();
        Instant notOnOrAfter = assertion.getConditions().getNotOnOrAfter();
        if (!notOnOrAfter.isAfter(notBefore)
                || notBefore.isAfter(now.plus(CLOCK_SKEW))
                || !notOnOrAfter.isAfter(now.minus(CLOCK_SKEW))
                || Duration.between(notBefore, notOnOrAfter).compareTo(MAX_ASSERTION_WINDOW) > 0) {
            throw invalid("Assertion Conditions are outside the allowed time window");
        }

        List<AudienceRestriction> restrictions = assertion.getConditions().getAudienceRestrictions();
        if (restrictions.size() != 1 || restrictions.getFirst().getAudiences().size() != 1) {
            throw invalid("Assertion must contain exactly one AudienceRestriction and one Audience");
        }
    }

    private static void requireBearerSubjectConfirmation(
            Subject subject,
            SamlProviderConfiguration provider,
            SamlAuthenticationTransaction transaction,
            org.opensaml.saml.saml2.core.Conditions conditions,
            Instant now) {
        if (subject.getSubjectConfirmations().size() != 1) {
            throw invalid("Assertion must contain exactly one SubjectConfirmation");
        }
        SubjectConfirmation confirmation = subject.getSubjectConfirmations().getFirst();
        if (!BEARER_CONFIRMATION.equals(confirmation.getMethod())) {
            throw invalid("SubjectConfirmation must use Bearer");
        }
        SubjectConfirmationData data = confirmation.getSubjectConfirmationData();
        if (data == null
                || !provider.assertionConsumerServiceUrl().toString().equals(data.getRecipient())
                || !transaction.requestId().equals(data.getInResponseTo())
                || data.getNotOnOrAfter() == null
                || !data.getNotOnOrAfter().isAfter(now.minus(CLOCK_SKEW))) {
            throw invalid("Bearer SubjectConfirmationData does not match the transaction and ACS");
        }
        if (data.getNotOnOrAfter().isAfter(conditions.getNotOnOrAfter())) {
            throw invalid("SubjectConfirmationData outlives Assertion Conditions");
        }
        String audience = conditions.getAudienceRestrictions().getFirst()
                .getAudiences().getFirst().getURI();
        if (!provider.spEntityId().equals(audience)) {
            throw invalid("Assertion Audience does not match the registered SP entity ID");
        }
    }

    private static Instant validateAuthenticationStatement(
            Assertion assertion, SamlProviderConfiguration provider, Instant now) {
        if (assertion.getAuthnStatements().size() != 1) {
            throw invalid("Assertion must contain exactly one AuthnStatement");
        }
        AuthnStatement statement = assertion.getAuthnStatements().getFirst();
        Instant authnInstant = statement.getAuthnInstant();
        if (authnInstant == null
                || authnInstant.isAfter(now.plus(CLOCK_SKEW))
                || authnInstant.isAfter(assertion.getIssueInstant().plus(CLOCK_SKEW))
                || authnInstant.isBefore(now.minus(provider.maxAuthenticationAge()).minus(CLOCK_SKEW))) {
            throw invalid("Authentication instant is outside the provider's maximum authentication age");
        }
        if (statement.getSessionNotOnOrAfter() != null
                && !statement.getSessionNotOnOrAfter().isAfter(now.minus(CLOCK_SKEW))) {
            throw invalid("SAML authentication session has expired");
        }
        return authnInstant;
    }

    private static void validateAuthnContext(Assertion assertion) {
        AuthnStatement statement = assertion.getAuthnStatements().getFirst();
        AuthnContext context = statement.getAuthnContext();
        if (context == null || context.getAuthnContextClassRef() == null
                || context.getAuthContextDecl() != null
                || context.getAuthnContextDeclRef() != null) {
            throw invalid("AuthnContext must contain exactly one AuthnContextClassRef");
        }
        AuthnContextClassRef classRef = context.getAuthnContextClassRef();
        requireSafeValue(classRef.getURI(), "AuthnContextClassRef", 512);
        // Assurance is omitted until an institution-approved class-ref mapping exists.
    }

    private static Instant calculateIdentityExpiry(
            Assertion assertion,
            Subject subject,
            SamlProviderConfiguration provider,
            Instant authnInstant,
            Instant now) {
        Instant expiry = assertion.getConditions().getNotOnOrAfter();
        Instant confirmationExpiry = subject.getSubjectConfirmations().getFirst()
                .getSubjectConfirmationData().getNotOnOrAfter();
        if (confirmationExpiry.isBefore(expiry)) {
            expiry = confirmationExpiry;
        }
        Instant sessionExpiry = assertion.getAuthnStatements().getFirst().getSessionNotOnOrAfter();
        if (sessionExpiry != null && sessionExpiry.isBefore(expiry)) {
            expiry = sessionExpiry;
        }
        Instant maximumAuthenticationExpiry = authnInstant.plus(provider.maxAuthenticationAge());
        if (maximumAuthenticationExpiry.isBefore(expiry)) {
            expiry = maximumAuthenticationExpiry;
        }
        if (!expiry.isAfter(now)) {
            throw invalid("Validated SAML identity is already expired");
        }
        return expiry;
    }

    private static void requireWithinTransactionWindow(
            Instant value,
            SamlAuthenticationTransaction transaction,
            Instant now,
            String field) {
        if (value == null || value.isAfter(now.plus(CLOCK_SKEW))
                || value.isBefore(transaction.createdAt().minus(CLOCK_SKEW))) {
            throw invalid(field + " is outside the outstanding transaction window");
        }
    }

    private static String canonicalSubject(
            String format, String nameQualifier, String spNameQualifier,
            String spProvidedId, String value) {
        try {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (DataOutputStream output = new DataOutputStream(bytes)) {
                writeField(output, "saml-nameid-v1");
                writeField(output, format);
                writeField(output, nameQualifier);
                writeField(output, spNameQualifier);
                writeField(output, spProvidedId);
                writeField(output, value);
            }
            String subject = "saml-nameid-v1:"
                    + Base64.getUrlEncoder().withoutPadding().encodeToString(bytes.toByteArray());
            if (subject.length() > 512) {
                throw invalid("Canonical NameID subject exceeds the Helixis identity limit");
            }
            return subject;
        } catch (java.io.IOException impossible) {
            throw new IllegalStateException("Unable to derive deterministic SAML subject", impossible);
        }
    }

    private static void writeField(DataOutputStream output, String value) throws java.io.IOException {
        byte[] encoded = value.getBytes(StandardCharsets.UTF_8);
        output.writeInt(encoded.length);
        output.write(encoded);
    }

    private static String requireSafeValue(String value, String field, int maxLength) {
        if (value == null || value.isBlank() || value.length() > maxLength
                || value.codePoints().anyMatch(Character::isISOControl)) {
            throw invalid(field + " is empty, oversized or contains control characters");
        }
        return value;
    }

    private static String optionalSafeValue(String value, String field, int maxLength) {
        if (value == null) {
            return "";
        }
        return requireSafeValue(value, field, maxLength);
    }

    private static IllegalArgumentException invalid(String message) {
        return new IllegalArgumentException(message);
    }
}
