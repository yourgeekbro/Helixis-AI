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

## Message and assertion validation requirements

A production adapter must fail closed unless all applicable checks succeed:

1. Parse XML with DTDs, external entities, external schemas, XInclude and network resolution disabled. Enforce strict message-size, nesting, node-count and processing-time limits. Reject ambiguous/multiple signature or assertion structures.
2. Verify XML signatures using a maintained, security-reviewed SAML implementation. Never implement XML canonicalization, signature transforms or signature verification by hand. Pin trust to institution-approved signing certificates; do not trust certificates embedded in an incoming message.
3. Accept only explicitly allowed modern signature and digest algorithms. Reject SHA-1, unknown algorithms, weak keys, unsigned responses/assertions and algorithm downgrade.
4. Validate exact IdP issuer, SP audience, recipient, destination, ACS URL, response correlation (`InResponseTo`), status, subject confirmation method and subject-confirmation recipient/time bounds.
5. Require signed assertions and signed responses according to the approved profile; the initial profile should require a valid signature covering the exact assertion consumed by the application. Defend against XML Signature Wrapping by using the library's verified-node result rather than re-querying arbitrary XML nodes.
6. Validate `NotBefore`, `NotOnOrAfter`, `IssueInstant`, authentication instant and maximum authentication age with a small, configured clock-skew allowance. Reject expired, future-dated or otherwise out-of-window messages.
7. Enforce one-time response/assertion IDs with an atomic, expiring replay store. Consume the matching AuthnRequest transaction exactly once. Replayed, unsolicited, mismatched or concurrent callbacks must fail closed.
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

Use synthetic keys, certificates, XML fixtures and in-memory stores. Tests must cover valid SP-initiated login; wrong issuer/audience/recipient/destination/ACS; unsigned or invalidly signed response/assertion; signature wrapping and duplicate XML IDs; SHA-1 and weak-key rejection; expired/future conditions and clock skew; mismatched or missing `InResponseTo`; unsolicited response rejection; replay and concurrent callback races; oversized/deep XML and XXE/DTD payloads; certificate rollover/version mismatch; cross-tenant provider substitution; request tampering; callback timeout; and proof that a verified identity alone does not grant tenant or clinical access. Add PostgreSQL integration tests for transaction/replay atomicity if persistent storage is introduced.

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
