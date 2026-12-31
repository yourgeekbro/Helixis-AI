# SAML verified-identity handoff contract

**Status:** Proposed contract for independent review — not implemented  
**Date:** 2027-01-01  
**Parent design:** docs/saml-java-service-boundary.md

## 1. Purpose

The Java SAML service may establish that a SAML response satisfies the approved P88 profile. It must not create a Helixis account session or make authorization decisions. This contract defines the only proposed identity-bearing transition from the Java service to the existing Helixis Next.js server.

The handoff is server-to-server. The browser must never receive a VerifiedIdentity object, a SAML-derived session token, a reusable JWT, a raw assertion, or a handoff code intended for a private API.

## 2. Issuance conditions

The Java service may create a handoff only after it has:

1. resolved the exact enabled tenant/provider registration from trusted server-side configuration;
2. validated the exact provider configuration version used to create the AuthnRequest;
3. verified every present signature and all P88 message, assertion, algorithm, key, issuer, audience, recipient, time and structural requirements;
4. matched the signed correlation value to the outstanding server-held request transaction;
5. matched the browser-correlation digest to the value supplied by the Next.js start transaction;
6. atomically consumed the request and inserted the Response ID and Assertion ID replay records;
7. derived identity only from the exact verified Assertion or the exact Assertion covered by the verified Response.

A failure or ambiguous result creates no handoff.

## 3. Opaque handoff code

The code is generated from at least 256 bits of cryptographically secure randomness and encoded using base64url. Only a one-way digest of the code is stored. The plaintext code is returned once to the authenticated Next.js caller over mTLS and is never returned to the browser.

Proposed expiry is 60 seconds from issuance. The lifetime is configurable only within a short, reviewed upper bound; it is not a user session lifetime. The record is bound to:

- tenant ID and provider ID;
- immutable provider configuration version;
- SP entity ID and ACS URL;
- originating AuthnRequest transaction;
- browser-correlation digest;
- encrypted, minimal VerifiedIdentity payload;
- creation time, expiry and one-time consume status.

The private consume request includes the expected tenant/provider/version and browser-correlation value. The Java service verifies the authenticated caller identity, constant-time comparison of the browser-correlation digest where applicable, exact binding values, expiry and unconsumed state. Consumption is atomic across processes and database connections. A code mismatch, expired record, provider mismatch or second consume produces no identity.

The Next.js service calls consume immediately within the same callback request. It does not place the code in a redirect URL, browser form, DOM, cookie, local/session storage, analytics event or application log.

## 4. Proposed HTTP contract

### Private consume request

POST /internal/v1/saml/handoffs/consume

Content type: application/json  
Transport: mutually authenticated TLS; workload identity required.

Request fields:

| Field | Type | Meaning |
|---|---|---|
| code | string | One-time opaque handoff code |
| expectedTenantId | string | Tenant resolved by the server-side callback route |
| expectedProviderId | string | Provider resolved by the server-side callback route |
| expectedProviderVersion | integer | Version expected from the start transaction |
| browserCorrelation | string | Short-lived random value read from the HttpOnly initiation cookie |

No field in this request is sourced from SAML attributes. The tenant/provider/version fields are consistency constraints, not evidence of identity.

### Successful response envelope

The envelope is returned only to Next.js over mTLS. It is not a browser response.

    {
      "schemaVersion": 1,
      "tenantId": "institution-identifier",
      "providerId": "institution-idp",
      "providerVersion": 7,
      "spEntityId": "https://app.example.invalid/saml/sp",
      "acsUrl": "https://app.example.invalid/api/auth/saml/acs/institution-identifier/institution-idp",
      "identity": {
        "issuer": "https://idp.example.invalid/entity",
        "subject": "saml-nameid-v1:<canonical-encoded-nameid>",
        "displayName": "Institutional display name",
        "authenticatedAt": "2027-01-01T00:00:00Z",
        "expiresAt": "2027-01-01T00:05:00Z"
      }
    }

The values above are illustrative only. The example domain and person data are not real provider configuration or a real identity.

The response contains no tenant membership, facility IDs, role, capability, product grant or clinical permission. Those remain Helixis-owned authorization records.

## 5. Mapping to VerifiedIdentity

The existing Helixis contract is in lib/server/auth/contracts.ts. The SAML adapter maps only validated fields:

| VerifiedIdentity field | SAML source and rule |
|---|---|
| issuer | Exact cryptographically covered Assertion issuer, equal to configured IdP entity ID |
| subject | Versioned deterministic encoding of NameID value, NameID Format, NameQualifier, SPNameQualifier and SPProvidedID when present |
| displayName | Optional institution-approved display attribute; bounded and treated as display-only. A stable non-empty fallback must be explicitly specified |
| authenticatedAt | AuthnStatement AuthnInstant, validated for future skew and maximum authentication age |
| expiresAt | Earliest applicable expiry among Assertion Conditions, bearer SubjectConfirmationData and the configured maximum authentication-age boundary |
| assuranceLevel | Only from an exact institution-approved AuthnContextClassRef mapping; otherwise omitted |
| email | Optional bounded mapped attribute; never an identity key or account-linking key |
| emailVerified | Omitted/false unless a separate, explicit institutional attribute contract defines and independently validates its semantics |
| mfaAuthenticatedAt / mfaMethod | Omitted unless an approved AuthnContext mapping provides sufficient, documented evidence for the exact accepted MFA method |

The NameID subject encoder must be deterministic, collision-safe and versioned. It must preserve the exact validated NameID value and all applicable qualifiers; it must not normalize away distinctions. Use an unambiguous length-prefixed or canonical tuple encoding, not concatenation with a delimiter that could occur inside a field. Bound input sizes and verify that the encoded subject fits the existing database and identity contract before choosing the final representation.

If NameID is transient, absent, unsupported or incompatible with the approved identity policy, reject rather than substitute email, UPN, display name, session index or an arbitrary attribute.

## 6. Next.js acceptance rules

After consuming the handoff, Next.js must:

1. require the authenticated Java workload identity and a successful response schema/version;
2. compare tenant ID, provider ID, provider version, SP entity ID and ACS URL to the exact callback transaction and currently approved provider state;
3. validate the identity field types, bounds, issuer/subject non-emptiness and timestamp ordering;
4. reject a disabled, revoked or incompatible provider version;
5. construct the VerifiedIdentity object server-side; never deserialize it from browser-controlled input;
6. call the existing PostgresAuthRepository.createSession() path and set only the established Helixis session cookie;
7. clear the short-lived SAML initiation cookie and return a generic failure without a session if any step fails.

A successful identity handoff does not create or activate an account membership. Each later tenant/facility request continues through the existing membership and authorization resolvers.

The exact relationship between identity expiresAt and application session TTL must be explicitly resolved before implementation. The Java service must not silently extend an authentication validity window; Next.js must apply a documented session policy consistent with P88 and the existing Helixis identity contract.

## 7. Required failure and race tests

- Invalid mTLS/workload identity cannot consume or inspect a handoff.
- Wrong tenant, provider, version, SP entity ID, ACS URL or browser-correlation value is rejected.
- Expired and already-consumed codes return no identity.
- Two simultaneous consume requests using the same code produce exactly one success across independent database connections and service instances.
- Database failure during consume does not return a partially trusted identity.
- A valid SAML response cannot create a handoff when transaction consumption or either replay-record insertion fails.
- Provider disablement, certificate revocation or an incompatible version change during the login flow has deterministic fail-closed behavior.
- Handoff code, browser cookie, identity envelope and raw SAML data never appear in logs, traces, referrers, URLs or browser storage.
- A successful handoff followed by Next.js session persistence failure does not make the handoff reusable; the user must start a new login.
- VerifiedIdentity alone does not create a tenant membership, facility grant, role, capability or clinical access.

## 8. Open decisions

Before implementation, reviewers and owners must settle the final schema, code lifetime, encryption/key rotation, database privileges, browser-cookie behavior, exact NameID encoding and maximum length, assurance mappings, error taxonomy, session expiry relationship and operational ownership. No API or schema in this document currently exists.
