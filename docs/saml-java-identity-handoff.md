# SAML verified-identity handoff contract

**Status:** Java/Next.js handoff code path implemented; production key backend and independent security validation pending  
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

## 4. Implemented HTTP contract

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

The envelope is returned only to Next.js over mTLS. It is not a browser response. The implemented consume response also carries tenantId, providerId, providerVersion, authnRequestId, spEntityId and acsUrl as binding metadata. The identityEnvelopeJson byte array is serialized by the Java JSON layer as a Base64 string; it is the decrypted, fixed-schema VerifiedIdentity JSON returned over the authenticated private channel, not an encrypted blob or browser token. The AES-GCM ciphertext and wrapped data key are persisted server-side and decrypted only after successful atomic consume.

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

The existing PostgresAuthRepository.createSession() implementation resolves the session-expiry relationship: it uses the earlier of the configured web-session TTL and the VerifiedIdentity expiresAt. The Next.js ACS route passes the server-configured TTL; a SAML-authenticated session therefore cannot outlive the accepted identity expiry.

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

The HTTP endpoints, versioned envelope schema, short-lived opaque code, AES-GCM storage envelope, state-table privileges, browser-correlation cookie and existing session integration now exist in code. Remaining gates include an institution-approved key-wrapping backend, production mTLS certificate/trust-store provisioning, exact institutional NameID and assurance policy approval, operational ownership, full P88 conformance review and independent human security review. No production backend or live IdP is configured.


## 9. Implementation status addendum — 2027-01-01

The contract now has an application-level implementation:

- Java exposes private request, Response-validation and handoff-consume endpoints under `/internal/v1/saml`. Response validation returns only the opaque one-time code; the handoff consume endpoint returns the binding metadata plus the fixed-schema identity envelope.
- `SamlIdentityHandoffService` generates 256-bit random codes, persists only their SHA-256 digests, binds the handoff to tenant/provider/version, AuthnRequest, SP/ACS and browser-correlation digests, and consumes it once.
- The stored payload uses AES-256-GCM with per-handoff data keys and associated data. Key wrapping/unwrapping stays behind `SamlKmsKeyWrapper`. No approved institution adapter is configured, and there is no local fallback; the handoff service is not activated without an approved adapter.
- The Next.js ACS route forwards bounded raw form bytes, consumes the handoff through its mTLS client, validates the response bindings, constructs `VerifiedIdentity` server-side, and calls the existing session repository. The repository clamps session expiry to the identity expiry.
- The personal session does not grant organization or facility membership, roles, product permissions or clinical access. These continue to resolve independently from Helixis authorization records.
- The protocol API defaults to disabled. When explicitly enabled, the Spring Security chain requires the exact workload certificate identity; certificate validation includes trust-chain validation by the configured TLS trust store and leaf checks for validity, digitalSignature usage, clientAuth EKU and exact URI SAN.

This application implementation is not production enablement. Institution-owned cryptographic adapter selection/provisioning, mTLS identities, provider approval, independent human review and deployment authorization remain outstanding. OIDC behavior is unchanged.


## 10. Next.js envelope validation addendum — 2027-01-01

The Next.js ACS validates the mTLS consume response and its Base64-encoded `identityEnvelopeJson` through a strict server-side parser before session creation. Schema v1 contains only tenant/provider/version, SP entity ID, ACS URL and the identity fields issuer, subject, displayName, authenticatedAt, expiresAt and optional assuranceLevel. The parser uses canonical standard Base64, fatal UTF-8 decoding, exact object-key allow-lists, bounded identity fields and strict UTC ISO instant validation. Unknown claims—including groups, roles, permissions, membership/facility scope and MFA data—are rejected rather than copied or silently accepted.

The parser cross-binds the expected route tenant/provider/version and callback ACS URL to both the authenticated outer consume response and the decrypted inner envelope. It also validates the returned AuthnRequest ID and SP entity ID consistency. Any mismatch fails before `PostgresAuthRepository.createSession()` is called. The existing repository continues to cap the session expiry at the verified identity expiry.

This is a web-application boundary check in addition to Java's SAML validation, AEAD associated-data binding and one-time handoff consume. It does not establish membership or clinical authorization, enable a provider, or satisfy institutional approval or independent human security review.
