# P88 — SAML 2.0 federation architecture and security contract

## Purpose and decision

P88 defines the security and compatibility contract for adding SAML 2.0 Service Provider (SP)-initiated sign-in alongside the existing tenant-scoped OIDC implementation. OIDC remains supported and unchanged. SAML is a separate protocol adapter, not an OIDC mode or a reason to weaken the existing OIDC transport.

This milestone is architecture and threat-model work only. It does not add a SAML runtime, XML parser, cryptographic dependency, database migration, sign-in route, provider UI, live IdP connection or production configuration. Implementation must be a separately reviewed milestone after the contract and library choice are approved.

## Identity and authorization invariants

- A SAML assertion proves a personal identity only. It never creates or implies a Helixis organization membership, facility scope, role, product grant or clinical capability.
- The identity key remains the exact pair `(issuer, subject)`. For SAML, issuer is the validated IdP entity ID. Subject must be derived from the validated NameID value together with its format and applicable qualifiers using one documented, deterministic, collision-safe canonical encoding. Email, UPN, display name, transient attributes and group claims are never identity keys.
- Never auto-link an OIDC identity and a SAML identity by matching email or display name. Account linking requires a separate, explicit, authenticated and audited process.
- IdP attributes and groups are untrusted identity data, not Helixis authorization instructions. Only Helixis-owned membership, facility, role and permission records authorize access.
- Authentication transactions, replay protection and sessions are protocol-specific. They must not share raw protocol artifacts or bypass the existing server-side session boundary.

## Required SAML profile for the first implementation

The first implementation, if approved, should support only SP-initiated SSO using HTTP-Redirect for AuthnRequest and HTTP-POST for the SAML Response. IdP-initiated/unsolicited responses, Artifact binding, SOAP, ECP, Single Logout and IdP-initiated account provisioning are out of scope.

Each tenant/provider registration must be institution-controlled and DISABLED by default. It must bind an exact tenant ID, provider ID, IdP entity ID, SP entity ID, ACS URL, allowed response/assertion signing certificates, NameID policy, accepted bindings and clock-skew policy. The browser may select an already registered tenant/provider identifier, but must never supply an IdP entity ID, metadata URL, certificate, ACS URL or trust policy.

## XML message and cryptographic verification requirements

A production adapter must fail closed unless all applicable checks succeed.

### Initial cryptographic allowlist

The first implementation profile has a fixed allowlist. A library default, generic label such as "modern", or developer-selected interpretation is not sufficient.

- **SignatureMethod:** RSA-SHA256 only — `http://www.w3.org/2001/04/xmldsig-more#rsa-sha256`.
- **DigestMethod:** SHA-256 only — `http://www.w3.org/2001/04/xmlenc#sha256`.
- **SignedInfo CanonicalizationMethod:** Exclusive XML Canonicalization 1.0 without comments only — `http://www.w3.org/2001/10/xml-exc-c14n#`.
- **Reference Transform sequence:** exactly two transforms, in this order: Enveloped Signature — `http://www.w3.org/2000/09/xmldsig#enveloped-signature`, followed by Exclusive XML Canonicalization 1.0 without comments — `http://www.w3.org/2001/10/xml-exc-c14n#`. No parameters or additional transforms are permitted in this initial profile.
- **Signing key:** RSA public keys with a modulus of at least 2048 bits. Reject smaller keys, DSA, HMAC, unapproved elliptic-curve or other key types, unknown key encodings, and algorithm/key mismatches. A future profile may add another signature family only through an explicit P88 amendment, compatibility analysis and security review.
- **Reference target:** only one same-document reference to the exact unique ID of the permitted signed object; reject empty, external, detached, ambiguous or multiply resolved references.
- **Certificate trust:** verify using the exact institution-approved, versioned signing certificate set bound to the registered tenant/provider. Never establish trust from a certificate or key embedded in the incoming message. Validate the configured certificate's validity and key usage under the institution-approved trust policy.

Reject SHA-1, unknown algorithms, unapproved canonicalization, XPath, XPath Filter 2.0, XSLT, XPointer, custom transforms, extra transforms, unapproved transform parameters, weak keys, algorithm downgrade and any signature that does not meet every item above. Do not silently substitute a default algorithm.

The algorithm identifiers above follow the W3C XML Signature algorithm registry. The 2048-bit RSA minimum is consistent with the 112-bit minimum security-strength guidance in NIST SP 800-131A Rev. 2. References: [W3C XML Signature 1.1](https://www.w3.org/TR/xmldsig-core1/) and [NIST SP 800-131A Rev. 2](https://csrc.nist.gov/pubs/sp/800/131/a/r2/final).

### Required XML and message validation

1. Parse XML with DTDs, external entities, external schemas, XInclude and network/file resolution disabled. Enforce strict raw form-body size before form parsing, decoded XML byte size before XML parsing, nesting depth, node count, attribute count/size, transform count and bounded processing. Reject malformed XML, ambiguous/multiple assertions and unexpected XML structures.
2. Verify signatures using a maintained, security-reviewed SAML implementation. Never implement XML canonicalization, signature transforms or signature verification by hand. Use the exact pinned certificate set above and the library's verified-node result; do not re-query arbitrary document nodes after verification.
3. Require exactly one Assertion in the accepted Response. Reject duplicate IDs, multiple/ambiguous signatures, unexpected signature placement, wrapping, external references, and any attempt to make the library verify one node while the application consumes another.
4. Validate the IdP issuer from the cryptographically covered Assertion against the exact configured IdP entity ID. Validate the SP audience from the covered Assertion against the exact configured SP entity ID. Validate the bearer SubjectConfirmation method, Recipient, time bounds and all applicable subject conditions.
5. Validate `NotBefore`, `NotOnOrAfter`, `IssueInstant`, authentication instant and maximum authentication age with a small, configured clock-skew allowance. Reject expired, future-dated or otherwise out-of-window messages.

### Signature coverage and authenticated-field policy

At least one valid signature must cryptographically cover the **exact Assertion node consumed by Helixis**. The initial profile accepts either of these two forms:

1. **Directly signed Assertion:** the Assertion contains a valid signature whose sole same-document reference resolves to that exact Assertion ID. The verifier must return that exact verified Assertion, and identity, issuer, subject, audience, conditions, authentication statement, bearer Recipient and `SubjectConfirmationData.InResponseTo` must be extracted only from that verified node.
2. **Signed Response:** the Response contains a valid signature whose sole same-document reference resolves to the exact Response ID. The verified Response must cover the entire Response element, including the single exact Assertion consumed by Helixis. Response-level fields may be relied upon only after this exact Response is verified.

A Response signature is not additionally mandatory when the exact Assertion is independently signed and verified. An Assertion signature is not additionally mandatory when a verified Response signature covers the complete Response and the exact Assertion within it.

If both Response and Assertion signatures are present, **every present signature must independently pass the complete certificate, algorithm, reference-target and signature-validation policy** and target only its permitted exact object. Reject an invalid, unexpected, extra, ambiguous or improperly targeted signature. Never ignore a bad additional signature or fall back to another signature that happens to verify.

When only the Assertion is signed, the Response envelope is unauthenticated. In that mode:

- The Response-level `InResponseTo`, `Destination`, `Issuer` and `Status` are not cryptographic proof and must never be used as the source of identity, trust, transaction correlation, tenant/provider selection or authorization.
- The signed Assertion's bearer `SubjectConfirmationData.InResponseTo` must exactly match the outstanding server-held AuthnRequest transaction. Its signed `Recipient` must exactly match the registered ACS URL. The Assertion's signed `Issuer` and `Audience` must match the institution-configured IdP and SP values.
- Response-level `Destination` and `InResponseTo` must be present and match the registered ACS and the signed Assertion's correlation value as fail-closed consistency checks. Because they are unsigned in this mode, matching values do not authenticate the envelope and they do not replace the signed Assertion checks.
- Require a success Response status as a fail-closed profile consistency check, but do not treat the unsigned status as positive authentication evidence. It cannot override any failed signature, Assertion, issuer, audience, recipient, time or transaction check.

When the Response is signed, Response-level fields may be relied upon only because they are included in the exact verified Response. In either signature mode, callback tenant/provider context must come from the server-held transaction and institution-controlled provider registry, never from Response or Assertion attributes.

### Transaction, replay and certificate lifecycle validation

6. Require SP-initiated correlation. The signed Assertion's `SubjectConfirmationData.InResponseTo` must match the exact outstanding server-generated AuthnRequest transaction. When a Response signature is used, the covered Response `InResponseTo` must also match that transaction. Any present Response-level correlation field in Assertion-only mode is a consistency check only, never the trust source.
7. Enforce one-time Response and Assertion IDs with a durable, atomic, expiring replay store. Consume the matching AuthnRequest transaction exactly once. Replayed, unsolicited, mismatched or concurrent callbacks must fail closed across processes, service instances and restarts.
8. Validate certificate rollover only through a controlled provider-version update and independent approval. Never silently fetch and trust replacement signing certificates during login.
9. Reject encrypted assertions until a separately specified key-management and decryption profile is approved. Do not log raw SAML requests, responses, assertions, NameIDs, attributes or private keys.

## Transaction, session and operational requirements

- Generate cryptographically random request IDs and bind each transaction to tenant, provider, SP entity ID, ACS URL, creation time, expiry and browser correlation material.
- Store only the minimum transaction data, protect it against tampering, and atomically consume it before creating a session. A callback must not choose its tenant or provider from untrusted assertion attributes.
- Apply an absolute callback processing deadline and strict request-body limits. SAML endpoints must not create a new unbounded XML/network processing path.
- The SAML adapter may return only a server-constructed `VerifiedIdentity` after full validation. The existing session and authorization services remain the only path to an authenticated Helixis session and tenant access.
- Keep private signing/decryption keys outside Git and PostgreSQL, in an institution-approved secret source. The zero-cost local development path may use local environment secrets; no paid service is required for tests.
- Provider registration, certificate changes and enablement must reuse the existing institution-controlled administration, recent-MFA, two-person approval and immutable audit principles. Existing OIDC records and routes must remain compatible.

## Library and dependency gate

No SAML dependency is selected by P88. Before implementation, evaluate maintained Node.js SAML Service Provider libraries against:
- active maintenance, security advisories and release cadence;
- XML parser hardening and protection against XXE and signature-wrapping attacks;
- explicit trust/certificate pinning and controlled rollover;
- signed assertion/response validation and strict audience/recipient/correlation checks;
- replay protection hooks, request correlation and deterministic test seams;
- compatibility with the supported Node.js runtime and license obligations.

The implementation must not use a general-purpose XML parser directly on untrusted messages unless its secure configuration is demonstrably enforced and tested. Dependency selection and its exact version require a separate review; no package is added in this milestone.

## Required test plan before enablement

Use synthetic keys, certificates, XML fixtures and stores. Tests must demonstrate both accepted signature-coverage modes and fail-closed behavior:

- Valid SP-initiated login with a directly signed Assertion and unsigned Response envelope; prove the exact verified Assertion supplies identity and that signed Assertion `SubjectConfirmationData.InResponseTo` and Recipient match the server-held transaction and registered ACS.
- Valid SP-initiated login with a signed Response covering the complete Response and its exact, single Assertion; prove the consumed Assertion is the child of the exact verified Response.
- Valid Response and Assertion signatures together; verify both independently.
- Invalid, malformed, unexpected, extra, duplicate, ambiguously placed or improperly targeted additional signature alongside an otherwise valid signature; every case must reject, with no fallback to the other signature.
- Tampering with the Assertion, signed Response, signature, reference URI, ID, namespace or covered field; every case must reject.
- In Assertion-only mode, tamper with or substitute unsigned Response `InResponseTo`, `Destination`, `Issuer` and `Status`; prove these fields never establish identity, trust, transaction correlation or routing. Mismatches must reject as consistency failures. Prove correlation is derived from the signed Assertion `SubjectConfirmationData.InResponseTo`.
- Response-only signature mode: tamper with Response `InResponseTo`, `Destination`, `Issuer`, `Status` or Assertion contents; every case must reject because the signature covers the complete Response.
- Exact allowlist positive tests for the specified RSA-SHA256, SHA-256 digest, Exclusive C14N 1.0 and ordered Enveloped-Signature then Exclusive C14N transform sequence.
- Negative tests for SHA-1, every unknown/unlisted SignatureMethod and DigestMethod, inclusive or with-comments canonicalization, XPath/XPath Filter 2.0, XSLT, XPointer, custom transforms, reordered/extra transforms, unapproved transform parameters, RSA keys below 2048 bits, weak/incorrect key types and algorithm/key mismatches.
- Wrong issuer, audience, recipient, destination, ACS, status, bearer SubjectConfirmation, expired/future conditions, clock-skew boundary and excessive authentication age.
- Signature wrapping, duplicate XML IDs, multiple assertions, multiple references, external references, embedded certificate substitution and certificate rollover/version mismatch.
- Mismatched or missing signed `InResponseTo`, unsolicited response rejection, replay and concurrent callback races across separate database connections and service instances.
- Raw oversized POST form, oversized base64 payload, decoded XML size, deep XML, excessive nodes/attributes, DTD/XXE/external schema/XInclude and parser-differential fixtures; prove limits apply before or during parsing and processing.
- Cross-tenant provider substitution, request tampering, callback deadline and proof that a verified identity alone does not grant tenant or clinical access.

Add PostgreSQL integration tests for durable transaction consumption and assertion replay atomicity. Passing upstream unit tests or a static source probe is not a substitute for these Helixis adapter-level adversarial tests.

## Explicit exclusions and gates

- No live Entra ID, Keycloak or other IdP is configured or connected by this milestone.
- No real user identity, patient data, clinical endpoint, connector, chart write or autonomous clinical decision is involved.
- No institutional database migration or deployment is authorized. DBM-007 institution-led backup/PITR, restore and recovery rehearsal remains a separate prerequisite.
- No AWS, Firebase, paid hosting, managed secret store or subscription is required.
- OIDC remains the supported implemented protocol; this document does not claim SAML support exists.

## Follow-on implementation sequence

1. Select and pin a maintained SAML SP library after security review.
2. Define protocol-neutral provider identity and transaction contracts without changing existing OIDC behavior.
3. Implement an isolated SP-initiated SAML adapter and provider registry lifecycle with strict certificate trust and replay protection.
4. Add isolated routes, tenant/provider binding, session integration and security tests.
5. Complete synthetic CI validation, then institution-led interoperability and security review before any provider is enabled.


## Java service candidate review addendum — 2027-01-01

The earlier Node.js library evaluation and its P89.2 dispositions remain historical and unchanged: Node-SAML 5.3.0 is NO-GO and samlify 2.15.1 is NOT APPROVED. No Node SAML package was selected.

A separate Spring Security 7.2.1 / OpenSAML 5.3.0 Java service-stack candidate is now documented for independent review in [the candidate review record](p89-spring-opensaml-candidate-review.md), with a proposed service boundary in [the Java service design](saml-java-service-boundary.md) and a separate [verified identity handoff contract](saml-java-identity-handoff.md). This is a candidate evaluation path, not a change to the P88 security profile and not a library or architecture approval.

The Java proof harness currently has only local test sources and no production service source or HTTP integration. Its reported seven passing tests are preliminary fixture/provider evidence. The exact source archive, effective POM, full dependency tree, test reports and SHA-256 digests must be attached before an independent reviewer can reproduce the findings. The Java candidate must satisfy the complete P88 contract; the stock provider's default behavior is not presumed to enforce it.

Until an independent human reviewer records a scoped decision for an immutable Java candidate artifact, no SAML runtime implementation, dependency pin, provider schema, route, migration, live IdP connection or production enablement is authorized. OIDC remains the supported implemented federation protocol and must remain unchanged.


## P89.6 — provider-neutral, non-exportable SP signing and Java API compatibility — 2027-01-01

The SP Redirect-signing port is deliberately an operation, not a key retrieval API. `SamlRequestSigningKeyProvider.signRedirectQuery(tenantId, providerId, providerVersion, signingInput)` returns signature bytes only. The Helixis SAML application never receives a `PrivateKey` object or private-key bytes and does not perform local RSA signing. When no approved signing provider exists, the fail-closed implementation rejects the request. No software, bundled, environment or static-key fallback is permitted.

IdP verification keys remain provider-neutral and are resolved for the exact tenant/provider/configuration version. Key status, certificate validity, RSA strength, digital-signature key usage, validity metadata and SHA-256 fingerprint are checked before XML signature verification. Handoff data-key wrapping remains behind `SamlDataKeyWrappingProvider`. Every operation is bound to the exact tenant, provider, provider configuration version and `IDENTITY_HANDOFF` purpose. The provider returns an opaque immutable key-version reference and wrapped data-key bytes; unwrap uses that exact reference with no mutable alias/current-key fallback. An absent, unreachable, invalid, expired, revoked, wrong-scope or wrong-version backend rejects the relevant handoff operation.

No AWS KMS SDK, IAM assumption/policy, ARN configuration, AWS deployment topology, GCP Cloud KMS SDK, Azure Key Vault SDK or other vendor-specific integration is selected. Defer that choice until a concrete deployment target or hospital security requirement exists. Keycloak and Microsoft Entra ID remain IdPs; Helixis remains the sole authority for tenant/facility/role/permission authorization. The earlier Firebase Auth suggestion is withdrawn as architectural drift; OIDC remains unchanged.

Java compatibility must be checked against the pinned Spring Security/OpenSAML versions. The validator consumes only the exact signature-covered Assertion and uses the corresponding OpenSAML 5 AuthnContext API. A Java CI job now runs Maven verification separately from the existing Node and PostgreSQL jobs. Its result is not inferred from those other suites.

SAML protocol tests using synthetic IdP metadata, Helixis authorization tests, and key-material negative tests remain distinct. The ephemeral protocol signing key is generated at test execution under Maven `target/` and is never committed. This ADR addendum does not claim test success, production readiness, deployment approval or independent security approval.


## P89.7 — enabled-provider signing-key rollover — 2027-01-01

IdP signing certificates can be rotated without disabling an enabled SAML provider. The operator first adds the new certificate as TRUSTED; the previous key remains in the accepted set. After the IdP cutover and overlap window, the previous certificate can move to RETIRING (still accepted) and then REVOKED (excluded immediately). Certificate mutations are rejected while a provider is PENDING_APPROVAL, preserving the integrity of its two-person enable approval.

Every certificate add/retire/revoke mutation advances the provider version and appends both a provider trust-set-version event and a certificate lifecycle event in one transaction. This deliberately invalidates outstanding SAML transactions created against the previous provider version. An in-flight login may need to restart during a rotation, but the provider remains enabled and new logins can use both keys during overlap. The registry performs its provider and certificate reads under PostgreSQL REPEATABLE READ to prevent a version/key-set mismatch under concurrent writes.

A future-dated certificate can be staged if it is structurally valid, carries an RSA key of at least 2048 bits and digitalSignature key usage, and remains unexpired. The runtime does not load it into the accepted key set until its notBefore time. Revoking the final active key is permitted for emergency response; the enabled provider then fails closed with no trusted key until repaired.

This is a provider-neutral lifecycle improvement, not a KMS/HSM selection. No AWS-specific SDK, IAM assumption, ARN, cloud topology or vendor adapter is selected. Keycloak and Microsoft Entra ID remain identity providers, Helixis remains the sole authorization authority, and existing OIDC remains unchanged.


## P89.8 — AuthnRequest Redirect signing boundary — 2027-01-01

SP-initiated HTTP-Redirect AuthnRequest signing is tested through the actual request factory. The factory submits only the exact encoded Redirect-binding bytes for `SAMLRequest`, `RelayState` and `SigAlg` to the provider-neutral signer. The signing provider is scoped by tenant, provider and provider version, and returns signature bytes only. Private-key objects and private-key bytes remain inside the approved cryptographic boundary.

The contract tests verify the RSA-SHA256 result against the exact encoded query input using an ephemeral in-memory test key, test the raw-DEFLATE AuthnRequest contents, and reject a missing/unreachable signer, malformed signature length, stale transport-binding data and reserved query parameters. Reserved SAML binding parameters are rejected before a signer operation is attempted. Production signing remains fail-closed until an institution-approved backend is provisioned; no KMS/HSM vendor is selected.


## P91.1 — protocol-state database role and atomic consume contract — 2027-01-01

The protocol-state adapter checks the parent provider's current ENABLED status and exact configuration version inside transaction creation, outstanding-transaction lookup, validated-response consumption and handoff operations. These gates read only tenant_id, provider_id, version and status from helixis_saml_provider_registrations. The dedicated state database role therefore requires a narrowly scoped, column-level SELECT grant on those four fields in addition to the state-table grants described by migration 0034. The provider table's FORCE RLS policy remains active, and each adapter operation sets helixis.tenant_id transaction-locally.

This corrects an incomplete grant description: a state role provisioned with only the migration-0034 table grants cannot execute the provider-gating subqueries. The correction does not make the state role a provider-configuration reader or administrator. It receives no other provider registration columns, IdP certificate or administration-event access, provider writes, membership/session access, or clinical access. Authentication-time provider configuration and certificate reads remain on the separate read-only registry datasource.

The PostgreSQL integration contract verifies this role boundary, tenant isolation, current-version/status gates, duplicate Response/Assertion rollback, concurrent one-time transaction consumption and browser-bound one-time handoff consumption. The role remains non-owner, NOSUPERUSER and NOBYPASSRLS. No migration 0034 checksum is changed; deployment provisioning must include the additional four-column grant. OIDC is unchanged, SAML remains disabled, and this test evidence is not independent human security approval.


## P91.2 — PostgreSQL INSERT-only replay privilege compatibility — 2027-01-01

The PostgreSQL-backed replay insert uses `ON CONFLICT DO NOTHING` without naming a conflict target. In PostgreSQL 16, naming an arbiter index/constraint target requires SELECT privileges on the referenced index columns, even for DO NOTHING. That would force the runtime role to read the Response/Assertion replay keys and would violate the intended INSERT-only design.

The unqualified DO NOTHING form is valid because PostgreSQL allows omission of the conflict target for this action. Migration 0034 defines the replay table's sole unique constraint as its primary key on (identifier_type, identifier_digest); a duplicate replay tuple therefore still returns zero inserted rows and the Java adapter still fails the enclosing transaction. The database test verifies that the state role has INSERT but no table/column SELECT privilege on replay identifiers, while duplicate inserts remain detectable and roll back transaction consumption.


## P92.1 — private protocol workload identity and handoff runtime wiring — 2027-01-01

The implementation review found that the private Java protocol endpoints and Next.js handoff consumer were present, while the Spring Security configuration omitted the protocol workload filter and protocol authority matcher. The default catch-all deny rule therefore blocked the request/validate/consume endpoints when explicitly enabled. This was a fail-closed availability defect, not an authorization bypass.

The SecurityFilterChain now inserts the exact protocol workload certificate filter and permits `/internal/v1/saml/**` only when protocol-api is enabled and the filter has established `SAML_PROTOCOL_WORKLOAD`. The admin API retains its separate authority. Both workload filters are disabled for direct servlet-container registration and execute only at their explicit Spring Security positions. The filter checks leaf certificate validity, digitalSignature usage, clientAuth EKU and exact configured URI SAN after TLS trust-store chain validation.

The service configuration now supplies an explicit disabled protocol-api default and a positive bounded form-body limit, preventing configuration binding from constructing the required integer as zero. A duplicated crypto configuration was removed; only the single conditional handoff-crypto configuration remains, and it activates only when an explicit institution `SamlDataKeyWrappingProvider` bean exists. With no approved key backend, no handoff service is available and no fallback is permitted.

The Next.js ACS path consumes the one-time handoff and reuses the existing PostgreSQL session repository. That repository caps session expiry at the earlier of the configured session TTL and the VerifiedIdentity expiry. The resulting personal session does not grant tenant membership, facility scope, roles, product permissions or clinical access.

This correction adds no vendor-specific key SDK, IAM assumption, ARN or cloud topology. No production key backend or mTLS material is provisioned; SAML and protocol API defaults remain disabled. OIDC remains unchanged. CI determines test outcomes at the exact immutable PR head; this addendum is not independent human security review or production approval.


## P92.2 — Java runtime composition correction — 2027-01-01

The first full Spring Boot service-context test exposed two composition defects that isolated protocol unit tests did not cover. The response-processing and transaction services each provide a production constructor plus a package-private deterministic test constructor; Spring had no explicit production-constructor selection and attempted to use a missing default constructor. The production constructors are now annotated for injection. Three JDBC `@Repository` adapters were declared final, which conflicted with the configured Spring class-based exception-translation proxy strategy; their class declarations are now proxy-compatible and their service interfaces remain unchanged.

The Spring Boot test now starts the real application context with the protocol API explicitly enabled for test and executes requests through the actual `FilterChainProxy`. The current CI job reports 45 Java tests passing, with zero failures, errors or skips. PostgreSQL and Node status are tracked independently against the same immutable head. This test correction is not an independent human security review or institutional approval.

No cryptographic vendor or production workload identity is configured. SAML and the protocol API remain disabled in deployment defaults; existing OIDC behavior and Helixis-owned authorization remain unchanged.


## P92.3 — strict Next.js verified identity envelope contract — 2027-01-01

The Java-to-Next.js service boundary terminates in a web-session creation operation. Even though the handoff is returned only over mTLS after an atomic one-time consume, the ACS must validate the wire representation as a strict contract before calling the session repository. The previous inline parser used Node's permissive Base64 and UTF-8 conversions and had only partial field and scope checks.

The ACS now delegates to `parseVerifiedSamlHandoff`. The parser rejects non-canonical Base64, invalid UTF-8, malformed JSON, unknown outer or inner fields, unexpected identity claims, invalid or non-positive provider versions, mismatched tenant/provider/version, mismatched SP entity ID or ACS URL, malformed AuthnRequest IDs, oversized values, control characters and malformed UTC instants. The only identity payload fields admitted by schema v1 are issuer, subject, displayName, authenticatedAt, expiresAt and optional assuranceLevel. Groups, roles, permissions, membership, facility and MFA claims are not part of this envelope schema and cannot be silently copied into `VerifiedIdentity`.

The expected callback URL and scope are passed from the actual route; the parser cross-checks them with both the outer authenticated consume metadata and the inner AES-GCM-authenticated envelope. Only after those checks does the ACS call the existing Postgres session repository. The existing identity-expiry clamp remains in force and authorization remains independent.

Tests cover parser negative cases and must be evaluated against the exact CI head. This is defense-in-depth at the application handoff boundary, not production enablement, institutional approval or independent security review. OIDC is unchanged; no cryptographic backend/vendor is selected.


## P94.1 — handoff data-key protection scope

The Java handoff cipher uses a provider-neutral `SamlDataKeyWrappingProvider`. Every wrap and unwrap operation receives a validated `SamlDataKeyWrappingContext` containing tenant ID, provider ID, immutable provider configuration version and the fixed `IDENTITY_HANDOFF` purpose. Wrapping returns a `SamlWrappedDataKey` containing an opaque immutable key-version reference and wrapped data-key bytes. The application persists that reference in the existing `encryption_key_id` field and supplies that exact reference for unwrap; no schema change is required.

The interface makes the relevant scope available to an institution adapter without choosing whether custody is platform-wide, tenant-specific, provider-specific or institution-managed. That isolation unit remains a deployment decision. The provider must authorize the exact scope and purpose, reject unknown or revoked references, and never silently resolve mutable aliases or fall back to another key version. The GCM associated data continues to authenticate the handoff, tenant/provider/version, request, SP, ACS, browser correlation and key reference.

The no-backend provider fails closed for both operations. It is not a production implementation. No KMS/HSM vendor, SDK, ARN, cloud topology, IAM policy, endpoint or secret is selected. The test-only RSA wrapper is not a recommended production key-wrapping algorithm.


## P94.2 — institutional key-custody and lifecycle decision record — 2027-01-01

The institutional decision template is documented in [P94.2 — Institutional SAML key-custody and lifecycle decision record](saml-institutional-key-custody-decision-record.md). It separates the custody and operational decisions for SP signing keys, IdP public verification certificates, handoff wrapping keys, transient per-handoff data keys and workload mTLS credentials. The record requires named institutional owners and independent approvers, an explicit isolation unit, provisioning/activation ceremony, per-asset rotation, emergency revocation, recovery/backup, availability, audit retention, jurisdiction and exit requirements.

No institution-specific answer was supplied. All decision rows and activation gates therefore remain BLOCKED. The options (service-wide, institution, tenant, provider or layered scope) are described for institutional selection, not selected by Helixis. In particular, the current P94.1 context contains tenant, provider, provider version and only the IDENTITY_HANDOFF purpose; it does not contain an institution identifier. An institution-level boundary must be backed by a reviewed authoritative mapping or a separately approved narrow context change before implementation. No speculative purpose values or lifecycle API are added.

P94.2 does not select a vendor, KMS/HSM, cloud, SDK, IAM policy, ARN, endpoint, secret format, topology or cryptoperiod. It does not provision a key or implement an adapter. G0–G6 remain BLOCKED until the institution completes and signs the decision record, the approved scope is checked against the P94.1 contract, an adapter is independently reviewed and tested, and the institution separately authorizes production activation. The no-backend provider remains fail-closed; SAML and handoff crypto remain disabled by default; OIDC and Helixis-owned authorization remain unchanged.


## P94.3 — consumer-side key-provider conformance assurance — 2027-01-01

The Java test suite now includes `SamlDataKeyWrappingProviderConformanceTest`, exercising the actual AES-GCM identity-envelope consumer with explicitly test-only in-memory providers. It verifies exact tenant/provider/provider-version/IDENTITY_HANDOFF context, immutable stored-reference use after a synthetic rotation, denial of a revoked or unknown historical reference rather than substitution of the active key, GCM rejection of tenant/provider/version/reference tampering even against an intentionally scope-blind test double, fail-closed behavior at the cipher boundary and rejection of a non-AES-256 result.

These tests do not certify or simulate a production cryptographic backend. The in-memory fixtures are deliberately non-cryptographic and must never be composed as Spring runtime beans. A future institution-approved adapter must provide its own implementation-specific tests for authorization boundaries, lifecycle, revocation propagation, concurrency, outage/timeout/throttling, restoration, least privilege and audit, using the exact approved configuration and an approved non-production environment. P94.2 institutional decisions and all G0–G6 production gates remain unchanged and BLOCKED. No new key purpose, lifecycle API, backend, vendor or cloud deployment is introduced.


## P94.4 — plaintext data-key buffer ownership and lifetime — 2027-01-01

The `SamlDataKeyWrappingProvider` SPI now defines borrowed/owned byte-array semantics. A wrap input is a borrowed read-only 32-byte plaintext DEK buffer: the provider must not retain or mutate it and must clear any internal plaintext copy within the operation; the caller clears the passed buffer after success or exception. The unwrap result transfers ownership to the caller and must be a fresh mutable 32-byte buffer; the cipher clears it in its success/failure `finally` path.

The AES-GCM cipher now generates the DEK directly into its method-owned byte array using `SecureRandom`, instead of creating an intermediate JCE `SecretKey` and copying its encoding. Tests assert clearing of the borrowed wrap input on both return and throw, and clearing of the unwrapped DEK after successful decryption and authentication failure.

This is memory-lifetime hardening, not a claim of complete JVM/JCE zeroization. The JVM, crypto provider, runtime internals, garbage collector and diagnostic/crash mechanisms may create copies outside the application's control. No adapter/backend, vendor, new purpose, SDK, migration or production key is introduced. P94.2 institutional decisions remain prerequisites; SAML stays disabled by default.


## P94.5 — plaintext identity-envelope buffer ownership and lifetime

The Java handoff service treats the byte array returned by the envelope cipher as an owned temporary. It copies the plaintext envelope into the defensive ConsumedHandoff snapshot and clears the original decrypt-result array in a finally block, including when snapshot construction fails. The snapshot has an explicit idempotent clear operation.

The private protocol controller makes one defensive copy into the response DTO and clears the service-owned snapshot in a finally block. This bounds the lifetime of the service's intermediate plaintext arrays without changing the response contract or the one-time handoff semantics.

The response DTO's byte array remains live for framework JSON serialization. Jackson/JVM internals, garbage collection and transport buffers may create additional copies that application code cannot reliably erase. This work therefore reduces avoidable Java application-level copies; it does not claim complete JVM, framework, transport or hardware zeroization. The receiving Next.js process has a separate plaintext-buffer lifecycle and must be assessed independently.

No authorization semantics, API schema, database state, provider SPI, key purpose, backend or deployment configuration changes. SAML and handoff crypto remain disabled by default; OIDC and Helixis-owned authorization remain unchanged.


## P94.6 — Next.js plaintext handoff buffer lifecycle

The receiving Node.js process clears its owned HTTP response chunk copies and the assembled response-body Buffer after JSON parsing, including malformed and oversized-response paths. The verified-handoff parser clears its Base64-decoded plaintext-envelope Buffer in a finally block after UTF-8 decoding and JSON parsing, even when validation rejects the envelope.

The ACS route clears the bounded inbound SAML POST chunk buffers after assembling the request Buffer, clears that assembled Buffer after the mTLS validation call completes or fails, and removes the encoded identity-envelope string reference from the mutable consume-response object immediately after strict envelope parsing.

These controls shorten the lifetime of application-owned binary buffers and encoded response references. JavaScript strings and parsed identity fields are immutable values; JSON parsing, TextDecoder, the TLS/HTTP stack, V8, garbage collection, diagnostics and database/session serialization may create copies outside explicit application zeroization. The final VerifiedIdentity fields remain live as required for the existing session-creation call. This is not a claim of complete Node.js, V8, transport, database or hardware zeroization.

No response/API/session/schema/database/key-provider behavior changes. Strict tenant/provider/version/ACS/schema checks, identity-only claims, one-time handoff, existing Helixis session creation and Helixis-owned authorization remain unchanged. OIDC remains unchanged and SAML remains disabled by default.


## P94.7 — SAML request-side buffer ownership

The ACS route treats Fetch ReadableStream chunks as borrowed input: it copies each accepted chunk into a Node Buffer it owns, never mutates the chunk returned by the stream reader, and clears only those owned copies after assembling the bounded POST body. The assembled raw-form Buffer remains the ACS route's owned buffer and is cleared after the mTLS validation call completes or fails.

The mTLS protocol client treats caller-supplied Buffers as borrowed and never clears them. Client-owned serialized JSON bytes are cleared only after the request-write callback or terminal request close (or before submission for construction/oversize rejection). Both successful and failed calls wait for transport release before settling, so caller-owned bytes remain valid until the caller can safely clear them. Early responses do not prove that outbound writing has finished; timeout/error destroys the request but does not itself prove release.

These operations reduce avoidable application-owned byte-buffer lifetimes without mutating Fetch or caller-owned memory. Node's TLS/socket internals may retain or copy outbound bytes, and JavaScript request values/strings remain immutable and subject to runtime garbage collection. No transport-wide, V8-wide, or hardware zeroization is claimed. Protocol payloads, mTLS, handoff, authorization and session semantics are unchanged.
