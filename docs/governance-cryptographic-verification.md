# P31 — Cryptographic governance verification

P31 adds a verifier for detached Ed25519 signatures over canonical, flat governance payloads. It supports two domain-separated purposes: `REGISTER_APPROVAL` and `EVIDENCE_ATTESTATION`.

## Approval binding

A register approval payload should include at least:
- register ID and immutable register version;
- profile version;
- approval role and stable approver reference;
- exact approval scope;
- approval timestamp and expiry timestamp.

The verifier compares the signed payload to the caller's expected payload before checking the signature. This prevents a valid signature from being reused for another register version, role, scope, or expiry. Evidence attestations should bind an opaque evidence reference, content digest (SHA-256), media type, capture time, and validity period. Clinical content must never be included in the payload.

## Trust configuration

The caller supplies an institution-controlled trust-key snapshot. Each key binds a unique key ID to a signer reference, allowed roles, allowed purposes, validity interval, and optional revocation timestamp. The verifier rejects unknown or ambiguous key IDs, keys outside their validity window, revoked keys, unauthorized roles/purposes, payload mismatch, malformed signatures, and invalid Ed25519 signatures.

The trust snapshot is an input dependency, not a trust root created by this package. Its provisioning, access control, rotation, revocation, backup, and approval remain institutional responsibilities. The verifier does not fetch keys, authenticate a user session, resolve institutional roles, create signatures, timestamp signatures independently, or establish legal non-repudiation.

## Cryptographic profile

- Algorithm: Ed25519 only; no algorithm negotiation from untrusted envelope data.
- Encoding: canonical base64url detached 64-byte signature.
- Payload: flat JSON object with sorted keys, bounded to 64 fields and 4,096 characters per string; nested objects and arrays are rejected.
- Domain separation: `HELIXIS-GOVERNANCE-SIGNATURE-V1` plus purpose and canonical payload.
- Signature timestamp must be within the key's validity window and not in the future.
- Current key validity and revocation are checked at verification time.

## Limitations and safety

This is a cryptographic verification primitive, not an approval workflow or a production trust service. It does not prove that the institution's trust configuration is authentic or that the signer was authorized in the real-world institutional system. The caller must independently authorize the key registry and bind the expected payload to a controlled immutable register version.

No production key store, signing UI, network service, route, patient data, EHR/HIS integration, chart writes, or clinical endpoint is introduced. A valid governance signature does not authorize clinical endpoint exposure; institutional approval and infrastructure gates still apply.
