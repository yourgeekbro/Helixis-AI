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
