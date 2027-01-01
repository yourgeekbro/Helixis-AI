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

This commit establishes the separately deployable module and conservative runtime defaults only. It does not yet implement SAML request creation, response validation, durable transaction/replay storage, the private identity handoff, or mTLS workload authentication. SAML is disabled by default. No endpoint in this module may issue a Helixis identity or session until those components are implemented.

## Required topology

- Browser-facing SAML ACS remains on the Helixis Next.js origin.
- Next.js forwards bounded, original HTTP-POST form data to this private service.
- The service validates SAML and issues a short-lived, opaque, one-time handoff.
- Next.js consumes the handoff over authenticated service-to-service transport and creates the existing Helixis session.
- This service never grants tenant membership, facility access, roles, capabilities, product grants, or clinical permissions.

## Configuration

The service binds to loopback by default and exposes only the health actuator endpoint. Production deployment must provide private network isolation and mutual TLS/workload identity. Do not expose the service directly to the public Internet.

No IdP metadata URL, signing certificate, private key, tenant ID, or provider trust policy is accepted from browser input. Provider registration is institution-controlled and must be implemented separately from the existing OIDC registry.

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
