# Helixis SAML Service

Private Java SAML protocol adapter for Helixis AI. Implementation is underway against the P88 SP-initiated profile and the boundary in [docs/saml-java-service-boundary.md](../../docs/saml-java-service-boundary.md).

## Runtime baseline

- Java 21
- Spring Boot 4.0.1
- Spring Security 7.2.1
- OpenSAML 5.3.0
- Maven 3.9+

The OpenSAML BOM is explicitly pinned to 5.3.0 as a candidate compatibility override relative to Spring Security's declared version. The complete resolved dependency graph has not yet been built or reconciled.

## Current status

The implementation branch contains:

- Tenant-scoped SAML provider registry and public IdP certificate trust.
- Provider lifecycle administration with versioning, recent-MFA checks, separate-membership enable approval and append-only actor-attributed events.
- Durable authentication transaction, replay and encrypted handoff state.
- OpenSAML SP-initiated HTTP-Redirect AuthnRequest generation.
- Bounded HTTP-POST decoding, hardened XML parsing, XMLDSig verification and strict semantic validation.
- Deterministic NameID identity mapping and versioned encrypted handoff envelope.
- Opt-in internal mTLS endpoints for provider context, start, response validation and handoff consumption.
- Next.js start and ACS facade routes, a strict mTLS Java-service client, signed initiation-context cookie and integration with the existing opaque web-session repository.

**All SAML, mTLS and handoff-crypto switches are disabled by default.** No test, build, migration execution or production security validation is claimed. Per owner direction, consolidated testing is deferred until implementation is complete; independent testing/review remains mandatory before launch.

## Architecture and security boundary

- The browser-facing SAML ACS remains on the Helixis Next.js origin.
- Next.js forwards the original bounded HTTP-POST body to this private service over mTLS.
- The Java service validates SAML and returns only a short-lived opaque handoff code to the authenticated private caller.
- Next.js consumes the one-time handoff, validates the returned envelope against its original transaction and creates the existing Helixis session.
- This service never creates Helixis sessions, memberships, facility grants, roles, capabilities, product grants or clinical permissions.
- Authentication identity is only the exact verified IdP issuer plus deterministic NameID subject. It does not grant application or clinical access.
- Existing OIDC routes and provider registry migrations are unchanged. SAML has its own provider registry.

## Database migrations

Migrations 0032–0034 are registered in `db/migrations/manifest.json` at sequences 34–36.

### Provider registry — migration 0032

- `helixis_saml_provider_registrations`: tenant/provider identity, IdP entity ID, HTTPS SSO endpoint and binding, SP entity ID, HTTPS ACS URL, signature policy, NameID allow-list, maximum authentication age, lifecycle status and version.
- `helixis_saml_provider_signing_certificates`: public IdP X.509 signing certificates, SHA-256 fingerprints, validity windows and rollover/revocation state. No SP private key is stored.
- `helixis_saml_provider_registration_events`: append-only provider lifecycle evidence.

All registry tables use forced RLS with the transaction-local `helixis.tenant_id` setting. The migration does not issue application grants.

### Lifecycle administration — migration 0033

The administration adapter reuses `organization.identity_providers.manage`, requires an active tenant membership and recent MFA (TOTP, WebAuthn or passkey), and requires a different authorized tenant membership to approve provider enablement. Database triggers enforce versioned lifecycle transitions, controlled certificate changes, actor attribution and immutable audit events. Configuration/certificate changes require the provider to be disabled.

The administration datasource is separate and disabled unless `helixis.saml.admin.enabled=true`. It must use a non-owner, `NOSUPERUSER`, `NOBYPASSRLS` role with only the documented provider/certificate privileges. The adapter never writes the event ledger directly.

### Protocol state — migration 0034

- Authentication transactions store RelayState digests, request IDs, provider/version and SP/ACS bindings, browser-correlation digests and short expiries.
- Replay identifiers store global unique SHA-256 digests for Response and Assertion IDs. The runtime can insert but cannot update or delete replay rows.
- Identity handoffs store only a digest of the opaque handoff code, provider/version, originating AuthnRequest ID, SP entity ID, ACS URL, browser-correlation digest and an authenticated-encryption envelope. Raw handoff codes and plaintext identity data are not persisted.

Protocol state uses its own datasource and non-owner, `NOSUPERUSER`, `NOBYPASSRLS` role. It requires SELECT on the tenant-scoped provider registration table for live enabled/version checks, plus only the state-table grants documented in migration 0034. It receives no membership, administration, session or clinical grants. Expired replay cleanup is a separately controlled maintenance operation.

The authentication registry lookup has its own read-only datasource and role. Configure the three database channels only through deployment secrets; no credentials are committed.

## AuthnRequest generation

`OpenSamlBootstrapConfiguration` initializes OpenSAML at application startup and fails startup if initialization fails. `OpenSamlAuthenticationRequestFactory` builds the AuthnRequest through OpenSAML and emits the P88 HTTP-Redirect binding: raw DEFLATE, Base64, RelayState and (when required by provider policy) an RSA-SHA256 Redirect query signature. The request specifies HTTP-POST as the expected Response binding and uses the exact registered IdP SSO URL, SP entity ID and ACS URL.

The signing key is resolved by exact tenant/provider/configuration version through `SamlRequestSigningKeyProvider`. No concrete SP private-key provider is included. If a provider requires a signed AuthnRequest and no key provider is configured, generation fails closed.

## Response validation

1. `SamlPostBindingDecoder` bounds the original form body, requires exactly one `SAMLResponse` and one 43-character RelayState, and rejects duplicate or unexpected fields.
2. `HardenedSamlXmlParser` disables DOCTYPE, external entities, external DTD/schema access and XInclude; bounds bytes, depth, nodes, attributes and IDs; rejects duplicate/non-NCName IDs; and requires exactly one direct plaintext Assertion with no nested or encrypted Assertions.
3. `SamlResponseSignatureVerifier` accepts provider-permitted Response-level and/or Assertion-level signatures. Every signature present must validate against the institution-pinned, currently valid IdP certificate set. The fixed profile requires RSA-SHA256, SHA-256 digest, exclusive canonicalization, exactly one same-document reference to the exact signed element ID, and the enveloped-signature plus exclusive-canonicalization transforms. Embedded KeyInfo is never trusted.
4. The verifier returns a handle containing the exact Assertion object it cryptographically covered. Identity extraction uses that object; the Response envelope is used only for required consistency checks.
5. The semantic validator checks Response/Assertion issuer consistency, Success status, destination, request correlation, bearer confirmation, exact recipient/audience, bounded Conditions, authentication age and one stable non-transient NameID.
6. Transaction consumption and insertion of both Response and Assertion replay digests occur atomically in one database transaction. A duplicate digest aborts and rolls back the consume.
7. Only after successful atomic consumption is an encrypted one-time handoff issued.

## Verified identity and handoff

- `issuer` is the exact issuer value from the verifier-returned Assertion, checked against the registered IdP entity ID.
- `subject` is a collision-safe, length-prefixed Base64URL encoding of the exact NameID format, NameQualifier, SPNameQualifier, SPProvidedID and value tuple. No normalization occurs. The result is bounded to the existing 512-character Helixis subject field.
- Transient NameIDs are rejected. Persistent is preferred when both persistent and unspecified are configured.
- Until an institution-approved attribute mapping exists, `displayName` uses the explicit generic fallback `Federated user`. Assurance level, email and MFA claims are omitted.
- Identity expiry is the earliest of Assertion Conditions, bearer confirmation expiry, AuthnStatement session expiry and the configured maximum-authentication-age boundary.
- The versioned JSON envelope includes schema version, tenant/provider/version, originating AuthnRequest ID, SP entity ID, ACS URL and the validated identity.
- AES-256-GCM uses a fresh per-handoff data key, 96-bit nonce, 128-bit tag and length-prefixed associated data binding the same transaction metadata and browser-correlation digest. The data key is wrapped through `SamlKmsKeyWrapper`.
- Handoff codes are 256-bit random values; only their SHA-256 digests are persisted. Consumption is serialized across instances, compares the browser-correlation digest in constant time, and atomically deletes the row once.

An optional AWS KMS adapter is included for envelope data-key wrapping. It uses the AWS SDK v2, the default AWS credentials provider chain, a configured KMS alias ARN and an encryption context binding the tenant digest, provider, version and handoff digest. The stable alias ARN is persisted with the handoff; KMS decrypt resolves the original backing key, so alias rotation does not invalidate in-flight handoffs. The adapter remains disabled by default and requires an institution-managed symmetric KMS key plus narrowly scoped `kms:Encrypt`/`kms:Decrypt` permissions. No static AWS credentials, KMS key material or plaintext data keys are stored in PostgreSQL or source control. Other institution KMS/HSM implementations can supply the same interface.

## Next.js start and ACS integration

- `GET /api/auth/saml/start/{tenantId}/{providerId}` requires a same-origin top-level navigation, obtains trusted provider context over mTLS, checks that the registered ACS URL is the canonical app callback, asks Java to create the AuthnRequest and redirects only to the registered IdP SSO origin/path.
- The start route sets two short-lived `__Host-` cookies: a random 256-bit browser-correlation value and a separate HMAC-signed initiation context containing provider version, AuthnRequest ID, IdP/SP identifiers and ACS binding. Both are HttpOnly, Secure, SameSite=None, Path=/ and expire after five minutes.
- `POST /api/auth/saml/acs/{tenantId}/{providerId}` reads the original form body without parsing it, enforces the 256 KiB limit and forwards it over mTLS. It immediately consumes the returned one-time handoff and checks the envelope schema, tenant/provider/version, AuthnRequest ID, SP entity, ACS URL, exact IdP issuer and canonical NameID subject.
- Only after those checks does Next.js call the existing `PostgresAuthRepository.createSession`. Session expiry is capped by the SAML identity expiry. The route creates no tenant membership, facility grant, role, capability or clinical authorization.
- The mTLS client requires `HELIXIS_SAML_SERVICE_URL`, `HELIXIS_SAML_CLIENT_CERT_PEM`, `HELIXIS_SAML_CLIENT_KEY_PEM` and `HELIXIS_SAML_SERVICE_CA_PEM`. The signed context cookie requires a separate 256-bit `HELIXIS_SAML_CONTEXT_COOKIE_KEY`. The client certificate URI SAN must exactly match Java's `HELIXIS_SAML_EXPECTED_WORKLOAD_URI`.

The routes are present but cannot complete a production login until the Java KMS/HSM wrapper, SP signing-key provider, database grants, deployment certificates and operator switches are configured.

## Private mTLS API

The internal endpoints are registered only when all three switches are true: `helixis.saml.enabled`, `helixis.saml.mtls.enabled` and `helixis.saml.crypto.enabled`.

- `GET /internal/v1/saml/providers/{tenantId}/{providerId}/start-context`: returns non-secret trusted provider context.
- `POST /internal/v1/saml/requests`: resolves the enabled provider from the tenant-scoped registry, checks the caller's expected version and ACS URL, creates the durable transaction and returns the IdP redirect URI.
- `POST /internal/v1/saml/responses/validate/{tenantId}/{providerId}`: accepts only the original `application/x-www-form-urlencoded` body, enforces the raw body limit and returns only the opaque handoff code.
- `POST /internal/v1/saml/handoffs/consume`: atomically consumes the one-time code and returns the versioned identity envelope as JSON.

The service binds to loopback by default. Opt-in TLS uses a server PKCS#12 keystore and client-CA truststore configured through `HELIXIS_SAML_SERVER_KEYSTORE`, `HELIXIS_SAML_SERVER_KEYSTORE_PASSWORD`, `HELIXIS_SAML_CLIENT_TRUSTSTORE` and `HELIXIS_SAML_CLIENT_TRUSTSTORE_PASSWORD`. The expected client workload URI SAN is configured through `HELIXIS_SAML_EXPECTED_WORKLOAD_URI`. The workload filter requires a TLS-trusted, valid client certificate with digitalSignature key usage, clientAuth EKU and exactly one matching URI SAN. No CN fallback or forwarded-certificate header is accepted.

The private body-limit filter runs only after workload authentication and bounds JSON requests to 16 KiB and the raw SAML form body to the configured 256 KiB default. Generic error responses do not reflect SAML values, handoff codes or identity data. The default security chain permits only health and denies all other routes.

## Remaining implementation before validation

- Provision the institution's AWS KMS alias/key policy or supply another approved KMS/HSM adapter; the AWS adapter is code-only and has not been configured against a live key.
- Concrete SP signing-key provider, including key rotation and certificate/public-metadata alignment.
- Provider registration/administration UI and API integration for authorized tenant administrators.
- Production database role provisioning, expiry cleanup and deployment certificates.
- Independent build, migration, functional and security validation before launch.
- Operational deployment, DB-role provisioning, expiry cleanup and observability without sensitive payload logging.

## Validation and build

From this directory:

```powershell
mvn -B -ntp clean package
```

Do not interpret this command or the code scaffold as validation. No build, unit/integration test, migration execution, independent security review or production assurance is claimed for this implementation branch. Per owner direction, consolidated testing happens after implementation is complete; independent testing/review is required before launch.


## Controlled provider administration

Migration `0033_saml_provider_admin_lifecycle.sql` adds database-enforced provider lifecycle transitions and audit attribution:

- New registrations must begin disabled at version 1. Every subsequent mutation advances the version exactly once.
- Configuration changes are accepted only while disabled.
- Enablement is a two-step request/approval flow. The approving tenant identity must differ from the requester, and an unexpired, currently valid trusted IdP signing certificate must exist.
- Disablement is supported from enabled or pending-approval states.
- Administration requires an active organization membership with `organization.identity_providers.manage`, a recorded rationale, and recent MFA context (TOTP, WebAuthn or passkey).
- Certificate material and identity are immutable. Rollover adds a new certificate; trusted certificates may move to retiring or revoked. Certificate changes require the provider to be disabled.
- Provider and certificate lifecycle events are appended by database triggers. Provider registrations and certificate rows cannot be deleted.

The administration context is supplied through transaction-local PostgreSQL settings by a future trusted adapter. These settings are not a browser API. The production adapter must derive them from the authenticated Helixis session, set the tenant context within the same transaction, and never accept actor or MFA fields from browser request bodies.

The protocol-verification runtime remains read-only and must not receive the administration grants. The administration runtime is a separate least-privilege database principal. Grant provisioning is deliberately left to institution DBA deployment configuration.

Migration `0034_saml_protocol_state.sql` adds durable transaction correlation, replay identifiers and encrypted one-time identity handoffs. Raw SAML XML, raw browser correlation values and raw handoff codes are not persisted. Its schema is not yet wired to a Java persistence adapter.
