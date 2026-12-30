# Connector capability manifests, versioning and publisher certification

**Milestone:** P40  
**Status:** Vendor-neutral domain contracts and deterministic validation  
**Boundary:** Synthetic metadata only; no connector runtime or hospital connection

## Purpose

P40 defines how an integration publisher declares the exact behavior of a connector, submits an immutable version for review, and receives a capability-specific certification decision. The manifest is a declaration, not proof that the connector behaves as declared. Certification is a platform publisher decision and is not institutional authorization.

## Immutable connector identity

A manifest binds:
- Publisher and integration references.
- Strict semantic connector version.
- SHA-256 artifact digest and immutable source commit identifier.
- Versioned manifest schema and declaration timestamp.
- A non-empty set of unique capability identifiers.

A release is identified by publisher, integration, connector version, artifact digest and manifest digest. Reusing a version label with different bytes is a different artifact and must not silently replace a prior submission or certification. The platform should retain immutable manifest and artifact receipts.

## Capability declaration

Each capability declares:
- Protocol: FHIR R4/R5, HL7 v2, REST or webhook.
- Interaction pattern and data direction.
- Explicit resource types and scopes.
- Supported authentication methods.
- Data classes and whether incremental synchronization or deletion events are supported.

Empty, duplicate and wildcard scopes are rejected. Capabilities must be individually named and independently certifiable. The manifest does not grant those scopes; it only describes what the artifact requests and can perform. Actual scopes are constrained again by institution authorization and runtime policy.

## Publisher submission and certification

A submission binds the publisher, integration, version, artifact digest, manifest digest, requested capability IDs and submission time. A trusted platform reviewer with PUBLISHER_CERTIFICATION_REVIEW decides CERTIFIED or REJECTED.

A certification record binds the exact publisher and integration, semantic version, artifact and manifest digests, explicitly approved subset of requested capability IDs, evidence reference, reviewer, decision time, expiry and reason.

A reviewer may certify only capabilities declared in the manifest and requested in the submission. A rejected submission cannot carry certified capabilities. A later artifact or manifest change requires a new submission and certification; certification is not inherited by a new version. Expiry and revocation invalidate a record.

The pure matching function checks the exact artifact/version and requested capability subset before a P39 production gate can consume the record. Production code must additionally verify the record's trusted signature/authority and current revocation state; P40 does not implement cryptographic verification or durable revocation lookup.

## The institutional authorization boundary

Publisher certification answers: **has this exact connector artifact been reviewed and certified for these capabilities by the platform?**

Institutional authorization answers: **has this hospital authorized this connector version, for this tenant, organization, facility set and permitted resource scopes?**

They are separate decisions, evidence records, authorities and revocation paths. Certification contains no tenant, organization or facility identifiers and never grants access to a hospital. A hospital may refuse a certified connector, authorize only a narrower subset of capabilities, or revoke its connection without changing publisher certification. Conversely, publisher certification can be revoked or expire independently of a hospital connection.

Connection authorization and runtime enforcement are P41. Sandbox conformance and test execution are P43. No P40 certification record alone may activate a live connection.

## Validation and limitations

Synthetic tests cover manifest shape, immutable version/digest binding, duplicate and wildcard scopes, unsupported protocol/auth/data declarations, reviewer capability, submission/manifest mismatch, undeclared or unrequested capabilities, rejected decisions, expiry and exact capability matching.

This milestone does not implement artifact download, source repository integration, build provenance attestation, malware scanning, sandbox execution, cryptographic signature verification, trusted reviewer identity, certification authority key custody, revocation storage, registry persistence, API routes, developer portal, runtime enforcement, institutional authorization, credential storage, network connectivity, FHIR/HL7 adapters or synchronization.

No live patient data, EHR/HIS access, chart writes, clinical decisions or clinical endpoints are enabled. A manifest and certification record are governance metadata; they do not establish clinical correctness, data quality, patient identity, evidence validity or safe clinical use.
