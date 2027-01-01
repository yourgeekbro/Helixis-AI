# Proposed Java SAML service boundary

**Status:** Owner-authorized application implementation present; production validation and independent human security review pending  
**Date:** 2027-01-01  
**Related contract:** P88, in docs/saml-federation-architecture.md

## 1. Purpose and non-decision

This document proposes a separately deployable Java Service Provider component using Spring Security SAML support and OpenSAML. It defines a candidate boundary between the existing Next.js Helixis application and a possible Java SAML service.

This is an alternative implementation topology under evaluation. It does not select or approve Spring Security/OpenSAML, authorize production implementation, add a SAML runtime, create a database migration, or enable an institutional identity provider. The P88 protocol and security requirements remain authoritative. P89.2 no-go/not-approved findings for Node-SAML 5.3.0 and samlify 2.15.1 remain unchanged.

The Spring/OpenSAML evidence is currently an isolated local proof harness, not a runnable HTTP service. The independent reviewer must decide whether this technology and topology are suitable for a bounded service implementation.

## 2. Existing Helixis integration points verified

The current repository already defines the relevant application-side identity and session seam:

- lib/server/auth/contracts.ts defines VerifiedIdentity using issuer, subject, displayName, authenticatedAt and expiresAt, with optional assurance and contact attributes.
- app/api/auth/oidc/start/[tenantId]/[providerId]/route.ts resolves the exact tenant/provider OIDC registration and starts provider-specific authentication.
- app/api/auth/oidc/callback/[tenantId]/[providerId]/route.ts validates the provider callback, receives a VerifiedIdentity, calls PostgresAuthRepository.createSession(), and sets the existing HttpOnly/Secure/SameSite=Lax Helixis session cookie.
- lib/server/auth/postgres-auth-runtime.ts provides the existing PostgreSQL authentication repository runtime.
- lib/server/auth/organization-access.ts resolves the current identity against Helixis-owned organization membership, status, roles and permissions.

These paths are reference points, not SAML implementation. The OIDC flow and its tables/routes must remain unchanged.

The current OIDC registry is protocol-specific. SAML must have a separately modelled provider registration and must not place SAML metadata, certificates or policy into helixis_oidc_provider_registrations.

## 3. Component responsibilities

| Component | Owns | Must not own |
|---|---|---|
| Browser | Sign-in navigation and protocol form submission | Trusted identity, tenant authorization, roles or reusable tokens |
| Next.js application | Institution/provider selection, bounded ACS ingress facade, browser correlation cookie, private Java calls, identity handoff consumption, Helixis session creation | XMLDSig verification or extraction of identity from raw SAML XML |
| Java SAML service | SAML AuthnRequest and Response processing, trusted provider configuration resolution, signature and profile validation, request correlation, response/assertion replay prevention, one-time handoff issuance | Helixis account creation, memberships, facility grants, roles, clinical permissions or application sessions |
| SAML provider registry | Institution-controlled IdP/SP identifiers, ACS, pinned signing certificates, policy and versioned lifecycle | Runtime trust derived from a browser parameter or unreviewed metadata refresh |
| Helixis session and authorization services | Shared personal session, membership resolution, facility scope and capabilities | Authorization inferred from SAML attributes or groups |

The Java component is a protocol adapter. A successful SAML exchange proves a personal identity only. Next.js remains the only component that creates a Helixis session, and the existing Helixis authorization model remains authoritative.

## 4. Proposed request and callback topology

The following is the default topology proposed for review. It deliberately keeps the browser-facing ACS URL on the Helixis application origin so that the existing application can bind the callback to a browser-started transaction. The Next.js route is a byte-preserving ingress facade; it must not parse, normalize, log or make trust decisions from the SAML XML.

1. The browser navigates to GET /api/auth/saml/start/{tenantId}/{providerId}. Next.js treats the path values only as selectors and resolves an enabled, institution-approved SAML registration using server-side data.
2. Next.js creates a cryptographically random browser-correlation value and sets a short-lived host-only cookie named __Host-helixis-saml-init. The cookie is Secure, HttpOnly, Path=/ and SameSite=None because the SAML HTTP-POST callback is a cross-site POST. The cookie value is never used as an identity or session credential.
3. Next.js calls the private Java endpoint POST /internal/v1/saml/requests over mutually authenticated TLS. The request includes the exact tenant ID, provider ID, provider configuration version, configured ACS URL and browser-correlation value. The Java service independently resolves the approved provider record and verifies that the supplied context agrees with it; it does not accept caller-supplied IdP metadata, certificates, ACS destinations or algorithm policy.
4. The Java service creates and persists an SP-initiated transaction, generates the AuthnRequest and opaque RelayState, and returns only the institution IdP redirect URI and the protocol values needed to complete the redirect. Next.js redirects the browser to the registered IdP endpoint.
5. The IdP submits the SAML Response using HTTP-POST to the exact configured ACS URL, proposed as POST /api/auth/saml/acs/{tenantId}/{providerId}. The browser sends the short-lived correlation cookie. The ingress layer enforces the raw form-body size and deadline before buffering; the Next.js route forwards the original form body and correlation value to the private Java endpoint without decoding or parsing the SAMLResponse field.
6. The Java service decodes and parses the message under explicit bounds, resolves the outstanding transaction from server-held state, verifies the exact provider configuration version, enforces the P88 signature and assertion rules, checks the browser correlation binding, and atomically consumes the request while recording the Response and Assertion replay identifiers.
7. Only after all checks succeed does the Java service create a short-lived, opaque, single-use identity handoff. The private validation response to Next.js contains the opaque handoff code, not the identity or SAML XML.
8. Next.js immediately calls POST /internal/v1/saml/handoffs/consume over mTLS with the code, expected tenant/provider/version and the browser-correlation value. The Java service verifies caller identity and bindings, atomically consumes the handoff, and returns a server-to-server identity envelope.
9. Next.js checks that the returned tenant/provider/version matches the callback route and current approved registration state. It constructs the shared VerifiedIdentity object from the authenticated envelope, then uses the existing PostgreSQL authentication repository to create the Helixis session and set the existing secure session cookie. It does not create a membership or any tenant/facility/clinical grant.
10. The Next.js route clears the short-lived SAML initiation cookie on both success and failure. Failure at any step produces no authenticated session. A user must restart login after an ambiguous timeout or consumed transaction; retry must never create a second success.

The route names and endpoint boundaries in this design are now implemented in the Java private protocol controller and the Next.js SAML start/ACS routes. The protocol API remains disabled by default and requires mTLS workload authentication. Reviewers may still require changes before production use if browser, proxy, cookie or Spring Security deployment constraints make this topology unsafe.

## 5. Trust and provider configuration

A new SAML-specific provider registry is required. It should be institution-controlled, disabled by default, tenant/provider scoped and versioned. A provider record must bind at least:

- tenant ID, provider ID, display name, enabled/disabled state and immutable configuration version;
- exact IdP entity ID and SP entity ID;
- exact ACS URL and supported bindings;
- the institution-approved IdP signing certificate set and certificate fingerprints, including explicit validity and rollover state;
- approved NameID formats and deterministic subject mapping policy;
- fixed signature, digest, canonicalization and transform allowlists from P88;
- clock-skew and authentication-age limits;
- AuthnContext/assurance mapping policy, if used;
- AuthnRequest signing requirements and references to externally managed private keys, if required by the institution.

The browser may select only an existing tenant/provider pair. Login must not retrieve arbitrary metadata URLs, accept a certificate from the SAML response, infer the IdP from an untrusted issuer, or silently adopt a refreshed certificate. Metadata import/preflight is an administrative operation; a new certificate becomes trusted only through a reviewed, versioned approval and audit lifecycle.

Provider registration must reuse the existing Helixis institution-administration principles: active tenant authority, required recent MFA for sensitive changes, separation of proposer and approver where required, immutable events and explicit enablement. No SAML schema or administration route is created by this proposal.

## 6. Durable protocol state

The Java service requires durable shared storage. In-memory state is insufficient for multi-instance deployment, restart recovery or concurrent callback control.

Proposed logical records (names are illustrative; no migration is authorized):

- Authentication transaction: request ID, RelayState digest, tenant/provider/version, SP entity ID, ACS URL, creation/expiry, browser-correlation digest and one-time consume state.
- Replay identifiers: tenant/provider/version, identifier type (Response or Assertion), identifier digest, observed time and expiry. Database uniqueness constraints and one transaction must ensure that the request is consumed and both identifiers are recorded atomically.
- Identity handoff: handoff-code digest, tenant/provider/version, browser-correlation digest, encrypted VerifiedIdentity payload, creation/expiry and one-time consume state.

Store digests rather than raw browser correlation values or handoff codes. Encrypt identity material at rest using institution-approved authenticated encryption and managed, rotatable keys. Do not persist raw SAML Response XML unless a separately approved, strictly minimized forensic requirement exists. Never log NameID, attributes, raw SAML, certificates containing private material, RelayState, cookies, handoff codes or secret values.

Pre-authentication records cannot depend on a previously authenticated tenant session. Use a narrowly privileged service database role and exact tenant/provider predicates; review the required RLS and grants explicitly. Do not use a superuser, table-owner or BYPASSRLS runtime role. Cleanup must not race with consume operations.

## 7. Private service boundary

Proposed private endpoints:

| Method and path | Purpose |
|---|---|
| POST /internal/v1/saml/requests | Resolve a registered provider and create an AuthnRequest transaction |
| POST /internal/v1/saml/responses/validate | Validate bounded raw POST form data and issue an opaque handoff code |
| POST /internal/v1/saml/handoffs/consume | Atomically consume a handoff and return VerifiedIdentity plus immutable provider binding |

All three endpoints are service-to-service only, protected by mTLS and workload identity. The Java service has no public generic identity endpoint. The application must not accept an identity envelope from a browser, query string, arbitrary webhook or caller lacking the approved workload identity.

Health endpoints must disclose no secrets, provider metadata or tenant information. Public ingress must be limited to the required SAML flow; administration and handoff endpoints must not be Internet-accessible.

## 8. Session and authorization boundary

The Java service does not create a Spring Security browser session as the Helixis session and must not leave a second, independently authoritative application session behind. The intended output is a one-time identity handoff.

Next.js validates the handoff envelope and calls the existing session repository. The browser receives only the existing Helixis session cookie. Subsequent requests continue to resolve active organization membership, facility scope and permissions from Helixis-controlled records.

The identity pair remains issuer plus subject. For SAML, issuer is the exact validated IdP entity ID. Subject is a deterministic, collision-safe canonical representation of the validated NameID value, format and applicable qualifiers. Email, UPN, display name, groups and arbitrary attributes are not identity keys and do not auto-link accounts. SAML attributes never create memberships or permissions.

## 9. Failure and availability rules

- Invalid, expired, replayed, uncorrelated, cross-tenant or structurally ambiguous messages fail closed.
- Provider disabled/version changed/certificate revoked after request initiation causes rejection according to an explicit transaction invalidation policy.
- If handoff consumption succeeds but Next.js session persistence fails, no retry may recreate the same handoff. Require a new SP-initiated login.
- Java service, database, KMS, registry or mTLS failures must not cause fallback to an unverified identity or a less strict validator.
- Error responses to the browser are generic and do not reveal whether an issuer, subject, tenant or provider exists.
- Rate limits, ingress body caps, XML byte/depth/node limits and bounded processing time are enforced at the appropriate network and parser boundaries.

## 10. Decisions required before implementation

1. Deployment target, network topology, Java runtime and supported Spring Boot/Spring Framework baseline.
2. Whether the Java service reads a SAML-only registry through a restricted PostgreSQL role or obtains immutable configuration snapshots through a private Helixis control-plane API.
3. SAML provider schema, admin lifecycle, two-person approval and certificate rollover workflow.
4. Exact Next.js ACS proxy behavior, raw body streaming limit and browser compatibility of the SameSite=None correlation cookie.
5. Durable transaction/replay/handoff schema, encryption-key ownership, retention and recovery model.
6. Workload identity/mTLS provisioning, rotation, incident response and service availability objectives.
7. Exact identity NameID canonicalization bounds and compatibility with the existing identity/session storage contract.
8. Session expiry relationship to Assertion validity and the institution's maximum authentication age.
9. Whether the Spring Security SAML filter chain can be safely adapted to this stateless handoff boundary, or whether a custom integration around the provider is required.

The remaining items are production and institutional approval gates. Application implementation has proceeded under the owner authorization in §12; unresolved deployment, workload identity and institutional trust decisions remain launch blockers.

## 11. Explicit non-scope

This proposal does not implement or approve IdP-initiated SSO, Artifact/SOAP/ECP, POST-SimpleSign, Single Logout, encrypted assertions, JIT provisioning, email-based account linking, SAML group-to-role mapping, live institutional IdP access, clinical data access or production enablement.

OIDC behavior and the current application OIDC routes remain unchanged.


## 12. Owner authorization and implementation status

**Status:** OWNER-AUTHORIZED FOR IMPLEMENTATION — SECURITY VALIDATION PENDING

The project owner has authorized implementation of the planned Java SAML service and superseded prior candidate NO-GO/NOT-APPROVED dispositions as implementation blockers. Consolidated testing is scheduled after implementation completion; independent testing/review remains required before launch.

This authorization changes project priority and delivery sequence. It does not claim that unperformed validation has passed. The Java service remains a protocol adapter and must not create Helixis sessions or authorization grants. Next.js remains responsible for consuming the authenticated handoff and creating the existing Helixis session. Existing OIDC behavior remains unchanged.


## 13. Application implementation status — 2027-01-01

The repository now contains the Java service implementation and Next.js application seam described by this design. The Java controller exposes private request creation, raw HTTP-POST Response validation and one-time handoff consumption. The Next.js start route creates the short-lived browser-correlation cookie; the ACS route bounds and forwards the original form body, consumes the opaque code over mTLS, validates tenant/provider/version and SP/ACS bindings, constructs the existing VerifiedIdentity contract and creates a web session through the existing PostgreSQL auth repository.

The Java workload-authentication filter is registered at the explicit Spring Security filter-chain position for `/internal/v1/saml/**`; the protocol routes require the protocol workload authority. The filter checks a valid client certificate, digitalSignature key usage, TLS client-auth EKU and the exact configured URI SAN. Its servlet-container registration is disabled so it cannot run outside the SecurityContext established by the security chain. The service remains stateless and denies unlisted routes. Protocol API settings have explicit disabled defaults and a bounded form-body limit.

The handoff ciphertext is stored using AES-256-GCM; the associated data includes handoff digest, tenant/provider/version, AuthnRequest, SP entity ID, ACS URL, browser-correlation digest and key reference. The wrapped data key is managed only through the provider-neutral `SamlDataKeyWrappingProvider` interface. Each wrap/unwrap operation carries tenant, provider, provider version and the `IDENTITY_HANDOFF` purpose; the returned opaque reference identifies the immutable key version used for later unwrap. No approved institution key adapter, production mTLS trust material or live IdP is configured. Handoff crypto activates only when crypto is explicitly enabled and an approved data-key wrapping provider bean is supplied; without it, handoff remains unavailable/fail closed.

The existing PostgreSQL session repository limits session expiry to the earlier of its configured TTL and the verified identity expiry. Session creation does not establish tenant membership, facility scope, roles, product permissions or clinical access. Helixis authorization remains separate, and OIDC is unchanged.

Automated Java, Node, PostgreSQL and migration checks are tracked against exact immutable PR heads. Passing automation is evidence for code/test behavior, not institutional interoperability, independent human security review or production approval. SAML and the private protocol API remain disabled by default.


## P94.1 — scope-bound handoff data-key wrapping

The prior wrapper exposed an unscoped global current-key lookup. That shape could not let an adapter enforce a tenant/provider-specific wrapping policy without hidden process-global assumptions. The replacement `SamlDataKeyWrappingProvider` receives an explicit `SamlDataKeyWrappingContext` for every operation. The context is validated and binds tenant ID, provider ID, immutable provider configuration version and the `IDENTITY_HANDOFF` purpose.

Wrapping returns a `SamlWrappedDataKey`: an opaque immutable key-version reference and bounded wrapped data-key bytes. The existing `encryption_key_id` storage field contains that reference; no migration is needed. Unwrap receives the exact stored reference and the same context. A production adapter must reject unknown, revoked, unavailable, wrong-scope or wrong-version references and must never resolve a mutable alias or current-key fallback.

The fail-closed implementation rejects wrap and unwrap. The conditional Spring configuration still requires explicit crypto enablement and an institution-provided adapter. Synthetic RSA wrappers are limited to tests and are not a production recommendation. No backend, key hierarchy, isolation unit, vendor, SDK, secret reference, IAM policy, ARN or cloud deployment assumption is selected.


## 14. P94.2 institutional key-custody decision record

Before any production cryptographic adapter is proposed, the institution must complete [P94.2 — Institutional SAML key-custody and lifecycle decision record](saml-institutional-key-custody-decision-record.md). That record assigns role slots for the institutional key custodian, security approver, infrastructure operator, Helixis service owner/runtime operator, incident responder and audit/records owner; requires separation of duties; and leaves institution-specific names and choices blank until supplied by the institution.

The record treats SP signing, IdP verification certificates, handoff wrapping keys, transient handoff DEKs and workload mTLS credentials as separate asset classes. It captures candidate isolation scopes without selecting one, plus provisioning, activation, cryptoperiod/rotation, immutable key-reference handling, revocation, recovery, availability, audit, residency, contracts and exit requirements. All mandatory decisions and production gates are currently BLOCKED.

A specific contract-fit issue is called out: P94.1 supplies tenant ID, provider ID, immutable provider configuration version and the fixed IDENTITY_HANDOFF purpose, but no institution ID or institution-specific lifecycle API. If an institution requires an institution-wide scope spanning tenants, an authoritative mapping must be reviewed or the contract must be changed in a narrow separate milestone. Do not infer the institution boundary, add speculative purpose values, or select a vendor to conceal the gap.

P94.2 is a documentation/decision milestone only. It adds no production key backend, key provisioning, SDK, cloud/IAM/ARN/endpoint/secret configuration, migration, or SAML enablement. The fail-closed no-backend behavior remains mandatory.


## 15. P94.3 consumer-side provider conformance assurance

The application-side conformance test specification is recorded in [P94.3 — SAML handoff key-provider conformance assurance](saml-key-provider-conformance.md). The Java suite exercises the actual AES-GCM handoff cipher and verifies exact P94.1 scope propagation, immutable historical reference use after rotation, no current-key substitution after revocation, rejection of unknown references, independent GCM binding of tenant/provider/version/reference, missing-backend failure and invalid AES key-size rejection.

The in-memory providers are explicitly non-cryptographic test fixtures. They do not represent a key backend, access-control policy, custody mechanism, audit system or production wrapping algorithm. Their tests establish only consumer-side invariants. A future institution-approved adapter must supply additional tests against its exact approved configuration for its actual authorization, lifecycle, outage, concurrency, recovery and audit behavior.

P94.3 does not add a production provider, new purpose, administration/lifecycle endpoint or deployment assumption. P94.2 institutional decisions remain prerequisites to adapter design and all production gates remain BLOCKED.


## 16. P94.4 plaintext data-key buffer handling

The `SamlDataKeyWrappingProvider` contract now distinguishes a borrowed wrap input from an owned unwrap result. An adapter must not retain or mutate the borrowed plaintext DEK array, must clear any internal plaintext copy within the operation, and must return a fresh mutable 32-byte array from unwrap. Ownership of that returned array transfers to the cipher, which clears it regardless of AES-GCM success or failure.

The cipher creates its AES-256 DEK directly in its method-owned byte array and clears it after encryption. This avoids an unnecessary intermediate JCE `SecretKey` copy. Automated tests cover wrap-buffer cleanup after both success and exception and unwrap-buffer cleanup after both decryption success and authentication failure.

These controls reduce avoidable application-level key copies but cannot promise JVM/JCE-wide zeroization. A future adapter must provide its own evidence for the internal lifetime of plaintext key material in its exact implementation and runtime. No backend or institution decision is inferred, and fail-closed/default-disabled behavior remains unchanged.


## P94.5 — plaintext identity-envelope ownership

The Java handoff service owns the temporary byte array returned by SamlIdentityEnvelopeCipher.decrypt. It copies the payload into the defensive ConsumedHandoff value and zeroes the cipher-returned array in a finally block. The controller copies the record's payload into the response DTO and clears the record-owned snapshot in its own finally block. The existing Base64 JSON response contract is unchanged.

The response DTO must remain readable until Spring/Jackson serializes it. This is a deliberate final application boundary, not evidence of framework-wide zeroization. JSON serialization, HTTP buffers, JVM/JCE internals, garbage collection and diagnostics may retain copies outside application control. No complete-memory-zeroization claim is made, and the Next.js consumer requires a separately reviewed lifecycle.


## P94.6 — receiving-process plaintext buffer ownership

The Next.js SAML protocol client takes ownership of copies of the Java service's HTTP response chunks, clears those chunk copies and the assembled response-body Buffer after JSON parsing, and clears owned chunks on oversized, aborted, malformed or failed responses. The strict handoff parser clears its Base64-decoded plaintext-envelope Buffer in a finally block. The controller copies the record's payload into the response DTO and clears the record-owned snapshot in its own finally block. The ACS route clears its bounded incoming form chunks and assembled raw SAML POST Buffer after forwarding, and blanks the encoded handoff envelope property after parsing on both success and failure.

Only application-owned byte buffers and the mutable response object's encoded-envelope reference are explicitly cleared. JavaScript strings and parsed identity fields cannot be overwritten in place; runtime, TLS/HTTP, JSON/TextDecoder, V8, garbage-collection, diagnostics and downstream session persistence may create separate copies. No complete runtime zeroization is claimed. The final VerifiedIdentity remains live only for the existing session-creation call.


## P94.7 — request-side byte-buffer ownership

The Next.js ACS route does not mutate Fetch ReadableStream chunks supplied by the request runtime. It copies accepted chunks into application-owned Buffers, clears only those copies after assembling the bounded form body, and clears the assembled body after the mTLS validation call. The over-limit chunk is rejected without retaining or mutating the source chunk.

The mTLS protocol client treats caller-supplied Buffers as borrowed and never clears them. Client-owned serialized JSON bytes are cleared only after the request-write callback or terminal request close (or before submission for construction/oversize rejection). Both successful and failed calls wait for transport release before settling, so caller-owned bytes remain valid until the caller can safely clear them. Early responses do not prove that outbound writing has finished; timeout/error destroys the request but does not itself prove release.

This does not erase Node TLS/socket copies, JS strings/object values, runtime buffers or kernel/network memory. The controls reduce avoidable application-owned copies only; do not claim complete Node.js, transport or hardware zeroization.
