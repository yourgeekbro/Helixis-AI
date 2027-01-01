# P94.3 — SAML handoff key-provider conformance assurance

**Status:** Consumer-side conformance tests implemented; institution-specific adapter conformance remains blocked  
**Date:** 2027-01-01  
**Depends on:** P94.1 vendor-neutral data-key wrapping SPI and P94.2 institutional key-custody decision record

## Purpose

P94.3 strengthens the application-side contract around `SamlDataKeyWrappingProvider` without implementing a production backend. It verifies that the AES-GCM identity-envelope consumer carries the exact scope and stored immutable key reference through wrap and unwrap, and that missing, revoked, unknown, malformed or mismatched key material cannot produce a verified identity envelope.

This milestone is not an adapter implementation or certification. A synthetic in-memory test provider is deliberately non-cryptographic and is used only to model immutable references, rotation, revocation and denied scope. It must never be registered as a Spring production bean or treated as a wrapping algorithm.

## Required provider behavior

Every future institution-approved adapter must independently demonstrate all requirements below against its exact implementation, configuration and immutable release:

| Requirement | Required behavior | Failure disposition |
|---|---|---|
| Context binding | Authorize the exact tenant, provider, immutable provider configuration version and purpose supplied on every operation | Reject; no broader scope |
| Key reference | Return an opaque immutable key-version reference and wrapped bytes; never return a mutable alias/current-key name | Reject malformed or mutable references |
| Historical unwrap | Resolve the exact reference persisted with the ciphertext, not whichever key is current | Reject unknown or unavailable reference |
| Rotation | New wraps may use a newly approved immutable version; old ciphertext continues to name its original version during the institution-approved overlap | No automatic rewrap or substitution |
| Revocation | Deny the revoked reference even when a newer key is active | Fail closed; no fallback |
| Scope/version mismatch | Reject a request for another tenant/provider/provider-version/purpose | Fail closed |
| Backend outage/denial | Preserve the original denial/unavailability outcome at the service boundary | No local, software, environment-key or alternate-provider fallback |
| Key material | Return exactly the AES-256 DEK expected by the current cipher; do not retain plaintext outside the approved adapter operation | Reject invalid key size; no identity release |
| Ciphertext binding | The AES-GCM tag authenticates tenant/provider/version and immutable key reference along with the existing handoff/request/SP/ACS/browser-correlation fields | Authentication failure; no plaintext release |
| Audit | Record only institution-approved operation metadata and safe result codes | Never log keys, wrapped/plaintext payloads, credentials or raw SAML identity |

No new purpose values or lifecycle API are introduced. P94.1 continues to expose only `IDENTITY_HANDOFF`.

## Implemented automated coverage

`SamlDataKeyWrappingProviderConformanceTest` exercises the actual `AesGcmSamlIdentityEnvelopeCipher` consumer boundary:

1. Encrypt under a synthetic v1 reference, switch the fixture's active version to v2, and verify that decrypt requests the exact persisted v1 reference with the original context.
2. Revoke v1 while v2 is current and verify decrypt rejects v1 rather than substituting v2.
3. Change the persisted reference to an unknown version and verify it is rejected instead of resolved through the current key.
4. Use an intentionally scope-blind test provider to verify AES-GCM associated data independently rejects tenant, provider, provider-version and key-reference tampering.
5. Verify the fail-closed no-backend provider rejects both cipher wrap and unwrap operations.
6. Verify a provider returning a non-AES-256 data key cannot release plaintext identity.

The scope-aware and scope-blind fixtures keep their synthetic data in process memory. They do not implement cryptographic key wrapping, custody, non-exportability, access control, audit durability or production rotation. The tests establish consumer-side invariants only.

## Evidence required from a future adapter

The institution-approved adapter must add implementation-specific tests, using a non-production approved test environment, for:

- positive wrap/unwrap round-trip at each approved isolation boundary;
- wrong tenant, provider, configuration version, institution mapping (if selected) and purpose;
- unknown, expired, disabled, destroyed and revoked key references;
- rotation overlap and retired historical references;
- provider outage, timeout, throttling, access denial and ambiguous response;
- concurrent wrap/unwrap and operation during rotation/revocation;
- denial after a policy change and propagation across every running instance;
- immutable-reference persistence and restore from database backup;
- least-privilege runtime authorization and separation from administration/export;
- audit event completeness, integrity, safe metadata and required failure handling;
- no private-key or plaintext DEK leakage through logs, exceptions, metrics, traces, dumps or application configuration.

These tests cannot be marked passed using the in-memory fixture. They require the actual approved adapter, exact policy/configuration, independent review and evidence linked to the institution's signed P94.2 decision record.

## Current gate

P94.2 institution-specific decisions are not yet supplied. No backend can be selected or provisioned, and no production adapter conformance result exists. G0 institutional decision completion, G1 contract-fit review, G2 adapter design, G3 independent validation, G4 provisioning, G5 operational rehearsal and G6 production authorization remain **BLOCKED** until their respective evidence and approval exist.

SAML, the private protocol API and handoff crypto remain disabled by default. The no-backend implementation remains fail-closed. OIDC and Helixis-owned authorization remain unchanged.


## P94.4 — plaintext data-key buffer ownership and lifetime

The provider SPI now documents explicit byte-array ownership. The wrap input is borrowed and read-only: an adapter must not retain it or mutate it, and must clear any internal plaintext copy within the bounded operation. The cipher clears the borrowed input after the provider returns or throws. The unwrap result transfers ownership to the caller; an adapter must return a fresh mutable 32-byte buffer, and the cipher clears it after the AES-GCM operation succeeds or fails.

The cipher now generates its AES-256 DEK directly into the method-owned byte array with `SecureRandom`, avoiding an intermediate JCE `SecretKey` object whose internal copy is not caller-clearable. The method-owned DEK is cleared in the existing `finally` path. This reduces avoidable copies; it does not claim that the JVM, JCE provider, garbage collector, crash dump or hardware has zero residual copies. A future adapter must document and validate its own key-material lifetime and cryptographic boundary.

Automated coverage verifies wrap-input clearing after provider success and provider exception, and unwrap-result clearing after successful decryption and AES-GCM authentication failure. These tests validate caller-side buffer handling only; they do not prove provider-internal erasure or hardware zeroization.
