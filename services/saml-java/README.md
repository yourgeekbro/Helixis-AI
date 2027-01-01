# Helixis SAML Service

Private Java protocol adapter for Helixis AI. This module is being implemented against the P88 SP-initiated profile and the service boundary in [docs/saml-java-service-boundary.md](../../docs/saml-java-service-boundary.md).

## Runtime baseline

- Java 21
- Spring Boot 4.0.1
- Spring Security 7.2.1
- OpenSAML 5.3.0
- Maven 3.9+

The OpenSAML BOM is explicitly pinned to 5.3.0. This is a deliberate compatibility override relative to the version declared by the Spring Security SAML provider and must be reconciled against the complete resolved dependency graph before release.

## Current implementation slice

The module foundation, provider registry, durable protocol-state stores, AuthnRequest generation and strict Response validation pipeline are in progress. Concrete KMS integration, mTLS workload authentication and Next.js session handoff integration are not implemented yet. SAML is disabled by default. No endpoint in this module may issue a Helixis identity or session.

## Required topology

- Browser-facing SAML ACS remains on the Helixis Next.js origin.
- Next.js forwards bounded, original HTTP-POST form data to this private service.
- The service validates SAML and issues a short-lived, opaque, one-time handoff.
- Next.js consumes the handoff over authenticated service-to-service transport and creates the existing Helixis session.
- This service never grants tenant membership, facility access, roles, capabilities, product grants, or clinical permissions.

## Configuration

The service binds to loopback by default and exposes only the health actuator endpoint. Production deployment must provide private network isolation and mutual TLS/workload identity. Do not expose the service directly to the public Internet.

No IdP metadata URL, signing certificate, private key, tenant ID, or provider trust policy is accepted from browser input. Provider registration is institution-controlled and implemented separately from the existing OIDC registry.

## Build

From this directory:

```powershell
mvn -B -ntp clean package
```

Validation is intentionally deferred to the consolidated post-implementation phase. Do not treat this scaffold as a completed or security-validated SAML service.


## Provider registry foundation

Migration `0032_saml_provider_registry.sql` introduces a registry separate from the OIDC provider tables:

- `helixis_saml_provider_registrations` stores tenant-scoped IdP entity ID, HTTPS SSO endpoint and binding, SP entity ID, HTTPS ACS URL, required signed-response/assertion policy, NameID format allow-list, bounded authentication age, lifecycle status and version.
- `helixis_saml_provider_signing_certificates` stores public IdP X.509 signing certificates, SHA-256 fingerprints, validity windows and rollover/revocation status. It must never contain an SP private key.
- `helixis_saml_provider_registration_events` is an append-only event ledger for administrative lifecycle evidence.

All three tables use forced row-level security with the existing transaction-local `helixis.tenant_id` setting. The migration intentionally does not grant application roles. The SAML authentication runtime is intended to receive read-only access to provider and certificate data; the separate administration runtime owns writes and event creation.

The Java `SamlProviderRegistry` port and immutable `SamlProviderConfiguration` model establish the service boundary. A persistence adapter must set tenant RLS only from authenticated internal request context. It must validate certificate bytes, X.509 validity and computed fingerprints before constructing trusted configuration. Browser input must never supply or override provider trust configuration.

This slice is schema and domain-contract work only. It does not yet implement registry administration, persistence wiring, lifecycle authorization, certificate parsing, metadata ingestion, SAML protocol endpoints or production database grants. Consolidated testing remains deferred until implementation completion.


## Provider lifecycle administration foundation

Migration `0033_saml_provider_admin_lifecycle.sql` adds controlled provider administration on top of migration 0032:

- Reuses the existing `organization.identity_providers.manage` tenant permission and requires an active tenant, membership and role.
- Requires recent MFA (TOTP, WebAuthn or passkey) for non-privileged application administration.
- Requires a different authorized tenant membership to approve an enable request; the requester cannot approve their own provider.
- Enforces provider version increments and lifecycle transitions in database triggers.
- Requires provider disablement before configuration or signing-certificate changes. Certificate material and identity are immutable; rollover adds a new certificate, while retirement and revocation are explicit transitions.
- Blocks provider and certificate deletion and appends actor-attributed lifecycle evidence to the immutable event ledger.

The Java `SamlProviderAdminActor` and `SamlProviderAdministration` types define the control-plane contract. `JdbcSamlProviderAdministration` implements registration, versioned configuration updates, enable requests, independent approval, disablement and certificate add/retire/revoke operations. It is enabled only when `helixis.saml.admin.enabled=true` and uses a separately configured administration datasource. No HTTP control-plane endpoints are exposed yet.

## Authentication-time registry lookup

`JdbcSamlProviderRegistry` is a read-only PostgreSQL adapter. It establishes `helixis.tenant_id` transaction-locally on the same connection used for provider and certificate lookup, returns only enabled registrations, and verifies each selected certificate's X.509 validity and computed SHA-256 fingerprint before constructing trusted configuration.

The deployment must provide a PostgreSQL JDBC URL and a least-privilege database identity through deployment configuration. No credentials are committed in this repository. The authentication lookup pool uses `HELIXIS_SAML_DB_URL`, `HELIXIS_SAML_DB_USERNAME` and `HELIXIS_SAML_DB_PASSWORD`; its role must be non-owner, NOSUPERUSER and NOBYPASSRLS, with SELECT-only grants to the provider and certificate tables.

The optional administration pool is disabled by default. Enabling it requires `helixis.saml.admin.enabled=true` and the separate `HELIXIS_SAML_ADMIN_DB_URL`, `HELIXIS_SAML_ADMIN_DB_USERNAME` and `HELIXIS_SAML_ADMIN_DB_PASSWORD` secrets. Its role must be non-owner, NOSUPERUSER and NOBYPASSRLS, with only the required provider/certificate SELECT, INSERT and constrained UPDATE privileges. Neither role receives direct event-ledger write privileges. The database triggers create immutable actor-attributed events.

The lifecycle migration and adapter have not been run or tested yet. Per owner direction, consolidated build, migration and security testing remain deferred until implementation is complete; independent review is required before launch.


## Durable protocol state foundation

Migration `0034_saml_protocol_state.sql` adds three separate tenant-scoped, forced-RLS stores:

- Authentication transactions store only RelayState digests, request identifiers, provider/version and SP/ACS bindings, browser-correlation digests and short expiries. Atomic `DELETE .. RETURNING` is the one-time consume primitive.
- Replay identifiers store SHA-256 digests for Response and Assertion IDs with a unique key per tenant/provider/type/digest. The runtime can insert but cannot update or delete replay rows.
- Identity handoffs store only a digest of the opaque handoff code, provider/version, originating AuthnRequest ID, SP entity ID, ACS URL and browser-correlation binding, plus an authenticated-encryption envelope. Raw handoff codes and plaintext identity data are not persisted.

`JdbcSamlProtocolStateStore` implements transaction creation, atomic validated-response consumption with both replay inserts in the same transaction, handoff creation and browser-bound one-time handoff consumption. A duplicate replay digest aborts the transaction and rolls back the request deletion.

Protocol state uses its own PostgreSQL datasource and database role, separate from both the read-only provider lookup role and the provider administration role. Configure `HELIXIS_SAML_STATE_DB_URL`, `HELIXIS_SAML_STATE_DB_USERNAME` and `HELIXIS_SAML_STATE_DB_PASSWORD`. The role must be non-owner, NOSUPERUSER and NOBYPASSRLS, with only the grants documented in migration 0034. Expired replay-row cleanup remains a separately controlled maintenance operation.

This is durable storage infrastructure only. The SAML protocol endpoints, AuthnRequest generation, XML parsing/signature validation, cryptographic envelope/KMS integration, mTLS and Next.js handoff integration remain unimplemented. Consolidated testing is deferred until implementation completion.


## Durable transaction and handoff services

`SamlAuthenticationTransactionService` creates high-entropy RelayState and AuthnRequest identifiers, persists only their digests plus the exact provider/version/SP/ACS and browser-correlation binding, and exposes an atomic consume operation that inserts both Response and Assertion replay digests in the same database transaction.

`SamlIdentityHandoffService` creates 256-bit opaque one-time codes, stores only their digest, binds the encrypted identity envelope to the tenant/provider/version and browser-correlation digest, and consumes the matching record once. The configured handoff TTL is bounded to two minutes and defaults to 60 seconds.

The AES-256-GCM envelope cipher uses a fresh per-handoff data key, a 96-bit nonce, a 128-bit authentication tag and length-prefixed associated data binding. The data key is wrapped through the `SamlKmsKeyWrapper` port. A concrete institution KMS/HSM adapter is not yet configured, so the envelope cipher and handoff service remain inactive until one is supplied. KMS keys and private material must not be stored in PostgreSQL or source control.


## SP-initiated AuthnRequest generation

`OpenSamlBootstrapConfiguration` initializes OpenSAML once during application startup and fails startup if initialization fails. `OpenSamlAuthenticationRequestFactory` builds the AuthnRequest through OpenSAML's registered builders and emits the P88 HTTP-Redirect binding: raw DEFLATE, Base64, RelayState and (when the provider requires it) an RSA-SHA256 Redirect query signature. The request specifies HTTP-POST as the expected Response binding and uses the exact registered IdP SSO URL, SP entity ID and ACS URL.

The signing key is resolved by exact tenant/provider/configuration version through `SamlRequestSigningKeyProvider`. No concrete private-key provider is committed. If the provider requires a signed AuthnRequest and no key provider is configured, generation fails closed. The factory is a service component only; no public or private HTTP endpoint is exposed yet.

The registry accepts only persistent and unspecified NameID formats. Persistent is preferred when both are configured. Transient NameIDs are not accepted as a stable Helixis identity.


## HTTP-POST decoding and strict Response validation

`SamlPostBindingDecoder` bounds the original form body before decoding, requires exactly one `SAMLResponse` and one 43-character RelayState, and rejects duplicate, unexpected or malformed fields. Decoded XML is bounded independently.

`HardenedSamlXmlParser` uses a fail-closed namespace-aware JAXP parser with DOCTYPE, external entities, external DTD/schema access and XInclude disabled. It enforces byte, depth, node, attribute and ID bounds, rejects duplicate/non-NCName IDs, requires one direct plaintext Assertion and rejects encrypted or nested Assertions.

`SamlResponseSignatureVerifier` accepts only Response-level and/or Assertion-level signatures permitted by the provider policy. Every signature present must validate against the institution-pinned, currently valid IdP certificate set. The fixed profile requires RSA-SHA256, SHA-256 digest, exclusive canonicalization, exactly one same-document reference to the exact signed element ID, and the enveloped-signature plus exclusive-canonicalization transforms. Embedded KeyInfo is never used to establish trust; external key references and unapproved XMLDSig structure are rejected.

Provider policy permits either signed Assertion or signed Response (or both). If both signatures are present, both must validate. The semantic validator then checks Response/Assertion issuer consistency, Success status, destination, request correlation, one bearer SubjectConfirmation, exact recipient/audience, bounded Conditions, authentication age and one stable non-transient NameID. It creates a collision-safe, length-prefixed Base64URL subject encoding from the exact NameID tuple (format, NameQualifier, SPNameQualifier, SPProvidedID and value), bounded to the existing Helixis 512-character subject field, while retaining the exact verified Assertion issuer. No normalization or email-based account linking occurs. Until an institution-approved attribute mapping exists, displayName is the explicit generic fallback "Federated user"; assuranceLevel, email and MFA claims are omitted. Identity expiry is the earliest of Conditions, bearer confirmation, AuthnStatement session expiry and the configured maximum-authentication-age boundary.

`SamlResponseProcessingService` orchestrates decode, transaction lookup, parsing, signature and semantic validation, atomic transaction/replay consumption, and encrypted handoff issuance. It fails before consuming a transaction when the KMS handoff service is unavailable. It returns only an opaque one-time handoff code; it does not create an application session.


The encrypted handoff envelope includes schema version, tenant ID, provider ID/version, SP entity ID, ACS URL and the validated identity. The durable handoff row separately binds the originating AuthnRequest ID, SP entity ID, ACS URL, provider version and browser-correlation digest; these fields are also included in AES-GCM associated data. The private consume operation returns the same binding metadata with the decrypted envelope so Next.js can compare it to its original transaction before creating a Helixis session.


## Private provider administration API

A private administration API is now defined under `/internal/v1/saml/admin`. It exposes tenant-scoped provider inventory and event/certificate history, registration and configuration updates, two-person enablement, disablement, and certificate add/retire/revoke operations.

The API is disabled by default. It is only activated when both the separate administration database channel and the admin API are enabled. The server requires TLS client authentication when `HELIXIS_SAML_MTLS_ENABLED=true`; the private API filter additionally requires the exact configured SPIFFE URI SAN, a currently valid leaf certificate, digitalSignature key usage and the TLS client-auth extended key usage. The TLS trust store must validate the client certificate chain. The API has no browser-facing listener or cookie/session handling.

The Next.js organization control plane authenticates the existing Helixis web session, resolves the active tenant membership and `organization.identity_providers.manage` permission, requires recent MFA, and then calls the Java API using a separately provisioned mTLS client certificate. Actor identity and MFA context are derived server-side from the verified Helixis session; browser request bodies cannot supply those fields. Mutating Next.js routes also require a same-origin request.

Required deployment settings (all remain off/empty by default):

- Java: `HELIXIS_SAML_ADMIN_DB_URL`, `HELIXIS_SAML_ADMIN_DB_USERNAME`, `HELIXIS_SAML_ADMIN_DB_PASSWORD`.
- Java mTLS server: `HELIXIS_SAML_MTLS_ENABLED=true`, `HELIXIS_SAML_SERVER_KEYSTORE`, `HELIXIS_SAML_SERVER_KEYSTORE_PASSWORD`, `HELIXIS_SAML_CLIENT_TRUSTSTORE`, `HELIXIS_SAML_CLIENT_TRUSTSTORE_PASSWORD`.
- Java API: `helixis.saml.admin.enabled=true`, `helixis.saml.admin-api.enabled=true`, and `HELIXIS_SAML_ADMIN_CLIENT_URI_SAN` set to the one authorized Next.js workload URI SAN.
- Next.js: `HELIXIS_SAML_ADMIN_SERVICE_URL`, `HELIXIS_SAML_ADMIN_CLIENT_CERT_PEM`, `HELIXIS_SAML_ADMIN_CLIENT_KEY_PEM`, and `HELIXIS_SAML_ADMIN_CA_PEM`.

These are configuration names, not production-ready credentials or a deployment recommendation. Institution DBA provisioning must create separate non-owner, NOSUPERUSER, NOBYPASSRLS roles with the minimum grants for protocol lookup/state and administration. The API and UI are not production-enabled until the workload certificates, database roles, network policy and deployment settings are provisioned and independently reviewed.

## Private SP-initiated protocol API

The private protocol API is implemented under `/internal/v1/saml` and remains disabled by default. It requires both `helixis.saml.enabled=true` and `helixis.saml.protocol-api.enabled=true`, plus mTLS and one exact Next.js workload SPIFFE URI SAN.

- `POST /internal/v1/saml/requests` resolves the enabled tenant/provider registration in Java, creates durable request and RelayState state, and returns the IdP redirect URI. The caller cannot submit IdP metadata, ACS policy, certificates or a provider version.
- `POST /internal/v1/saml/responses/validate` accepts the original bounded HTTP-POST form body and browser-correlation value, performs the existing strict response pipeline, atomically consumes the request/replay identifiers, and returns only an opaque handoff code plus provider version.
- `POST /internal/v1/saml/handoffs/consume` atomically consumes the browser-bound one-time handoff and returns the encrypted identity envelope with its immutable tenant/provider/SP/ACS bindings.

The Next.js routes are `GET /api/auth/saml/start/{tenantId}/{providerId}` and `POST /api/auth/saml/acs/{tenantId}/{providerId}`. The start route sets a short-lived host-only `__Host-helixis-saml-init` cookie with `Secure`, `HttpOnly`, `Path=/` and `SameSite=None`; the ACS route forwards the original form bytes without parsing the SAML XML. After consuming and checking the one-time handoff and all tenant/provider/version/SP/ACS bindings, Next.js constructs the existing `VerifiedIdentity` contract and calls the existing PostgreSQL session repository. No SAML attribute grants membership or clinical access.

Protocol workload settings (all disabled/empty by default):

- Java: `HELIXIS_SAML_PROTOCOL_CLIENT_URI_SAN`, `helixis.saml.protocol-api.enabled=true`, `helixis.saml.enabled=true`, and `HELIXIS_SAML_MTLS_ENABLED=true`.
- Next.js: `HELIXIS_SAML_PROTOCOL_SERVICE_URL`, `HELIXIS_SAML_PROTOCOL_CLIENT_CERT_PEM`, `HELIXIS_SAML_PROTOCOL_CLIENT_KEY_PEM`, and `HELIXIS_SAML_PROTOCOL_CA_PEM`.

The Java TLS trust store must validate the client certificate chain, and the protocol API filter additionally checks the exact SPIFFE URI SAN, validity, digitalSignature key usage and TLS client-auth EKU. Use a distinct workload identity from the SAML administration API. Keep the protocol service on a private network; do not expose these internal routes publicly.

This slice does not supply an institution KMS/HSM adapter or SP signing-key provider. Set `helixis.saml.crypto.enabled=true` only when a `SamlKmsKeyWrapper` implementation is supplied; the handoff AES-256-GCM service is then wired with a fresh wrapped data key per handoff. The SP signing-key port delegates the exact RSA-SHA256 Redirect signing input to a non-exportable institution KMS/HSM operation; it does not return private-key bytes to the application. Response validation and handoff consumption fail closed until the institution-approved KMS/HSM integration is configured. The SAML routes are not production-ready or security-approved merely because the HTTP boundary exists. Consolidated validation and independent review remain required before launch.



## Identity-provider and key-management boundaries

Keycloak and Microsoft Entra ID are the intended SAML federation IdPs. Helixis remains the sole authority for tenant membership, facility scope, roles, permissions and clinical access; IdP groups/attributes never grant those rights. An earlier Firebase Auth suggestion was drift and is withdrawn for this workstream. Do not conflate Firebase Authentication, Keycloak/Entra federation and Helixis authorization.

Cryptographic integration is provider-neutral. No AWS KMS SDK, IAM assumption/policy, ARN, AWS deployment topology or vendor-specific key configuration is approved. Defer AWS KMS, GCP Cloud KMS, Azure Key Vault or HSM selection until a concrete deployment target or hospital security requirement exists. Missing, invalid, expired, wrong-version or unreachable approved key material must fail closed; no software/static-key fallback is allowed.

Keep validation responsibilities separate: (1) synthetic/mocked IdP SAML signature/assertion/correlation/replay/handoff tests; (2) independent Helixis tenant/facility/role/permission authorization tests; and (3) missing/invalid/expired/wrong-version/unreachable key-material rejection tests. These suites have not been claimed as executed or passed.
