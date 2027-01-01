# Helixis SAML Service

Private Java protocol adapter for Helixis AI, implementing the P88 SP-initiated profile and the service boundary in [docs/saml-java-service-boundary.md](../../docs/saml-java-service-boundary.md).

## Runtime baseline

- Java 21
- Spring Boot 4.0.1
- Spring Security 7.2.1
- OpenSAML 5.3.0
- Maven 3.9+

The OpenSAML BOM is explicitly pinned to 5.3.0. This is a deliberate compatibility override relative to the version declared by the Spring Security SAML provider and must be reconciled against the complete resolved dependency graph before release.

## Current implementation slice

The Java module includes the provider registry and lifecycle, durable transaction/replay/handoff stores, AuthnRequest generation, strict Response validation, private request/validate/consume endpoints and the mTLS workload-authentication boundary. The Next.js start and ACS routes call those endpoints; the ACS consumes the one-time handoff and creates the existing Helixis session. No institution-approved key-wrapping adapter or production workload certificates are configured. SAML, the protocol API and handoff crypto remain disabled by default. Java never creates a Helixis application session or authorization grant.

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

Consolidated Maven, PostgreSQL, Node and migration checks run in CI against the exact commit under review. A successful CI run is not independent security validation, institutional interoperability approval or production authorization.


## Provider registry foundation

Migration `0032_saml_provider_registry.sql` introduces a registry separate from the OIDC provider tables:

- `helixis_saml_provider_registrations` stores tenant-scoped IdP entity ID, HTTPS SSO endpoint and binding, SP entity ID, HTTPS ACS URL, required signed-response/assertion policy, NameID format allow-list, bounded authentication age, lifecycle status and version.
- `helixis_saml_provider_signing_certificates` stores public IdP X.509 signing certificates, SHA-256 fingerprints, validity windows and rollover/revocation status. It must never contain an SP private key.
- `helixis_saml_provider_registration_events` is an append-only event ledger for administrative lifecycle evidence.

All three tables use forced row-level security with the existing transaction-local `helixis.tenant_id` setting. The migration intentionally does not grant application roles. The SAML authentication runtime is intended to receive read-only access to provider and certificate data; the separate administration runtime owns writes and event creation.

The Java `SamlProviderRegistry` port and immutable `SamlProviderConfiguration` model establish the service boundary. A persistence adapter must set tenant RLS only from authenticated internal request context. It must validate certificate bytes, X.509 validity and computed fingerprints before constructing trusted configuration. Browser input must never supply or override provider trust configuration.

The provider registry and lifecycle have JDBC persistence, certificate validation, tenant-scoped RLS and private administration endpoints. Provider metadata and trust remain institution-controlled; this does not authorize arbitrary metadata ingestion or production database provisioning. Migration, adapter and protocol-state tests run in CI against the exact commit under review.


## Provider lifecycle administration foundation

Migration `0033_saml_provider_admin_lifecycle.sql` adds controlled provider administration on top of migration 0032:

- Reuses the existing `organization.identity_providers.manage` tenant permission and requires an active tenant, membership and role.
- Requires recent MFA (TOTP, WebAuthn or passkey) for non-privileged application administration.
- Requires a different authorized tenant membership to approve an enable request; the requester cannot approve their own provider.
- Enforces provider version increments and lifecycle transitions in database triggers.
- Requires provider disablement before configuration or signing-certificate changes. Certificate material and identity are immutable; rollover adds a new certificate, while retirement and revocation are explicit transitions.
- Blocks provider and certificate deletion and appends actor-attributed lifecycle evidence to the immutable event ledger.

The Java `SamlProviderAdminActor` and `SamlProviderAdministration` types define the control-plane contract. `JdbcSamlProviderAdministration` implements registration, versioned configuration updates, enable requests, independent approval, disablement and certificate add/retire/revoke operations. It is enabled only when `helixis.saml.admin.enabled=true` and uses a separately configured administration datasource. Private HTTP administration endpoints are implemented under `/internal/v1/saml/admin`; they remain disabled unless their API and datasource channels are explicitly enabled and workload-authenticated.

## Authentication-time registry lookup

`JdbcSamlProviderRegistry` is a read-only PostgreSQL adapter. It establishes `helixis.tenant_id` transaction-locally on the same connection used for provider and certificate lookup, returns only enabled registrations, and verifies each selected certificate's X.509 validity and computed SHA-256 fingerprint before constructing trusted configuration.

The deployment must provide a PostgreSQL JDBC URL and a least-privilege database identity through deployment configuration. No credentials are committed in this repository. The authentication lookup pool uses `HELIXIS_SAML_DB_URL`, `HELIXIS_SAML_DB_USERNAME` and `HELIXIS_SAML_DB_PASSWORD`; its role must be non-owner, NOSUPERUSER and NOBYPASSRLS, with SELECT-only grants to the provider and certificate tables.

The optional administration pool is disabled by default. Enabling it requires `helixis.saml.admin.enabled=true` and the separate `HELIXIS_SAML_ADMIN_DB_URL`, `HELIXIS_SAML_ADMIN_DB_USERNAME` and `HELIXIS_SAML_ADMIN_DB_PASSWORD` secrets. Its role must be non-owner, NOSUPERUSER and NOBYPASSRLS, with only the required provider/certificate SELECT, INSERT and constrained UPDATE privileges. Neither role receives direct event-ledger write privileges. The database triggers create immutable actor-attributed events.

The lifecycle migrations and JDBC adapters have PostgreSQL integration coverage in CI. Check results against the exact immutable PR head; successful automated tests do not replace institutional provisioning or independent human security review.


## Durable protocol state foundation

Migration `0034_saml_protocol_state.sql` adds three separate tenant-scoped, forced-RLS stores:

- Authentication transactions store only RelayState digests, request identifiers, provider/version and SP/ACS bindings, browser-correlation digests and short expiries. Atomic `DELETE .. RETURNING` is the one-time consume primitive.
- Replay identifiers store SHA-256 digests for Response and Assertion IDs with a unique key per tenant/provider/type/digest. The runtime can insert but cannot update or delete replay rows.
- Identity handoffs store only a digest of the opaque handoff code, provider/version, originating AuthnRequest ID, SP entity ID, ACS URL and browser-correlation binding, plus an authenticated-encryption envelope. Raw handoff codes and plaintext identity data are not persisted.

`JdbcSamlProtocolStateStore` implements transaction creation, atomic validated-response consumption with both replay inserts in the same transaction, handoff creation and browser-bound one-time handoff consumption. A duplicate replay digest aborts the transaction and rolls back the request deletion.

Protocol state uses its own PostgreSQL datasource and database role, separate from both the read-only provider lookup role and the provider administration role. Configure `HELIXIS_SAML_STATE_DB_URL`, `HELIXIS_SAML_STATE_DB_USERNAME` and `HELIXIS_SAML_STATE_DB_PASSWORD`. The role must be non-owner, NOSUPERUSER and NOBYPASSRLS, with SELECT, INSERT and DELETE on authentication transactions; INSERT-only on replay identifiers; and SELECT, INSERT and DELETE on identity handoffs. Because the state adapter re-checks the provider's current enabled status and version inside each state transaction, the role also needs column-level SELECT on only (tenant_id, provider_id, version, status) in helixis_saml_provider_registrations. That table remains FORCE RLS protected by the transaction-local helixis.tenant_id setting. Do not grant this role provider configuration columns, certificate or administration-event access, provider writes, membership/session access, or clinical access. Expired replay-row cleanup remains a separately controlled maintenance operation.

The durable stores are consumed by the Java request, Response-validation and handoff endpoints. AES-256-GCM envelope encryption is implemented behind the SamlKmsKeyWrapper port; no approved institutional adapter is supplied, so the handoff service remains unavailable/fail-closed until one is explicitly provided. The protocol API requires the configured mTLS workload identity. Next.js consumes the one-time response and uses the existing session repository; these paths remain disabled by default.


## Durable transaction and handoff services

`SamlAuthenticationTransactionService` creates high-entropy RelayState and AuthnRequest identifiers, persists only their digests plus the exact provider/version/SP/ACS and browser-correlation binding, and exposes an atomic consume operation that inserts both Response and Assertion replay digests in the same database transaction.

`SamlIdentityHandoffService` creates 256-bit opaque one-time codes, stores only their digest, binds the encrypted identity envelope to the tenant/provider/version and browser-correlation digest, and consumes the matching record once. The configured handoff TTL is bounded to two minutes and defaults to 60 seconds.

The AES-256-GCM envelope cipher uses a fresh per-handoff data key, a 96-bit nonce, a 128-bit authentication tag and length-prefixed associated data binding. The data key is wrapped through the `SamlKmsKeyWrapper` port. A concrete institution KMS/HSM adapter is not yet configured, so the envelope cipher and handoff service remain inactive until one is supplied. KMS keys and private material must not be stored in PostgreSQL or source control.


## SP-initiated AuthnRequest generation

`OpenSamlBootstrapConfiguration` initializes OpenSAML once during application startup and fails startup if initialization fails. `OpenSamlAuthenticationRequestFactory` builds the AuthnRequest through OpenSAML's registered builders and emits the P88 HTTP-Redirect binding: raw DEFLATE, Base64, RelayState and (when the provider requires it) an RSA-SHA256 Redirect query signature. The request specifies HTTP-POST as the expected Response binding and uses the exact registered IdP SSO URL, SP entity ID and ACS URL.

The signing key is resolved by exact tenant/provider/configuration version through `SamlRequestSigningKeyProvider`. No concrete private-key provider is committed. If the provider requires a signed AuthnRequest and no approved key provider is configured, generation fails closed. The factory is invoked only by the private protocol request endpoint, which remains disabled unless both the SAML service and protocol API are explicitly enabled.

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


## Enabled-provider IdP signing-key rollover

The certificate administration lifecycle supports an overlap rotation without disabling an enabled provider. An authorized operator can add a new TRUSTED IdP certificate while the old certificate remains trusted, move the old certificate to RETIRING while it remains accepted, and then revoke it. REVOKED certificates are excluded immediately. An enabled provider with no currently valid TRUSTED or RETIRING certificate fails closed; it does not fall back to message-embedded or local keys.

Each certificate add/retire/revoke operation increments the provider version and emits both a provider trust-set-version event and a certificate lifecycle event in the same database transaction. This invalidates authentication transactions started against the prior provider version; users may need to restart a login already in flight during a trust-set change. A certificate whose notBefore is in the future can be staged, but the registry does not return it for validation until it becomes valid. Certificate writes are blocked while a two-person enable approval is pending, so the approval cannot be applied to a changed trust set.

The read-only provider registry uses a repeatable-read database snapshot for its provider row and certificate query. This prevents a concurrent rotation from pairing an old provider version with a newly committed certificate set.


## SP-initiated AuthnRequest signing contract

For HTTP-Redirect requests, the factory applies raw DEFLATE and Base64 to the AuthnRequest, then asks the provider-neutral signer to sign the exact UTF-8 encoded `SAMLRequest`, `RelayState` and `SigAlg` query components in binding order. The signer receives tenant ID, provider ID and provider version, and returns only signature bytes. It must not return private-key material to the application.

The request factory rejects transaction data whose tenant, provider, provider version, IdP SSO URL, IdP binding, SP entity ID or ACS URL differs from the current provider configuration. Configured destinations containing reserved Redirect binding parameters are rejected before the signing provider is invoked. Missing or unreachable signing backends and malformed signature output fail closed.

The Java test suite verifies the binding contract with a temporary in-memory RSA key and verifies the resulting signature over the exact encoded query bytes. This is test-only behavior; no production signer implementation or KMS/HSM vendor is included or selected.


## Private protocol API and Next.js identity handoff

The Java protocol API is mounted under `/internal/v1/saml`:

- `POST /requests` creates a provider/version-bound AuthnRequest transaction.
- `POST /responses/validate` processes the bounded original HTTP-POST form and returns only an opaque, one-time handoff code.
- `POST /handoffs/consume` authenticates the caller, atomically consumes the handoff and returns the verified identity envelope to the private Next.js workload.

The protocol workload filter is inserted into the Spring Security chain and requires a valid client certificate with digitalSignature key usage, the TLS client-auth EKU and the exact configured URI SAN. The filter is not separately registered as an outer servlet-container filter. The service security chain denies all other routes by default. The server trust store must validate the certificate chain; the filter does not replace TLS chain validation.

Required Java protocol workload settings (all deliberately disabled/empty by default):

- `helixis.saml.enabled=true` and `helixis.saml.protocol-api.enabled=true` are required to expose the protocol controller.
- `helixis.saml.protocol-api.mtls-enabled=true` and `HELIXIS_SAML_PROTOCOL_CLIENT_URI_SAN` are required to configure the exact Next.js workload identity.
- `HELIXIS_SAML_MTLS_ENABLED=true`, `HELIXIS_SAML_SERVER_KEYSTORE`, `HELIXIS_SAML_SERVER_KEYSTORE_PASSWORD`, `HELIXIS_SAML_CLIENT_TRUSTSTORE` and `HELIXIS_SAML_CLIENT_TRUSTSTORE_PASSWORD` configure TLS client authentication and server trust.
- The protocol body limit defaults to 262144 bytes and is independently bounded by the service configuration.
- Next.js uses `HELIXIS_SAML_PROTOCOL_SERVICE_URL`, `HELIXIS_SAML_PROTOCOL_CLIENT_CERT_PEM`, `HELIXIS_SAML_PROTOCOL_CLIENT_KEY_PEM` and `HELIXIS_SAML_PROTOCOL_CA_PEM`.

The callback route checks tenant, provider, exact provider version, AuthnRequest ID shape, SP entity ID and ACS URL before constructing `VerifiedIdentity`. It then calls the existing `PostgresAuthRepository.createSession()` path. That repository caps session expiry at the earlier of the configured session TTL and the verified identity expiry. The personal session does not create a tenant membership, facility grant, role or clinical permission; later authorization continues through Helixis-owned records.

Handoff encryption is AES-256-GCM with a per-handoff data key and length-prefixed associated data binding. Wrapping and unwrapping are delegated to `SamlKmsKeyWrapper`; there is no local key, environment-key or software fallback. No AWS KMS SDK, IAM policy, ARN, cloud topology or KMS/HSM vendor is selected. When no approved adapter is configured, the handoff path is unavailable and fails closed.

These are implementation details, not production deployment instructions. Do not enable SAML or the protocol API, provision institutional trust or use live IdP credentials before institution-led provisioning and independent human security review. Existing OIDC behavior is unchanged.
