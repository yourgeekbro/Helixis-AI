# Institutional connection authorization and credential references

**Milestone:** P41  
**Status:** Vendor-neutral authorization contracts only  
**Boundary:** Hospital-owned approval metadata; no credentials or network connection

## Independent trust decision

P41 models the institution's own decision to permit a specific connector artifact and a bounded capability subset for an exact tenant, organization and facility set. It is independent from publisher certification:
- Publisher certification approves a publisher artifact/version and capability set at platform level.
- Institutional authorization approves use of that artifact for a hospital's tenant, organization, facilities and narrower resource scopes.
- Either decision can expire or be revoked without silently changing the other.

Authorization requires an institution-scoped verified actor with `INSTITUTION_CONNECTION_AUTHORIZE`. Tenant, organization and every facility must be within that actor's authoritative membership context. Browser-supplied claims are not trusted.

## Capability least privilege

An institutional grant must reference a capability present in the manifest and certified for the exact artifact. Its scopes, resource types and authentication methods must be subsets of that capability's declaration. Wildcard or undeclared scope escalation is rejected. Hospitals may authorize fewer resources/scopes than the publisher requested or the platform certified.

## Credential reference boundary

The authorization stores only a non-secret locator:
- Provider class: Secret Manager, KMS, HSM or institution-managed.
- Opaque reference to externally managed credential material.
- Version reference for rotation and pinning.

It never accepts a credential value, password, token, API key or embedded URI userinfo/query/fragment. Credential retrieval, decryption, rotation, network use and secret-store permissions are outside this milestone. The application should resolve references only server-side through a separately approved secret-management adapter.

## Validity, revocation and matching

Authorization has an explicit effective time, expiry, evidence reference, reason and institutional authorizer. Matching requires exact tenant, organization, facility set, publisher, integration, version, artifact digest and required capability IDs, plus current authorization status and time window.

The P41 pure contract does not persist authorization, implement a revocation event store, authenticate institutional actors, verify publisher certification signatures, retrieve credentials or create a connector connection. Those remain separate infrastructure and operational gates.

## Safety and non-goals

No live hospital endpoint, source credentials, network connection, FHIR/HL7 adapter, synchronization, live patient data, EHR/HIS access, chart writes or autonomous clinical decisions are enabled. An authorization record is not evidence that imported data is complete, clinically valid or safe to use.
